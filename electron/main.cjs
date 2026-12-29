const { app, BrowserWindow, dialog } = require("electron");
const { spawn } = require("node:child_process");
const path = require("node:path");

const children = [];
let mainWindow;

function waitFor(url, timeoutMs = 30000) {
  return new Promise((resolve, reject) => {
    const startedAt = Date.now();
    const interval = setInterval(async () => {
      try {
        const response = await fetch(url);
        if (response.ok) {
          clearInterval(interval);
          resolve();
        }
      } catch {
        if (Date.now() - startedAt > timeoutMs) {
          clearInterval(interval);
          reject(new Error(`Timed out waiting for ${url}`));
        }
      }
    }, 250);
  });
}

function startProcess(command, args, cwd) {
  const child = spawn(command, args, {
    cwd,
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: "1",
      NODE_ENV: "production",
    },
    stdio: "inherit",
  });
  children.push(child);
  child.on("exit", (code) => {
    if (code && code !== 0) {
      console.error(`Process exited with code ${code}: ${command} ${args.join(" ")}`);
    }
  });
  return child;
}

async function start() {
  const appRoot = app.isPackaged
    ? path.dirname(process.resourcesPath)
    : path.resolve(__dirname, "..");
  const frontendDir = path.join(appRoot, "frontend");
  const backendEntry = path.join(appRoot, "backend", "dist", "src", "server.js");
  const nextCli = require.resolve("next/dist/bin/next", { paths: [appRoot] });

  startProcess(process.execPath, [backendEntry], path.join(appRoot, "backend"));
  startProcess(process.execPath, [nextCli, "start", "-p", "3000"], frontendDir);

  await waitFor("http://127.0.0.1:3000");

  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 700,
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  await mainWindow.loadURL("http://127.0.0.1:3000");
  mainWindow.on("closed", () => {
    mainWindow = undefined;
  });
}

app.whenReady()
  .then(start)
  .catch((error) => {
    dialog.showErrorBox("Gathering Hall failed to start", error.message);
    app.quit();
  });

app.on("window-all-closed", () => app.quit());
app.on("before-quit", () => {
  for (const child of children) {
    child.kill();
  }
});
