/**
 * Electron Main Process Entrypoint (Scaffold).
 * Owns: SQLite database (WAL), LAN TCP ՀԴՄ client, Serial Scales, ESC/POS Thermal Printer,
 * IPC handlers (RBAC-enforced), and Background Outbox Sync Worker.
 */
import { app, BrowserWindow } from "electron";
import path from "node:path";

export const DESKTOP_APP_NAME = "MarketPro POS";
export const SYNC_INTERVAL_MS = 15_000;

function createWindow(): void {
  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    title: DESKTOP_APP_NAME,
    webPreferences: {
      preload: path.join(__dirname, "../preload/index.js"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  void win.loadFile(path.join(__dirname, "../renderer/index.html"));
}

void app.whenReady().then(() => {
  createWindow();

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
