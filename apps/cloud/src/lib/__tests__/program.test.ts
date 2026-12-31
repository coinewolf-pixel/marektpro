import { describe, expect, it } from "vitest";
import { feedVersion, isNewer, programOf } from "../program";

const chrome = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko)";

describe("кабинет внутри программы", () => {
  it("отличает кассу, программу бухгалтера и обычный браузер", () => {
    expect(programOf(`${chrome} Chrome/130.0.0.0 Safari/537.36`)).toBeNull();
    expect(programOf(`${chrome} @marketpro/desktop/0.1.62 Chrome/130.0.0.0 Electron/33.2.0 Safari/537.36`)).toEqual({ kind: "till", version: "0.1.62" });
    expect(programOf(`${chrome} marketpro-accountant/0.1.62 Chrome/130.0.0.0 Electron/33.2.0 Safari/537.36 MarketProAccountant/0.1.62`)).toEqual({ kind: "accountant", version: "0.1.62" });
    // старая программа не назвала себя: окно всё равно ведёт обратно в кассу
    expect(programOf(`${chrome} Chrome/130.0.0.0 Electron/33.2.0 Safari/537.36`)).toEqual({ kind: "till", version: null });
  });

  it("читает последнюю версию и сравнивает по числам", () => {
    expect(feedVersion("version: 0.1.100\nfiles:\n")).toBe("0.1.100");
    expect(feedVersion("Not found")).toBeNull();
    expect(isNewer("0.1.100", "0.1.62")).toBe(true);
    expect(isNewer("0.1.62", "0.1.62")).toBe(false);
    expect(isNewer("0.1.9", "0.1.62")).toBe(false);
  });
});
