import path from "node:path";
import { beforeEach, expect, it } from "vitest";
import { adminOwnerId } from "../admin";
import { addStaff, assertStaffManaged, loginUser, registerStore } from "../domain";
import { resetFileStoreForTestsAsync } from "../file-store";
import { passwordLink, resetPasswordWithLink } from "../password-reset";
import { emptyDatabase } from "../types";

const keyOf = (url: string) => new URLSearchParams(new URL(url).hash.slice(1)).get("key") ?? "";

beforeEach(async () => {
  process.chdir(path.join(__dirname, "../../../../.."));
  await resetFileStoreForTestsAsync(emptyDatabase());
});

it("a password link works once, only for its owner, and only untouched", async () => {
  const email = "forgot@shop.am";
  const shop = await registerStore({ storeName: "Shop", ownerName: "Owner", phone: "099888777", email, password: "secret1", taxRegime: "turnover", defaultDep: 1, consent: true });
  const link = await passwordLink(await adminOwnerId(shop.storeId));
  const key = keyOf(link.url);
  const spare = keyOf((await passwordLink(await adminOwnerId(shop.storeId))).url);
  expect(new URL(link.url).search).toBe("");

  await expect(resetPasswordWithLink(key, "123")).rejects.toThrow("weak_password");
  await expect(resetPasswordWithLink(`${key.slice(0, -4)}AAAA`, "newpass1")).rejects.toThrow("link_invalid");
  const other = Buffer.from(`someone|${Date.now() + 1e6}`).toString("base64url");
  await expect(resetPasswordWithLink(`${other}.${key.split(".")[1]}`, "newpass1")).rejects.toThrow("link_invalid");
  await expect(resetPasswordWithLink("junk", "newpass1")).rejects.toThrow("link_invalid");

  await resetPasswordWithLink(key, "newpass1");
  await expect(loginUser(email, "secret1")).rejects.toThrow();
  expect((await loginUser(email, "newpass1")).storeId).toBe(shop.storeId);
  await expect(resetPasswordWithLink(key, "newpass2")).rejects.toThrow("link_invalid");
  await expect(resetPasswordWithLink(spare, "newpass2")).rejects.toThrow("link_invalid");
});

it("a manager cannot take over the owner, and a stranger cannot reach the staff", async () => {
  const shop = await registerStore({ storeName: "Shop", ownerName: "Owner", phone: "099888776", email: "own@shop.am", password: "secret1", taxRegime: "turnover", defaultDep: 1, consent: true });
  const manager = await addStaff(shop.organizationId, shop.storeId, { name: "M", email: "man@shop.am", password: "secret1", role: "manager" } as never);
  const owner = await adminOwnerId(shop.storeId);
  const actor = (userId: string, role: string, organizationId = shop.organizationId) => ({ userId, role, organizationId }) as never;
  await assertStaffManaged(actor(owner, "owner"), manager.id);
  await expect(assertStaffManaged(actor(manager.id, "manager"), owner)).rejects.toThrow("forbidden");
  await expect(assertStaffManaged(actor("x", "owner", "other"), manager.id)).rejects.toThrow("not_found");
});
