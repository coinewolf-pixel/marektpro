import { execFile, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { RemoteTool, SupportContacts } from "../shared/types.js";
import type { MarketProDb } from "./db.js";

const CONTACTS_META = "supportContacts";
const EMPTY: SupportContacts = { phone: "", whatsapp: "", telegram: "", email: "" };

/** Программы удалённой помощи, которые ставят чаще всего, в порядке предпочтения. */
const TOOLS: Array<{ id: RemoteTool["id"]; name: string; exe: string[] }> = [
  { id: "anydesk", name: "AnyDesk", exe: ["AnyDesk", "AnyDesk.exe"] },
  { id: "teamviewer", name: "TeamViewer", exe: ["TeamViewer", "TeamViewer.exe"] },
  { id: "rustdesk", name: "RustDesk", exe: ["RustDesk", "rustdesk.exe"] },
];

/** Открываются только эти адреса: окно программы не может попросить запустить что-то другое. */
export const HELP_LINKS = {
  anydesk: "https://anydesk.com/download",
  quickAssist: "ms-quick-assist:",
} as const;

export function findTool(id: RemoteTool["id"], env: NodeJS.ProcessEnv = process.env, exists: (path: string) => boolean = existsSync): string | null {
  const tool = TOOLS.find((t) => t.id === id);
  if (!tool) return null;
  const roots = [env["ProgramFiles(x86)"], env.ProgramFiles, env.ProgramData, env.APPDATA];
  return roots.flatMap((root) => (root ? [join(root, ...tool.exe)] : [])).find(exists) ?? null;
}

/** Номер, который называют поддержке. AnyDesk сообщает его сам; остальные показывают в своём окне. */
function anydeskNumber(path: string): Promise<string> {
  return new Promise((resolve) => {
    execFile(path, ["--get-id"], { timeout: 3000, windowsHide: true }, (error, stdout) => {
      const id = String(stdout ?? "").replace(/\s/g, "");
      resolve(!error && /^\d{6,12}$/.test(id) ? id.replace(/\B(?=(\d{3})+$)/g, " ") : "");
    });
  });
}

export async function remoteTools(): Promise<RemoteTool[]> {
  const found: RemoteTool[] = [];
  for (const { id, name } of TOOLS) {
    const path = findTool(id);
    if (path) found.push({ id, name, number: id === "anydesk" ? await anydeskNumber(path) : "" });
  }
  return found;
}

export function startTool(id: RemoteTool["id"]): void {
  const path = findTool(id);
  if (!path) throw new Error("remote_tool_missing");
  const child = spawn(path, [], { detached: true, stdio: "ignore" });
  child.on("error", () => undefined);
  child.unref();
}

/** Контакты поддержки. Без интернета показываем последние известные: помощь нужна как раз тогда, когда что-то не работает. */
export async function supportContacts(db: MarketProDb, cloudUrl: string, fetchImpl: typeof fetch = fetch): Promise<SupportContacts> {
  try {
    const res = await fetchImpl(`${cloudUrl.replace(/\/+$/, "")}/api/contacts`, { signal: AbortSignal.timeout(4000) });
    if (res.ok) {
      const body = (await res.json()) as Partial<SupportContacts>;
      const contacts = Object.fromEntries(Object.keys(EMPTY).map((key) => [key, String(body[key as keyof SupportContacts] ?? "").slice(0, 120)])) as unknown as SupportContacts;
      db.setMeta(CONTACTS_META, JSON.stringify(contacts));
      return contacts;
    }
  } catch {
    // нет связи: ниже последние известные
  }
  try {
    return { ...EMPTY, ...(JSON.parse(db.getMeta(CONTACTS_META)) as Partial<SupportContacts>) };
  } catch {
    return EMPTY;
  }
}
