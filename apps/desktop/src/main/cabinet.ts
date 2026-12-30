import { BrowserWindow, session, shell, type Session, type WebContents } from "electron";
import type { Locale } from "@marketpro/shared";
import { cabinetUrl, cloudOrigin, type CabinetPage } from "../shared/cloud-url.js";

/**
 * Кабинет сайта в окне программы: отчёты, деньги, поставщики, e-Invoicing. Касса под ним продолжает работать.
 * У каждого сотрудника свои cookie. Окно ходит только по сайту MarketPro и ничего не знает о кассе: preload у него нет.
 */

const SESSION_COOKIE = "mp_session";
const LOCALE_COOKIE = "mp_locale";
/** Сюда уходит форма оплаты с сайта. */
const PAY_ORIGIN = "https://banking.idram.am";
const ALLOWED = new Set(["media", "clipboard-sanitized-write", "fullscreen"]);

let open: { window: BrowserWindow; userId: string } | null = null;

const originOf = (url: string): string => (URL.canParse(url) ? new URL(url).origin : "");

/** Чужие ссылки открывает обычный браузер, и только безопасные. */
function outside(url: string): void {
  if (/^(https|mailto|tel):/i.test(url)) void shell.openExternal(url);
}

/** Держит окно и всё, что из него открылось, в пределах сайта. */
export function guardCabinet(contents: WebContents, origin: string): void {
  const inside = (url: string) => originOf(url) === origin || originOf(url) === PAY_ORIGIN;
  const stay = (event: { preventDefault(): void }, url: string) => {
    if (inside(url)) return;
    event.preventDefault();
    outside(url);
  };
  contents.on("will-navigate", stay);
  contents.on("will-redirect", stay);
  contents.setWindowOpenHandler(({ url }) => {
    if (inside(url) || url === "about:blank") return { action: "allow", overrideBrowserWindowOptions: { autoHideMenuBar: true } };
    outside(url);
    return { action: "deny" };
  });
  contents.on("did-create-window", (child) => guardCabinet(child.webContents, origin));
}

export function cabinetSession(partition: string, origin: string): Session {
  const ses = session.fromPartition(partition);
  // камера нужна сканеру на странице, остального сайт не просит
  ses.setPermissionRequestHandler((_contents, permission, answer, details) => answer(ALLOWED.has(permission) && originOf(details.requestingUrl) === origin));
  return ses;
}

/** Чья это сессия и действует ли она ещё. Подпись проверит сайт. */
function ownerOf(token: string): string | null {
  try {
    const { userId, exp } = JSON.parse(Buffer.from(token.split(".")[0] ?? "", "base64url").toString("utf8")) as { userId?: string; exp?: number };
    return userId && Number(exp) > Date.now() + 60_000 ? userId : null;
  } catch {
    return null;
  }
}

export interface CabinetInput {
  parent: BrowserWindow | null;
  cloudUrl: string;
  page: CabinetPage;
  userId: string;
  /** Сессия, с которой подключали кассу: её хозяину второй раз пароль вводить не нужно. */
  token: string;
  locale: Locale;
}

export async function openCabinet({ parent, cloudUrl, page, userId, token, locale }: CabinetInput): Promise<void> {
  const origin = cloudOrigin(cloudUrl);
  const url = cabinetUrl(page, cloudUrl);
  if (open && open.userId !== userId) closeCabinet();
  if (open) {
    if (page !== "home") await load(open.window, url);
    open.window.show();
    return open.window.focus();
  }

  const ses = cabinetSession(`persist:cabinet-${userId}`, origin);
  const secure = origin.startsWith("https:");
  await ses.cookies.set({ url: origin, name: LOCALE_COOKIE, value: locale, path: "/", sameSite: "lax", secure, expirationDate: Date.now() / 1000 + 365 * 86400 });
  const [kept] = await ses.cookies.get({ url: origin, name: SESSION_COOKIE });
  if (!kept && ownerOf(token) === userId) await ses.cookies.set({ url: origin, name: SESSION_COOKIE, value: token, path: "/", httpOnly: true, sameSite: "lax", secure });

  const window = new BrowserWindow({
    ...(parent ? { parent } : {}),
    width: 1366,
    height: 860,
    show: false,
    autoHideMenuBar: true,
    title: "MarketPro",
    backgroundColor: "#081122",
    webPreferences: { session: ses, contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  const mine = { window, userId };
  open = mine;
  guardCabinet(window.webContents, origin);
  window.on("closed", () => {
    if (open === mine) open = null;
    // сканер снова пишет в кассу
    if (parent && !parent.isDestroyed()) parent.focus();
  });
  try {
    await load(window, url);
  } catch (error) {
    if (!window.isDestroyed()) window.destroy();
    throw error;
  }
  window.maximize();
  window.show();
}

async function load(window: BrowserWindow, url: string): Promise<void> {
  try {
    await window.loadURL(url);
  } catch (error) {
    // сайт сам увёл на другую страницу, например на вход
    if ((error as { code?: string }).code === "ERR_ABORTED") return;
    throw new Error("CABINET_OFFLINE");
  }
}

/** За кассой другой человек: чужой кабинет открытым не остаётся. */
export function closeCabinet(): void {
  const window = open?.window;
  open = null;
  if (window && !window.isDestroyed()) window.destroy();
}
