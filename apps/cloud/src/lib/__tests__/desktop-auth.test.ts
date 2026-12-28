import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { resetFileStoreForTestsAsync } from "../file-store";
import { addStaff, bindTerminal, listStoreBranches, listStoreTerminals, registerStore, setStaffPin } from "../domain";
import { emptyDatabase } from "../types";
import { POST as desktopLogin } from "../../app/api/desktop/login/route";
import { POST as desktopBind } from "../../app/api/desktop/bind-terminal/route";
import { GET as desktopBootstrap } from "../../app/api/desktop/bootstrap/route";

async function registerOwner() {
  return registerStore({
    storeName: "Desktop Shop",
    ownerName: "Owner",
    email: "owner@shop.am",
    phone: "099123456",
    password: "secret1",
    taxRegime: "turnover",
    defaultDep: 1,
    consent: true,
  });
}

describe("Cloud desktop auth endpoints", () => {
  beforeEach(async () => {
    process.chdir(path.join(__dirname, "../../../../.."));
    await resetFileStoreForTestsAsync(emptyDatabase());
  });

  it("logs in, binds one terminal, and bootstraps real staff PINs and catalog", async () => {
    const registered = await registerOwner();
    await addStaff(registered.organizationId, registered.storeId, {
      name: "Cashier One",
      email: "cashier@shop.am",
      password: "secret1",
      pin: "2468",
      role: "cashier",
    });
    await setStaffPin({ userId: registered.user.id, role: "owner", organizationId: registered.organizationId }, registered.user.id, "1357");

    const loginRes = await desktopLogin(
      new Request("http://localhost/api/desktop/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: "owner@shop.am", password: "secret1", deviceId: "pc-1" }),
      })
    );
    expect(loginRes.status).toBe(200);
    const login = (await loginRes.json()) as {
      token: string;
      user: { role: string };
      terminals: Array<{ id: string; branchId: string }>;
    };
    expect(login.user.role).toBe("owner");
    expect(login.token.length).toBeGreaterThan(10);

    const bindRes = await desktopBind(
      new Request("http://localhost/api/desktop/bind-terminal", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${login.token}` },
        body: JSON.stringify({ deviceId: "pc-1" }),
      })
    );
    expect(bindRes.status).toBe(200);
    const bound = (await bindRes.json()) as { terminal: { deviceId: string }; syncToken: string };
    expect(bound.terminal.deviceId).toBe("pc-1");
    expect(bound.syncToken.length).toBeGreaterThan(8);

    const bootRes = await desktopBootstrap(
      new Request("http://localhost/api/desktop/bootstrap?deviceId=pc-1", {
        headers: { authorization: `Bearer ${login.token}` },
      })
    );
    expect(bootRes.status).toBe(200);
    const boot = (await bootRes.json()) as {
      products: unknown[];
      masterCatalog?: unknown[];
      staff: Array<{ role: string; pinHash: string | null }>;
    };
    expect(boot.products).toHaveLength(0);
    expect(boot.masterCatalog?.length ?? 0).toBeGreaterThanOrEqual(120);
    expect(boot.staff.some((s) => s.role === "owner" && s.pinHash)).toBe(true);
    expect(boot.staff.some((s) => s.role === "cashier" && s.pinHash)).toBe(true);
  });

  it("rejects a second PC on an already bound terminal seat", async () => {
    const registered = await registerOwner();
    const branch = (await listStoreBranches(registered.storeId))[0]!;
    const terminal = (await listStoreTerminals(registered.storeId))[0]!;
    await bindTerminal({
      storeId: registered.storeId,
      deviceId: "pc-1",
      branchId: branch.id,
      terminalId: terminal.id,
    });
    const loginRes = await desktopLogin(
      new Request("http://localhost/api/desktop/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ loginId: "owner@shop.am", password: "secret1" }),
      })
    );
    const login = (await loginRes.json()) as { token: string };
    const bindRes = await desktopBind(
      new Request("http://localhost/api/desktop/bind-terminal", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${login.token}` },
        body: JSON.stringify({ deviceId: "pc-2", branchId: branch.id, terminalId: terminal.id }),
      })
    );
    expect(bindRes.status).toBe(409);
  });
});
