const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const Database = require("better-sqlite3");
const { ensurePersistentDatabase, toDatabaseUrl } = require("./persistent-storage.cjs");

const tables = [
  "audit_logs",
  "blocked_dates",
  "booking_history",
  "bookings",
  "customers",
  "halls",
  "payments",
  "refresh_tokens",
  "refunds",
  "users",
];

function createDatabase(filePath, userIds = []) {
  const database = new Database(filePath);
  database.transaction(() => {
    for (const table of tables) {
      database.exec(`CREATE TABLE "${table}" (id TEXT PRIMARY KEY)`);
    }
    const insertUser = database.prepare("INSERT INTO users (id) VALUES (?)");
    for (const id of userIds) insertUser.run(id);
  })();
  database.close();
}

function readUserIds(filePath) {
  const database = new Database(filePath, { readonly: true });
  try {
    return database.prepare("SELECT id FROM users ORDER BY id").all().map(({ id }) => id);
  } finally {
    database.close();
  }
}

test("first launch copies the seed into userData without changing its records", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "gathering-hall-storage-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  const userDataPath = path.join(root, "userData");
  const seedPath = path.join(root, "offline-seed.db");
  createDatabase(seedPath, ["existing-owner", "existing-staff"]);

  const databasePath = ensurePersistentDatabase(userDataPath, seedPath);

  assert.equal(databasePath, path.join(userDataPath, "gathering-hall.db"));
  assert.deepEqual(readUserIds(databasePath), ["existing-owner", "existing-staff"]);
  assert.equal(toDatabaseUrl(databasePath), `file:${path.resolve(databasePath).replace(/\\/g, "/")}`);
});

test("an existing userData database is never replaced by a newer seed", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "gathering-hall-storage-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  const userDataPath = path.join(root, "userData");
  const databasePath = path.join(userDataPath, "gathering-hall.db");
  const seedPath = path.join(root, "offline-seed.db");
  fs.mkdirSync(userDataPath);
  createDatabase(databasePath, ["saved-owner"]);
  createDatabase(seedPath, ["new-seed-owner"]);

  const databaseBefore = fs.readFileSync(databasePath);
  assert.equal(ensurePersistentDatabase(userDataPath, seedPath), databasePath);
  assert.deepEqual(readUserIds(databasePath), ["saved-owner"]);
  assert.deepEqual(fs.readFileSync(databasePath), databaseBefore);
});

test("a corrupt existing database is preserved and reported instead of replaced", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "gathering-hall-storage-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  const userDataPath = path.join(root, "userData");
  const databasePath = path.join(userDataPath, "gathering-hall.db");
  const seedPath = path.join(root, "offline-seed.db");
  fs.mkdirSync(userDataPath);
  const originalBytes = crypto.randomBytes(64);
  fs.writeFileSync(databasePath, originalBytes);
  createDatabase(seedPath, ["seed-owner"]);

  assert.throws(() => ensurePersistentDatabase(userDataPath, seedPath), /not a valid SQLite file/);
  assert.deepEqual(fs.readFileSync(databasePath), originalBytes);
});

test("a missing seed fails without creating an empty user database", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "gathering-hall-storage-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  const userDataPath = path.join(root, "userData");
  assert.throws(
    () => ensurePersistentDatabase(userDataPath, path.join(root, "missing.db")),
    /seed is missing/
  );
  assert.equal(fs.existsSync(path.join(userDataPath, "gathering-hall.db")), false);
});
