ALTER TABLE "reservations" ADD CONSTRAINT "reservations_idempotency_key_unique" UNIQUE ("idempotency_key");
--> statement-breakpoint