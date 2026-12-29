import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const backendDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const prismaDir = path.join(backendDir, "prisma");
const sourcePath = path.join(prismaDir, "local.db");
const seedPath = path.join(prismaDir, "offline-seed.db");
const id = randomUUID();
const schemaPath = path.join(prismaDir, `offline-schema-${id}.db`);
const snapshotPath = path.join(prismaDir, `offline-snapshot-${id}.db`);
const require = createRequire(import.meta.url);
const Database = require("better-sqlite3");
const prismaCli = require.resolve("prisma/build/index.js");

function readSchema(databasePath) {
  const database = new Database(databasePath, { readonly: true, fileMustExist: true });
  try {
    const integrity = database.pragma("integrity_check", { simple: true });
    if (integrity !== "ok") {
      throw new Error(`SQLite integrity check failed for ${databasePath}: ${integrity}`);
    }

    return database
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
      .all()
      .map(({ name }) => {
        const table = `"${name.replace(/"/g, '""')}"`;
        const columns = database.pragma(`table_info(${table})`);
        const foreignKeys = database.pragma(`foreign_key_list(${table})`);
        const indexes = database
          .pragma(`index_list(${table})`)
          .map(({ name: indexName, unique, origin, partial }) => ({
            unique,
            origin,
            partial,
            columns: database
              .pragma(`index_info("${indexName.replace(/"/g, '""')}")`)
              .map(({ name: columnName }) => columnName),
          }))
          .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
        return { name, columns, foreignKeys, indexes };
      });
  } finally {
    database.close();
  }
}

try {
  const result = spawnSync(process.execPath, [prismaCli, "db", "push"], {
    cwd: backendDir,
    env: {
      ...process.env,
      DATABASE_URL: `file:./prisma/${path.basename(schemaPath)}`,
      NODE_ENV: "production",
    },
    stdio: "inherit",
  });

  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`Prisma could not create the temporary schema database (exit ${result.status ?? "unknown"}).`);
  }

  if (fs.existsSync(sourcePath)) {
    const sourceSchema = readSchema(sourcePath);
    const currentSchema = readSchema(schemaPath);
    if (JSON.stringify(sourceSchema) !== JSON.stringify(currentSchema)) {
      throw new Error(
        "backend/prisma/local.db does not match the current Prisma schema. It was not changed; " +
        "create a reviewed, non-destructive schema migration before packaging this database."
      );
    }

    const source = new Database(sourcePath, { readonly: true, fileMustExist: true });
    try {
      await source.backup(snapshotPath);
    } finally {
      source.close();
    }

    if (JSON.stringify(readSchema(snapshotPath)) !== JSON.stringify(currentSchema)) {
      throw new Error("The SQLite snapshot failed schema validation; the source database was not changed.");
    }
  } else {
    fs.copyFileSync(schemaPath, snapshotPath, fs.constants.COPYFILE_EXCL);
  }

  fs.copyFileSync(snapshotPath, seedPath);
} finally {
  fs.rmSync(schemaPath, { force: true });
  fs.rmSync(snapshotPath, { force: true });
}
