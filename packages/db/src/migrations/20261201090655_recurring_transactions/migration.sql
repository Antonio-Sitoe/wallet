ALTER TYPE "planned_frequency" ADD VALUE 'daily' BEFORE 'monthly';--> statement-breakpoint
ALTER TYPE "planned_frequency" ADD VALUE 'weekly' BEFORE 'monthly';--> statement-breakpoint
ALTER TYPE "planned_kind" ADD VALUE 'income' BEFORE 'transfer';--> statement-breakpoint
ALTER TABLE "planned_payments" ADD COLUMN "interval" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "planned_payments" ADD COLUMN "weekdays" integer[];--> statement-breakpoint
ALTER TABLE "planned_payments" ADD COLUMN "last_day" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "planned_payments" ADD COLUMN "max_occurrences" integer;--> statement-breakpoint
ALTER TABLE "planned_payments" ADD COLUMN "paused_at" varchar(10);--> statement-breakpoint
ALTER TABLE "planned_payments" ADD CONSTRAINT "planned_payments_interval_positive" CHECK ("interval" >= 1);--> statement-breakpoint
ALTER TABLE "planned_payments" ADD CONSTRAINT "planned_payments_max_occurrences_positive" CHECK ("max_occurrences" is null or "max_occurrences" >= 1);