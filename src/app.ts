
import express from "express";
import cors from "cors";
import helmet from "helmet";
import swaggerUi from "swagger-ui-express";

import authRoutes from "./modules/auth/auth.routes";
import evalRoutes from "./modules/eval/eval.routes";
import riderRoutes from "./modules/riders/rider.routes";
import orderRoutes from "./modules/orders/order.routes";
import paymentRoutes from "./modules/payments/payment.routes";
import supportRoutes from "./modules/support/support.routes";

const app = express();

const openApiSpec = {
  openapi: "3.0.3",
  info: {
    title: "Tomato Live API",
    version: "1.0.0",
    description:
      "Backend API for order management, rider dispatch, live tracking and customer support."
  },
  servers: [
    {
      url: "/",
      description: "Current server"
    }
  ],
  components: {
    securitySchemes: {
      bearerAuth: {
        type: "http",
        scheme: "bearer",
        bearerFormat: "JWT"
      }
    },
    schemas: {
      Order: {
        type: "object",
        properties: {
          id: { type: "string", format: "uuid" },
          status: {
            type: "string",
            enum: [
              "PENDING_PAYMENT",
              "PLACED",
              "ACCEPTED",
              "READY",
              "PICKED_UP",
              "DELIVERED",
              "CANCELLED"
            ]
          },
          total: { type: "number" }
        }
      },
      Location: {
        type: "object",
        required: ["latitude", "longitude"],
        properties: {
          latitude: { type: "number", minimum: -90, maximum: 90 },
          longitude: { type: "number", minimum: -180, maximum: 180 }
        }
      }
    }
  },
  paths: {
    "/health": {
      get: {
        summary: "Health check",
        responses: {
          "200": { description: "Service is healthy" }
        }
      }
    },
    "/api/eval/actors": {
      post: {
        summary: "Generate evaluation actors",
        description: "Creates test customers, restaurants and riders.",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["riders", "restaurants", "customers", "near"],
                properties: {
                  riders: { type: "integer", minimum: 0 },
                  restaurants: { type: "integer", minimum: 0 },
                  customers: { type: "integer", minimum: 0 },
                  near: { $ref: "#/components/schemas/Location" },
                  rider_capacity: { type: "integer", default: 2 }
                }
              }
            }
          }
        },
        responses: {
          "201": { description: "Evaluation actors created" },
          "400": { description: "Invalid request" }
        }
      }
    },
    "/api/orders": {
      post: {
        summary: "Create an order",
        security: [{ bearerAuth: [] }],
        parameters: [
          {
            in: "header",
            name: "Idempotency-Key",
            required: true,
            schema: { type: "string" }
          }
        ],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["restaurantId", "total"],
                properties: {
                  restaurantId: { type: "string", format: "uuid" },
                  total: { type: "number", exclusiveMinimum: 0 }
                }
              }
            }
          }
        },
        responses: {
          "201": { description: "Order created" },
          "200": { description: "Existing order returned for repeated key" },
          "422": { description: "Idempotency key reused with different data" }
        }
      }
    },
    "/api/orders/{id}": {
      get: {
        summary: "Get order details",
        security: [{ bearerAuth: [] }],
        parameters: [
          {
            in: "path",
            name: "id",
            required: true,
            schema: { type: "string", format: "uuid" }
          }
        ],
        responses: {
          "200": {
            description: "Order details",
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/Order" }
              }
            }
          },
          "403": { description: "Access denied" },
          "404": { description: "Order not found" }
        }
      }
    },
    "/api/orders/{id}/status": {
      post: {
        summary: "Update order status",
        security: [{ bearerAuth: [] }],
        parameters: [
          {
            in: "path",
            name: "id",
            required: true,
            schema: { type: "string", format: "uuid" }
          }
        ],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["status"],
                properties: {
                  status: {
                    type: "string",
                    enum: [
                      "ACCEPTED",
                      "READY",
                      "PICKED_UP",
                      "DELIVERED",
                      "CANCELLED"
                    ]
                  }
                }
              }
            }
          }
        },
        responses: {
          "200": { description: "Status updated" },
          "403": { description: "Transition not permitted" },
          "409": { description: "Concurrent status change" }
        }
      }
    },
    "/api/orders/{id}/track": {
      get: {
        summary: "Track an order using Server-Sent Events",
        description: "Streams order status, rider location and estimated arrival time.",
        security: [{ bearerAuth: [] }],
        parameters: [
          {
            in: "path",
            name: "id",
            required: true,
            schema: { type: "string", format: "uuid" }
          }
        ],
        responses: {
          "200": {
            description: "SSE event stream",
            content: {
              "text/event-stream": {
                schema: { type: "string" }
              }
            }
          },
          "403": { description: "Access denied" },
          "404": { description: "Order not found" }
        }
      }
    },
    "/api/riders/{id}/location": {
      post: {
        summary: "Update rider location",
        security: [{ bearerAuth: [] }],
        parameters: [
          {
            in: "path",
            name: "id",
            required: true,
            schema: { type: "string", format: "uuid" }
          }
        ],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/Location" }
            }
          }
        },
        responses: {
          "200": { description: "Location updated" },
          "403": { description: "Rider access denied" }
        }
      }
    },
    "/api/riders/{id}/offers": {
      get: {
        summary: "Get pending rider offers",
        security: [{ bearerAuth: [] }],
        parameters: [
          {
            in: "path",
            name: "id",
            required: true,
            schema: { type: "string", format: "uuid" }
          }
        ],
        responses: {
          "200": {
            description: "Available offers",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    offers: {
                      type: "array",
                      items: {
                        type: "object",
                        properties: {
                          offer_id: { type: "string" },
                          order_id: { type: "string" }
                        }
                      }
                    }
                  }
                }
              }
            }
          }
        }
      }
    },
    "/api/riders/{id}/offers/{offerId}/accept": {
      post: {
        summary: "Accept a rider offer",
        security: [{ bearerAuth: [] }],
        parameters: [
          {
            in: "path",
            name: "id",
            required: true,
            schema: { type: "string", format: "uuid" }
          },
          {
            in: "path",
            name: "offerId",
            required: true,
            schema: { type: "string", format: "uuid" }
          }
        ],
        responses: {
          "200": { description: "Offer accepted" },
          "409": { description: "Offer expired or already assigned" }
        }
      }
    },
    "/api/payments/webhook": {
      post: {
        summary: "Receive signed payment webhook",
        parameters: [
          {
            in: "header",
            name: "X-Signature",
            required: true,
            schema: { type: "string" }
          }
        ],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["id", "type", "data"],
                properties: {
                  id: { type: "string" },
                  type: { type: "string", example: "payment.succeeded" },
                  data: {
                    type: "object",
                    properties: {
                      order_id: { type: "string" },
                      amount: { type: "number" }
                    }
                  }
                }
              }
            }
          }
        },
        responses: {
          "200": { description: "Webhook processed or already processed" },
          "401": { description: "Invalid signature" }
        }
      }
    },
    "/api/support/ask": {
      post: {
        summary: "Ask about an order",
        security: [{ bearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["order_id", "question"],
                properties: {
                  order_id: { type: "string", format: "uuid" },
                  question: { type: "string", minLength: 3, maxLength: 500 }
                }
              }
            }
          }
        },
        responses: {
          "200": { description: "Database-backed support answer" },
          "403": { description: "Access denied" },
          "404": { description: "Order not found" }
        }
      }
    }
  }
};

app.use(helmet());
app.use(cors());

app.use(
  express.json({
    verify: (req, res, buf) => {
      (req as express.Request & { rawBody?: Buffer }).rawBody =
        Buffer.from(buf);
    }
  })
);

app.use("/docs", swaggerUi.serve, swaggerUi.setup(openApiSpec));

app.use("/api/support", supportRoutes);
app.use("/api/eval", evalRoutes);
app.use("/api/auth", authRoutes);
app.use("/api/riders", riderRoutes);
app.use("/api/orders", orderRoutes);
app.use("/api/payments", paymentRoutes);

app.get("/health", (req, res) => {
  res.json({
    success: true,
    service: "Tomato Live API",
    status: "healthy"
  });
});

export default app;
