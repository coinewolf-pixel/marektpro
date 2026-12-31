import { EventEmitter } from "node:events";
import { beforeEach, describe, expect, it, vi } from "vitest";

const cookies: Array<Record<string, any>> = [];
const partitions: string[] = [];
let permission: ((contents: unknown, name: string, answer: (ok: boolean) => void, details: { requestingUrl: string }) => void) | null = null;
const external = vi.fn();
const windows: FakeWindow[] = [];
let offline = false;

class FakeWindow extends EventEmitter {
  webContents = Object.assign(new EventEmitter(), { opener: null as any, setWindowOpenHandler(handler: unknown) { this.opener = handler; } });
  urls: string[] = [];
  dead = false;
  constructor(readonly options: any) {
    super();
    windows.push(this);
  }
  async loadURL(url: string) {
    if (offline) throw Object.assign(new Error("net"), { code: "ERR_INTERNET_DISCONNECTED" });
    this.urls.push(url);
  }
  visible = false;
  isDestroyed() { return this.dead; }
  isVisible() { return this.visible; }
  destroy() { this.dead = true; this.emit("closed"); }
  maximize() {}
  show() { this.visible = true; }
  focus() {}
}

vi.mock("electron", () => ({
  BrowserWindow: FakeWindow,
  shell: { openExternal: external },
  session: {
    fromPartition: (name: string) => {
      partitions.push(name);
      return {
        cookies: {
          set: async (cookie: any) => void cookies.push({ ...cookie, partition: name }),
          get: async ({ name: wanted }: any) => cookies.filter((c) => c.partition === name && c.name === wanted),
        },
        setPermissionRequestHandler: (handler: typeof permission) => { permission = handler; },
      };
    },
  },
}));

const { closeCabinet, offlinePage, openCabinet } = await import("../main/cabinet");
const token = (userId: string, exp: number) => `${Buffer.from(JSON.stringify({ userId, exp })).toString("base64url")}.sign`;
const input = (values: object = {}) => ({ parent: null, cloudUrl: "https://marketpro.am", page: "home" as const, userId: "u1", token: token("u1", Date.now() + 1e9), locale: "hy" as const, ...values });
const sessions = () => cookies.filter((c) => c.name === "mp_session");

describe("the site's cabinet inside the till program", () => {
  beforeEach(() => {
    closeCabinet();
    cookies.length = partitions.length = windows.length = 0;
    offline = false;
    external.mockClear();
  });

  it("opens signed in for the person who connected the till, in a page that knows nothing about the till", async () => {
    await openCabinet(input());
    expect(windows[0]!.urls).toEqual(["https://marketpro.am/app"]);
    expect(windows[0]!.options.webPreferences).toMatchObject({ contextIsolation: true, nodeIntegration: false, sandbox: true });
    expect(windows[0]!.options.webPreferences).not.toHaveProperty("preload");
    expect(sessions()).toMatchObject([{ value: expect.stringContaining(".sign"), httpOnly: true, secure: true, partition: "persist:cabinet-u1" }]);
    // второе нажатие не плодит окна
    await openCabinet(input({ page: "tax" }));
    expect(windows).toHaveLength(1);
    expect(windows[0]!.urls.at(-1)).toBe("https://marketpro.am/app/settings#e-invoicing");
  });

  it("never gives one person another's session, nor an expired one", async () => {
    await openCabinet(input({ userId: "u2" }));
    await openCabinet(input({ userId: "u3", token: token("u3", Date.now() - 1) }));
    await openCabinet(input({ userId: "u4", token: "garbage" }));
    expect(sessions()).toEqual([]);
    expect(partitions).toEqual(["persist:cabinet-u2", "persist:cabinet-u3", "persist:cabinet-u4"]);
    expect(windows.map((w) => w.dead)).toEqual([true, true, false]);
  });

  it("stays on the site: everything else goes to the browser, dangerous links nowhere", async () => {
    await openCabinet(input());
    const contents = windows[0]!.webContents;
    const go = (url: string) => {
      const event = { preventDefault: vi.fn() };
      contents.emit("will-navigate", event, url);
      return event.preventDefault.mock.calls.length > 0;
    };
    expect(go("https://marketpro.am/app/money")).toBe(false);
    expect(go("https://marketpro.am.evil.example/app")).toBe(true);
    expect(go("file:///C:/Windows/win.ini")).toBe(true);
    expect(external.mock.calls).toEqual([["https://marketpro.am.evil.example/app"]]);
    expect(contents.opener({ url: "https://marketpro.am/legal/offer" }).action).toBe("allow");
    expect(contents.opener({ url: "javascript:alert(1)" }).action).toBe("deny");
    const asked: boolean[] = [];
    permission!(null, "media", (ok) => asked.push(ok), { requestingUrl: "https://marketpro.am/app/stock" });
    permission!(null, "media", (ok) => asked.push(ok), { requestingUrl: "https://other.example/" });
    permission!(null, "geolocation", (ok) => asked.push(ok), { requestingUrl: "https://marketpro.am/app" });
    expect(asked).toEqual([true, false, false]);
  });

  it("says there is no connection instead of showing an empty window", async () => {
    offline = true;
    await expect(openCabinet(input())).rejects.toThrow("CABINET_OFFLINE");
    expect(windows[0]!.dead).toBe(true);
    offline = false;
    await openCabinet(input());
    expect(windows).toHaveLength(2);
  });

  it("offers the way back to the till when the connection is lost later", async () => {
    await openCabinet(input({ locale: "ru" }));
    const { urls, webContents } = windows[0]!;
    const fail = (code: number, url: string, main = true) => webContents.emit("did-fail-load", {}, code, "", url, main);
    // страница сама отменила переход, не загрузилась картинка внутри: это не обрыв
    fail(-3, "https://marketpro.am/app/money");
    fail(-106, "https://marketpro.am/logo.svg", false);
    expect(urls).toHaveLength(1);
    fail(-106, "https://marketpro.am/app/money?from=1&to=2");
    expect(urls).toHaveLength(2);
    const page = decodeURIComponent(urls[1]!.slice(urls[1]!.indexOf(",") + 1));
    expect(page).toContain("Вернуться в кассу");
    expect(page).toContain("window.close()");
    expect(page).toContain("https://marketpro.am/app/money?from=1&amp;to=2");
    expect(decodeURIComponent(offlinePage("https://marketpro.am/app", "hy"))).toContain("Վերադառնալ դրամարկղ");
  });
});
