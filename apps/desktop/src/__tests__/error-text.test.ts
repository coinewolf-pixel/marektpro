import { describe, expect, it } from "vitest";
import { deviceErrorText } from "../renderer/useDeviceAction.js";

const ipc = (text: string) => `Error invoking remote method 'x:y': Error: ${text}`;

describe("deviceErrorText", () => {
  it("speaks the language of the screen when the site refuses", () => {
    const both = ipc(`cloud_error:${JSON.stringify({ code: "seat_limit", hy: "Տեղ չկա", ru: "Мест нет" })}`);
    expect(deviceErrorText("ru", both)).toBe("Мест нет");
    expect(deviceErrorText("hy", both)).toBe("Տեղ չկա");
    expect(deviceErrorText("ru", ipc(`cloud_error:${JSON.stringify({ code: "invalid_credentials" })}`))).toBe("Неверная почта или пароль");
  });
  it("never shows a technical English message for everyday problems", () => {
    for (const raw of ["fetch failed", "ՀԴՄ TCP timeout", "ՀԴՄ TCP connect timeout 192.168.1.5:1025", "No open shift", "Return quantity exceeds remaining", "Not authenticated", "Forbidden: role 'cashier' lacks permission 'stock'", "Missing ԱՏԳ ԱԱ"]) {
      expect(deviceErrorText("ru", ipc(raw)), raw).toMatch(/^[А-ЯЁ]|^ՀԴՄ не/);
    }
  });
  it("names the pack whose marking code was refused", () => {
    expect(deviceErrorText("ru", ipc("EMARK_REJECTED Կաթ 1լ …K9q&zW (response code 195)"))).toBe("ՀԴՄ не принял QR-код маркировки. Уберите его в строке товара и отсканируйте ещё раз. Կաթ 1լ …K9q&zW");
  });
  it("keeps the ՀԴՄ code for support", () => {
    expect(deviceErrorText("ru", ipc("ՀԴՄ response code 178"))).toContain("178");
  });
});
