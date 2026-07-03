import { Router } from 'express';
import { db } from '../db/client.js';
import { products, reservations } from '../db/schema.js';
import { eq, sql } from 'drizzle-orm';
import { idempotencyMiddleware } from '../middleware/idempotency.js';
import { reservationRateLimit } from '../middleware/rateLimit.js';

const router = Router();

router.post(
  '/',
  reservationRateLimit,
  idempotencyMiddleware,
  async (req, res, next) => {
    const { productId, quantity = 1 } = req.body;

    if (!productId) {
      return res.status(400).json({ error: 'productId is required' });
    }

    if (!Number.isInteger(quantity) || quantity < 1) {
      return res.status(400).json({ error: 'quantity must be a positive integer' });
    }

    try {
      const result = await db.transaction(async (tx) => {
        // decrement 
        
        const [updated] = await tx
          .update(products)
          .set({ stock: sql`${products.stock} - ${quantity}` })
          .where(eq(products.id, productId))
         
          .where(sql`${products.stock} >= ${quantity}`)
          .returning({
            id: products.id,
            name: products.name,
            remainingStock: products.stock,
          });

        if (!updated) {
         
          const [product] = await tx
            .select({ stock: products.stock })
            .from(products)
            .where(eq(products.id, productId));

          if (!product) {
            return { status: 404, body: { error: 'Product not found' } };
          }

          return {
            status: 409,
            body: {
              error: 'Insufficient stock',
              code: 'OUT_OF_STOCK',
              availableStock: product.stock,
            },
          };
        }

       
        const [reservation] = await tx
          .insert(reservations)
          .values({
            userId: req.userId,
            productId,
            quantity,
            idempotencyKey: req.idempotencyKey,
          })
          .returning({ id: reservations.id });

        return {
          status: 200,
          body: {
            message: 'Reservation successful',
            reservationId: reservation.id,
            product: updated.name,
            quantity,
            remainingStock: updated.remainingStock,
          },
        };
      });

      // Persist idempotency key AFTER successful commit
      // (only for non-error outcomes worth caching)
      if (result.status === 200 || result.status === 409) {
        await res.saveIdempotencyResult(result.status, result.body);
      }

      return res.status(result.status).json(result.body);
    } catch (err) {
      if (err?.code === '23505' && err?.constraint === 'reservations_idempotency_key_unique') {
        const [existingReservation] = await db
          .select({
            reservationId: reservations.id,
            quantity: reservations.quantity,
            productId: reservations.productId,
            productName: products.name,
            remainingStock: products.stock,
          })
          .from(reservations)
          .innerJoin(products, eq(reservations.productId, products.id))
          .where(eq(reservations.idempotencyKey, req.idempotencyKey));

        if (existingReservation) {
          const body = {
            message: 'Reservation successful',
            reservationId: existingReservation.reservationId,
            product: existingReservation.productName,
            quantity: existingReservation.quantity,
            remainingStock: existingReservation.remainingStock,
            replayed: true,
          };

          await res.saveIdempotencyResult(200, {
            message: 'Reservation successful',
            reservationId: existingReservation.reservationId,
            product: existingReservation.productName,
            quantity: existingReservation.quantity,
            remainingStock: existingReservation.remainingStock,
          });

          return res.status(200).json(body);
        }
      }

      // Postgres CHECK constraint violation (stock went negative somehow)
      if (err.code === '23514') {
        return res.status(409).json({
          error: 'Stock constraint violated',
          code: 'CONSTRAINT_VIOLATION',
        });
      }
      next(err);
    }
  }
);


router.get('/stock/:productId', async (req, res, next) => {
  try {
    const [product] = await db
      .select({ id: products.id, name: products.name, stock: products.stock })
      .from(products)
      .where(eq(products.id, req.params.productId));

    if (!product) return res.status(404).json({ error: 'Product not found' });
    res.json(product);
  } catch (err) {
    next(err);
  }
});

export default router;
