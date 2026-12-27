
import { Request, Response } from "express";
import { createHash } from "crypto";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "../../config/db";
import { dispatchQueue } from "../../queues/dispatch.queue";

const orderSchema = z.object({
  restaurantId: z.string().uuid(),
  total: z.number().positive()
});

export async function createOrder(req: Request, res: Response) {
  try {
    const userId = req.user?.id;
    const idempotencyKey = req.headers["idempotency-key"];

    if (!userId) {
      return res.status(401).json({
        success: false,
        message: "Authentication required"
      });
    }

    if (
      typeof idempotencyKey !== "string" ||
      idempotencyKey.trim().length === 0 ||
      idempotencyKey.length > 255
    ) {
      return res.status(400).json({
        success: false,
        message: "Valid Idempotency-Key header required"
      });
    }

    const validation = orderSchema.safeParse(req.body);

    if (!validation.success) {
      return res.status(400).json({
        success: false,
        message: "Invalid order data",
        errors: validation.error.flatten()
      });
    }

    const { restaurantId, total } = validation.data;

    const customer = await prisma.customer.findUnique({
      where: { userId }
    });

    if (!customer) {
      return res.status(404).json({
        success: false,
        message: "Customer profile not found"
      });
    }

    const restaurant = await prisma.restaurant.findUnique({
      where: { id: restaurantId }
    });

    if (!restaurant) {
      return res.status(404).json({
        success: false,
        message: "Restaurant not found"
      });
    }

    const requestHash = createHash("sha256")
      .update(JSON.stringify({ restaurantId, total }))
      .digest("hex");

    try {
      const order = await prisma.$transaction(async (tx) => {
        await tx.idempotencyRecord.create({
          data: {
            customerId: customer.id,
            key: idempotencyKey,
            requestHash
          }
        });

        const newOrder = await tx.order.create({
          data: {
            customerId: customer.id,
            restaurantId,
            total: new Prisma.Decimal(total),
            status: "PENDING_PAYMENT",
            statusHistory: {
              create: {
                status: "PENDING_PAYMENT"
              }
            }
          }
        });

        await tx.idempotencyRecord.update({
          where: {
            customerId_key: {
              customerId: customer.id,
              key: idempotencyKey
            }
          },
          data: {
            orderId: newOrder.id
          }
        });

        return newOrder;
      });

      return res.status(201).json({
        success: true,
        replayed: false,
        order
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      ) {
        const existingRecord = await prisma.idempotencyRecord.findUnique({
          where: {
            customerId_key: {
              customerId: customer.id,
              key: idempotencyKey
            }
          }
        });

        if (!existingRecord) {
          throw error;
        }

        if (existingRecord.requestHash !== requestHash) {
          return res.status(422).json({
            success: false,
            message: "Idempotency key reused with different request data"
          });
        }

        if (!existingRecord.orderId) {
          return res.status(409).json({
            success: false,
            message: "Original request is still processing"
          });
        }

        const existingOrder = await prisma.order.findUnique({
          where: { id: existingRecord.orderId }
        });

        if (!existingOrder) {
          throw error;
        }

        return res.status(200).json({
          success: true,
          replayed: true,
          order: existingOrder
        });
      }

      throw error;
    }
  } catch (error) {
    console.error("Create order error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to create order"
    });
  }
}


