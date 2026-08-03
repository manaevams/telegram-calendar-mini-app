import { defineConfig } from "prisma/config";

try {
  process.loadEnvFile();
} catch (error) {
  if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
    throw error;
  }
}

const runtimeDatabaseUrl = process.env["DATABASE_URL"] ?? "file:./data/app.db";

export default defineConfig({
  datasource: {
    url: runtimeDatabaseUrl,
  },
  migrations: {
    path: "prisma/migrations",
  },
  schema: "prisma/schema.prisma",
});
