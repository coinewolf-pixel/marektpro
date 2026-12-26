import { describe, expect, it } from "vitest";
import { renderOtpEmail } from "../otp-email";

describe("OTP verification email", () => {
  it("renders a bilingual MarketPro template with a contiguous copyable 6-digit code", () => {
    const code = "482915";
    const rendered = renderOtpEmail(code);

    expect(rendered.html).toContain(code);
    expect(rendered.html).not.toContain("4 8 2 9 1 5");
    expect(rendered.html).not.toContain("482 915");
    expect(rendered.html).toContain("user-select: all");
    expect(rendered.html).toContain("-webkit-user-select: all");
    expect(rendered.html).toContain("MarketPro");
    expect(rendered.html).toContain("#0f172a");
    expect(rendered.html).toContain("#f59e0b");
    expect(rendered.html).toContain("Հաստատման կոդ");
    expect(rendered.html).toContain("Դուք ստացել եք այս նամակը");
    expect(rendered.html).toContain("10");
    expect(rendered.html).toContain("Код подтверждения");
    expect(rendered.html).toContain("Вы получили это письмо");
    expect(rendered.html).toContain("Если вы не запрашивали этот код");
    expect(rendered.html).toContain("Եթե դուք չեք պահանջել այս կոդը");
    expect(rendered.html).toContain("Gold Cars LLC");
    expect(rendered.html).toContain("support@marketpro.am");
    expect(rendered.subject).toContain("MarketPro");
    expect(rendered.text.split("\n")).toContain(code);
  });
});
