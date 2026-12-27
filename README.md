# Tomato Live — Real-Time Food Delivery Backend

**A queue-driven backend for intelligent rider dispatch, order management, payment processing, and live delivery tracking.**

[![Live API](https://img.shields.io/badge/Deployment-Railway-purple)](https://tomato-live-production-b2b23702.up.railway.app)
[![API Docs](https://img.shields.io/badge/API-Swagger-green)](https://tomato-live-production-b2b23702.up.railway.app/docs)

## Overview

Tomato Live is a backend system designed to manage high-volume food delivery operations.

The system focuses on assigning the nearest available rider when an order is ready, preventing duplicate assignments, respecting rider delivery capacity, and providing customers with real-time order tracking.

The architecture uses an asynchronous dispatch pipeline so that rider selection and offer processing do not block order-related HTTP requests.

**Challenge scenario:** Handle approximately 50,000 orders per day in a single city.

## Live Deployment

| Resource | URL |
|---|---|
| Production API | https://tomato-live-production-b2b23702.up.railway.app |
| Swagger API Documentation | https://tomato-live-production-b2b23702.up.railway.app/docs |
| Health Check | https://tomato-live-production-b2b23702.up.railway.app/health |

Deployed using Railway with PostgreSQL and Redis.

## Technology Stack

| Component | Technology |
|---|---|
| Runtime | Node.js |
| Language | TypeScript |
| Backend Framework | Express.js |
| Database | PostgreSQL |
| ORM | Prisma |
| Queue Processing | BullMQ |
| Cache and Geospatial Search | Redis |
| Authentication | JWT |
| Password Security | bcrypt |
| Validation | Zod |
| API Documentation | Swagger / OpenAPI |
| Deployment | Railway |

## Architecture

Tomato Live follows a modular monolith architecture with asynchronous background workers.

```text
                  Client Applications
                         |
                         v
                  Express API
                         |
       +-----------------+-----------------+
       |                 |                 |
       v                 v                 v
   Auth Module      Order Module      Rider Module
       |                 |                 |
       +-----------------+-----------------+
                         |
                         v
                    PostgreSQL
                         |
                         v
                    Redis / GEO
                         |
                         v
                   BullMQ Queue
                         |
                         v
                  Dispatch Worker
                         |
                         v
                  Rider Offers
                         |
                         v
                 Offer Expiry Worker
                         |
                         v
                  Dispatch Retry
```

### Major Components

**1. Order Management**
- Order creation and status management.
- Idempotency-key-based duplicate request protection.
- Validated order state transitions.
- Persistent order status history.

**2. Rider Location Tracking**
- Rider location ingestion through API requests.
- Redis GEO-based location storage.
- Rider availability monitoring.
- Automatic offline detection after 60 seconds without a location update.

**3. Asynchronous Dispatch**
- Queue-driven dispatch processing using BullMQ.
- Redis GEO searches for nearby riders.
- Rider eligibility and capacity checks.
- Time-limited rider offers.
- Offer expiration and dispatch retry processing.

**4. Concurrency and Assignment Safety**
- Database transactions and row-level locking.
- Rider capacity validation.
- Prevention of duplicate order assignments.
- Unique database constraints as an additional consistency safeguard.

**5. Live Order Tracking**
- Server-Sent Events (SSE) for order tracking.
- Rider location retrieval.
- Distance calculation using the Haversine formula.
- Estimated arrival time calculation.

**6. Payment Processing**
- HMAC-SHA256 webhook signature verification.
- Timestamp validation.
- Duplicate webhook event protection.
- Payment and order status updates within database transactions.

**7. Customer Support**
- Authenticated order-related support endpoint.
- Responses grounded in actual order database records.
- Order status, rider assignment, and delivery information retrieval.

## Order Lifecycle

```text
PENDING_PAYMENT
       |
       v
    PLACED
       |
       v
   ACCEPTED
       |
       v
     READY
       |
       v
   PICKED_UP
       |
       v
   DELIVERED
```

Orders can also transition to `CANCELLED` where permitted by the state machine.

## API Endpoints

Base URL:

```text
https://tomato-live-production-b2b23702.up.railway.app
```

### Authentication

| Method | Endpoint | Description |
|---|---|---|
| POST | `/api/auth/register` | Register a user |
| POST | `/api/auth/login` | Authenticate and obtain JWT |
| GET | `/api/auth/me` | Retrieve authenticated user |

### Orders

| Method | Endpoint | Description |
|---|---|---|
| POST | `/api/orders` | Create an order |
| GET | `/api/orders/:id` | Retrieve order details |
| POST | `/api/orders/:id/status` | Update order status |
| GET | `/api/orders/:id/track` | Stream live order tracking |

Order creation requires an `Idempotency-Key` header.

### Riders

| Method | Endpoint | Description |
|---|---|---|
| POST | `/api/riders/:id/location` | Update rider location |
| GET | `/api/riders/:id/offers` | Retrieve pending offers |
| POST | `/api/riders/:id/offers/:offerId/accept` | Accept a delivery offer |

### Payments

| Method | Endpoint | Description |
|---|---|---|
| POST | `/api/payments/webhook` | Process signed payment webhooks |

### Evaluation

| Method | Endpoint | Description |
|---|---|---|
| POST | `/api/eval/actors` | Generate test customers, restaurants, and riders |

### Support

| Method | Endpoint | Description |
|---|---|---|
| POST | `/api/support/ask` | Retrieve database-grounded order support information |

For complete request schemas and response examples, visit the [Live Swagger Documentation](https://tomato-live-production-b2b23702.up.railway.app/docs).

## Key Engineering Decisions

### 1. Asynchronous Dispatch

Dispatch processing is handled through BullMQ workers rather than performing rider selection inside the order HTTP request.

This keeps API request handling separate from background processing.

### 2. Geospatial Rider Discovery

Redis GEO is used to locate nearby riders based on geographical coordinates.

The dispatch process filters candidates based on availability, location freshness, and delivery capacity.

### 3. Idempotent Order Creation

An idempotency record stores the customer, request key, request hash, and associated order.

Repeated requests with the same key and payload return the existing order instead of creating another one.

### 4. Concurrency Control

Database transactions, row-level locks, conditional updates, and unique constraints protect critical assignment operations.

### 5. Offer Expiration

Rider offers have a 30-second validity window. Expired offers are processed asynchronously, allowing dispatch to attempt another eligible rider.

## Local Development

### Prerequisites

- Node.js
- npm
- Docker Desktop
- PostgreSQL
- Redis

### Clone the Repository

```bash
git clone YOUR_GITHUB_REPOSITORY_URL
cd TomatoLive
```

### Install Dependencies

```bash
npm install
```

### Configure Environment Variables

Create a `.env` file in the project root.

```env
PORT=4000
NODE_ENV=development

DATABASE_URL=postgresql://postgres:password@localhost:5432/tomato_live

REDIS_URL=redis://localhost:6379

EVAL_ENABLED=true

WEBHOOK_SECRET=your_webhook_secret
```

Also configure the JWT secret using the environment variable expected by the authentication module.

Never commit real credentials or production secrets.

### Start Infrastructure

If using the provided Docker Compose configuration:

```bash
docker compose up -d
```

### Generate Prisma Client

```bash
npx prisma generate
```

Apply your committed Prisma migrations if available:

```bash
npx prisma migrate deploy
```

### Build and Start

```bash
npm run build
npm start
```

The API should be available at:

```text
http://localhost:4000
```

Swagger documentation:

```text
http://localhost:4000/docs
```

## Verification

The following checks have been performed against the live Railway deployment:

| Test | Result |
|---|---|
| Swagger UI availability | Passed |
| Authentication login | HTTP 200 |
| Evaluation actor generation | HTTP 201 |
| Order creation | HTTP 201 |
| Duplicate order request | HTTP 200, replay confirmed |
| Payment webhook | HTTP 200 |
| Duplicate payment webhook | HTTP 200 |
| Rider location update | HTTP 200 |
| Rider offer retrieval | Non-empty offer list received |
| Rider offer acceptance | Not fully verified; an offer expired before acceptance |
| SSE tracking | Implemented; live end-to-end verification pending |

## Current Limitations

- End-to-end rider offer acceptance requires further verification under the 30-second expiry window.
- Live SSE tracking requires additional production verification.
- Customer support currently uses deterministic database-grounded responses; it is not represented as a fully implemented LLM tool-calling agent.

## Future Improvements

- Automated integration tests for concurrent rider acceptance.
- Load testing with hundreds of simultaneous orders and riders.
- Improved dispatch retry limits and backoff policies.
- More accurate ETA calculations using road-network routing.
- LLM-based support with controlled tools and database-grounded responses.
- Monitoring, structured logging, and operational metrics.

## Project Objective

The goal of Tomato Live is to demonstrate practical backend engineering concepts involved in building a reliable, asynchronous, and concurrency-aware delivery platform.

The project emphasizes API design, transactional consistency, distributed background processing, geospatial search, real-time communication, and production deployment.

---

**Built as part of the India AI Open 2026 Software Engineer (Backend) challenge.**