import { mkdtemp, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { GET } from "../../app/api/admin/backup/route";
import { ADMIN_COOKIE, signAdminSession } from "../admin";
import { backupStatus } from "../backups";

let dir = "";
beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "marketpro-backups-"));
  vi.stubEnv("BACKUP_DIR", dir);
  vi.stubEnv("SUPER_ADMIN_EMAILS", "boss@example.com");
});
afterEach(() => vi.unstubAllEnvs());

const save = async (name: string, hoursAgo: number, text = name) => {
  await writeFile(path.join(dir, name), text);
  const at = new Date(Date.now() - hoursAgo * 3_600_000);
  await utimes(path.join(dir, name), at, at);
};
const request = (query = "", email?: string) => new Request(`https://shop.test/api/admin/backup${query}`, { headers: email ? { cookie: `${ADMIN_COOKIE}=${signAdminSession(email)}` } : {} });

it("shows the newest finished copy and warns when copies stop", async () => {
  expect(await backupStatus()).toEqual({ last: null, stale: true });
  await save("marketpro-20261227-0400.dump", 60);
  await save("marketpro-20261229-0400.dump.part", 1);
  expect(await backupStatus()).toMatchObject({ last: { name: "marketpro-20261227-0400.dump" }, stale: true });
  await save("marketpro-20261229-0400.dump", 5, "newest");
  expect(await backupStatus()).toMatchObject({ last: { name: "marketpro-20261229-0400.dump", bytes: 6 }, stale: false });
});

it("sees the encrypted copies our server makes and skips the unfinished one", async () => {
  await save("marketpro-2026-12-29_0345.dump.enc", 5, "sealed");
  await save("marketpro-2026-12-29_0845.dump.enc.part", 0);
  await save("other.dump.enc", 0);
  expect(await backupStatus()).toMatchObject({ last: { name: "marketpro-2026-12-29_0345.dump.enc", encrypted: true }, stale: false });
});

it("gives the file to the platform owner only", async () => {
  await save("marketpro-20261229-0400.dump", 5, "newest");
  expect((await GET(request("?file=1"))).status).toBe(403);
  expect((await GET(request("?file=1", "shop@example.com"))).status).toBe(403);
  const file = await GET(request("?file=1", "boss@example.com"));
  expect(file.headers.get("content-disposition")).toContain("marketpro-20261229-0400.dump");
  expect(await file.text()).toBe("newest");
});
