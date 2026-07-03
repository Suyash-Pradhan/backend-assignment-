import { db } from '../db/client.js';
import { idempotencyKeys } from '../db/schema.js';
import { eq } from 'drizzle-orm';
export function idempotencyMiddleware(req, res, next) {
  const key = req.headers['idempotency-key'];
  const userId = req.headers['x-user-id'] || req.body?.userId;

  if (!key) {
    return res.status(400).json({
      error: 'Missing required header: Idempotency-Key',
    });
  }

  if (!userId) {
    return res.status(400).json({
      error: 'Missing required header: X-User-Id (or userId in body)',
    });
  }

  req.idempotencyKey = key;
  req.userId = userId;


  (async () => {
    try {
      const [existing] = await db
        .select()
        .from(idempotencyKeys)
        .where(eq(idempotencyKeys.key, key));

      if (existing) {
    
        return res
          .status(existing.responseStatus)
          .json({ ...existing.responseBody, replayed: true });
      }

  
      res.saveIdempotencyResult = async (status, body) => {
        await db.insert(idempotencyKeys).values({
          key,
          userId,
          responseStatus: status,
          responseBody: body,
        }).onConflictDoNothing();
      };

      next();
    } catch (err) {
      next(err);
    }
  })();
}
