import type { Role } from "@marketpro/shared";
import type { BootstrapStaff, DesktopLoginResult, DesktopSettings, ProductRecord, RegisterInput } from "../shared/types.js";
import type { MarketProDb } from "./db.js";

export const DEFAULT_CLOUD_URL = "https://marketpro.am";

export interface CloudAuthClientOptions {
  db: MarketProDb;
  fetchImpl?: typeof fetch;
}

function trimSlash(url: string): string {
  return url.replace(/\/+$/, "");
}

async function readError(res: Response): Promise<string> {
  const body = (await res.json().catch(() => ({}))) as { error?: string; messageHy?: string; messageRu?: string };
  // обе версии текста: язык экрана знает только само окно
  return `cloud_error:${JSON.stringify({ code: body.error ?? `HTTP ${res.status}`, hy: body.messageHy, ru: body.messageRu })}`;
}

export class CloudAuthClient {
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly options: CloudAuthClientOptions) {
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  async login(input: { loginId: string; password: string; cloudUrl?: string }): Promise<DesktopLoginResult> {
    const settings = this.options.db.getSettings();
    const cloudUrl = trimSlash(input.cloudUrl || settings.cloudUrl || DEFAULT_CLOUD_URL);
    this.options.db.saveSettings({ cloudUrl });
    const res = await this.fetchImpl(`${cloudUrl}/api/desktop/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        loginId: input.loginId,
        email: input.loginId,
        password: input.password,
        deviceId: settings.deviceId,
      }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) throw new Error(await readError(res));
    const body = (await res.json()) as DesktopLoginResult;
    this.options.db.saveSettings({
      sessionToken: body.token,
      boundEmail: body.user.email ?? input.loginId,
      storeId: body.store.id,
      storePublicId: body.store.publicId,
    });
    return body;
  }

  /** Без кода сайт присылает его на почту, с кодом создаёт магазин. Подключает кассу обычный вход. */
  async register(input: RegisterInput, code?: string): Promise<void> {
    const cloudUrl = trimSlash(input.cloudUrl || DEFAULT_CLOUD_URL);
    const res = await this.fetchImpl(`${cloudUrl}/api/auth/register${code ? "" : "/start"}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        storeName: input.storeName.trim(),
        ownerName: input.ownerName.trim(),
        email: input.email.trim(),
        password: input.password,
        phone: input.phone.trim(),
        consent: input.consent === true,
        locale: input.locale,
        // остальное уточняется в кабинете
        taxRegime: "turnover",
        defaultDep: 1,
        allIndustries: true,
        ...(code ? { code } : {}),
      }),
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) throw new Error(await readError(res));
  }

  async bindTerminal(input: { branchId: string; terminalId?: string }): Promise<DesktopSettings> {
    const settings = this.options.db.getSettings();
    const cloudUrl = trimSlash(settings.cloudUrl || DEFAULT_CLOUD_URL);
    const res = await this.fetchImpl(`${cloudUrl}/api/desktop/bind-terminal`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${settings.sessionToken}`,
      },
      body: JSON.stringify({
        deviceId: settings.deviceId,
        branchId: input.branchId,
        terminalId: input.terminalId,
      }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) throw new Error(await readError(res));
    const body = (await res.json()) as {
      store?: { id?: string; publicId?: string; syncToken?: string };
      terminal?: { id?: string; publicId?: string; bindToken?: string; branchId?: string };
      syncToken?: string;
    };
    return this.options.db.saveSettings({
      storeId: body.store?.id ?? settings.storeId,
      storePublicId: body.store?.publicId ?? settings.storePublicId,
      apiToken: body.syncToken ?? body.store?.syncToken ?? settings.apiToken,
      branchId: body.terminal?.branchId ?? input.branchId,
      terminalId: body.terminal?.id ?? settings.terminalId,
      terminalPublicId: body.terminal?.publicId ?? settings.terminalPublicId,
      terminalToken: body.terminal?.bindToken ?? settings.terminalToken,
    });
  }

  async bootstrap(): Promise<DesktopSettings> {
    const settings = this.options.db.getSettings();
    const cloudUrl = trimSlash(settings.cloudUrl || DEFAULT_CLOUD_URL);
    const params = new URLSearchParams();
    if (settings.deviceId) params.set("deviceId", settings.deviceId);
    const res = await this.fetchImpl(`${cloudUrl}/api/desktop/bootstrap?${params.toString()}`, {
      method: "GET",
      headers: {
        authorization: `Bearer ${settings.sessionToken || settings.apiToken}`,
      },
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) throw new Error(await readError(res));
    const body = (await res.json()) as {
      store?: { id?: string; publicId?: string; syncToken?: string };
      branch?: {
        id?: string;
        publicId?: string;
        hdmHost?: string | null;
        hdmPort?: number | null;
        hdmCrn?: string | null;
        useExtPOS?: boolean;
      };
      terminal?: {
        id?: string;
        publicId?: string;
        bindToken?: string;
        branchId?: string;
        hdmHost?: string | null;
        hdmPort?: number | null;
        hdmCrn?: string | null;
        useExtPOS?: boolean;
        printerHost?: string | null;
        printerPort?: number | null;
      };
      products?: Array<Partial<ProductRecord> & { id: string }>;
      masterCatalog?: import("../shared/types.js").MasterCatalogHit[];
      staff?: BootstrapStaff[];
      syncToken?: string;
    };
    return this.options.db.applyBootstrap({
      ...body,
      settings: {
        apiToken: body.syncToken ?? body.store?.syncToken ?? settings.apiToken,
      },
    });
  }

  async activate(input: {
    loginId: string;
    password: string;
    cloudUrl?: string;
    branchId?: string;
    terminalId?: string;
  }): Promise<{ login: DesktopLoginResult; settings: DesktopSettings; needsChoice: boolean }> {
    const login = await this.login(input);
    const terminals = login.terminals;
    const branches = login.branches;
    let branchId = input.branchId;
    let terminalId = input.terminalId;
    if (!terminalId && terminals.length === 1) {
      terminalId = terminals[0]!.id;
      branchId = terminals[0]!.branchId;
    }
    if (!branchId && branches.length === 1) branchId = branches[0]!.id;
    if (!branchId || (!terminalId && terminals.length > 1)) {
      return { login, settings: this.options.db.getSettings(), needsChoice: true };
    }
    await this.bindTerminal({ branchId, terminalId });
    const settings = await this.bootstrap();
    return { login, settings, needsChoice: false };
  }
}

export function staffRole(role: string): Role {
  if (role === "owner" || role === "manager" || role === "warehouse" || role === "cashier") return role;
  return "cashier";
}
