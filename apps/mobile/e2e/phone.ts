/**
 * Проверка собранного приложения на настоящем Android (эмулятор в GitHub Actions):
 * вход, продажа, чек на ՀԴՄ по TCP, отправка в кабинет, перезапуск без потери данных, внешний сканер, камера.
 * ՀԴՄ и сайт здесь ненастоящие и работают на компьютере, телефон видит его по адресу 10.0.2.2.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { _android, type Page } from "playwright";
import { HDM_OP } from "@marketpro/hdm-protocol";
import { FakeHdm } from "../../desktop/src/__tests__/fake-hdm";
import { plugScanner } from "./hid-scanner";

const APP = "am.marketpro.pos";
const HOST = "10.0.2.2";
const APK = process.argv[2]!;
const adb = (...args: string[]) => execFileSync("adb", args, { encoding: "utf8" });

const product = (id: string, name: string, price: number, code: string) => ({
  id, sku: id, nameHy: name, nameRu: name, adgCode: "1905", dep: 1, unit: "հատ", salePriceAmd: price, costPriceAmd: 100.5, stockQty: 10, minStockQty: 0, isActive: true, isQuickTile: true, barcodes: [code], updatedAt: new Date().toISOString(),
});
const seat = { id: "till-1", publicId: "MP-T-1", name: "Телефон", branchId: "br-1", status: "active", deviceId: null };
const store = { id: "store-1", publicId: "MP-ST-1", name: "Тест", syncToken: "tok" };
const branch = { id: "br-1", publicId: "MP-B-1", name: "Главный" };
const catalog = Array.from({ length: 20_000 }, (_, i) => ({ id: `c${i}`, barcode: String(4_000_000_000_000 + i), nameHy: `Ապրանք ${i}`, nameRu: `Товар ${i}`, unit: "հատ", atgCode: "1905", categoryHy: "", categoryRu: "", industry: "grocery", defaultQuickTile: false }));
const events: Array<{ eventType: string; payload: Record<string, unknown> }> = [];

const answers: Record<string, (body: any) => unknown> = {
  "/api/desktop/login": () => ({ token: "session", user: { id: "u1", name: "Арам", role: "owner", email: "a@b.am" }, store, branches: [branch], terminals: [seat] }),
  "/api/desktop/bind-terminal": () => ({ store, terminal: { ...seat, bindToken: "bind" }, syncToken: "tok" }),
  "/api/desktop/bootstrap": () => ({ store, branch, terminal: { ...seat, bindToken: "bind" }, syncToken: "tok", products: [product("bread", "Հաց", 250.5, "4850001000037"), product("milk", "Կաթ", 520, "4850001000013")], staff: [{ id: "u1", nameHy: "Արամ", nameRu: "Арам", role: "owner", pinHash: null }] }),
  "/api/sync/push": (body) => {
    events.push(...body.events);
    return { acceptedKeys: body.events.map((event: { idempotencyKey: string }) => event.idempotencyKey) };
  },
  "/api/sync/bind": () => ({}),
  "/api/sync/pull": () => ({ products: [], features: ["stock"], serverTime: new Date().toISOString(), masterCatalog: catalog, catalogVersion: "1" }),
  "/api/contacts": () => ({ phone: "", whatsapp: "", telegram: "", email: "help@shop.test" }),
};
const site = http.createServer((request, response) => {
  const chunks: Buffer[] = [];
  request.on("data", (chunk: Buffer) => chunks.push(chunk)).on("end", () => {
    const answer = answers[new URL(request.url!, "http://site").pathname];
    if (!answer) return response.writeHead(404).end("{}");
    response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(answer(chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : null)));
  });
});

async function until<T>(what: string, check: () => T | Promise<T>, seconds = 60): Promise<NonNullable<T>> {
  for (let i = 0; i < seconds * 2; i++) {
    const value = await Promise.resolve(check()).catch(() => null);
    if (value) return value as NonNullable<T>;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`Не дождались: ${what}`);
}

const hdm = new FakeHdm({});

async function main(): Promise<void> {
  await hdm.start();
  await new Promise<void>((resolve) => site.listen(0, "127.0.0.1", resolve));
  const cloudUrl = `http://${HOST}:${(site.address() as AddressInfo).port}`;

  mkdirSync("e2e-shots", { recursive: true });
  const [device] = await _android.devices();
  assert(device, "Нет устройства Android");
  adb("install", "-r", APK);
  adb("shell", "pm", "grant", APP, "android.permission.CAMERA");

  const open = async (): Promise<Page> => {
    adb("shell", "am", "start", "-n", `${APP}/.MainActivity`);
    const page = await (await device.webView({ pkg: APP })).page();
    page.on("pageerror", (error) => console.log("ошибка страницы:", error.message));
    return page;
  };
  const shot = (name: string) => device.screenshot({ path: `e2e-shots/${name}.png` });
  const pin = async (page: Page) => {
    for (const digit of "3333") await page.locator(".pin-pad button", { hasText: digit }).first().click();
    await page.locator(".auth-card .primary").click();
  };

  let page = await open();
  await page.locator("#login-email").waitFor({ timeout: 60_000 });
  await shot("1-login");
  await page.locator("#login-email").fill("a@b.am");
  await page.locator("#login-password").fill("secret1");
  await page.locator(".auth-links .ghost").last().click();
  await page.locator("#login-server").fill(cloudUrl);
  await page.locator(".auth-form .primary").click();
  await page.locator("#pin-confirm").waitFor({ timeout: 60_000 });
  await page.locator("#pin-input").fill("3333");
  await page.locator("#pin-confirm").fill("3333");
  await page.locator(".auth-card .primary").click();
  await page.locator(".till-dock").waitFor({ timeout: 60_000 });
  console.log("вход выполнен");

  const started = Date.now();
  await until("общий каталог в базе", () => page.evaluate(() => (JSON.parse((window as any).MpNative.sql("SELECT COUNT(*) FROM master_catalog", "[]")) as { r: number[][] }).r[0]![0] === 20_000), 90);
  console.log(`каталог из 20 000 товаров записан, ждали ${Date.now() - started} мс`);

  await page.evaluate(([port]) => (window as any).marketpro.saveSettings({ hdmHost: "10.0.2.2", hdmPort: port, hdmPassword: "hdm-pass", locale: "ru", printerHost: "" }), [hdm.port] as const);
  await page.locator(".till-dock .accent").click();
  await page.locator(".good").first().click();
  await page.locator(".good").nth(1).click();
  await shot("2-cart");
  await page.locator(".till-dock .primary").click();
  await shot("3-pay");
  await page.locator(".pay-now").click();
  await page.locator(".till-main .success-banner").waitFor({ timeout: 60_000 });
  await shot("4-done");
  assert.equal(hdm.sales.length, 1);
  assert.equal(hdm.sales[0]!.total, 770.5);
  assert.equal(hdm.sales[0]!.cash, 770.5);
  console.log("чек напечатан на ՀԴՄ:", JSON.stringify(hdm.sales[0]));

  const sale = await until("продажа в кабинете", () => events.find((event) => event.eventType === "SALE_COMPLETED"));
  assert.equal(sale.payload.totalAmd, 770.5);
  console.log("продажа пришла в кабинет");

  // телефон выключился посреди дня: чеки и смена на месте, ՀԴՄ снова отвечает
  adb("shell", "am", "force-stop", APP);
  await until("приложение закрылось", () => device.webViews().length === 0, 20);
  page = await open();
  await page.locator(".pin-pad").waitFor({ timeout: 60_000 });
  await pin(page);
  await page.locator(".till-dock .primary").waitFor({ timeout: 60_000 });
  assert.equal(await page.evaluate(async () => (await (window as any).marketpro.listReceipts()).length), 1);
  hdm.dropAfterPrint = true;
  await page.locator(".good").first().click();
  await page.locator(".till-dock .primary").click();
  await page.locator(".methods button").nth(1).click();
  await page.locator(".pay-now").click();
  await until("второй чек после обрыва связи", () => page.evaluate(async () => (await (window as any).marketpro.listReceipts()).length === 2));
  assert.equal(hdm.sales.length, 2, "после обрыва связи чек не должен печататься второй раз");
  console.log("обрыв связи после печати: чек один, касса его нашла");

  // сканер подключён к самому телефону: Bluetooth или USB через переходник
  const rows = page.locator(".cart-row");
  const GS = "\u001d";
  const pack = (serial: string) => `0104850001000013215${serial}${GS}93dGVz`;
  await until("касса готова к новому чеку", async () => (await rows.count()) === 0);
  const scanner = await plugScanner();
  // если касса прочитает код не так, в журнале видно каждое нажатие и его время
  await page.evaluate(() => {
    const log = ((window as any).keyLog = [] as string[]);
    window.addEventListener("keydown", (event) => log.push(`${event.key} ${Math.round(event.timeStamp)}/${Math.round(performance.now())}`), true);
  });
  const scanned = async (what: string, check: () => Promise<boolean>) => {
    try {
      await until(what, check, 20);
    } catch (error) {
      console.log("нажатия:", (await page.evaluate(() => (window as any).keyLog)).join(" | "));
      console.log("поля:", await page.evaluate(() => [...document.querySelectorAll("input")].map((input) => input.value).join(" | ")));
      throw error;
    }
    await page.evaluate(() => void ((window as any).keyLog.length = 0));
  };
  scanner.scan("4850001000013");
  await scanned("товар от сканера в чеке", async () => (await rows.count()) === 1);
  scanner.scan(pack("AbC!12"));
  await scanned("QR той же пачки", async () => /1\/1/.test(await rows.first().innerText()));
  // тот же разделитель другой клавишей: так настроена часть сканеров
  scanner.scan(pack("xYz/34"), "F8");
  await scanned("вторая пачка по одному QR", async () => /2\/2/.test(await rows.first().innerText()));
  await shot("5-scanner");
  await page.locator(".till-dock .primary").click();
  await page.locator(".pay-now").click();
  await until("чек по сканеру", () => hdm.sales.length === 3);
  assert.deepEqual(hdm.requests.filter((request) => request.op === HDM_OP.SALE_RECEIPT).at(-1)!.body.eMarks, [pack("AbC!12"), pack("xYz/34")]);

  // очередь у кассы: двадцать товаров подряд, ни одного промаха
  for (let i = 1; i <= 20; i++) {
    scanner.scan(i % 2 ? "4850001000037" : "4850001000013");
    await new Promise((resolve) => setTimeout(resolve, 400));
  }
  await scanned("двадцать сканов подряд", async () => {
    const qty = await page.locator(".cart-row input").evaluateAll((inputs) => inputs.map((input) => (input as HTMLInputElement).value));
    return (await rows.count()) === 2 && qty.filter((value) => value === "10").length === 2;
  });
  // сканер проснулся и потерял первую цифру: новый товар с чужим кодом предлагать нельзя
  scanner.scan("850001000013");
  await scanned("обрывок кода не принят", async () => (await page.getByText("прочитан не полностью").count()) > 0 && (await page.locator(".drawer, [role=dialog]").count()) === 0);
  await shot("6-odd-code");
  scanner.unplug();
  console.log("внешний сканер: штрихкод и QR маркировки дошли до ՀԴՄ без искажений");

  await page.locator(".till-main .camera-btn").click();
  await until("видео с камеры", () => page.evaluate(() => (document.querySelector<HTMLVideoElement>(".camera-scan video")?.videoWidth ?? 0) > 0));
  await shot("7-camera");
  adb("shell", "input", "keyevent", "KEYCODE_BACK");
  await until("«Назад» закрывает камеру", async () => (await page.locator(".camera-scan").count()) === 0, 10);
  const info = await page.evaluate(() => [navigator.userAgent, (window as any).MpNative.info(), (window as any).MpNative.networks()]);
  console.log(info.join("\n"));

  await device.close();
  await hdm.stop();
  site.close();
}

main().then(
  () => process.exit(0),
  (error: unknown) => {
    console.error(error);
    console.log("команды ՀԴՄ:", hdm.requests.map((request) => `${request.op}:${request.code}`).join(" "));
    try {
      console.log(execFileSync("sh", ["-c", "adb shell dumpsys connectivity | grep -E 'NetworkAgentInfo\\{' | cut -c1-260 | head -8"], { encoding: "utf8" }));
      execFileSync("sh", ["-c", "mkdir -p e2e-shots; adb exec-out screencap -p > e2e-shots/failed.png; adb logcat -d -t 400 > e2e-shots/logcat.txt"]);
    } catch {
      // снимок не удался: причина уже выше
    }
    process.exit(1);
  }
);
