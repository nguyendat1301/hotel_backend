const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const mysql = require("mysql2/promise");

const envConfig = require("dotenv").config({ path: path.join(__dirname, "..", ".env") });

const migration005 = "005_payments_created_at.sql";
const migration006 = "006_payment_legacy_status.sql";
const configuredDatabase = envConfig.parsed?.DB_NAME || process.env.DB_NAME;
const testDatabase =
  process.env.PAYMENT_MIGRATION_TEST_DB_NAME || process.env.UNPAID_JOB_TEST_DB_NAME;

if (!testDatabase || !/(?:_copy|_test)$/i.test(testDatabase)) {
  throw new Error(
    "Set PAYMENT_MIGRATION_TEST_DB_NAME (or UNPAID_JOB_TEST_DB_NAME) to a copied/test database ending in _copy or _test."
  );
}
if (!configuredDatabase || testDatabase.toLowerCase() === configuredDatabase.toLowerCase()) {
  throw new Error(
    "Refusing to run: the test database must differ from DB_NAME in the application environment."
  );
}

const runMigrationRunner = () => {
  const result = spawnSync(process.execPath, [path.join(__dirname, "migrate.js")], {
    encoding: "utf8",
    cwd: path.join(__dirname, ".."),
    env: { ...process.env, DB_NAME: testDatabase },
  });
  if (result.status !== 0) {
    throw new Error(`Migration runner failed on ${testDatabase}:\n${result.stdout}\n${result.stderr}`);
  }
  return result.stdout;
};

const readSql = (...segments) =>
  fs.readFileSync(path.join(__dirname, "..", "migrations", ...segments), "utf8");

const getCreatedAtColumnMeta = async (connection) => {
  const [rows] = await connection.execute(
    `SELECT DATA_TYPE, IS_NULLABLE, COLUMN_DEFAULT, EXTRA, COLUMN_COMMENT
     FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE()
       AND TABLE_NAME = 'payments'
       AND COLUMN_NAME = 'created_at'`
  );
  return rows[0] || null;
};

const assertMigrationCount = async (connection, migrationName, expectedCount) => {
  const [[row]] = await connection.execute(
    "SELECT COUNT(*) AS count FROM schema_migrations WHERE migration_name = ?",
    [migrationName]
  );
  assert.equal(Number(row.count), expectedCount, `schema_migrations count mismatch for ${migrationName}`);
};

