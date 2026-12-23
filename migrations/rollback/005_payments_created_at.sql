-- Rollback 005_payments_created_at.sql.
-- IMPORTANT:
-- 1. This rollback ONLY drops payments.created_at when its COLUMN_COMMENT is
--    'added_by_005_payments_created_at', proving 005_payments_created_at.sql itself
--    added the column. If payments.created_at already existed before migration 005
--    (for example, on a fresh database initialized from 000_core_schema.sql, or if
--    added manually without that marker), this script leaves the column intact.
-- 2. Dropping payments.created_at permanently discards any creation timestamps
--    recorded after migration 005 was applied.
-- 3. After executing this rollback SQL, delete '005_payments_created_at.sql' from
--    schema_migrations if rolling back manually outside a migration test runner.

SELECT COUNT(*) INTO @added_by_migration_005
FROM information_schema.COLUMNS
WHERE TABLE_SCHEMA = DATABASE()
  AND TABLE_NAME = 'payments'
  AND COLUMN_NAME = 'created_at'
  AND COLUMN_COMMENT = 'added_by_005_payments_created_at';

SET @rollback_005_drop_sql = IF(
  @added_by_migration_005 = 1,
  'ALTER TABLE payments DROP COLUMN created_at',
  'SELECT 1'
);
PREPARE stmt_rollback_005_drop FROM @rollback_005_drop_sql;
EXECUTE stmt_rollback_005_drop;
DEALLOCATE PREPARE stmt_rollback_005_drop;
