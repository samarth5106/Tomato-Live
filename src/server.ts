import "dotenv/config";
import app from "./app";
import { prisma } from "./config/db";
import { redis } from "./config/redis";
import { markInactiveRidersOffline } from "./jobs/riderOffline.job";
import { dispatchWorker } from "./modules/dispatch/dispatch.worker";
import { offerExpiryWorker } from "./modules/dispatch/offer-expiry.worker";

offerExpiryWorker.on("ready", () => {
  console.log("Offer expiry worker is ready");
});

dispatchWorker.on("ready", () => {
  console.log("Dispatch worker is ready");
});

const PORT = process.env.PORT || 4000;

async function startServer() {
  try {
    await prisma.$connect();
    console.log("PostgreSQL connected");


    await redis.ping();
    console.log("Redis connected");

    setInterval(markInactiveRidersOffline, 15000);


    app.listen(PORT, () => {
      console.log(`Tomato Live running on port ${PORT}`);
    });
  } catch (error) {
    console.error("Startup failed:", error);
    process.exit(1);
  }
}

startServer();