const { app, BrowserWindow, dialog, ipcMain } = require("electron");
const crypto = require("node:crypto");
const fs = require("node:fs");
const net = require("node:net");
const { spawn } = require("node:child_process");
const path = require("node:path");
const { ensurePersistentDatabase, toDatabaseUrl } = require("./persistent-storage.cjs");

const LOCAL_HOST = "127.0.0.1";
const BACKEND_PORT = 5000;
const FRONTEND_PORT = 3000;
const PRINT_CHANNEL = "gathering-hall:print";
const children = [];
let mainWindow;

function showPrinterHelp(window, title, message, reason) {
  const detail = [
    reason,
    "Connect a USB printer, or connect this computer to the Wi-Fi printer's local network, then try again.",
  ]
    .filter(Boolean)
    .join("\n\n");

  return dialog.showMessageBox(window, {
    type: "warning",
    title,
    message,
    detail,
    buttons: ["OK"],
    defaultId: 0,
  });
}

ipcMain.handle(PRINT_CHANNEL, async (event) => {
  const window = BrowserWindow.fromWebContents(event.sender);
  if (!window || window.isDestroyed()) {
    throw new Error("The print window is no longer available.");
  }

  let printers;
  try {
    printers = await event.sender.getPrintersAsync();
  } catch (error) {
    console.error("Could not check the installed printers:", error);
    await showPrinterHelp(
      window,
      "Cannot access printers",
      "Gathering Hall could not check the printers installed on this computer."
    );
    return false;
  }

  if (printers.length === 0) {
    await showPrinterHelp(
      window,
      "No printer found",
      "No printers are installed or available on this computer."
    );
    return false;
  }

  return new Promise((resolve) => {
    const showPrintFailure = (reason) => {
      if (window.isDestroyed()) {
        resolve(false);
        return;
      }

      showPrinterHelp(
        window,
        "Printing failed",
        "Gathering Hall could not send this document to the printer.",
        reason || "The printer did not accept the print job."
      ).then(
        () => resolve(false),
        (error) => {
          console.error("Could not show the printer error message:", error);
          resolve(false);
        }
      );
    };

    try {
      event.sender.print({ silent: false, printBackground: true }, (success, failureReason) => {
        if (success) {
          resolve(true);
        } else if (failureReason && /cancel/i.test(failureReason)) {
          resolve(false);
        } else {
          showPrintFailure(failureReason);
        }
      });
    } catch (error) {
      console.error("Electron could not start the print job:", error);
      showPrintFailure(error instanceof Error ? error.message : String(error));
    }
  });
});

function getPersistentSecrets(userDataPath) {
  const secretsPath = path.join(userDataPath, "jwt-secrets.json");
  if (fs.existsSync(secretsPath)) {
    const secrets = JSON.parse(fs.readFileSync(secretsPath, "utf8"));
    if (
      typeof secrets.access !== "string" ||
      typeof secrets.refresh !== "string" ||
      secrets.access.length < 64 ||
      secrets.refresh.length < 64 ||
      secrets.access === secrets.refresh
    ) {
      throw new Error("The local JWT secrets file is invalid. Back it up and remove it to regenerate secrets.");
    }
    return secrets;
  }

  const secrets = {
    access: crypto.randomBytes(64).toString("hex"),
    refresh: crypto.randomBytes(64).toString("hex"),
  };
  const temporaryPath = `${secretsPath}.tmp`;
  fs.writeFileSync(temporaryPath, JSON.stringify(secrets), { mode: 0o600 });
  fs.renameSync(temporaryPath, secretsPath);
  return secrets;
}

function prepareBackendEnvironment(appRoot) {
  const environment = {
    ...process.env,
    NODE_ENV: "production",
    PORT: String(BACKEND_PORT),
    CORS_ORIGINS: `http://${LOCAL_HOST}:${FRONTEND_PORT}`,
  };

  const backendDir = path.join(appRoot, "backend");
  const userDataPath = app.getPath("userData");
  const seedPath = path.join(backendDir, "prisma", "offline-seed.db");
  const databasePath = ensurePersistentDatabase(userDataPath, seedPath);

  const secrets = getPersistentSecrets(userDataPath);
  environment.DATABASE_URL = toDatabaseUrl(databasePath);
  environment.JWT_SECRET = secrets.access;
  environment.JWT_REFRESH_SECRET = secrets.refresh;

  return environment;
}

function assertPortAvailable(port) {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", () => {
      reject(new Error(`Port ${port} is already in use. Close the other application and restart Gathering Hall.`));
    });
    server.listen(port, LOCAL_HOST, () => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  });
}

function startProcess(command, args, cwd, env) {
  const child = spawn(command, args, {
    cwd,
    env,
    stdio: "inherit",
    windowsHide: true,
  });
  children.push(child);
  child.on("error", (error) => console.error(`Could not start ${command}:`, error));
  child.on("exit", (code) => {
    if (code && code !== 0) {
      console.error(`Process exited with code ${code}: ${command} ${args.join(" ")}`);
    }
  });
  return child;
}

async function waitFor(url, child, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`A local service stopped before becoming ready: ${url}`);
    }
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(1000) });
      if (response.ok) return;
    } catch {
      // The service may need a moment to finish starting.
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

async function start() {
  const appRoot = app.getAppPath();
  const nodeExecutable = app.isPackaged
    ? path.join(appRoot, "runtime", "node.exe")
    : process.env.npm_node_execpath;
  const backendDir = path.join(appRoot, "backend");
  const frontendDir = path.join(appRoot, "frontend");
  const backendEntry = path.join(backendDir, "dist", "src", "server.js");
  const nextCli = require.resolve("next/dist/bin/next", { paths: [appRoot] });
  const backendEnvironment = prepareBackendEnvironment(appRoot);
  const frontendEnvironment = {
    ...process.env,
    NODE_ENV: "production",
  };

  if (
    !nodeExecutable ||
    !fs.existsSync(nodeExecutable) ||
    !fs.existsSync(backendEntry) ||
    !fs.existsSync(path.join(frontendDir, ".next", "BUILD_ID"))
  ) {
    throw new Error("The application build is incomplete. Rebuild the desktop installer.");
  }

  await assertPortAvailable(BACKEND_PORT);
  await assertPortAvailable(FRONTEND_PORT);

  const backend = startProcess(nodeExecutable, [backendEntry], backendDir, backendEnvironment);
  await waitFor(`http://${LOCAL_HOST}:${BACKEND_PORT}/api/health/database`, backend);

  const frontend = startProcess(
    nodeExecutable,
    [nextCli, "start", "--hostname", LOCAL_HOST, "--port", String(FRONTEND_PORT)],
    frontendDir,
    frontendEnvironment
  );
  await waitFor(`http://${LOCAL_HOST}:${FRONTEND_PORT}`, frontend);

  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 700,
    autoHideMenuBar: true,
    icon: path.join(__dirname, "..", "build", "icon.ico"),
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  await mainWindow.loadURL(`http://${LOCAL_HOST}:${FRONTEND_PORT}`);
  mainWindow.on("closed", () => {
    mainWindow = undefined;
  });
}

if (app.requestSingleInstanceLock()) {
  app.on("second-instance", () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady()
    .then(start)
    .catch((error) => {
      console.error("Gathering Hall startup failed:", error);
      dialog.showErrorBox("Gathering Hall failed to start", error.message);
      app.quit();
    });
} else {
  console.error("Gathering Hall is already running.");
  app.quit();
}

app.on("window-all-closed", () => app.quit());
app.on("before-quit", () => {
  for (const child of children) child.kill();
});
