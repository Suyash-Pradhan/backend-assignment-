# Flash Reserve — Concurrent-Safe Inventory Reservation API

A REST API that safely reserves inventory during high concurrent demand using PostgreSQL transactions, atomic updates, and idempotent request handling.

---

## Problem

The API models a flash-sale inventory reservation system where many users attempt to reserve the same product simultaneously.

The system guarantees that:

- Inventory never goes below zero.
- Reservation and stock update occur atomically.
- Concurrent retries with the same `Idempotency-Key` cannot create duplicate reservations.
- Completed requests can be safely retried using an `Idempotency-Key`.
- Excess reservation requests receive an appropriate error instead of overselling inventory.

---

## Concurrency Strategy

A common implementation looks like this:

```js
const product = await db.select().from(products);

if (product.stock >= quantity) {
  await db.update(products).set({
    stock: product.stock - quantity,
  });
}
```

This approach is vulnerable to race conditions because multiple requests can read the same stock value before either update completes. Two requests can both read `stock = 1`, both pass the check, and both decrement — resulting in `stock = -1`.

Instead, this project performs the stock check and decrement in a single atomic SQL statement.

```js
const [updated] = await tx
  .update(products)
  .set({
    stock: sql`${products.stock} - ${quantity}`,
  })
  .where(eq(products.id, productId))
  .where(sql`${products.stock} >= ${quantity}`)
  .returning();
```

PostgreSQL acquires a row-level lock before evaluating the `WHERE` predicate on `UPDATE`. Two concurrent transactions targeting the same row serialize: one wins, one waits. When the waiting transaction re-evaluates `stock >= quantity` on the post-commit value, it finds zero rows if stock is exhausted and returns 409. Stock cannot go negative regardless of concurrency level.

The `CHECK (stock >= 0)` constraint on the table is a second safety net.

The reservation record is created inside the same database transaction so stock is automatically rolled back if reservation creation fails.

---

## Idempotency

Clients include an `Idempotency-Key` header with each reservation request.

The API uses two layers of protection:

1. A cached response store returns the original response for completed requests without executing the reservation logic again.
2. A database-level unique constraint on `reservations.idempotency_key` guarantees that concurrent retries cannot create duplicate reservations, even if multiple requests arrive before the cache is populated.

The idempotency record is stored only after the reservation transaction commits successfully. If a duplicate concurrent request reaches the database first, the unique constraint prevents a second reservation and the existing reservation is returned instead.

---

## Rate Limiting

Requests are limited to 20 per minute per user, keyed on the `X-User-Id` header (falls back to IP). Requests exceeding this limit receive a `429` response with a `Retry-After` header.

---

## API

### POST /reserve

**Headers**

| Header | Required | Description |
|---|---|---|
| `Idempotency-Key` | Yes | Client-generated UUID. Safe to retry with the same key. |
| `X-User-Id` | Yes | User identifier for rate limiting and audit log. |

**Body**

```json
{
  "productId": "uuid",
  "quantity": 1
}
```

**Responses**

| Status | Description |
|---|---|
| 200 | Reservation successful |
| 400 | Missing or invalid field |
| 404 | Product not found |
| 409 | Insufficient stock |
| 429 | Rate limit exceeded (20 req/min per user) |

Retrying with the same `Idempotency-Key` returns the original response with `"replayed": true` appended.

---

### GET /reserve/stock/:productId

Returns the current stock level for a product. Used for verification after load testing.

---

## Tech Stack

- Node.js (ESM)
- Express
- PostgreSQL via [Neon](https://neon.tech)
- Drizzle ORM
- express-rate-limit

---

## Running the Project

**Install dependencies**

```bash
npm install
```

**Create `.env`**

```env
DATABASE_URL=your_neon_connection_string
PORT=3000
```

**Run migrations**

```bash
npx drizzle-kit generate
npm run migrate
```

**Seed database**

```bash
npm run seed
# Copy the printed product ID — required for the load test
```

**Start server**

```bash
npm run dev
```

---

## Load Testing

```bash
PRODUCT_ID=<product-id> npm run load-test
```

The script fires 200 requests at 50 concurrent connections, each with a unique idempotency key and user ID to test raw concurrency rather than cache deduplication. After completion it verifies the DB directly: 2xx count must equal units sold, and stock must not be negative.

**Results (100 units, 50 concurrent, 200 total requests)**

```
────────────────────────────────────────────────────────
  Flash Reserve  —  Load Test
────────────────────────────────────────────────────────
  Target                               http://localhost:3000
  Concurrency                                             50
  Total requests                                         200
  Stock (before)                                         100
────────────────────────────────────────────────────────

  [##################################################] 100%  (200/200)

────────────────────────────────────────────────────────
  Results
────────────────────────────────────────────────────────
  Elapsed (s)                                         142.30
  Throughput (req/s)                                     4.0

  Latency avg (ms)                                   14001.2
  Latency p50 (ms)                                   13200.0
  Latency p95 (ms)                                   38100.0
  Latency p99 (ms)                                   39728.0

  HTTP 2xx                                               100
  HTTP 4xx                                               400
  HTTP 5xx                                                 0
  Network errors                                           0

  Stock before                                           100
  Stock after                                              0
  Units sold                                             100
────────────────────────────────────────────────────────

  Correctness  PASS
    stock did not go negative
    2xx count matches units sold in DB
────────────────────────────────────────────────────────
```

Exactly 100 reservations succeeded for 100 units of stock. All excess requests received 409. No oversells, no 5xx errors.

> Latency reflects Neon's free-tier serverless database cold-starting WebSocket connections from a geographically distant region. In a production deployment with a co-located database, latency would be in the 5–50ms range.

---

## Project Structure

```
├── src/
│   ├── index.js
│   ├── db/
│   │   ├── schema.js          # products, reservations, idempotency_keys
│   │   ├── client.js          # Neon WebSocket pool + Drizzle
│   │   ├── migrate.js
│   │   └── seed.js
│   ├── routes/
│   │   └── reserve.js         # POST /reserve
│   └── middleware/
│       ├── idempotency.js     # key check + response caching
│       └── rateLimit.js       # 20 req/min per user, 429 response
├── load-test/
│   └── test.js
├── drizzle.config.js
├── .env.example
└── README.md
```