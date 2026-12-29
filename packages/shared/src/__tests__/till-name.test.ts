import { describe, expect, it } from "vitest";
import { tillName } from "../i18n";

describe("till names on screen", () => {
  it("shows an automatic name in the person's language and leaves the shop's own names alone", () => {
    expect(tillName("Till 2", "ru")).toBe("Касса 2");
    expect(tillName("Till 12", "hy")).toBe("Դրամարկղ 12");
    for (const own of ["Касса у входа", "Till", "Till 2 b", ""]) expect(tillName(own, "ru")).toBe(own);
  });
});
