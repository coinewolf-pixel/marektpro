import { describe, expect, it } from "vitest";
import { hdmLinkState } from "../shared/hdm-status.js";

const now = 1_800_000_000_000;
const link = { configured: true, sessionActive: false, lastOkAt: 0, lastFailAt: 0, now };

describe("hdmLinkState", () => {
  it("does not call an idle device broken", () => {
    expect(hdmLinkState(link)).toBe("idle");
    expect(hdmLinkState({ ...link, lastOkAt: now - 3_600_000 })).toBe("idle");
  });
  it("shows a live or recent link as ready", () => {
    expect(hdmLinkState({ ...link, sessionActive: true })).toBe("ready");
    expect(hdmLinkState({ ...link, lastOkAt: now - 60_000, lastFailAt: now - 120_000 })).toBe("ready");
  });
  it("reports a dropped connection until the next success, and a missing address", () => {
    expect(hdmLinkState({ ...link, lastOkAt: now - 60_000, lastFailAt: now - 1_000 })).toBe("offline");
    expect(hdmLinkState({ ...link, configured: false })).toBe("missing");
  });
});
