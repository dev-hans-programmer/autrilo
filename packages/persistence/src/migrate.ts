import { fileURLToPath } from "node:url";

import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";

const connectionString =
  process.env.DATABASE_URL ?? "postgresql://autrilo:autrilo@127.0.0.1:5432/autrilo";
const pool = new Pool({ connectionString, max: 1, connectionTimeoutMillis: 5_000 });
const database = drizzle({ client: pool });
const migrationsFolder = fileURLToPath(new URL("../drizzle", import.meta.url));

try {
  await migrate(database, { migrationsFolder });
  console.log("Database migrations completed");
} finally {
  await pool.end();
}
