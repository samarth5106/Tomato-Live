
import { Request, Response } from "express";
import { z } from "zod";
import { prisma } from "../../config/db";

const supportSchema = z.object({
  order_id: z.string().uuid(),
  question: z.string().min(3).max(500)
});

export async function askSupport(req: Request, res: Response) {
  try {
    const userId = req.user?.id;
    const role = req.user?.role;

    if (!userId || !role) {
      return res.status(401).json({
        success: false,
        message: "Authentication required"
      });
    }

    const validation = supportSchema.safeParse(req.body);

    if (!validation.success) {
      return res.status(400).json({
        success: false,
        message: "Invalid support request",
        errors: validation.error.flatten()
      });
    }

    const { order_id, question } = validation.data;

    const order = await prisma.order.findUnique({
      where: { id: order_id },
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
                userId: true,
                isOnline: true,
                lastSeenAt: true
              }
            }
          }
        },
        statusHistory: {
          orderBy: { createdAt: "asc" }
        }
      }
    });

    if (!order) {
      return res.status(404).json({
        success: false,
        message: "Order not found"
      });
    }

    const authorized =
      role === "ADMIN" ||
      (role === "CUSTOMER" && order.customer.userId === userId) ||
      (role === "RESTAURANT" && order.restaurant.userId === userId) ||
      (role === "RIDER" && order.assignment?.rider.userId === userId);

    if (!authorized) {
      return res.status(403).json({
        success: false,
        message: "You cannot access this order"
      });
    }

    const currentStatus = order.status;
    const rider = order.assignment?.rider;

    let delayCategory = "NONE";
    let answer = "";

    if (currentStatus === "PENDING_PAYMENT") {
      delayCategory = "PAYMENT_PENDING";
      answer = "Your payment has not been confirmed yet. The order will proceed after successful payment confirmation.";
    } else if (currentStatus === "PLACED") {
      delayCategory = "RESTAURANT_CONFIRMATION";
      answer = "Your order has been placed and is waiting for restaurant confirmation.";
    } else if (currentStatus === "ACCEPTED") {
      delayCategory = "PREPARATION";
      answer = "The restaurant has accepted your order. It is being prepared.";
    } else if (currentStatus === "READY" && !rider) {
      delayCategory = "RIDER_ASSIGNMENT";
      answer = "Your food is ready. We are looking for an available nearby rider.";
    } else if (
      currentStatus === "READY" &&
      rider &&
      (!rider.isOnline ||
        !rider.lastSeenAt ||
        Date.now() - rider.lastSeenAt.getTime() > 60000)
    ) {
      delayCategory = "RIDER_OFFLINE";
      answer = "A rider was assigned, but their latest location update is stale. The delivery team may need to reassign the order.";
    } else if (currentStatus === "READY" && rider) {
      delayCategory = "AWAITING_PICKUP";
      answer = "A rider has been assigned and is expected to pick up your order.";
    } else if (currentStatus === "PICKED_UP") {
      delayCategory = "IN_TRANSIT";
      answer = "Your rider has picked up the order. It is currently in transit.";
    } else if (currentStatus === "DELIVERED") {
      answer = "Your order has been marked as delivered.";
    } else if (currentStatus === "CANCELLED") {
      answer = "Your order has been cancelled.";
    }

    return res.status(200).json({
      success: true,
      order_id: order.id,
      answer,
      data: {
        status: currentStatus,
        total: Number(order.total),
        rider_assigned: Boolean(rider),
        rider_online: rider?.isOnline ?? null,
        last_status_update:
          order.statusHistory.length > 0
            ? order.statusHistory[order.statusHistory.length - 1].createdAt
            : null
      },
      delay_category: delayCategory,
      source: "live_order_database"
    });
  } catch (error) {
    console.error("Support API error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to process support request"
    });
  }
}
