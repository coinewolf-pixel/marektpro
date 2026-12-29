import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { resetFileStoreForTestsAsync } from "../file-store";
import { adminUpdateStore } from "../admin";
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

  it("gives every next phone or PC its own till while paid seats remain", async () => {
    const { storeId } = await registerOwner();
    await adminUpdateStore(storeId, { maxTerminals: 3 });
    const branch = (await listStoreBranches(storeId))[0]!;
    const only = (await listStoreTerminals(storeId))[0]!;
    // как входит программа: единственную кассу называет сама, пустой список значит «новая касса»
    const connect = async (deviceId: string) => {
      const send = (url: string, body: object, token = "") =>
        new Request(url, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify(body) });
      const login = (await (await desktopLogin(send("http://localhost/api/desktop/login", { loginId: "owner@shop.am", password: "secret1", deviceId }))).json()) as { token: string; terminals: Array<{ id: string }> };
      const terminalId = login.terminals.length === 1 ? login.terminals[0]!.id : undefined;
      const res = await desktopBind(send("http://localhost/api/desktop/bind-terminal", { deviceId, branchId: branch.id, terminalId }, login.token));
      return { asked: login.terminals.length > 1, status: res.status, till: ((await res.json()) as { terminal?: { id: string } }).terminal?.id };
    };
    const first = await connect("phone-1");
    const second = await connect("phone-2");
    const third = await connect("phone-3");
    expect([first, second, third].map((d) => [d.asked, d.status])).toEqual([[false, 200], [false, 200], [false, 200]]);
    expect(first.till).toBe(only.id);
    expect(new Set([first.till, second.till, third.till]).size).toBe(3);
    // программа постарше называет занятую кассу и всё равно получает свободное место
    await adminUpdateStore(storeId, { maxTerminals: 4 });
    expect((await bindTerminal({ storeId, deviceId: "phone-4", branchId: branch.id, terminalId: only.id })).id).not.toBe(only.id);
    await expect(bindTerminal({ storeId, deviceId: "phone-5", branchId: branch.id, terminalId: only.id })).rejects.toThrow("terminal_bound");
    // то же устройство возвращается на свою кассу
    expect((await bindTerminal({ storeId, deviceId: "phone-2", branchId: branch.id })).id).toBe(second.till);
  });
});
