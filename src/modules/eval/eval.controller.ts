
import { Request, Response } from "express";
import { Role } from "@prisma/client";
import bcrypt from "bcrypt";
import crypto from "crypto";
import { prisma } from "../../config/db";
import { redis } from "../../config/redis";
import { generateToken } from "../auth/auth.controller";

export async function createActors(req: Request, res: Response) {
  try {
    if (process.env.EVAL_ENABLED !== "true") {
      return res.status(404).json({
        success: false,
        message: "Not found"
      });
    }

    const { riders, restaurants, customers, near, rider_capacity } = req.body;

    if (
      !Number.isInteger(riders) || riders < 0 ||
      !Number.isInteger(restaurants) || restaurants < 0 ||
      !Number.isInteger(customers) || customers < 0 ||
      !near ||
      typeof near.lat !== "number" ||
      typeof near.lng !== "number" ||
      !Number.isInteger(rider_capacity) ||
      rider_capacity < 1
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid actor configuration"
      });
    }

    if (riders + restaurants + customers > 100) {
      return res.status(400).json({
        success: false,
        message: "Maximum 100 actors allowed per request"
      });
    }

    const passwordHash = await bcrypt.hash(
      "evaluation-password",
      10
    );

    const result = await prisma.$transaction(async (tx) => {
      const createdRiders = [];
      const createdRestaurants = [];
      const createdCustomers = [];

      for (let i = 0; i < riders; i++) {
        const user = await tx.user.create({
          data: {
            email: `eval-rider-${crypto.randomUUID()}@tomato.test`,
            passwordHash,
            role: Role.RIDER,
            rider: {
              create: {
                capacity: rider_capacity,
                isOnline: true,
                lastSeenAt: new Date()
              }
            }
          },
          include: { rider: true }
        });

        createdRiders.push({
          id: user.rider!.id,
          userId: user.id,
          token: generateToken(user.id, user.role),
          capacity: user.rider!.capacity
        });
      }

      for (let i = 0; i < restaurants; i++) {
        const user = await tx.user.create({
          data: {
            email: `eval-restaurant-${crypto.randomUUID()}@tomato.test`,
            passwordHash,
            role: Role.RESTAURANT,
            restaurant: { create: {} }
          },
          include: { restaurant: true }
        });

        createdRestaurants.push({
          id: user.restaurant!.id,
          token: generateToken(user.id, user.role)
        });
      }

      for (let i = 0; i < customers; i++) {
        const user = await tx.user.create({
          data: {
            email: `eval-customer-${crypto.randomUUID()}@tomato.test`,
            passwordHash,
            role: Role.CUSTOMER,
            customer: { create: {} }
          },
          include: { customer: true }
        });

        createdCustomers.push({
          id: user.customer!.id,
          token: generateToken(user.id, user.role)
        });
      }

      return {
        createdRiders,
        createdRestaurants,
        createdCustomers
      };
    });

    const geoKey = "riders:locations";

    for (let i = 0; i < result.createdRiders.length; i++) {
      const rider = result.createdRiders[i];

      await redis.geoadd(
        geoKey,
        near.lng + (Math.random() - 0.5) * 0.01,
        near.lat + (Math.random() - 0.5) * 0.01,
        rider.id
      );
    }

    return res.status(201).json({
      riders: result.createdRiders.map(({ id, token, capacity }) => ({
        id,
        token,
        capacity
      })),
      restaurants: result.createdRestaurants,
      customers: result.createdCustomers
    });
  } catch (error) {
    console.error("Create evaluation actors error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to create evaluation actors"
    });
  }
}
