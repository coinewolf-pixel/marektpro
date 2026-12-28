import { beforeEach, expect, it, vi } from "vitest";

interface Stored { uid: number; from: string; subject: string; source: string; flags: Set<string> }
const box = vi.hoisted(() => ({ letters: [] as Stored[], uidValidity: 1n, password: "box-secret", down: false }));
const sent = vi.hoisted(() => [] as Array<Record<string, unknown>>);
const told = vi.hoisted(() => [] as string[]);

vi.mock("imapflow", () => ({
  ImapFlow: class {
    mailbox: unknown = false;
    constructor(private readonly options: { auth: { pass: string }; secure: boolean; port: number }) {}
    on() {}
    close() {}
    async connect() {
      if (box.down) throw new Error("ECONNREFUSED");
      if (this.options.auth.pass !== box.password) throw Object.assign(new Error("no"), { authenticationFailed: true });
      expect([this.options.secure, this.options.port]).toEqual([true, 993]);
    }
    async getMailboxLock() {
      this.mailbox = { exists: box.letters.length, uidValidity: box.uidValidity, uidNext: (box.letters.at(-1)?.uid ?? 0) + 1 };
      return { release: () => undefined };
    }
    private view(l: Stored) {
      return { uid: l.uid, flags: l.flags, size: l.source.length, envelope: { from: [{ name: "Անի", address: l.from }], to: [{ address: "support@marketpro.am" }], subject: l.subject, date: new Date("2027-01-05T08:00:00Z") }, source: Buffer.from(l.source) };
    }
    async *fetch(range: string, _q: unknown, options?: { uid?: boolean }) {
      const from = Number(range.split(":")[0]);
      const chosen = options?.uid ? box.letters.filter((l) => l.uid >= from) : box.letters.slice(from - 1);
      // настоящий сервер на «N:*» всегда отдаёт хотя бы последнее письмо
      for (const l of chosen.length > 0 ? chosen : box.letters.slice(-1)) yield this.view(l);
    }
    async fetchOne(uid: string) {
      const l = box.letters.find((x) => String(x.uid) === uid);
      return l ? this.view(l) : false;
    }
    async messageFlagsAdd(uid: string, flags: string[]) {
      for (const f of flags) box.letters.find((x) => String(x.uid) === uid)?.flags.add(f);
      return true;
    }
  },
}));
vi.mock("nodemailer", () => ({ createTransport: () => ({ verify: async () => true, close: () => undefined, sendMail: async (m: Record<string, unknown>) => void sent.push(m) }) }));
vi.mock("../telegram-bot", async (original) => ({
  ...(await original<typeof import("../telegram-bot")>()),
  notifyOwner: async (compose: (t: (key: string) => string) => string) => void told.push(compose((key) => key)),
}));

const { GET, POST } = await import("../../app/api/admin/mail/route");
const { GET: getFile } = await import("../../app/api/admin/mail/file/route");
const { ADMIN_COOKIE, signAdminSession } = await import("../admin");
const { announceLetters, plainText } = await import("../mail-inbox");
const { removeMail, saveMail } = await import("../mailer");
const { resetPlatformSettingsForTests } = await import("../platform-settings");

const req = (query = "", body?: object, admin = true) =>
  new Request(`https://shop.test/api/admin/mail${query}`, { method: body ? "POST" : "GET", headers: { cookie: admin ? `${ADMIN_COOKIE}=${signAdminSession("boss@example.com")}` : "" }, body: body ? JSON.stringify(body) : undefined });
const add = (uid: number, subject: string, extra = "", text = "Բարև, ինչպե՞ս վճարել") =>
  box.letters.push({ uid, from: `a${uid}@shop.am`, subject, flags: new Set(), source: `From: a${uid}@shop.am\r\nTo: support@marketpro.am\r\nSubject: ${subject}\r\nMessage-ID: <m${uid}@shop.am>\r\n${extra || "Content-Type: text/plain; charset=utf-8\r\n"}\r\n${text}` });

beforeEach(async () => {
  await resetPlatformSettingsForTests();
  Object.assign(box, { letters: [], uidValidity: 1n, down: false });
  sent.length = told.length = 0;
  vi.stubEnv("SUPER_ADMIN_EMAILS", "boss@example.com");
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  await saveMail({ host: "mail.shop.test", port: 465, user: "support@marketpro.am", password: "box-secret" });
});

