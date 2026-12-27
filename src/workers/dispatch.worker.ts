
import { Worker } from "bullmq";
import Redis from "ioredis";
import { prisma } from "../config/db";

const connection = new Redis(
  process.env.REDIS_URL || "redis://localhost:6379",
  {
    maxRetriesPerRequest: null
  }
);

export const dispatchWorker = new Worker(
  "dispatch",
  async (job) => {
    const { orderId } = job.data;

    console.log(`Processing dispatch for order: ${orderId}`);

    const order = await prisma.order.findUnique({
      where: { id: orderId }
    });

    if (!order || order.status !== "READY") {
      console.log("Order is not ready for dispatch");
      return;
    }

    console.log(`Order ${orderId} is ready for rider assignment`);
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
