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
      const offer = await tx.riderOffer.findUnique({
        where: { id: offerId }
      });

      if (!offer || offer.status !== "PENDING") {
        return false;
      }

      if (offer.expiresAt > new Date()) {
        return false;
      }

      await tx.riderOffer.update({
        where: { id: offerId },
        data: {
          status: "EXPIRED",
          respondedAt: new Date()
        }
      });

      return true;
    });

    if (expired) {
      await dispatchQueue.add(
        "dispatch-order",
        { orderId },
        {
          jobId: `retry-${offerId}`,
          attempts: 3,
          backoff: { type: "exponential", delay: 2000 }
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