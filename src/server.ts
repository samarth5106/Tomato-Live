import "dotenv/config";
import app from "./app";
import { prisma } from "./config/db";
import { redis } from "./config/redis";

const PORT = process.env.PORT || 4000;

async function startServer() {
  try {
    await prisma.$connect();
    console.log("PostgreSQL connected");

    await redis.ping();
    console.log("Redis connected");

    app.listen(PORT, () => {
      console.log(`Tomato Live running on port ${PORT}`);
    });
  } catch (error) {
    console.error("Startup failed:", error);
    process.exit(1);
  }
}

startServer();