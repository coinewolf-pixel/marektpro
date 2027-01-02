import { app, BrowserWindow } from "electron";
import { autoUpdater } from "electron-updater";
import { storeBuild } from "../shared/store-build.js";
import { NOT_CONNECTED, updateFeedUrl, updateHeaders, updateProblem, type UpdateState } from "../shared/update-feed.js";

const CHECK_EVERY_MS = 30 * 60 * 1000;
const FIRST_CHECK_DELAY_MS = 20_000;

/**
 * Автообновление кассы. Новая версия качается в фоне, устанавливается только по кнопке кассира
 * или при следующем закрытии программы. База (SQLite) и настройки лежат в папке пользователя,
 * установщик их не трогает. Программу из Microsoft Store обновляет сам Store. Нет интернета: проверка молча пропускается, касса работает как обычно.
 */
export class AppUpdater {
  private state: UpdateState = { status: "idle", version: null, percent: 0, current: app.getVersion(), error: null, checked: false, store: storeBuild() };
  private timer: NodeJS.Timeout | null = null;

  constructor(private readonly getSettings: () => { cloudUrl?: string; apiToken?: string }) {
    autoUpdater.autoDownload = true;
    autoUpdater.autoInstallOnAppQuit = true;
    autoUpdater.allowPrerelease = false;
    autoUpdater.on("checking-for-update", () => this.set({ status: "checking" }));
    autoUpdater.on("update-available", (info) => this.set({ status: "downloading", version: info.version, percent: 0 }));
    autoUpdater.on("update-not-available", () => this.set({ status: "idle", version: null, percent: 0, error: null, checked: true }));
    autoUpdater.on("download-progress", (p) => this.set({ status: "downloading", percent: Math.round(p.percent) }));
    autoUpdater.on("update-downloaded", (info) => this.set({ status: "ready", version: info.version, percent: 100 }));
    autoUpdater.on("error", (err) =>
      this.set(this.state.status === "ready" ? {} : { status: "idle", error: updateProblem(err) })
    );
  }

  getState(): UpdateState {
    return this.state;
  }

  start(): void {
    if (!app.isPackaged || this.state.store) return;
    setTimeout(() => void this.check(), FIRST_CHECK_DELAY_MS);
    this.timer = setInterval(() => void this.check(), CHECK_EVERY_MS);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  async check(): Promise<UpdateState> {
    if (!app.isPackaged || this.state.store || this.state.status === "downloading" || this.state.status === "ready") return this.state;
    const { cloudUrl, apiToken } = this.getSettings();
    const headers = updateHeaders(apiToken);
    if (!headers) {
      this.set({ error: NOT_CONNECTED });
      return this.state;
    }
    this.set({ error: null });
    try {
      autoUpdater.setFeedURL({ provider: "generic", url: updateFeedUrl(cloudUrl) });
      autoUpdater.requestHeaders = headers;
      await autoUpdater.checkForUpdates();
    } catch (err) {
      this.set({ status: "idle", error: updateProblem(err) });
    }
    return this.state;
  }

  install(): void {
    if (this.state.status !== "ready") return;
    this.stop();
    autoUpdater.quitAndInstall(false, true);
  }

  private set(patch: Partial<UpdateState>): void {
    this.state = { ...this.state, ...patch };
    for (const win of BrowserWindow.getAllWindows()) win.webContents.send("update:state", this.state);
  }
}
