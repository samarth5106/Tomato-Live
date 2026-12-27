
import { Worker } from "bullmq";
import Redis from "ioredis";
import { prisma } from "../../config/db";
import { dispatchQueue } from "../../queues/dispatch.queue";

const connection = new Redis(
  process.env.REDIS_URL || "redis://localhost:6379",
  { maxRetriesPerRequest: null }
);

export const offerExpiryWorker = new Worker(
  "offer-expiry",
  async (job) => {
    const { offerId, orderId } = job.data;

    const expired = await prisma.$transaction(async (tx) => {
      const updated = await tx.riderOffer.updateMany({
        where: {
          id: offerId,
          status: "PENDING",
          expiresAt: { lte: new Date() }
        },
        data: {
          status: "EXPIRED",
          respondedAt: new Date()
        }
      });

      return updated.count === 1;
    });

    if (expired) {
      await dispatchQueue.add(
        "dispatch-order",
        { orderId },
        {
          jobId: `retry-${offerId}`,
          attempts: 3,
          backoff: {
            type: "exponential",
            delay: 2000
          }
        }
      );

      console.log(`Offer ${offerId} expired. Retrying dispatch.`);
    }
  },
  { connection }
);

offerExpiryWorker.on("failed", (job, error) => {
  console.error(`Offer expiry job failed: ${job?.id}`, error);
});
