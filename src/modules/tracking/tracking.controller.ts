
import { Request, Response } from "express";
import Redis from "ioredis";
import { prisma } from "../../config/db";

const redis = new Redis(
  process.env.REDIS_URL || "redis://localhost:6379",
  { maxRetriesPerRequest: null }
);

const EARTH_RADIUS_KM = 6371;
const AVERAGE_SPEED_KMH = 25;

const calculateDistance = (
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
) => {
  const toRadians = (value: number) => (value * Math.PI) / 180;

  const dLat = toRadians(lat2 - lat1);
  const dLng = toRadians(lng2 - lng1);

  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRadians(lat1)) *
      Math.cos(toRadians(lat2)) *
      Math.sin(dLng / 2) ** 2;

  return 2 * EARTH_RADIUS_KM * Math.asin(Math.sqrt(a));
};

export const trackOrder = async (req: Request, res: Response) => {
  const orderId = String(req.params.id);
  const userId = req.user?.id;

  if (!userId) {
    return res.status(401).json({ message: "Unauthorized" });
  }

  const order = await prisma.order.findUnique({
    where: { id: orderId },
    include: {
      customer: true,
      assignment: {
        include: {
          rider: true
        }
      }
    }
  });

  if (!order) {
    return res.status(404).json({ message: "Order not found" });
  }

  if (order.customer.userId !== userId && req.user?.role !== "ADMIN") {
    return res.status(403).json({ message: "You cannot track this order" });
  }

  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  res.flushHeaders();

  let closed = false;

  const sendUpdate = async () => {
    if (closed) return;

    try {
      const currentOrder = await prisma.order.findUnique({
        where: { id: orderId },
        include: {
          customer: true,
          assignment: {
            include: {
              rider: true
            }
          }
        }
      });

      if (!currentOrder) {
        res.write(`event: error\ndata: ${JSON.stringify({ message: "Order not found" })}\n\n`);
        return;
      }

      const riderId = currentOrder.assignment?.riderId;
      let riderLocation: { latitude: number; longitude: number } | null = null;
      let etaMinutes: number | null = null;

      if (riderId) {
        const locations = await redis.geopos("riders:locations", riderId);
        const location = locations[0];

        if (location && location[0] !== null && location[1] !== null) {
          riderLocation = {
            longitude: Number(location[0]),
            latitude: Number(location[1])
          };

          if (
            currentOrder.customer.latitude !== null &&
            currentOrder.customer.longitude !== null
          ) {
            const distanceKm = calculateDistance(
              riderLocation.latitude,
              riderLocation.longitude,
              currentOrder.customer.latitude,
              currentOrder.customer.longitude
            );

            etaMinutes = Math.ceil((distanceKm / AVERAGE_SPEED_KMH) * 60);
          }
        }
      }

      const payload = {
        order_id: currentOrder.id,
        status: currentOrder.status,
        rider_id: riderId ?? null,
        rider_location: riderLocation,
        eta_minutes: etaMinutes,
        updated_at: new Date().toISOString()
      };

      res.write(`data: ${JSON.stringify(payload)}\n\n`);

      if (
        currentOrder.status === "DELIVERED" ||
        currentOrder.status === "CANCELLED"
      ) {
        clearInterval(interval);
        res.end();
      }
    } catch (error) {
      console.error("Tracking update failed:", error);
    }
  };

  const interval = setInterval(sendUpdate, 5000);

  req.on("close", () => {
    closed = true;
    clearInterval(interval);
  });

  await sendUpdate();
};
