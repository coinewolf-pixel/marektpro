import { describe, expect, it } from "vitest";
import { updateUpstreamUrl } from "../desktop-updates";

const env = { WINDOWS_INSTALLER_URL: "https://github.com/o/r/releases/latest/download/MarketPro-POS-Setup.exe" };

describe("desktop update feed", () => {
  it("serves only the three update files from the release folder", () => {
    expect(updateUpstreamUrl("latest.yml", env)).toBe("https://github.com/o/r/releases/latest/download/latest.yml");
    expect(updateUpstreamUrl("MarketPro-POS-Setup.exe.blockmap", env)).toMatch(/\.blockmap$/);
    expect(updateUpstreamUrl("../secret", env)).toBeNull();
    expect(updateUpstreamUrl("other.exe", env)).toBeNull();
    expect(updateUpstreamUrl("MarketPro-POS.apk", env)).toMatch(/\/MarketPro-POS\.apk$/);
  });
  it("prefers an explicit base url and is off when nothing is configured", () => {
    expect(updateUpstreamUrl("latest.yml", { WINDOWS_UPDATE_BASE_URL: "https://x.test/u/" })).toBe("https://x.test/u/latest.yml");
    expect(updateUpstreamUrl("latest.yml", {})).toBe("https://github.com/coinewolf-pixel/marektpro/releases/latest/download/latest.yml");
  });
});
