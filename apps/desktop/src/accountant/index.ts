/**
 * MarketPro Accountant: программа бухгалтера для Windows. Все магазины бухгалтера в одном окне, без кассы и её базы.
 * Сами разделы приходят с сайта, поэтому обновлять программу ради них не нужно.
 */
import { BrowserWindow, app, type Session } from "electron";
import { autoUpdater } from "electron-updater";
import { cabinetSession, guardCabinet } from "../main/cabinet.js";
import { dt } from "../renderer/i18n.js";
import { cloudOrigin } from "../shared/cloud-url.js";
import { dataFolder, storeBuild } from "../shared/store-build.js";
import { updateFeedUrl, updateHeaders } from "../shared/update-feed.js";
import { AccountantTunnel } from "./tunnel.js";

const RETRY_MS = 10_000;
const UPDATE_EVERY_MS = 4 * 3_600_000;
const origin = cloudOrigin(app.isPackaged ? null : process.env.MARKETPRO_URL);
const start = `${origin}/accountant`;

/** Нет связи: вместо пустого окна два слова на обоих языках. Как только сайт ответит, откроется он. */
function offlinePage(): string {
  const text = (["hy", "ru"] as const).map((locale) => `<p>${dt(locale, "accountant.offline")}</p>`).join("");
  return `data:text/html;charset=utf-8,${encodeURIComponent(`<!doctype html><meta charset="utf-8"><title>MarketPro</title><style>body{display:grid;place-content:center;height:96vh;margin:0;background:#081122;color:#dbe6ff;font:18px/1.5 "Segoe UI",sans-serif;text-align:center}p{margin:6px 24px}</style>${text}`)}`;
}

function openWindow(): BrowserWindow {
  const ses = cabinetSession("persist:accountant", origin);
  ses.setUserAgent(`${ses.getUserAgent()} MarketProAccountant/${app.getVersion()}`);
  const window = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 380,
    show: false,
    autoHideMenuBar: true,
    title: "MarketPro",
    backgroundColor: "#081122",
    webPreferences: { session: ses, contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  guardCabinet(window.webContents, origin);
  let retry: NodeJS.Timeout | null = null;
  window.webContents.on("did-fail-load", (_event, code, _text, _url, mainFrame) => {
    // -3: сайт сам перешёл на другую страницу
    if (!mainFrame || code === -3 || window.isDestroyed()) return;
    void window.loadURL(offlinePage());
    if (retry) clearTimeout(retry);
    retry = setTimeout(() => {
      if (!window.isDestroyed()) void window.loadURL(start).catch(() => undefined);
    }, RETRY_MS);
  });
  window.on("closed", () => {
    if (retry) clearTimeout(retry);
  });
  void window.loadURL(start).catch(() => undefined);
  window.maximize();
  window.show();
  new AccountantTunnel((path, init) => ses.fetch(`${origin}${path}`, init)).start();
  return window;
}

/** Новая версия качается в фоне и ставится, когда программу закрыли. */
function keepUpdated(session: Session): void {
  if (!app.isPackaged || storeBuild()) return;
  autoUpdater.setFeedURL({ provider: "generic", url: updateFeedUrl(origin), channel: "accountant" });
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on("error", () => undefined);
  // новую версию сайт отдаёт только вошедшему бухгалтеру: передаём тот же вход, что у окна
  const check = async () => {
    const [entry] = await session.cookies.get({ url: origin, name: "mp_accountant" });
    const headers = updateHeaders(entry && decodeURIComponent(entry.value));
    if (!headers) return;
    autoUpdater.requestHeaders = headers;
    await autoUpdater.checkForUpdates();
  };
  const quietly = () => void check().catch(() => undefined);
  setTimeout(quietly, 20_000);
  setInterval(quietly, UPDATE_EVERY_MS);
}

app.setPath("userData", dataFolder(app.getPath("userData")));
if (!app.requestSingleInstanceLock()) app.quit();
else {
  let window: BrowserWindow | null = null;
  // в Store значок на панели задач задаёт сам пакет
  if (!storeBuild()) app.setAppUserModelId("am.marketpro.accountant");
  app.on("second-instance", () => {
    if (window?.isMinimized()) window.restore();
    window?.focus();
  });
  app.on("window-all-closed", () => app.quit());
  void app.whenReady().then(() => {
    window = openWindow();
    keepUpdated(window.webContents.session);
  });
}
