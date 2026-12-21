-- Prepare payment records for manual admin confirmation.
-- Historical PAID rows stay PAID; legacy PARTIAL_PAID is normalized below.
-- Back up payments first:
-- rollback cannot reconstruct which of these rows were previously PARTIAL_PAID.
UPDATE payments SET status = 'PAID' WHERE status = 'PARTIAL_PAID';

ALTER TABLE payments
    MODIFY COLUMN status VARCHAR(30) NOT NULL,
    ADD COLUMN provider VARCHAR(30) NULL AFTER payment_method,
    ADD COLUMN transaction_ref VARCHAR(100) NULL AFTER provider,
    ADD COLUMN confirmed_by INT NULL AFTER transaction_ref,
    ADD UNIQUE KEY uq_payments_provider_transaction_ref (provider, transaction_ref),
    ADD INDEX idx_payments_booking_status (booking_id, status),
    ADD CONSTRAINT fk_payments_confirmed_by
        FOREIGN KEY (confirmed_by) REFERENCES users(id)
        ON DELETE SET NULL ON UPDATE CASCADE;

-- Application status values: PENDING, PAID, FAILED, REFUNDED.
