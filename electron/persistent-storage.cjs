const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

function assertSqliteFile(databasePath) {
  const file = fs.openSync(databasePath, "r");
  try {
    const header = Buffer.alloc(16);
    const bytesRead = fs.readSync(file, header, 0, header.length, 0);
    if (bytesRead !== header.length || header.toString("utf8") !== "SQLite format 3\u0000") {
      throw new Error(`The database file is not a valid SQLite file: ${databasePath}`);
    }
  } finally {
    fs.closeSync(file);
  }
}

function ensurePersistentDatabase(userDataPath, seedPath) {
  fs.mkdirSync(userDataPath, { recursive: true });
  const databasePath = path.join(userDataPath, "gathering-hall.db");

  if (fs.existsSync(databasePath)) {
    assertSqliteFile(databasePath);
    return databasePath;
  }

  if (!fs.existsSync(seedPath) || !fs.statSync(seedPath).isFile()) {
    throw new Error("The packaged SQLite database seed is missing. Rebuild the desktop installer.");
  }
  assertSqliteFile(seedPath);

  const temporaryPath = path.join(
    userDataPath,
    `.gathering-hall-${process.pid}-${crypto.randomUUID()}.tmp`
  );
  try {
    fs.copyFileSync(seedPath, temporaryPath, fs.constants.COPYFILE_EXCL);
    assertSqliteFile(temporaryPath);
    try {
      fs.linkSync(temporaryPath, databasePath);
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
    }
  } finally {
    fs.rmSync(temporaryPath, { force: true });
  }

  assertSqliteFile(databasePath);
  return databasePath;
}

function toDatabaseUrl(databasePath) {
  return `file:${path.resolve(databasePath).replace(/\\/g, "/")}`;
}

module.exports = { ensurePersistentDatabase, toDatabaseUrl };
