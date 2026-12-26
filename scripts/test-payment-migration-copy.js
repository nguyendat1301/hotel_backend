require("dotenv").config();

const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const mysql = require("mysql2/promise");

const migrationName = "004_payment_confirmation.sql";
const testDatabase = process.env.PAYMENT_MIGRATION_TEST_DB_NAME;
const configuredDatabase = process.env.DB_NAME;

if (!testDatabase || !/(?:_copy|_test)$/i.test(testDatabase)) {
  throw new Error("Set PAYMENT_MIGRATION_TEST_DB_NAME to a copied database ending in _copy or _test.");
}
if (!configuredDatabase || testDatabase === configuredDatabase) {
  throw new Error("Refusing to run: the test database must differ from DB_NAME in the application environment.");
}

const runMigrationRunner = () => {
  const result = spawnSync(process.execPath, [path.join(__dirname, "migrate.js")], {
    encoding: "utf8",
    env: { ...process.env, DB_NAME: testDatabase },
  });
  if (result.status !== 0) {
    throw new Error(`Migration runner failed on copy ${testDatabase}:\n${result.stdout}\n${result.stderr}`);
  }
  return result.stdout;
};

const assertMigrationLogged = async (connection) => {
  const [[row]] = await connection.execute(
    "SELECT COUNT(*) AS count FROM schema_migrations WHERE migration_name = ?",
    [migrationName]
  );
  if (Number(row.count) !== 1) throw new Error("Migration ledger must contain exactly one 004 record.");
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

  try {
    const [[alreadyApplied]] = await connection.execute(
      "SELECT COUNT(*) AS count FROM schema_migrations WHERE migration_name = ?",
      [migrationName]
    );
    if (Number(alreadyApplied.count) !== 0) {
      throw new Error(`Migration ${migrationName} already exists in the copy; use a fresh pre-migration clone.`);
    }

    const [legacyRows] = await connection.query(
      "SELECT id FROM payments WHERE status = 'PARTIAL_PAID'"
    );
    if (legacyRows.length === 0) {
      throw new Error("The copy has no PARTIAL_PAID payment row to verify; use a copy containing legacy payment data.");
    }

    console.log(`Applying ${migrationName} through scripts/migrate.js on ${testDatabase}.`);
    runMigrationRunner();
    await assertMigrationLogged(connection);
    const [[remainingLegacyRows]] = await connection.query(
      "SELECT COUNT(*) AS count FROM payments WHERE status = 'PARTIAL_PAID'"
    );
    if (Number(remainingLegacyRows.count) !== 0) {
      throw new Error("Not all legacy PARTIAL_PAID rows were normalized to PAID.");
    }

    const [[booking]] = await connection.query("SELECT id FROM bookings ORDER BY id LIMIT 1");
    if (!booking) throw new Error("The copy needs at least one booking to test payment foreign keys.");
    const [pendingResult] = await connection.execute(
      "INSERT INTO payments (booking_id, amount, payment_method, status) VALUES (?, 1, 'transfer', 'PENDING')",
      [booking.id]
    );

    const transactionRef = `migration-test-${Date.now()}`;
    const [duplicateFirst] = await connection.execute(
      "INSERT INTO payments (booking_id, amount, payment_method, provider, transaction_ref, status) VALUES (?, 1, 'transfer', 'migration-test', ?, 'PENDING')",
      [booking.id, transactionRef]
    );
    let duplicateRejected = false;
    try {
      await connection.execute(
        "INSERT INTO payments (booking_id, amount, payment_method, provider, transaction_ref, status) VALUES (?, 1, 'transfer', 'migration-test', ?, 'PENDING')",
        [booking.id, transactionRef]
      );
    } catch (error) {
      if (error.code !== "ER_DUP_ENTRY") throw error;
      duplicateRejected = true;
    }
    if (!duplicateRejected) throw new Error("The duplicate provider/transaction_ref pair was not rejected.");
    console.log("Verified PENDING with NULL provider and duplicate transaction rejection.");

    await connection.execute(
      "DELETE FROM payments WHERE id IN (?, ?)",
      [pendingResult.insertId, duplicateFirst.insertId]
    );

    const rollbackSql = fs.readFileSync(
      path.join(__dirname, "..", "migrations", "rollback", migrationName),
      "utf8"
    );
    await connection.query(rollbackSql);
    await connection.execute(
      "DELETE FROM schema_migrations WHERE migration_name = ?",
      [migrationName]
    );
    console.log(`Rolled back ${migrationName} on ${testDatabase}.`);

    const reapplyOutput = runMigrationRunner();
    if (!reapplyOutput.includes(`Applied: ${migrationName}`)) {
      throw new Error(`Migration runner did not reapply ${migrationName} after rollback.\n${reapplyOutput}`);
    }
    await assertMigrationLogged(connection);
    console.log(`Reapplied ${migrationName}; schema_migrations contains one record. Copy test passed.`);
  } finally {
    await connection.end();
  }
};

run().catch((error) => {
  console.error("Payment migration copy test failed:", error.message);
  process.exitCode = 1;
});
