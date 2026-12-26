
import { Request, Response } from "express";
import { createHmac, timingSafeEqual } from "crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "../../config/db";

export async function handlePaymentWebhook(req: Request, res: Response) {
  try {
    const rawBody = (req as Request & { rawBody?: Buffer }).rawBody;
    const signatureHeader = req.headers["x-signature"];
    const secret = process.env.WEBHOOK_SECRET;

    if (!rawBody || typeof signatureHeader !== "string" || !secret) {
      return res.status(400).json({
        success: false,
        message: "Missing webhook body or signature configuration"
      });
    }

    const parts = Object.fromEntries(
      signatureHeader.split(",").map((part) => {
        const [key, value] = part.trim().split("=");
        return [key, value];
      })
    );

    const timestamp = parts.t;
    const receivedSignature = parts.v1;

    if (!timestamp || !receivedSignature || !/^\d+$/.test(timestamp)) {
      return res.status(400).json({
        success: false,
        message: "Invalid signature format"
      });
    }

    const age = Math.abs(Date.now() / 1000 - Number(timestamp));

    if (age > 300) {
      return res.status(401).json({
        success: false,
        message: "Webhook timestamp expired"
      });
    }

    const expectedSignature = createHmac("sha256", secret)
      .update(`${timestamp}.${rawBody.toString("utf8")}`)
      .digest("hex");

    const expectedBuffer = Buffer.from(expectedSignature, "hex");
    const receivedBuffer = Buffer.from(receivedSignature, "hex");

    if (
      expectedBuffer.length !== receivedBuffer.length ||
      !timingSafeEqual(expectedBuffer, receivedBuffer)
    ) {
      return res.status(401).json({
        success: false,
        message: "Invalid webhook signature"
      });
    }

    const body = JSON.parse(rawBody.toString("utf8"));

    if (
      typeof body.id !== "string" ||
      body.type !== "payment.succeeded" ||
      typeof body.data?.order_id !== "string" ||
      typeof body.data?.amount !== "number" ||
      !Number.isFinite(body.data.amount) ||
      body.data.amount <= 0
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid payment event data"
      });
    }

    await prisma.$transaction(async (tx) => {
      await tx.webhookEvent.create({
        data: {
          providerEventId: body.id,
          type: body.type
        }
      });

      const order = await tx.order.findUnique({
        where: { id: body.data.order_id }
      });

      if (!order) {
        throw new Error("ORDER_NOT_FOUND");
      }

      if (order.status !== "PENDING_PAYMENT") {
        throw new Error("ORDER_NOT_PENDING_PAYMENT");
      }

      if (Number(order.total) !== body.data.amount) {
        throw new Error("PAYMENT_AMOUNT_MISMATCH");
      }

      await tx.payment.create({
        data: {
          orderId: order.id,
          amount: new Prisma.Decimal(body.data.amount),
          status: "SUCCEEDED"
        }
      });

      const updated = await tx.order.updateMany({
        where: {
          id: order.id,
          status: "PENDING_PAYMENT"
        },
        data: {
          status: "PLACED"
        }
      });

      if (updated.count !== 1) {
        throw new Error("ORDER_STATUS_CONFLICT");
      }

      await tx.orderStatusHistory.create({
        data: {
          orderId: order.id,
          status: "PLACED"
        }
      });
    });

    return res.status(200).json({
      success: true,
      message: "Payment processed successfully"
    });

  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      return res.status(200).json({
        success: true,
        message: "Webhook already processed"
      });
    }

    if (error instanceof Error) {
      if (error.message === "ORDER_NOT_FOUND") {
        return res.status(404).json({
          success: false,
          message: "Order not found"
        });
      }

      if (
        error.message === "ORDER_NOT_PENDING_PAYMENT" ||
        error.message === "ORDER_STATUS_CONFLICT"
      ) {
        return res.status(409).json({
          success: false,
          message: "Order is not awaiting payment"
        });
      }

      if (error.message === "PAYMENT_AMOUNT_MISMATCH") {
        return res.status(400).json({
          success: false,
          message: "Payment amount does not match order total"
        });
      }
    }

    console.error("Payment webhook error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to process payment webhook"
    });
  }
}
