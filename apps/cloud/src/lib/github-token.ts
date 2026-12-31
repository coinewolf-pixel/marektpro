import { createPublicKey, verify, type JsonWebKey } from "node:crypto";

/**
 * Новые версии программ на сайт кладёт сборка на GitHub. Паролей и ключей для этого нет: GitHub сам подписывает каждой сборке
 * короткий пропуск, в котором написано, из какого репозитория, ветки и сценария она запущена. Сайт сверяет подпись и эти слова.
 * Чужая сборка, ветка или PR такой пропуск получить не могут.
 */
export const GITHUB_AUDIENCE = "https://marketpro.am/api/releases";
const ISSUER = "https://token.actions.githubusercontent.com";
const REPOSITORY = "coinewolf-pixel/marektpro";
/** Номера не меняются и не достаются другому, даже если имя освободится. */
const REPOSITORY_ID = "1512656220";
const OWNER_ID = "261779909";
const EVENTS = new Set(["workflow_dispatch", "schedule", "push"]);
const SKEW_S = 60;
const KEYS_FOR_MS = 3_600_000;

interface Claims {
  iss: string;
  aud: string;
  exp: number;
  nbf?: number;
  repository_id: string;
  repository_owner_id: string;
  ref: string;
  event_name: string;
  job_workflow_ref: string;
  run_id: string;
}

export interface GithubRun {
  /** Файл сценария: build-windows.yml. */
  workflow: string;
  runId: string;
}

type Jwk = JsonWebKey & { kid?: string };
let known: { at: number; keys: Jwk[] } | null = null;

async function signingKey(kid: string, get: typeof fetch, now: number): Promise<Jwk | undefined> {
  const find = () => known?.keys.find((key) => key.kid === kid);
  // GitHub меняет ключи: незнакомый номер это повод спросить список заново
  if (!known || now - known.at > KEYS_FOR_MS || !find()) {
    const answer = await get(`${ISSUER}/.well-known/jwks`, { signal: AbortSignal.timeout(10_000), redirect: "error" });
    if (!answer.ok) throw new Error(`jwks HTTP ${answer.status}`);
    known = { at: now, keys: ((await answer.json()) as { keys: Jwk[] }).keys };
  }
  return find();
}

const decode = <T>(part: string): T => JSON.parse(Buffer.from(part, "base64url").toString("utf8")) as T;

/** Сборка, которой GitHub выдал этот пропуск, или `null`. */
export async function readGithubToken(header: string | null, options: { fetch?: typeof fetch; now?: number } = {}): Promise<GithubRun | null> {
  const [head = "", body = "", signature = "", extra] = /^Bearer (\S+)$/i.exec(header ?? "")?.[1]?.split(".") ?? [];
  if (!head || !body || !signature || extra !== undefined) return null;
  const now = options.now ?? Date.now();
  try {
    const { alg, kid } = decode<{ alg?: string; kid?: string }>(head);
    if (alg !== "RS256" || !kid) return null;
    const key = await signingKey(kid, options.fetch ?? fetch, now);
    if (!key || key.kty !== "RSA") return null;
    if (!verify("RSA-SHA256", Buffer.from(`${head}.${body}`), createPublicKey({ key, format: "jwk" }), Buffer.from(signature, "base64url"))) return null;
    const claims = decode<Claims>(body);
    const seconds = now / 1000;
    const workflow = new RegExp(`^${REPOSITORY}/\\.github/workflows/([\\w-]+\\.yml)@refs/heads/main$`).exec(claims.job_workflow_ref ?? "")?.[1];
    const ours =
      claims.iss === ISSUER &&
      claims.aud === GITHUB_AUDIENCE &&
      claims.exp > seconds - SKEW_S &&
      (claims.nbf ?? 0) < seconds + SKEW_S &&
      claims.repository_id === REPOSITORY_ID &&
      claims.repository_owner_id === OWNER_ID &&
      claims.ref === "refs/heads/main" &&
      EVENTS.has(claims.event_name) &&
      /^\d+$/.test(claims.run_id);
    return ours && workflow ? { workflow, runId: claims.run_id } : null;
  } catch (error) {
    console.error("github token rejected:", (error as Error).message);
    return null;
  }
}

export function resetGithubKeysForTests(): void {
  known = null;
}
