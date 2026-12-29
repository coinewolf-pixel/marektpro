import { createServer, type Server } from "node:http";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import next from "next";
import { aboutCopy, deleteAccountCopy, offerCopy, paymentsCopy, personalDataCopy, privacyCopy, refundCopy, termsCopy } from "../legal-copy";
import { LEGAL } from "../legal-config";

const LEGAL_PATHS = ["/legal/about", "/legal/payments", "/legal/privacy", "/legal/personal-data", "/legal/refund", "/legal/terms", "/legal/offer", "/legal/delete-account"] as const;

describe("Legal copy completeness", () => {
  it("publishes identical HY and RU coverage with company identity and refund rules", () => {
    for (const locale of ["hy", "ru"] as const) {
      const pages = [privacyCopy(locale), personalDataCopy(locale), refundCopy(locale), termsCopy(locale), offerCopy(locale), aboutCopy(locale), paymentsCopy(locale)];
      for (const page of pages) {
        expect(page.title.trim().length).toBeGreaterThan(4);
        expect(page.body.length).toBeGreaterThanOrEqual(8);
        expect(page.body.join(" ")).toContain(LEGAL.tin);
        expect(page.body.join(" ")).toContain(LEGAL.email);
      }
    }
    for (const locale of ["hy", "ru"] as const) {
      const { title, body } = deleteAccountCopy(locale);
      expect(title).toContain("MarketPro");
      expect(body.join(" ")).toContain("support@marketpro.am");
    }
    expect(aboutCopy("hy").body).toHaveLength(aboutCopy("ru").body.length);
    expect(paymentsCopy("hy").body).toHaveLength(paymentsCopy("ru").body.length);
    expect(paymentsCopy("ru").body.join(" ")).toMatch(/CVV\/CVC вводятся только на защищённой странице банка.*не хранит/);
    expect(deleteAccountCopy("hy").body).toHaveLength(deleteAccountCopy("ru").body.length);
    expect(privacyCopy("hy").title).toBe("Գաղտնիության քաղաքականություն");
    expect(personalDataCopy("hy").title).toBe("Անձնական տվյալների մշակման քաղաքականություն");
    expect(refundCopy("hy").title).toBe("Չեղարկման և վերադարձի քաղաքականություն");
    expect(termsCopy("hy").title).toBe("Ծառայության մատուցման պայմաններ");
    expect(refundCopy("hy").body.join(" ")).toMatch(/առանց զեղչի.*սկսված ամիսը համարվում է լրիվ/);
    expect(refundCopy("ru").body.join(" ")).toMatch(/без скидки.*начатый месяц считается полным/);
    expect(refundCopy("hy").body.join(" ")).toContain(String(LEGAL.trialDays));
    expect(privacyCopy("ru").title).toBe("Политика конфиденциальности");
    expect(personalDataCopy("ru").title).toBe("Политика обработки персональных данных");
  });
});

describe("Legal routes HTTP 200 in hy and ru", () => {
  let server: Server;
  let origin = "";
  let app: ReturnType<typeof next>;

  beforeAll(async () => {
    const dir = path.join(__dirname, "../../..");
    app = next({ dev: true, dir, hostname: "127.0.0.1", port: 0 });
    await app.prepare();
    const handle = app.getRequestHandler();
    server = createServer((req, res) => {
      void handle(req, res);
    });
    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", () => resolve());
    });
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("no port");
    origin = `http://127.0.0.1:${address.port}`;
  }, 120_000);

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
    await app.close();
  });

  it("returns HTTP 200 for every mandatory legal route in Armenian and Russian", async () => {
    for (const locale of ["hy", "ru"] as const) {
      for (const route of LEGAL_PATHS) {
        const res = await fetch(`${origin}${route}`, {
          headers: { cookie: `mp_locale=${locale}` },
        });
        expect(res.status, `${route} ${locale}`).toBe(200);
        const html = await res.text();
        expect(html.length).toBeGreaterThan(200);
      }
      const home = await fetch(`${origin}/`, { headers: { cookie: `mp_locale=${locale}` } });
      expect(home.status).toBe(200);
    }
  }, 120_000);
});
