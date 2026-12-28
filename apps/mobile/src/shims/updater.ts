import { updateFeedUrl, type UpdateState } from "../../../desktop/src/shared/update-feed";
import { native, nativeInfo } from "../native";
import { BrowserWindow } from "./electron";

const CHECK_EVERY_MS = 30 * 60 * 1000;
const FIRST_CHECK_DELAY_MS = 20_000;

const newer = (a: string, b: string) => {
  const [x, y] = [a, b].map((version) => version.split(".").map(Number));
  const at = [0, 1, 2].find((i) => (x![i] ?? 0) !== (y![i] ?? 0));
  return at !== undefined && (x![at] ?? 0) > (y![at] ?? 0);
};

/** Новая версия с marketpro.am. Приложение из Google Play обновляет сам Google Play. */
export class AppUpdater {
  private state: UpdateState = { status: "idle", version: null, percent: 0, current: nativeInfo().version, error: null, checked: false };

  constructor(private readonly getCloudUrl: () => string | undefined) {}

  getState(): UpdateState {
    return this.state;
  }

  start(): void {
    window.setTimeout(() => void this.check(), FIRST_CHECK_DELAY_MS);
    window.setInterval(() => void this.check(), CHECK_EVERY_MS);
  }

  async check(): Promise<UpdateState> {
    if (nativeInfo().fromPlay) return this.state;
    this.set({ status: "checking", error: null });
    try {
      const res = await fetch(`${updateFeedUrl(this.getCloudUrl())}/latest-android.json`, { signal: AbortSignal.timeout(10_000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const { version } = (await res.json()) as { version: string };
      const ready = newer(version, this.state.current);
      this.set({ status: ready ? "ready" : "idle", version: ready ? version : null, percent: ready ? 100 : 0, checked: true });
    } catch (err) {
      this.set({ status: "idle", error: String((err as Error)?.message ?? err).slice(0, 160) });
    }
    return this.state;
  }

  /** Телефон скачивает установщик браузером и ставит поверх: чеки и настройки остаются. */
  install(): void {
    native().openUrl(`${updateFeedUrl(this.getCloudUrl())}/MarketPro-POS.apk`);
  }

  private set(patch: Partial<UpdateState>): void {
    this.state = { ...this.state, ...patch };
    for (const page of BrowserWindow.getAllWindows()) page.webContents.send("update:state", this.state);
  }
}