const run = async () => {
  const connection = await mysql.createConnection({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD || "",
    database: testDatabase,
    multipleStatements: true,
  });

  const insertedPaymentIds = [];

  try {
    const [[dbRow]] = await connection.query("SELECT DATABASE() AS current_db");
    assert.equal(
      String(dbRow?.current_db || "").toLowerCase(),
      testDatabase.toLowerCase(),
      `Connected database mismatch: expected ${testDatabase}, got ${dbRow?.current_db}`
    );

    await assertMigrationCount(connection, "004_payment_confirmation.sql", 1);
    await assertMigrationCount(connection, migration005, 0);
    await assertMigrationCount(connection, migration006, 0);
    assert.equal(
      await getCreatedAtColumnMeta(connection),
      null,
      `Expected payments.created_at to be absent before testing ${migration005} on ${testDatabase}.`
    );

    const [[booking]] = await connection.query(
      "SELECT id, created_at FROM bookings WHERE created_at IS NOT NULL ORDER BY id LIMIT 1"
    );
    assert.ok(booking, "The copy needs at least one booking with created_at to verify 005/006.");

    const seedPayment = async ({ status, paidAtNull = false }) => {
      const sql = paidAtNull
        ? "INSERT INTO payments (booking_id, amount, payment_method, status, paid_at) VALUES (?, 1, 'transfer', ?, NULL)"
        : "INSERT INTO payments (booking_id, amount, payment_method, status, paid_at) VALUES (?, 1, 'transfer', ?, NOW())";
      const [res] = await connection.execute(sql, [booking.id, status]);
      insertedPaymentIds.push(res.insertId);
      return res.insertId;
    };

    const [[preExistingLegacyRow]] = await connection.query(
      "SELECT COUNT(*) AS count FROM payments WHERE status NOT IN ('PAID', 'PENDING', 'FAILED', 'REFUNDED')"
    );
    const preExistingLegacyCount = Number(preExistingLegacyRow?.count) || 0;

    const nullPaidAtId = await seedPayment({ status: "BOOKED", paidAtNull: true });
    const partialPaidId = await seedPayment({ status: "PARTIAL_PAID" });
    const pendingId = await seedPayment({ status: "PENDING" });
    const failedId = await seedPayment({ status: "FAILED" });

    // 1. Apply 005 and 006 through migrate.js
    const firstApplyOutput = runMigrationRunner();
    assert.ok(firstApplyOutput.includes(`Applied: ${migration005}`), `Expected ${migration005} to be applied`);
    assert.ok(firstApplyOutput.includes(`Applied: ${migration006}`), `Expected ${migration006} to be applied`);
    await assertMigrationCount(connection, migration005, 1);
    await assertMigrationCount(connection, migration006, 1);

    // Verify 005 column metadata, no ON UPDATE, no NULL rows, and bookings.created_at fallback
    const colAfter005 = await getCreatedAtColumnMeta(connection);
    assert.ok(colAfter005, "payments.created_at must exist after 005");
    assert.equal(colAfter005.DATA_TYPE, "timestamp");
    assert.equal(colAfter005.IS_NULLABLE, "NO");
    assert.equal(colAfter005.COLUMN_COMMENT, "added_by_005_payments_created_at");
    assert.ok(
      !String(colAfter005.EXTRA || "").toLowerCase().includes("on update"),
      `payments.created_at must not have ON UPDATE (got EXTRA=${colAfter005.EXTRA})`
    );

    const [[nullRow]] = await connection.query("SELECT COUNT(*) AS count FROM payments WHERE created_at IS NULL");
    assert.equal(Number(nullRow.count), 0, "payments.created_at must have no NULL rows after 005");

    const [[fallbackRow]] = await connection.execute(
      "SELECT p.created_at = b.created_at AS matched_booking_created_at FROM payments p JOIN bookings b ON b.id = p.booking_id WHERE p.id = ?",
      [nullPaidAtId]
    );
    assert.equal(
      Number(fallbackRow?.matched_booking_created_at),
      1,
      "Payment with NULL paid_at must fall back to bookings.created_at"
    );

    // Verify 006 normalized legacy statuses and preserved PENDING/FAILED
    const [[invalidStatusRow]] = await connection.query(
      "SELECT COUNT(*) AS count FROM payments WHERE status NOT IN ('PAID', 'PENDING', 'FAILED', 'REFUNDED')"
    );
    assert.equal(Number(invalidStatusRow.count), 0, "All legacy payment statuses must be normalized");

    const [seededStatusRows] = await connection.query(
      "SELECT id, status FROM payments WHERE id IN (?)",
      [[nullPaidAtId, partialPaidId, pendingId, failedId]]
    );
    const statusById = new Map(seededStatusRows.map((row) => [row.id, row.status]));
    assert.equal(statusById.get(nullPaidAtId), "PAID");
    assert.equal(statusById.get(partialPaidId), "PAID");
    assert.equal(statusById.get(pendingId), "PENDING");
    assert.equal(statusById.get(failedId), "FAILED");

    // Verify 006 backup table has exact changed legacy rows (BOOKED / PARTIAL_PAID) and excludes PENDING/FAILED
    const [[backupCountRow]] = await connection.query(
      "SELECT COUNT(*) AS count FROM payments_status_backup_006"
    );
    const expectedBackupCount = preExistingLegacyCount + 2;
    assert.equal(
      Number(backupCountRow.count),
      expectedBackupCount,
      "payments_status_backup_006 must contain exactly the legacy rows converted by 006"
    );

    const [seededBackupRows] = await connection.query(
      "SELECT payment_id, old_status FROM payments_status_backup_006 WHERE payment_id IN (?)",
      [[nullPaidAtId, partialPaidId, pendingId, failedId]]
    );
    const backupById = new Map(seededBackupRows.map((row) => [row.payment_id, row.old_status]));
    assert.equal(backupById.size, 2);
    assert.equal(backupById.get(nullPaidAtId), "BOOKED");
    assert.equal(backupById.get(partialPaidId), "PARTIAL_PAID");

    // 2. Verify 006 idempotency + rollback restores old statuses (keeping backup table) + reapply does not duplicate backups
    await connection.query(readSql(migration006));
    const [[backupCountAfterIdempotentRun]] = await connection.query(
      "SELECT COUNT(*) AS count FROM payments_status_backup_006"
    );
    assert.equal(Number(backupCountAfterIdempotentRun.count), expectedBackupCount);

    await connection.query(readSql("rollback", migration006));
    await connection.execute("DELETE FROM schema_migrations WHERE migration_name = ?", [migration006]);

    const [restoredStatusRows] = await connection.query(
      "SELECT id, status FROM payments WHERE id IN (?)",
      [[nullPaidAtId, partialPaidId, pendingId, failedId]]
    );
    const restoredById = new Map(restoredStatusRows.map((row) => [row.id, row.status]));
    assert.equal(restoredById.get(nullPaidAtId), "BOOKED", "Rollback 006 must restore BOOKED status");
    assert.equal(restoredById.get(partialPaidId), "PARTIAL_PAID", "Rollback 006 must restore PARTIAL_PAID status");
    assert.equal(restoredById.get(pendingId), "PENDING");
    assert.equal(restoredById.get(failedId), "FAILED");

    const [[backupCountAfterRollback]] = await connection.query(
      "SELECT COUNT(*) AS count FROM payments_status_backup_006"
    );
    assert.equal(
      Number(backupCountAfterRollback.count),
      expectedBackupCount,
      "Rollback 006 must keep payments_status_backup_006 intact"
    );

    const reapply006Output = runMigrationRunner();
    assert.ok(reapply006Output.includes(`Applied: ${migration006}`), `Expected ${migration006} to reapply cleanly`);
    await assertMigrationCount(connection, migration006, 1);

    const [reappliedStatusRows] = await connection.query(
      "SELECT id, status FROM payments WHERE id IN (?)",
      [[nullPaidAtId, partialPaidId]]
    );
    for (const row of reappliedStatusRows) {
      assert.equal(row.status, "PAID", "Reapplied 006 must normalize legacy statuses back to PAID");
    }
    const [[backupCountAfterReapply]] = await connection.query(
      "SELECT COUNT(*) AS count FROM payments_status_backup_006"
    );
    assert.equal(
      Number(backupCountAfterReapply.count),
      expectedBackupCount,
      "Reapplying 006 must not duplicate rows in payments_status_backup_006"
    );

    // 3. Rollback 005 Scenario A: column added by 005 -> MUST be dropped, then reapply 005
    await connection.query(readSql("rollback", migration005));
    await connection.execute("DELETE FROM schema_migrations WHERE migration_name = ?", [migration005]);
    assert.equal(
      await getCreatedAtColumnMeta(connection),
      null,
      "Rollback 005 must drop payments.created_at when migration 005 added it"
    );

    const reapply005Output = runMigrationRunner();
    assert.ok(reapply005Output.includes(`Applied: ${migration005}`), `Expected ${migration005} to reapply cleanly`);
    await assertMigrationCount(connection, migration005, 1);
    assert.equal(
      (await getCreatedAtColumnMeta(connection))?.COLUMN_COMMENT,
      "added_by_005_payments_created_at"
    );

    // 4. Rollback 005 Scenario B: pre-existing created_at (without 005 marker) -> MUST be kept
    await connection.query(readSql("rollback", migration005));
    await connection.execute("DELETE FROM schema_migrations WHERE migration_name = ?", [migration005]);
    await connection.query("ALTER TABLE payments ADD COLUMN created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP");
    await connection.execute(
      "UPDATE payments SET created_at = '2025-01-02 03:04:05' WHERE id = ?",
      [pendingId]
    );

    const applyWithExistingColOutput = runMigrationRunner();
    assert.ok(applyWithExistingColOutput.includes(`Applied: ${migration005}`));
    const preExistingMeta = await getCreatedAtColumnMeta(connection);
    assert.ok(preExistingMeta, "Pre-existing payments.created_at must remain after 005");
    assert.equal(preExistingMeta.COLUMN_COMMENT, "", "005 must not tag a pre-existing created_at column");

    const [[sentinelBeforeRollback]] = await connection.execute(
      "SELECT DATE_FORMAT(created_at, '%Y-%m-%d %H:%i:%s') AS ts FROM payments WHERE id = ?",
      [pendingId]
    );
    assert.equal(
      sentinelBeforeRollback?.ts,
      "2025-01-02 03:04:05",
      "005 must not overwrite existing created_at values when the column already existed"
    );

    await connection.query(readSql("rollback", migration005));
    const afterSafeRollbackMeta = await getCreatedAtColumnMeta(connection);
    assert.ok(
      afterSafeRollbackMeta,
      "Rollback 005 must KEEP payments.created_at when it existed before migration 005"
    );

    // Restore copy to clean post-005 state
    await connection.query("ALTER TABLE payments DROP COLUMN created_at");
    await connection.execute("DELETE FROM schema_migrations WHERE migration_name = ?", [migration005]);
    const finalApplyOutput = runMigrationRunner();
    assert.ok(finalApplyOutput.includes(`Applied: ${migration005}`));
    await assertMigrationCount(connection, migration005, 1);
    await assertMigrationCount(connection, migration006, 1);

    console.log(
      `Migrations 005 & 006 copy test passed on ${testDatabase}: verified both 005 rollback cases and apply/rollback/reapply cycles.`
    );
  } finally {
    try {
      if (insertedPaymentIds.length > 0) {
        const [backupTable] = await connection.query("SHOW TABLES LIKE 'payments_status_backup_006'");
        if (backupTable.length > 0) {
          await connection.query("DELETE FROM payments_status_backup_006 WHERE payment_id IN (?)", [
            insertedPaymentIds,
          ]);
        }
        await connection.query("DELETE FROM payments WHERE id IN (?)", [insertedPaymentIds]);
      }
    } finally {
      await connection.end();
    }
  }
};

run().catch((error) => {
  console.error("Payment migrations 005/006 copy test failed:", error.message);
  process.exitCode = 1;
});
