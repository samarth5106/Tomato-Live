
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
      // Another request may have already used this key.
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

    const order = await prisma.order.findUnique({
      where: { id: orderId },
      include: {
        customer: {
          select: { userId: true }
        },
        restaurant: {
          select: { userId: true }
        }
      }
    });

    if (!order) {
      return res.status(404).json({
        success: false,
        message: "Order not found"
      });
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

    if (!allowed) {
      return res.status(403).json({
        success: false,
        message: "This status transition is not permitted"
      });
    }

    const result = await prisma.$transaction(async (tx) => {
      const updated = await tx.order.updateMany({
        where: {
          id: orderId,
          status: order.status
        },
        data: {
          status: status as "ACCEPTED" | "READY" | "CANCELLED"
        }
      });

      if (updated.count === 0) {
        return null;
      }

      await tx.orderStatusHistory.create({
        data: {
          orderId,
          status: status as "ACCEPTED" | "READY" | "CANCELLED"
        }
      });

      return tx.order.findUnique({
        where: { id: orderId }
      });
    });

    if (!result) {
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
      order: result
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

    const order = await prisma.order.findUnique({
      where: { id: orderId },
      include: {
        assignment: {
          include: {
            rider: true
          }
        }
      }
    });

    if (!order) {
      return res.status(404).json({
        message: "Order not found"
      });
    }

    return res.status(200).json({
      id: order.id,
      status: order.status,
      total: Number(order.total),
      rider_id: order.assignment?.riderId ?? null
    });
  } catch (error) {
    console.error("Get order error:", error);
    return res.status(500).json({
      message: "Internal server error"
    });
  }
};

