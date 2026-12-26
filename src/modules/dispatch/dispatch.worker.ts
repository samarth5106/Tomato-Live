
import { Worker } from "bullmq";
import Redis from "ioredis";
import { prisma } from "../../config/db";
import { Queue } from "bullmq";

const connection = new Redis(
  process.env.REDIS_URL || "redis://localhost:6379",
  {
    maxRetriesPerRequest: null
  }
);

const offerExpiryQueue = new Queue("offer-expiry", { connection });

export const dispatchWorker = new Worker(
  "dispatch",
  async (job) => {
    const { orderId } = job.data;

    const order = await prisma.order.findUnique({
      where: { id: orderId },
      include: {
        restaurant: true
      }
    });

    if (!order || order.status !== "READY") {
      return;
    }

    if (
      order.restaurant.latitude === null ||
      order.restaurant.longitude === null
    ) {
      throw new Error("Restaurant coordinates are missing");
    }

    const nearbyRiderIds = (await connection.geosearch(
  "riders:locations",
  "FROMLONLAT",
  order.restaurant.longitude,
  order.restaurant.latitude,
  "BYRADIUS",
  5,
  "km",
  "ASC",
  "COUNT",
  20
)) as string[];

    if (nearbyRiderIds.length === 0) {
      console.log(`No nearby riders for order ${orderId}`);
      return;
    }

    const riders = await prisma.rider.findMany({
      where: {
        id: { in: nearbyRiderIds },
        isOnline: true,
        lastSeenAt: {
          gte: new Date(Date.now() - 60 * 1000)
        }
      },
      include: {
        assignments: {
          where: {
            completedAt: null
          }
        },
        offers: {
          where: {
            status: "PENDING",
            expiresAt: { gt: new Date() }
          }
        }
      }
    });

    riders.sort((a, b) => {
      const distanceA = nearbyRiderIds.indexOf(a.id);
      const distanceB = nearbyRiderIds.indexOf(b.id);
      return distanceA - distanceB;
    });

    
for (const rider of riders) {
  const offer = await prisma.$transaction(async (tx) => {
    // Lock the order so only one worker dispatches it at a time.
    await tx.$queryRaw`
      SELECT id FROM "Order"
      WHERE id = ${orderId}
      FOR UPDATE
    `;

    const currentOrder = await tx.order.findUnique({
      where: { id: orderId }
    });

    if (!currentOrder || currentOrder.status !== "READY") {
      return null;
    }

    const assignment = await tx.deliveryAssignment.findUnique({
      where: { orderId }
    });

    if (assignment) {
      return null;
    }

    const pendingOffer = await tx.riderOffer.findFirst({
      where: {
        orderId,
        status: "PENDING",
        expiresAt: { gt: new Date() }
      }
    });

    if (pendingOffer) {
      return null;
    }

    // Lock this rider to serialize capacity reservations.
    await tx.$queryRaw`
      SELECT id FROM "Rider"
      WHERE id = ${rider.id}
      FOR UPDATE
    `;

    const currentRider = await tx.rider.findUnique({
      where: { id: rider.id },
      include: {
        assignments: {
          where: { completedAt: null }
        },
        offers: {
          where: {
            status: "PENDING",
            expiresAt: { gt: new Date() }
          }
        }
      }
    });

    if (
      !currentRider ||
      !currentRider.isOnline ||
      !currentRider.lastSeenAt ||
      currentRider.lastSeenAt.getTime() < Date.now() - 60000
    ) {
      return null;
    }

    // Do not offer the same order to this rider twice.
    const previousOffer = await tx.riderOffer.findUnique({
      where: {
        orderId_riderId: {
          orderId,
          riderId: rider.id
        }
      }
    });

    if (previousOffer) {
      return null;
    }

    const occupiedCapacity =
      currentRider.assignments.length +
      currentRider.offers.length;

    if (occupiedCapacity >= currentRider.capacity) {
      return null;
    }

    return tx.riderOffer.create({
      data: {
        orderId,
        riderId: rider.id,
        expiresAt: new Date(Date.now() + 30000)
      }
    });
  });

  if (offer) {
  await offerExpiryQueue.add(
    "expire-offer",
    {
      offerId: offer.id,
      orderId
    },
    {
      delay: 30000,
      jobId: `expire-${offer.id}`
    }
  );

  console.log(`Offer ${offer.id} sent to rider ${rider.id}`);
  return;
}
}

    console.log(`No eligible riders available for order ${orderId}`);
  },
  {
    connection,
    concurrency: 10
  }
);

dispatchWorker.on("completed", (job) => {
  console.log(`Dispatch job completed: ${job.id}`);
});

dispatchWorker.on("failed", (job, error) => {
  console.error(`Dispatch job failed: ${job?.id}`, error);
});
