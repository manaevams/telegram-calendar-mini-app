import { loadLocalEnvironmentFile } from "../src/config/env-file.js";
import { ensureSqliteFile } from "../src/database/file-storage.js";

loadLocalEnvironmentFile();
const databaseUrl = process.env["DATABASE_URL"] ?? "file:./data/app.db";
const databasePath = await ensureSqliteFile(databaseUrl);
process.stdout.write(`SQLite file is ready: ${databasePath}\n`);
