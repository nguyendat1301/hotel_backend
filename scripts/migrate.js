require("dotenv").config();

const fs = require("node:fs");
const path = require("node:path");
const mysql = require("mysql2/promise");

const requiredEnvironment = ["DB_HOST", "DB_USER", "DB_NAME"];
const missingEnvironment = requiredEnvironment.filter((name) => !process.env[name]);

if (missingEnvironment.length > 0) {
  throw new Error(`Missing database configuration: ${missingEnvironment.join(", ")}`);
}

const runMigrations = async () => {
  const connection = await mysql.createConnection({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD || "",
    database: process.env.DB_NAME,
    multipleStatements: true,
  });

  try {
    await connection.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        migration_name VARCHAR(255) PRIMARY KEY,
        applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    const migrationsDirectory = path.resolve(__dirname, "..", "migrations");
    const migrationFiles = fs
      .readdirSync(migrationsDirectory)
      .filter((name) => /^\d+_.+\.sql$/i.test(name))
      .sort();

    for (const migrationName of migrationFiles) {
      const [applied] = await connection.execute(
        "SELECT migration_name FROM schema_migrations WHERE migration_name = ?",
        [migrationName]
      );

      if (applied.length > 0) {
        console.log(`Already applied: ${migrationName}`);
        continue;
      }

      const sql = fs.readFileSync(
        path.join(migrationsDirectory, migrationName),
        "utf8"
      );
      await connection.query(sql);
      await connection.execute(
        "INSERT INTO schema_migrations (migration_name) VALUES (?)",
        [migrationName]
      );
      console.log(`Applied: ${migrationName}`);
    }

    console.log("Database migrations are up to date.");
  } finally {
    await connection.end();
  }
};

runMigrations().catch((error) => {
  console.error("Database migration failed:", error.message);
  process.exitCode = 1;
});
