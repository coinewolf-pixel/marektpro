import { describe, expect, it } from "vitest";
import { cloudPageUrl } from "../shared/cloud-url";

describe("cloudPageUrl", () => {
  it("opens the default site when no server is configured", () => {
    expect(cloudPageUrl("forgot")).toBe("https://marketpro.am/forgot");
    expect(cloudPageUrl("register", "")).toBe("https://marketpro.am/register");
  });

  it("uses the configured https server and drops any path", () => {
    expect(cloudPageUrl("forgot", "https://shop.example.am/some/path?x=1")).toBe("https://shop.example.am/forgot");
  });

  it("allows http only for localhost", () => {
    expect(cloudPageUrl("register", "http://localhost:3100")).toBe("http://localhost:3100/register");
    expect(cloudPageUrl("register", "http://evil.example")).toBe("https://marketpro.am/register");
  });

  it("never opens other schemes and rejects unknown pages", () => {
    expect(cloudPageUrl("forgot", "file:///etc/passwd")).toBe("https://marketpro.am/forgot");
    expect(cloudPageUrl("forgot", "javascript:alert(1)")).toBe("https://marketpro.am/forgot");
    expect(() => cloudPageUrl("admin")).toThrow();
  });
});
