import { pgTable, uuid, text, integer, jsonb, timestamp, check, uniqueIndex } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

export const products = pgTable(
  'products',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    name: text('name').notNull(),
    stock: integer('stock').notNull(),
  },
  (table) => ({
    stockNonNegative: check('stock_non_negative', sql`${table.stock} >= 0`),
  })
);

export const reservations = pgTable('reservations', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: text('user_id').notNull(),
  productId: uuid('product_id')
    .notNull()
    .references(() => products.id),
  quantity: integer('quantity').notNull(),
  idempotencyKey: text('idempotency_key').notNull(),
  createdAt: timestamp('created_at').defaultNow(),
}, (table) => ({
  idempotencyKeyUnique: uniqueIndex('reservations_idempotency_key_unique').on(table.idempotencyKey),
}));

// Stores the cached response for each idempotency key so retries
// get back the exact same response without re-running the transaction.
export const idempotencyKeys = pgTable('idempotency_keys', {
  key: text('key').primaryKey(),
  userId: text('user_id').notNull(),
  responseStatus: integer('response_status').notNull(),
  responseBody: jsonb('response_body').notNull(),
  createdAt: timestamp('created_at').defaultNow(),
});
