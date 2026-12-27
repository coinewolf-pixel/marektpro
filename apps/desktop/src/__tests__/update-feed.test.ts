import { describe, expect, it } from "vitest";
import { updateFeedUrl } from "../shared/update-feed";

describe("update feed url", () => {
  it("uses the configured https cloud and falls back to marketpro.am for bad values", () => {
    expect(updateFeedUrl("https://marketpro.am/")).toBe("https://marketpro.am/api/desktop/updates");
    expect(updateFeedUrl("http://localhost:3100")).toBe("http://localhost:3100/api/desktop/updates");
    expect(updateFeedUrl("file:///etc/passwd")).toBe("https://marketpro.am/api/desktop/updates");
    expect(updateFeedUrl(undefined)).toBe("https://marketpro.am/api/desktop/updates");
  });
});
