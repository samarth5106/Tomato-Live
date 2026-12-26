
import { Request, Response } from "express";
import { prisma } from "../../config/db";
import { redis } from "../../config/redis";

export async function updateRiderLocation(req: Request, res: Response) {
  try {
    const riderId = String(req.params.id);
    const userId = req.user?.id;
    const { lat, lng } = req.body ?? {};

    // Validate coordinates
    if (
      typeof lat !== "number" ||
      typeof lng !== "number" ||
      lat < -90 ||
      lat > 90 ||
      lng < -180 ||
      lng > 180
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid latitude or longitude"
      });
    }

    // Verify that this rider belongs to the authenticated user
    const rider = await prisma.rider.findFirst({
      where: {
        id: riderId,
        userId: userId
      }
    });

    if (!rider) {
      return res.status(404).json({
        success: false,
        message: "Rider not found"
      });
    }

    // Store the latest location in Redis GEO
    await redis.geoadd(
      "riders:locations",
      lng,
      lat,
      rider.id
    );

    // Update rider activity in PostgreSQL
    await prisma.rider.update({
      where: { id: rider.id },
      data: {
        isOnline: true,
        lastSeenAt: new Date()
      }
    });

    return res.status(200).json({
      success: true,
      message: "Rider location updated",
      location: {
        lat,
        lng
      }
    });
  } catch (error) {
    console.error("Update rider location error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to update rider location"
    });
  }
}

export const getRiderOffers = async (req: Request, res: Response) => {
  try {
    const riderId = String(req.params.id);

    const rider = await prisma.rider.findUnique({
      where: { id: riderId },
      include: { user: true }
    });

    if (!rider || rider.userId !== req.user!.id) {
      return res.status(403).json({ message: "Access denied" });
    }

    const offers = await prisma.riderOffer.findMany({
      where: {
        riderId,
        status: "PENDING",
        expiresAt: { gt: new Date() }
      },
      orderBy: { createdAt: "asc" },
      select: {
        id: true,
        orderId: true
      }
    });

    return res.status(200).json({
      offers: offers.map((offer) => ({
        offer_id: offer.id,
        order_id: offer.orderId
      }))
    });
  } catch (error) {
    console.error("Get rider offers error:", error);
    return res.status(500).json({ message: "Internal server error" });
  }
};

export const acceptRiderOffer = async (req: Request, res: Response) => {
  try {
    const riderId = String(req.params.id);
    const offerId = String(req.params.offerId);

    const rider = await prisma.rider.findUnique({
      where: { id: riderId }
    });

    if (!rider || rider.userId !== req.user!.id) {
      return res.status(403).json({ message: "Access denied" });
    }

    const result = await prisma.$transaction(async (tx) => {
      const offer = await tx.riderOffer.findUnique({
        where: { id: offerId }
      });

      if (!offer || offer.riderId !== riderId) {
        return { error: "Offer not found", status: 404 };
      }

      await tx.$queryRaw`
        SELECT id FROM "Order"
        WHERE id = ${offer.orderId}
        FOR UPDATE
      `;

      await tx.$queryRaw`
        SELECT id FROM "Rider"
        WHERE id = ${riderId}
        FOR UPDATE
      `;

      const currentOffer = await tx.riderOffer.findUnique({
        where: { id: offerId }
      });

      if (
        !currentOffer ||
        currentOffer.status !== "PENDING" ||
        currentOffer.expiresAt <= new Date()
      ) {
        return { error: "Offer expired or no longer available", status: 409 };
      }

      const order = await tx.order.findUnique({
        where: { id: offer.orderId }
      });

      if (!order || order.status !== "READY") {
        return { error: "Order is no longer available", status: 409 };
      }

      const existingAssignment = await tx.deliveryAssignment.findUnique({
        where: { orderId: offer.orderId }
      });

      if (existingAssignment) {
        return { error: "Order already assigned", status: 409 };
      }

      const currentRider = await tx.rider.findUnique({
        where: { id: riderId },
        include: {
          assignments: { where: { completedAt: null } },
          offers: {
            where: {
              status: "PENDING",
              expiresAt: { gt: new Date() }
            }
          }
        }
      });

      if (!currentRider || !currentRider.isOnline) {
        return { error: "Rider is offline", status: 409 };
      }

      const occupiedCapacity =
        currentRider.assignments.length + currentRider.offers.length;

      if (occupiedCapacity > currentRider.capacity) {
        return { error: "Rider capacity exceeded", status: 409 };
      }

      const assignment = await tx.deliveryAssignment.create({
        data: {
          orderId: offer.orderId,
          riderId
        }
      });

      await tx.riderOffer.update({
        where: { id: offerId },
        data: {
          status: "ACCEPTED",
          respondedAt: new Date()
        }
      });

      await tx.riderOffer.updateMany({
        where: {
          orderId: offer.orderId,
          id: { not: offerId },
          status: "PENDING"
        },
        data: {
          status: "EXPIRED",
          respondedAt: new Date()
        }
      });

      return { assignment };
    });

    if ("error" in result) {
      return res.status(result.status ?? 409).json({
        message: result.error
      });
    }

    return res.status(200).json({
      message: "Offer accepted successfully",
      assignment: result.assignment
    });
  } catch (error) {
    console.error("Accept rider offer error:", error);
    return res.status(500).json({ message: "Internal server error" });
  }
};
