import { describe, expect, it } from "vitest";
import { NOT_CONNECTED, updateFeedUrl, updateHeaders, updateProblem } from "../shared/update-feed";

describe("update feed url", () => {
  it("uses the configured https cloud and falls back to marketpro.am for bad values", () => {
    expect(updateFeedUrl("https://marketpro.am/")).toBe("https://marketpro.am/api/desktop/updates");
    expect(updateFeedUrl("http://localhost:3100")).toBe("http://localhost:3100/api/desktop/updates");
    expect(updateFeedUrl("file:///etc/passwd")).toBe("https://marketpro.am/api/desktop/updates");
    expect(updateFeedUrl(undefined)).toBe("https://marketpro.am/api/desktop/updates");
  });

  it("shows the key of the shop and tells a refusal from a broken connection", () => {
    expect([updateHeaders("tok"), updateHeaders(""), updateHeaders(undefined)]).toEqual([{ authorization: "Bearer tok" }, null, null]);
    expect(updateProblem(new Error('HttpError: 401 \n"method: GET url: …"'))).toBe(NOT_CONNECTED);
    expect(updateProblem(new Error("net::ERR_INTERNET_DISCONNECTED"))).toBe("net::ERR_INTERNET_DISCONNECTED");
  });
});
