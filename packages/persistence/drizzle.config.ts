import { defineConfig } from "drizzle-kit";

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/schema.ts",
  out: "./drizzle",
  dbCredentials: {
    url: process.env.DATABASE_URL ?? "postgresql://autrilo:autrilo@127.0.0.1:5432/autrilo",
  },
  strict: true,
  verbose: true,
});
