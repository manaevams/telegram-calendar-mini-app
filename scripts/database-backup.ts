import { loadLocalEnvironmentFile } from "../src/config/env-file.js";
import { createSqliteBackup } from "../src/database/file-storage.js";

loadLocalEnvironmentFile();
const databaseUrl = process.env["DATABASE_URL"] ?? "file:./data/app.db";
const backupPath = await createSqliteBackup(databaseUrl);
process.stdout.write(`SQLite backup created: ${backupPath}\n`);
