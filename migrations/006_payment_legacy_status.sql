-- Normalize legacy payments.status values to PAID.
-- Application statuses are PAID, PENDING, FAILED, REFUNDED. Any other value (legacy BOOKED,
-- PARTIAL_PAID if still present, or any unknown text) becomes PAID.
--
-- WARNING / READ BEFORE RUNNING:
-- 1. On the real database, the 3 payments with status 'BOOKED' (ids 6, 7, 19) are REAL CASH
--    received at the front desk, which is why they are converted to PAID and not FAILED.
-- 2. Back up the database first. Before updating, this script also snapshots every row about
--    to be changed into payments_status_backup_006 (INSERT IGNORE so re-runs never overwrite
--    or duplicate an existing backup record).
-- 3. Idempotent: a second run inserts 0 backup rows and updates 0 payment rows.
-- 4. Rollback restores old_status from payments_status_backup_006 only for rows still PAID,
--    and leaves payments_status_backup_006 in place for manual cleanup after verification.

CREATE TABLE IF NOT EXISTS payments_status_backup_006 (
  payment_id INT PRIMARY KEY,
  old_status VARCHAR(100) NOT NULL,
  backed_up_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO payments_status_backup_006 (payment_id, old_status)
SELECT id, status
FROM payments
WHERE status NOT IN ('PAID', 'PENDING', 'FAILED', 'REFUNDED');

UPDATE payments
SET status = 'PAID'
WHERE status NOT IN ('PAID', 'PENDING', 'FAILED', 'REFUNDED');

SELECT COUNT(*) INTO @migration_006_invalid_count
FROM payments
WHERE status NOT IN ('PAID', 'PENDING', 'FAILED', 'REFUNDED');

SET @migration_006_verify_sql = IF(
  @migration_006_invalid_count > 0,
  'SELECT `MIGRATION_006_ERROR_payments_status_still_invalid` FROM payments LIMIT 1',
  'SELECT 1'
);
PREPARE stmt_migration_006_verify FROM @migration_006_verify_sql;
EXECUTE stmt_migration_006_verify;
DEALLOCATE PREPARE stmt_migration_006_verify;
