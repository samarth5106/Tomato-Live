# Tomato Live — System Architecture

## 1. Overview

Tomato Live is a backend system for food delivery operations. It manages order creation, restaurant updates, rider discovery, delivery assignment, payment verification, and real-time order tracking.

The architecture is designed around:
- Reliable order processing
- Idempotent API operations
- Location-based rider discovery
- Concurrent-safe delivery assignment
- Asynchronous background processing
- Real-time delivery updates

## 2. Technology Stack

| Component | Technology |
|---|---|
| Runtime | Node.js |
| Language | TypeScript |
| Backend | Express.js |
| Database | PostgreSQL |
| ORM | Prisma |
| Cache and geospatial search | Redis |
| Background jobs | BullMQ |
| Authentication | JWT |
| Password hashing | bcrypt |
| Validation | Zod |
| API documentation | Swagger / OpenAPI |
| Real-time communication | Server-Sent Events (SSE) |

## 3. High-Level Architecture

```mermaid
flowchart TD
    Client[Customer / Restaurant / Rider]
    API[Express API]
    Auth[Authentication and Validation]
    Services[Application Controllers]
    DB[(PostgreSQL)]
    Redis[(Redis GEO)]
    Queue[BullMQ Queues]
    Worker[Dispatch Worker]
    Expiry[Offer Expiry Worker]
    Tracking[SSE Tracking]

    Client --> API
    API --> Auth
    Auth --> Services
    Services --> DB
    Services --> Redis
    Services --> Queue
    Queue --> Worker
    Worker --> Redis
    Worker --> DB
    Queue --> Expiry
    Expiry --> DB
    Expiry --> Queue
    Client --> Tracking
    Tracking --> DB
    Tracking --> Redis
```

## 4. Core Modules

### 4.1 Authentication and Authorization

The authentication module provides:
- User registration and login
- Password hashing using bcrypt
- JWT-based authentication
- Role-based access control
- Protected API routes

Supported roles include:
- CUSTOMER
- RESTAURANT
- RIDER
- ADMIN

Authorization checks ensure that users can only perform operations permitted by their roles and ownership.

### 4.2 Order Management

The order module handles order creation, retrieval, status updates, and lifecycle management.

Order creation supports idempotency through the `Idempotency-Key` header.

The system stores the request key and request hash to handle retries safely:
- Same key and same payload: returns the previous result.
- Same key with a different payload: rejects the request.
- New key: processes a new order.

This prevents duplicate orders caused by client retries.

### 4.3 Order State Machine

Order transitions are controlled through validated status updates.

```mermaid
stateDiagram-v2
    [*] --> PENDING_PAYMENT
    PENDING_PAYMENT --> PLACED: Payment successful
    PLACED --> ACCEPTED: Restaurant accepts
    ACCEPTED --> READY: Food prepared
    READY --> PICKED_UP: Rider picks up
    PICKED_UP --> DELIVERED: Delivery completed
    PENDING_PAYMENT --> CANCELLED
    PLACED --> CANCELLED
```

The state machine prevents invalid transitions and enforces role-based permissions.

### 4.4 Rider Location Management

Rider location updates are received through the rider location API.

Redis GEO is used to store and query rider coordinates.

The system:
- Updates rider coordinates.
- Tracks rider availability.
- Records the last-seen timestamp.
- Uses location freshness to filter eligible riders.
- Marks inactive riders offline through a background worker.

Riders without recent location updates are excluded from dispatch.

### 4.5 Dispatch Engine

The dispatch engine identifies nearby available riders when an order becomes READY.

Dispatch workflow:

1. A READY order enters the dispatch process.
2. Redis GEO searches for nearby riders within the configured radius.
3. Candidate riders are filtered using availability, location freshness, and capacity.
4. Eligible riders receive delivery offers.
5. Offers are stored in PostgreSQL with an expiry time.
6. Expired offers trigger another dispatch attempt.

