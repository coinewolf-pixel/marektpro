import { describe, expect, it } from "vitest";
import { DEFAULT_CONTACTS } from "../contacts";
import { renderOtpEmail } from "../otp-email";

describe("OTP verification email", () => {
  it("renders a bilingual MarketPro template with a contiguous copyable 6-digit code", () => {
    const code = "482915";
    const rendered = renderOtpEmail(code, { ...DEFAULT_CONTACTS, phone: "+374 99 112233" });

    expect(rendered.html).toContain(code);
    expect(rendered.html).not.toContain("4 8 2 9 1 5");
    expect(rendered.html).not.toContain("482 915");
    expect(rendered.html).toContain("user-select: all");
    expect(rendered.html).toContain("-webkit-user-select: all");
    expect(rendered.html).toContain("MarketPro");
    // код один, а не по разу на каждом языке: переписать можно только его
    expect(rendered.html.split("letter-spacing:7px")).toHaveLength(2);
    expect(rendered.html).toContain("Հաստատման կոդ");
    expect(rendered.html).toContain("Դուք ստացել եք այս նամակը");
    expect(rendered.html).toContain("10");
    expect(rendered.html).toContain("Код подтверждения");
    expect(rendered.html).toContain("Вы получили это письмо");
    expect(rendered.html).toContain("Если вы не запрашивали этот код");
    expect(rendered.html).toContain("Եթե դուք չեք պահանջել այս կոդը");
    expect(rendered.html).toContain(DEFAULT_CONTACTS.companyNameHy);
    expect(rendered.html).toContain("tel:+37499112233");
    expect(rendered.html).toContain("support@marketpro.am");
    expect(rendered.subject).toContain("MarketPro");
    expect(rendered.text.split("\n")).toContain(code);
    expect(() => renderOtpEmail("12", DEFAULT_CONTACTS)).toThrow("otp_email_invalid_code");
  });
});
