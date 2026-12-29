import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

if (process.platform !== "win32") {
  throw new Error("The desktop runtime packager currently targets Windows.");
}

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const runtimeDir = path.join(rootDir, "runtime");
const nodePath = path.join(runtimeDir, "node.exe");

fs.mkdirSync(runtimeDir, { recursive: true });
fs.copyFileSync(process.execPath, nodePath);

const licensePath = path.join(path.dirname(process.execPath), "LICENSE");
if (fs.existsSync(licensePath)) {
  fs.copyFileSync(licensePath, path.join(runtimeDir, "NODE-LICENSE.txt"));
}