The system uses BullMQ to process dispatch operations asynchronously.

### 4.6 Concurrency and Assignment Safety

Multiple riders may attempt to accept offers for the same order.

To prevent conflicting assignments, the acceptance workflow uses database transactions and row-level locking.

The system verifies:
- The offer is still pending.
- The offer has not expired.
- The order is still READY.
- The rider is online and eligible.
- The rider has available capacity.
- The order does not already have an active assignment.

A unique constraint on the delivery assignment's order ID provides an additional database-level safeguard against duplicate assignments.

### 4.7 Offer Expiration

Delivery offers have a configured 30-second validity period.

BullMQ delayed jobs handle offer expiration.

When an offer expires:
- Its status is updated.
- The order becomes eligible for another dispatch attempt if it remains unassigned and READY.

This avoids depending on clients to detect and report expired offers.

### 4.8 Payment Webhook

The payment webhook processes payment events from an external payment provider.

Security and reliability measures include:
- HMAC-SHA256 signature verification.
- Timestamp validation to reduce replay attacks.
- Payment amount validation.
- Webhook event idempotency.
- Database transactions for payment and order updates.

A successfully verified payment updates the corresponding order's payment state.

### 4.9 Real-Time Order Tracking

The tracking module uses Server-Sent Events (SSE) to provide live order updates.

The tracking endpoint:
- Verifies access to the requested order.
- Retrieves current order and assignment information.
- Reads rider location from Redis GEO.
- Sends periodic updates to the connected customer.
- Calculates an estimated delivery time using rider location and configured travel-speed assumptions.

SSE provides a server-to-client communication channel without requiring continuous polling by the frontend.

### 4.10 Customer Support

The support module provides order-related assistance using actual application data.

It retrieves relevant information such as:
- Order status
- Payment details
- Restaurant information
- Rider assignment
- Rider availability
- Order status history

Responses are grounded in the application's stored data and access permissions.

## 5. Database Design

PostgreSQL is the persistent storage layer.

The primary entities include:

| Entity | Responsibility |
|---|---|
| User | Authentication and roles |
| Customer | Customer profile |
| Restaurant | Restaurant information |
| Rider | Rider profile, availability, and capacity |
| Order | Order details and lifecycle |
| Payment | Payment records |
| OrderStatusHistory | Order transition history |
| IdempotencyRecord | Duplicate request prevention |
| WebhookEvent | Duplicate webhook prevention |
| RiderOffer | Rider delivery offers |
| DeliveryAssignment | Confirmed rider-order assignment |

Prisma manages database access and schema definitions.

## 6. Background Processing

BullMQ and Redis support asynchronous operations.

Background processing is used for:
- Rider dispatch
- Offer expiration
- Dispatch retries
- Rider inactivity checks

This keeps time-consuming operations outside the main request-response path.

## 7. API Documentation

Swagger UI provides interactive API documentation.

**Live API:**  
https://tomato-live-production-b2b23702.up.railway.app

**Swagger Documentation:**  
https://tomato-live-production-b2b23702.up.railway.app/docs

## 8. Deployment Architecture

The backend is deployed on Railway.

The deployed environment uses:
- Railway application service for the Express API
- Railway PostgreSQL for persistent storage
- Railway Redis for geospatial operations and job queues
- Environment variables for application configuration and secrets

Sensitive configuration values are kept outside the source repository.

## 9. Engineering Considerations

The architecture focuses on the following engineering concerns:

1. **Reliability:** Idempotency protects order creation and webhook processing.
2. **Consistency:** Database transactions and constraints protect critical operations.
3. **Scalability:** Redis and BullMQ support location discovery and asynchronous workloads.
4. **Concurrency:** Row-level locking protects rider assignment workflows.
5. **Security:** JWT authentication, role-based authorization, and signed webhook verification protect critical APIs.
6. **Responsiveness:** Asynchronous dispatch and SSE tracking support timely delivery updates.

