-- Rollback 004_payment_confirmation.sql.
-- This drops provider metadata stored after the migration is applied.
ALTER TABLE payments
    DROP FOREIGN KEY fk_payments_confirmed_by,
    DROP INDEX idx_payments_booking_status,
    DROP INDEX uq_payments_provider_transaction_ref,
    DROP COLUMN confirmed_by,
    DROP COLUMN transaction_ref,
    DROP COLUMN provider,
    MODIFY COLUMN status VARCHAR(30) NOT NULL DEFAULT 'PAID';
