import rateLimit from 'express-rate-limit';

export const reservationRateLimit = rateLimit({
  windowMs: 60 * 1000,
  max: 20,
  keyGenerator: (req) => req.headers['x-user-id'] || req.ip,
  standardHeaders: 'draft-7', 
  legacyHeaders: false,
  message: {
    error: 'Too many reservation attempts. Please retry after 1 minute.',
    code: 'RATE_LIMITED',
  },
  handler: (req, res, next, options) => {
    res.status(429).json(options.message);
  },
});
