import { zipSync, strToU8 } from "fflate";
import { beforeEach, expect, it, vi } from "vitest";

vi.mock("../mailer", async (original) => ({ ...(await original<typeof import("../mailer")>()), mailConfigured: async () => false }));

const { POST } = await import("../../app/api/admin/payments/statement/route");
const { ADMIN_COOKIE, signAdminSession } = await import("../admin");
const { applyStatement, cellAmount, statementRows } = await import("../bank-statement");
const { cancelInvoice, createInvoice, getInvoiceByBillNo, getSubscription, registerStore } = await import("../domain");
const { resetFileStoreForTestsAsync } = await import("../file-store");
const { emptyDatabase } = await import("../types");

let seq = 0;
async function bill() {
  const n = ++seq;
  const { organizationId } = await registerStore({
    storeName: `Shop ${n}`, ownerName: "Owner", phone: `0977${String(n).padStart(5, "0")}`, email: `s${n}@shop.am`, password: "secret1",
    taxRegime: "turnover", defaultDep: 1, consent: true, tin: String(40000000 + n),
  });
  const invoice = await createInvoice(organizationId, "start", "bank");
  return { ...invoice, digits: invoice.billNo.slice(2) };
}
const status = async (billNo: string) => (await getInvoiceByBillNo(billNo))!.status;

beforeEach(async () => {
  await resetFileStoreForTestsAsync(emptyDatabase());
  vi.stubEnv("SUPER_ADMIN_EMAILS", "boss@example.com");
});

it("reads the sums the way banks write them", () => {
  expect(["2,900.00", "2 900,00", "2900", "2900.0", "+2\u00a0900,00 AMD", "2.900,00 ֏", "2,900"].map(cellAmount)).toEqual(Array(7).fill(2900));
  expect(["-2900", "", "MP123456", "28.12.2026 10:00", "abc"].map(cellAmount)).toEqual([null, null, null, null, null]);
});

it("counts a payment by its number and exact sum, however the number was typed", async () => {
  const [latin, cyrillic, bare] = [await bill(), await bill(), await bill()];
  const hits = await applyStatement([
    ["Дата", "Плательщик", "Приход", "Назначение"],
    ["28.12.2026", "«Ա» ՍՊԸ", "2,900.00", `MarketPro mp ${latin.digits}`],
    ["28.12.2026", "ООО Б", "2 900,00", `оплата МР-${cyrillic.digits} за программу`],
    ["28.12.2026", "ИП В", "2900", `счёт ${bare.digits}`],
  ]);
  expect(hits.map((h) => h.state)).toEqual(["paid", "paid", "paid"]);
  for (const invoice of [latin, cyrillic, bare]) expect(await status(invoice.billNo)).toBe("paid");
  expect((await getSubscription(latin.organizationId))!.status).toBe("active");
});

it("opens nothing on a wrong sum, a cancelled or unknown number, and never pays twice", async () => {
  const [short, closed, twice] = [await bill(), await bill(), await bill()];
  await cancelInvoice(closed.billNo);
  const rows = [
    ["4000", short.billNo], ["2900", closed.billNo], ["2900", twice.billNo], ["2900", "MP999999999"],
    // чужие операции с похожими цифрами
    ["12000", `договор ${short.digits}`], ["2900", "281226"], ["-2900", short.billNo],
  ];
  const states = async () => Object.fromEntries((await applyStatement(rows)).map((h) => [h.billNo, h.state]));
  expect(await states()).toEqual({ [short.billNo]: "amount", [closed.billNo]: "closed", [twice.billNo]: "paid", MP999999999: "unknown" });
  const until = (await getSubscription(twice.organizationId))!.currentPeriodEnd;
  expect((await states())[twice.billNo]).toBe("already");
  expect((await getSubscription(twice.organizationId))!.currentPeriodEnd).toBe(until);
  expect([await status(short.billNo), await status(closed.billNo)]).toEqual(["pending", "cancelled"]);
});

it("understands Excel, CSV with a title above, and a web page saved as .xls", async () => {
  const cells = (row: string[]) => row.map((c, i) => `<c r="${"ABC"[i]}1" t="inlineStr"><is><t>${c}</t></is></c>`).join("");
  const xlsx = Buffer.from(zipSync({ "xl/worksheets/sheet1.xml": strToU8(`<worksheet><sheetData><row r="1">${cells(["28.12.2026", "2900", "MP123456"])}</row></sheetData></worksheet>`) }));
  expect(statementRows(xlsx)).toEqual([["28.12.2026", "2900", "MP123456"]]);
  expect(statementRows(Buffer.from('Քաղվածք, հաշիվ 157\n28.12.2026;"2 900,00";MP123456\n'))[1]).toEqual(["28.12.2026", "2 900,00", "MP123456"]);
  expect(statementRows(Buffer.from("<html><table><tr><td>28.12.2026</td><td><b>2,900.00</b></td><td>MP123456</td></tr></table></html>"))).toEqual([["28.12.2026", "2,900.00", "MP123456"]]);
  expect(statementRows(Buffer.from("\ufeff28.12.2026\t2900\tMP123456", "utf16le"))[0]).toEqual(["28.12.2026", "2900", "MP123456"]);
  expect(() => statementRows(Buffer.from("%PDF-1.7"))).toThrow("statement_format");
  expect(() => statementRows(Buffer.from("PK broken"))).toThrow("statement_format");
});

it("is open only to the platform owner", async () => {
  const invoice = await bill();
  const send = (cookie: string) => {
    const body = new FormData();
    body.set("file", new File([`28.12.2026;2900;${invoice.billNo}`], "s.csv"));
    return POST(new Request("https://shop.test/api/admin/payments/statement", { method: "POST", headers: { cookie }, body }));
  };
  expect((await send("")).status).toBe(403);
  expect(await status(invoice.billNo)).toBe("pending");
  expect(((await (await send(`${ADMIN_COOKIE}=${signAdminSession("boss@example.com")}`)).json()) as { hits: unknown[] }).hits).toHaveLength(1);
  expect(await status(invoice.billNo)).toBe("paid");
});
