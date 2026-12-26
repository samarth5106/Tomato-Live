
import { prisma } from "../config/db";

export async function markInactiveRidersOffline() {
  try {
    const cutoff = new Date(Date.now() - 60 * 1000);

    const result = await prisma.rider.updateMany({
      where: {
        isOnline: true,
        OR: [
          { lastSeenAt: null },
          { lastSeenAt: { lt: cutoff } }
        ]
      },
      data: {
        isOnline: false
      }
    });

    if (result.count > 0) {
      console.log(`${result.count} riders marked offline`);
    }
  } catch (error) {
    console.error("Rider offline job error:", error);
  }
}
