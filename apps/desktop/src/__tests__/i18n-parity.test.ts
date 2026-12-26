import { describe, expect, it } from "vitest";
import { DESKTOP_I18N } from "../renderer/i18n";

describe("Desktop HY/RU i18n parity", () => {
  it("has identical non-empty keys in Armenian and Russian", () => {
    const hy = Object.keys(DESKTOP_I18N.hy).sort();
    const ru = Object.keys(DESKTOP_I18N.ru).sort();
    expect(hy).toEqual(ru);
    for (const key of hy as Array<keyof typeof DESKTOP_I18N.hy>) {
      expect(DESKTOP_I18N.hy[key].trim().length).toBeGreaterThan(0);
      expect(DESKTOP_I18N.ru[key].trim().length).toBeGreaterThan(0);
    }
  });
});
