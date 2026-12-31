/**
 * Electron Main Process Entrypoint.
 * Owns: SQLite database (WAL), LAN TCP ՀԴՄ client, Serial Scales, ESC/POS Thermal Printer,
 * IPC handlers (RBAC-enforced), and Background Outbox Sync Worker.
 */
import { app, BrowserWindow } from "electron";
import path from "node:path";
import { createRuntime } from "./runtime.js";
import { registerIpc } from "./ipc.js";
import { AppUpdater } from "./updater.js";
import { dataFolder } from "../shared/store-build.js";

export const DESKTOP_APP_NAME = "MarketPro POS";
export const SYNC_INTERVAL_MS = 15_000;

let mainWindow: BrowserWindow | null = null;

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    fullscreen: true,
    autoHideMenuBar: true,
    title: DESKTOP_APP_NAME,
    backgroundColor: "#081122",
    webPreferences: {
      preload: path.join(__dirname, "../preload/index.js"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  void mainWindow.loadFile(path.join(__dirname, "../renderer/index.html"));
}

app.setPath("userData", dataFolder(app.getPath("userData")));

// вторая касса на том же компьютере работала бы с той же базой и с тем же ՀԴՄ: вместо неё показываем открытую
if (!app.requestSingleInstanceLock()) app.exit();
app.on("second-instance", () => {
  if (mainWindow?.isMinimized()) mainWindow.restore();
  mainWindow?.focus();
});

void app.whenReady().then(async () => {
  const runtime = await createRuntime();
  const updater = new AppUpdater(() => runtime.db.getSettings().cloudUrl);
  registerIpc(runtime, updater);
  createWindow();
  updater.start();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});
