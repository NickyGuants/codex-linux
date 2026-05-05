import { app, BrowserWindow, shell } from "electron";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CodexDesktopApp } from "./app.js";
import { registerIpc } from "./ipc/register.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const desktopApp = new CodexDesktopApp();

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
}

app.on("second-instance", () => {
  const window = BrowserWindow.getAllWindows()[0];
  if (window) {
    if (window.isMinimized()) window.restore();
    window.focus();
  }
});

app.whenReady().then(async () => {
  registerIpc(desktopApp);
  await desktopApp.init();
  createWindow();
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});

app.on("before-quit", () => {
  void desktopApp.shutdown();
});

function createWindow(): void {
  const window = new BrowserWindow({
    width: 1320,
    height: 860,
    minWidth: 980,
    minHeight: 680,
    title: "Codex Linux Desktop",
    webPreferences: {
      preload: path.join(__dirname, "..", "preload", "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  desktopApp.registerWindow(window);

  window.webContents.setWindowOpenHandler(({ url }) => {
    if (isAllowedAppUrl(url)) {
      void shell.openExternal(url);
    }
    return { action: "deny" };
  });

  if (!app.isPackaged && process.env.VITE_DEV_SERVER_URL !== undefined) {
    void window.loadURL(process.env.VITE_DEV_SERVER_URL);
  } else {
    void window.loadFile(path.join(__dirname, "..", "renderer", "index.html"));
  }

  if (process.env.CODEX_DESKTOP_SMOKE === "1") {
    window.webContents.once("did-finish-load", () => {
      void window.webContents
        .executeJavaScript("Boolean(window.codexLinux && document.querySelector('.mac-shell, .settings-shell'))")
        .then((ok) => {
          console.log(ok ? "Electron smoke passed: preload and renderer loaded" : "Electron smoke failed: renderer contract missing");
          app.exit(ok ? 0 : 1);
        })
        .catch((error) => {
          console.error(error);
          app.exit(1);
        });
    });
  }
}

function isAllowedAppUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && /(^|\.)((openai|auth0)\.com|developers\.openai\.com|help\.openai\.com|platform\.openai\.com|chatgpt\.com)$/.test(url.hostname);
  } catch {
    return false;
  }
}
