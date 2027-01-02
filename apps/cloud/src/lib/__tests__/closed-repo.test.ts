import { createHash, generateKeyPairSync, sign } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST, PUT } from "../../app/api/releases/route";
import { GET as DATA } from "../../app/data/[file]/route";
import { handleUpdateFeed } from "../desktop-updates";
import { GITHUB_AUDIENCE, readGithubToken, resetGithubKeysForTests } from "../github-token";
import { signSession } from "../session";

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const stranger = generateKeyPairSync("rsa", { modulusLength: 2048 });
const jwks = { keys: [{ ...publicKey.export({ format: "jwk" }), kid: "k1", alg: "RS256", use: "sig" }] };
const b64 = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
const good = () => ({
  iss: "https://token.actions.githubusercontent.com",
  aud: GITHUB_AUDIENCE,
  exp: Math.floor(Date.now() / 1000) + 300,
  nbf: Math.floor(Date.now() / 1000) - 5,
  repository: "coinewolf-pixel/marektpro",
  repository_id: "1512656220",
  repository_owner_id: "261779909",
  ref: "refs/heads/main",
  event_name: "workflow_dispatch",
  job_workflow_ref: "coinewolf-pixel/marektpro/.github/workflows/build-windows.yml@refs/heads/main",
  run_id: "77",
});
function token(patch: object = {}, header: object = {}, key = privateKey): string {
  const head = `${b64({ alg: "RS256", kid: "k1", typ: "JWT", ...header })}.${b64({ ...good(), ...patch })}`;
  return `Bearer ${head}.${sign("RSA-SHA256", Buffer.from(head), key).toString("base64url")}`;
}

let dir = "";
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "marketpro-releases-"));
  process.env.STORAGE_DIR = dir;
  resetGithubKeysForTests();
  vi.stubGlobal("fetch", async (url: string) => {
    if (url === "https://token.actions.githubusercontent.com/.well-known/jwks") return Response.json(jwks);
    return new Response("upstream", { status: 200 });
  });
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  delete process.env.STORAGE_DIR;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const site = "https://marketpro.am/api/releases";
const put = (file: string, offset: number, body: string | Buffer, auth = token()) =>
  PUT(new Request(`${site}?file=${encodeURIComponent(file)}&offset=${offset}`, { method: "PUT", body: body as never, headers: { authorization: auth } }));
const publish = (files: Record<string, string>, auth = token()) => POST(new Request(site, { method: "POST", body: JSON.stringify({ files }), headers: { authorization: auth } }));
const sum = (data: string | Buffer) => createHash("sha256").update(data).digest("hex");
const yml = (exe: Buffer, name = "MarketPro-POS-Setup.exe") => `version: 0.1.61\nfiles:\n  - url: ${name}\n    sha512: x\n    size: ${exe.length}\npath: ${name}\nsha512: ${createHash("sha512").update(exe).digest("base64")}\nreleaseDate: '2026-12-31'\n`;
const entry = () => signSession({ userId: "u", organizationId: "o", storeId: "s", role: "owner", name: "Owner", exp: Date.now() + 60_000 });
const feed = (file: string, headers: Record<string, string> = {}) => handleUpdateFeed(new Request(`https://marketpro.am/api/desktop/updates/${file}`, { headers: { authorization: `Bearer ${entry()}`, ...headers } }), file);

describe("who may put a new version on the site", () => {
  it("only our build from main, signed by GitHub", async () => {
    expect(await readGithubToken(token())).toEqual({ workflow: "build-windows.yml", runId: "77" });
    const wrong: Array<[string, string | null]> = [
      ["нет пропуска", null],
      ["не пропуск", "Bearer abc"],
      ["подписал чужой ключ", token({}, {}, stranger.privateKey)],
      ["без подписи", `${token({}, { alg: "none" }).split(".").slice(0, 2).join(".")}.`],
      ["другой способ подписи", token({}, { alg: "HS256" })],
      ["неизвестный ключ", token({}, { kid: "k9" })],
      ["чужой репозиторий с тем же именем", token({ repository_id: "1" })],
      ["чужой владелец", token({ repository_owner_id: "1" })],
      ["другая ветка", token({ ref: "refs/heads/evil" })],
      ["PR", token({ event_name: "pull_request" })],
      ["сценарий из другой ветки", token({ job_workflow_ref: "coinewolf-pixel/marektpro/.github/workflows/build-windows.yml@refs/heads/evil" })],
      ["чужой сценарий", token({ job_workflow_ref: "someone/x/.github/workflows/build-windows.yml@refs/heads/main" })],
      ["пропуск для другого сайта", token({ aud: "https://other.example" })],
      ["другой выдавший", token({ iss: "https://evil.example" })],
      ["просрочен", token({ exp: Math.floor(Date.now() / 1000) - 120 })],
      ["ещё не действует", token({ nbf: Math.floor(Date.now() / 1000) + 600 })],
      ["номер запуска с путём", token({ run_id: "../../x" })],
    ];
    for (const [why, header] of wrong) expect(await readGithubToken(header), why).toBeNull();
    // подмена слов в подписанном пропуске
    const [head, , signature] = token().split(".");
    expect(await readGithubToken(`${head}.${b64({ ...good(), run_id: "78" })}.${signature}`)).toBeNull();
  });

  it("answers 403 and writes nothing without a pass", async () => {
    expect((await put("latest.yml", 0, "x", "")).status).toBe(403);
    expect((await publish({ "latest.yml": sum("x") }, token({ ref: "refs/heads/x" }))).status).toBe(403);
    expect(fs.readdirSync(dir)).toEqual([]);
  });

  it("a build may publish only its own files", async () => {
    for (const name of ["../../etc/passwd", "barcodes.json", "other.exe", ""]) expect((await put(name, 0, "x")).status, name).toBe(409);
    expect((await put("barcodes.json", 0, "{}", token({ job_workflow_ref: "coinewolf-pixel/marektpro/.github/workflows/barcodes.yml@refs/heads/main" }))).status).toBe(200);
  });
});

