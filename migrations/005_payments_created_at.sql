-- Add payments.created_at (without ON UPDATE CURRENT_TIMESTAMP) only when missing,
-- mark it via COLUMN_COMMENT = 'added_by_005_payments_created_at' so rollback only
-- drops the column if this migration created it, backfill existing rows using
-- COALESCE(payments.paid_at, bookings.created_at, migration time), and verify no
-- empty created_at values remain.

SET @migration_005_started_at = CURRENT_TIMESTAMP;

SELECT COUNT(*) INTO @has_payments_created_at
FROM information_schema.COLUMNS
WHERE TABLE_SCHEMA = DATABASE()
  AND TABLE_NAME = 'payments'
  AND COLUMN_NAME = 'created_at';

SET @migration_005_add_col_sql = IF(
  @has_payments_created_at = 0,
  'ALTER TABLE payments ADD COLUMN created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT ''added_by_005_payments_created_at''',
  'SELECT 1'
);
PREPARE stmt_migration_005_add_col FROM @migration_005_add_col_sql;
EXECUTE stmt_migration_005_add_col;
DEALLOCATE PREPARE stmt_migration_005_add_col;

SET @migration_005_backfill_sql = IF(
  @has_payments_created_at = 0,
  'UPDATE payments p LEFT JOIN bookings b ON b.id = p.booking_id SET p.created_at = COALESCE(p.paid_at, b.created_at, @migration_005_started_at)',
  'UPDATE payments p LEFT JOIN bookings b ON b.id = p.booking_id SET p.created_at = COALESCE(p.paid_at, b.created_at, @migration_005_started_at) WHERE p.created_at IS NULL'
);
PREPARE stmt_migration_005_backfill FROM @migration_005_backfill_sql;
EXECUTE stmt_migration_005_backfill;
DEALLOCATE PREPARE stmt_migration_005_backfill;

SELECT COUNT(*) INTO @migration_005_null_count
FROM payments
WHERE created_at IS NULL;

SELECT COUNT(*) INTO @migration_005_valid_col_meta
FROM information_schema.COLUMNS
WHERE TABLE_SCHEMA = DATABASE()
  AND TABLE_NAME = 'payments'
  AND COLUMN_NAME = 'created_at'
  AND DATA_TYPE = 'timestamp'
  AND IS_NULLABLE = 'NO'
  AND UPPER(COALESCE(COLUMN_DEFAULT, '')) LIKE 'CURRENT_TIMESTAMP%'
  AND LOWER(COALESCE(EXTRA, '')) NOT LIKE '%on update%';

SET @migration_005_verify_sql = CASE
  WHEN @migration_005_null_count > 0 THEN
    'SELECT `MIGRATION_005_ERROR_payments_created_at_contains_null` FROM payments LIMIT 1'
  WHEN @migration_005_valid_col_meta <> 1 THEN
    'SELECT `MIGRATION_005_ERROR_payments_created_at_invalid_definition` FROM payments LIMIT 1'
  ELSE
    'SELECT 1'
END;
PREPARE stmt_migration_005_verify FROM @migration_005_verify_sql;
EXECUTE stmt_migration_005_verify;
DEALLOCATE PREPARE stmt_migration_005_verify;
