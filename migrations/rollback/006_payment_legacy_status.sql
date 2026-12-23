-- Rollback 006_payment_legacy_status.sql.
-- Restores old_status from payments_status_backup_006 only for rows whose current
-- status is still 'PAID' (rows modified to another status afterward are not overwritten).
-- Does NOT drop payments_status_backup_006: drop that table manually only after
-- confirming the database state.
-- After running manually, delete '006_payment_legacy_status.sql' from schema_migrations.

UPDATE payments p
JOIN payments_status_backup_006 b ON b.payment_id = p.id
SET p.status = b.old_status
WHERE p.status = 'PAID';