export async function updateOrderStatus(req: Request, res: Response) {
  try {
    const orderId = String(req.params.id);
    const userId = req.user?.id;
    const role = req.user?.role;
    const { status } = req.body ?? {};

    if (!userId || !role) {
      return res.status(401).json({
        success: false,
        message: "Authentication required"
      });
    }

    if (typeof status !== "string") {
      return res.status(400).json({
        success: false,
        message: "Valid status is required"
      });
    }

    const validStatuses = [
      "ACCEPTED",
      "READY",
      "PICKED_UP",
      "DELIVERED",
      "CANCELLED"
    ];

    if (!validStatuses.includes(status)) {
      return res.status(400).json({
        success: false,
        message: "Invalid order status"
      });
    }

    const result = await prisma.$transaction(async (tx) => {
      const order = await tx.order.findUnique({
        where: { id: orderId },
        include: {
          customer: {
            select: { userId: true }
          },
          restaurant: {
            select: { userId: true }
          },
          assignment: {
            include: {
              rider: {
                select: { userId: true }
              }
            }
          }
        }
      });

      if (!order) {
        return { kind: "not_found" as const };
      }

      let allowed = false;

      if (
        role === "RESTAURANT" &&
        order.restaurant.userId === userId
      ) {
        allowed =
          (order.status === "PLACED" && status === "ACCEPTED") ||
          (order.status === "ACCEPTED" && status === "READY");
      }

      if (
        role === "CUSTOMER" &&
        order.customer.userId === userId
      ) {
        allowed =
          (order.status === "PENDING_PAYMENT" && status === "CANCELLED") ||
          (order.status === "PLACED" && status === "CANCELLED");
      }

      if (
        role === "RIDER" &&
        order.assignment?.rider.userId === userId
      ) {
        allowed =
          (order.status === "READY" && status === "PICKED_UP") ||
          (order.status === "PICKED_UP" && status === "DELIVERED");
      }

      if (!allowed) {
        return { kind: "forbidden" as const };
      }

      const nextStatus = status as
        | "ACCEPTED"
        | "READY"
        | "PICKED_UP"
        | "DELIVERED"
        | "CANCELLED";

      const updated = await tx.order.updateMany({
        where: {
          id: orderId,
          status: order.status
        },
        data: {
          status: nextStatus
        }
      });

      if (updated.count === 0) {
        return { kind: "conflict" as const };
      }

      await tx.orderStatusHistory.create({
        data: {
          orderId,
          status: nextStatus
        }
      });

      // Release rider capacity after successful delivery.
      if (nextStatus === "DELIVERED") {
        await tx.deliveryAssignment.updateMany({
          where: {
            orderId,
            completedAt: null
          },
          data: {
            completedAt: new Date()
          }
        });
      }

      const updatedOrder = await tx.order.findUnique({
        where: { id: orderId }
      });

      return {
        kind: "updated" as const,
        order: updatedOrder
      };
    });

    if (result.kind === "not_found") {
      return res.status(404).json({
        success: false,
        message: "Order not found"
      });
    }

    if (result.kind === "forbidden") {
      return res.status(403).json({
        success: false,
        message: "This status transition is not permitted"
      });
    }

    if (result.kind === "conflict") {
      return res.status(409).json({
        success: false,
        message: "Order status has already changed. Please refresh."
      });
    }

    if (status === "READY") {
      await dispatchQueue.add(
        "dispatch-order",
        { orderId },
        {
          jobId: `dispatch-${orderId}`,
          attempts: 3,
          backoff: {
            type: "exponential",
            delay: 2000
          }
        }
      );
    }

    return res.status(200).json({
      success: true,
      message: "Order status updated",
      order: result.order
    });
  } catch (error) {
    console.error("Update order status error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to update order status"
    });
  }
}


export const getOrder = async (req: Request, res: Response) => {
  try {
    const orderId = String(req.params.id);
    const userId = req.user?.id;
    const role = req.user?.role;

    if (!userId || !role) {
      return res.status(401).json({
        message: "Authentication required"
      });
    }

    const order = await prisma.order.findUnique({
      where: { id: orderId },
      include: {
        customer: {
          select: { userId: true }
        },
        restaurant: {
          select: { userId: true }
        },
        assignment: {
          include: {
            rider: {
              select: {
                id: true,
                userId: true
              }
            }
          }
        }
      }
    });

    if (!order) {
      return res.status(404).json({
        message: "Order not found"
      });
    }

    const isAuthorized =
      role === "ADMIN" ||
      (role === "CUSTOMER" && order.customer.userId === userId) ||
      (role === "RESTAURANT" && order.restaurant.userId === userId) ||
      (role === "RIDER" && order.assignment?.rider.userId === userId);

    if (!isAuthorized) {
      return res.status(403).json({
        message: "You cannot access this order"
      });
    }

    return res.status(200).json({
      id: order.id,
      status: order.status,
      total: Number(order.total),
      rider_id: order.assignment?.rider.id ?? null
    });
  } catch (error) {
    console.error("Get order error:", error);

    return res.status(500).json({
      message: "Internal server error"
    });
  }
};
