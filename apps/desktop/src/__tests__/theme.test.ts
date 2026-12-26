import { describe, expect, it } from "vitest";
import {
  THEME_STORAGE_KEY,
  applyTheme,
  normalizeTheme,
  persistTheme,
  readStoredTheme,
} from "../renderer/theme";

function memoryStorage(initial?: Record<string, string>) {
  const data = { ...(initial ?? {}) };
  return {
    getItem(key: string) {
      return Object.prototype.hasOwnProperty.call(data, key) ? data[key]! : null;
    },
    setItem(key: string, value: string) {
      data[key] = value;
    },
    data,
  };
}

describe("Desktop theme persistence", () => {
  it("defaults to the MarketPro light theme and only accepts an explicit dark choice", () => {
    expect(normalizeTheme(null)).toBe("light");
    expect(normalizeTheme(undefined)).toBe("light");
    expect(normalizeTheme("")).toBe("light");
    expect(normalizeTheme("system")).toBe("light");
    expect(normalizeTheme("light")).toBe("light");
    expect(normalizeTheme("dark")).toBe("dark");
  });

  it("reads the last stored theme and falls back to light", () => {
    expect(readStoredTheme(memoryStorage())).toBe("light");
    expect(readStoredTheme(memoryStorage({ [THEME_STORAGE_KEY]: "light" }))).toBe("light");
    expect(readStoredTheme(memoryStorage({ [THEME_STORAGE_KEY]: "dark" }))).toBe("dark");
    expect(readStoredTheme(memoryStorage({ [THEME_STORAGE_KEY]: "nope" }))).toBe("light");
  });

  it("persists the selected theme for the next restart", () => {
    const storage = memoryStorage();
    persistTheme("dark", storage);
    expect(storage.data[THEME_STORAGE_KEY]).toBe("dark");
    expect(readStoredTheme(storage)).toBe("dark");
    persistTheme("light", storage);
    expect(readStoredTheme(storage)).toBe("light");
  });

  it("applies the theme onto the document root", () => {
    const root = {
      attrs: {} as Record<string, string>,
      style: { colorScheme: "" },
      setAttribute(name: string, value: string) {
        this.attrs[name] = value;
      },
    };
    applyTheme("light", root);
    expect(root.attrs["data-theme"]).toBe("light");
    expect(root.style.colorScheme).toBe("light");
    applyTheme("dark", root);
    expect(root.attrs["data-theme"]).toBe("dark");
    expect(root.style.colorScheme).toBe("dark");
  });
});
