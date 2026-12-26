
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