describe("a new version", () => {
  const exe = Buffer.from(Array.from({ length: 5000 }, (_, i) => i % 251));
  const send = async (files: Record<string, string | Buffer>) => {
    for (const [name, data] of Object.entries(files)) expect((await put(name, 0, data)).status).toBe(200);
    return publish(Object.fromEntries(Object.entries(files).map(([name, data]) => [name, sum(data)])));
  };

  it("arrives in parts, survives a break, and tills download it from the site", async () => {
    // версии ещё нет: GitHub её не заменит
    expect((await feed("latest.yml")).status).toBe(404);
    expect(await (await put("MarketPro-POS-Setup.exe", 0, exe.subarray(0, 3000))).json()).toEqual({ size: 3000 });
    // связь оборвалась посреди второй части: сборка повторяет её с того же места
    await put("MarketPro-POS-Setup.exe", 3000, exe.subarray(3000, 3500));
    expect(await (await put("MarketPro-POS-Setup.exe", 3000, exe.subarray(3000))).json()).toEqual({ size: 5000 });
    // дыр в файле не бывает
    expect((await put("MarketPro-POS-Setup.exe", 9000, "x")).status).toBe(409);
    await put("latest.yml", 0, yml(exe));
    const answer = await publish({ "latest.yml": sum(yml(exe)), "MarketPro-POS-Setup.exe": sum(exe) });
    expect(await answer.json()).toEqual({ published: ["MarketPro-POS-Setup.exe", "latest.yml"] });

    const whole = await feed("MarketPro-POS-Setup.exe");
    expect(Buffer.from(await whole.arrayBuffer()).equals(exe)).toBe(true);
    const part = await feed("MarketPro-POS-Setup.exe", { range: "bytes=4990-" });
    expect([part.status, part.headers.get("content-range"), (await part.arrayBuffer()).byteLength]).toEqual([206, "bytes 4990-4999/5000", 10]);
    expect(part.headers.get("cache-control")).toBe("private, no-cache");
    expect((await feed("MarketPro-POS-Setup.exe", { range: "bytes=6000-" })).status).toBe(416);
    expect((await feed("latest.yml")).headers.get("cache-control")).toBe("no-store");
    expect(fs.readdirSync(path.join(dir, "releases")).sort()).toEqual(["MarketPro-POS-Setup.exe", "latest.yml"]);
  });

  it("leaves the previous version when anything does not match", async () => {
    expect((await send({ "MarketPro-POS-Setup.exe": exe, "latest.yml": yml(exe) })).status).toBe(200);
    const other = Buffer.from("other installer");
    // описание говорит о другом установщике
    expect((await send({ "MarketPro-POS-Setup.exe": other, "latest.yml": yml(exe) })).status).toBe(409);
    await put("MarketPro-POS-Setup.exe", 0, other);
    expect((await publish({ "MarketPro-POS-Setup.exe": sum("damaged") })).status).toBe(409);
    expect((await publish({ "MarketPro-Accountant-Setup.exe": sum("x") })).status).toBe(409);
    expect((await publish({})).status).toBe(409);
    expect(Buffer.from(await (await feed("MarketPro-POS-Setup.exe")).arrayBuffer()).equals(exe)).toBe(true);
  });

  it("the open barcode base stays open, and nothing else does", async () => {
    const pass = token({ job_workflow_ref: "coinewolf-pixel/marektpro/.github/workflows/barcodes.yml@refs/heads/main", event_name: "schedule" });
    await put("barcodes-sources.json", 0, "{}", pass);
    expect((await publish({ "barcodes-sources.json": sum("{}") }, pass)).status).toBe(200);
    const read = (file: string) => DATA(new Request(`https://marketpro.am/data/${file}`), { params: Promise.resolve({ file }) });
    expect((await read("barcodes-sources.json")).status).toBe(200);
    for (const file of ["latest.yml", "barcodes.db.gz", "../secret"]) expect((await read(file)).status).toBe(404);
  });
});