it("shows who wrote and when, opens the text and answers from the support address", async () => {
  add(1, "old");
  add(2, "Pay", "Reply-To: boss@shop.am\r\nContent-Type: text/plain; charset=utf-8\r\n");
  const list = (await (await GET(req())).json()) as { letters: Array<Record<string, unknown>>; mailbox: string };
  expect(list.mailbox).toBe("support@marketpro.am");
  expect(list.letters.map((l) => [l.uid, l.from, l.seen])).toEqual([[2, "a2@shop.am", false], [1, "a1@shop.am", false]]);
  const { letter } = (await (await GET(req("?uid=2"))).json()) as { letter: Record<string, unknown> };
  expect(letter).toMatchObject({ text: "Բարև, ինչպե՞ս վճարել", seen: true, date: "2027-01-05T08:00:00.000Z" });
  expect(box.letters[1]!.flags.has("\\Seen")).toBe(true);

  // адрес получателя берётся из письма: подставить чужой нельзя
  const answer = await POST(req("", { uid: 2, text: "Վճարեք հաշվի համարով", to: "evil@example.com" }));
  expect(await answer.json()).toEqual({ sentTo: "boss@shop.am" });
  expect(sent[0]).toMatchObject({ to: "boss@shop.am", from: "MarketPro <support@marketpro.am>", subject: "Re: Pay", inReplyTo: "<m2@shop.am>" });
  expect(box.letters[1]!.flags.has("\\Answered")).toBe(true);
  expect((await POST(req("", { uid: 2, text: "  " }))).status).toBe(400);
  expect((await GET(req("?uid=77"))).status).toBe(404);
});

it("gives attachments only as downloads and turns a web letter into plain text", async () => {
  add(5, "Files", 'Content-Type: multipart/mixed; boundary="b"\r\n', '--b\r\nContent-Type: text/html; charset=utf-8\r\n\r\n<style>p{}</style><p>Один &amp; два</p><script>alert(1)</script>три\r\n--b\r\nContent-Type: text/html; name="x.html"\r\nContent-Disposition: attachment; filename="x.html"\r\n\r\n<b>hi</b>\r\n--b--\r\n');
  const { letter } = (await (await GET(req("?uid=5"))).json()) as { letter: { text: string; attachments: Array<{ name: string }> } };
  expect(letter.text).toMatch(/^Один & два\s+три$/);
  expect(letter.attachments.map((a) => a.name)).toEqual(["x.html"]);
  const file = await getFile(new Request("https://shop.test/api/admin/mail/file?uid=5&i=0", { headers: { cookie: `${ADMIN_COOKIE}=${signAdminSession("boss@example.com")}` } }));
  expect([file.headers.get("content-type"), file.headers.get("content-disposition")?.startsWith("attachment")]).toEqual(["application/octet-stream", true]);
  expect(plainText("a<br>b&nbsp;c&lt;d&gt;")).toBe("a\nb c<d>");
});

it("tells the owner about each new letter once and stays silent about the old ones", async () => {
  add(1, "old");
  expect(await announceLetters()).toBe(0);
  expect(await announceLetters()).toBe(0);
  add(2, "First");
  add(3, "Second");
  expect(await announceLetters()).toBe(2);
  expect(told[0]).toContain("a2@shop.am\nFirst");
  expect(await announceLetters()).toBe(0);
  for (let uid = 4; uid < 12; uid += 1) add(uid, `n${uid}`);
  told.length = 0;
  expect(await announceLetters()).toBe(8);
  expect(told).toHaveLength(6);
  // ящик пересоздали: номера писем начались заново
  Object.assign(box, { letters: [], uidValidity: 2n });
  add(1, "again");
  expect(await announceLetters()).toBe(0);
});

it("is closed to strangers and explains why the mailbox does not open", async () => {
  expect([(await GET(req("", undefined, false))).status, (await POST(req("", { uid: 1, text: "x" }, false))).status, (await getFile(new Request("https://shop.test/x"))).status]).toEqual([403, 403, 403]);
  const problem = async () => ((await (await GET(req())).json()) as { error: string }).error;
  box.password = "changed";
  expect(await problem()).toBe("mail_login");
  box.password = "box-secret";
  box.down = true;
  expect(await problem()).toBe("mail_inbox");
  await removeMail();
  expect(await problem()).toBe("mail_off");
  expect(await announceLetters()).toBe(0);
});
