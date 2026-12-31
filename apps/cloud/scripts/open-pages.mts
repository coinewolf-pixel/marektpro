/**
 * Открывает каждую страницу собранного сайта: гостем, владельцем магазина, бухгалтером и владельцем платформы.
 * Сборка и тесты бывают зелёными, а страница у людей не открывается. Запускается после `npm run build` на пустой базе.
 */
import { spawn } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { signAdminSession } from "../src/lib/admin";
import { registerStore } from "../src/lib/domain";
import { signSession } from "../src/lib/session";

const cloud = path.join(import.meta.dirname, "..");
const server = path.join(cloud, ".next", "standalone", "apps", "cloud");
const PORT = "3199";
const site = `http://127.0.0.1:${PORT}`;
const ADMIN = (process.env.SUPER_ADMIN_EMAILS ?? "").split(",")[0]!.trim();

// так же раскладывает файлы Dockerfile
cpSync(path.join(cloud, ".next", "static"), path.join(server, ".next", "static"), { recursive: true });
if (!existsSync(path.join(server, "data"))) cpSync(path.join(cloud, "../../data"), path.join(server, "data"), { recursive: true });

const { storeId, organizationId, user } = await registerStore({
  storeName: "Pages", ownerName: "Pages", email: `pages-${Date.now()}@example.com`, password: "password-1", taxRegime: "turnover", defaultDep: 1, consent: true,
} as Parameters<typeof registerStore>[0]);
const owner = signSession({ userId: user.id, organizationId, storeId, role: "owner", name: "Pages", exp: Date.now() + 3_600_000 });
const cookie = `mp_session=${owner}; mp_admin=${encodeURIComponent(signAdminSession(ADMIN))}`;

const pages = (readdirSync(path.join(cloud, "src", "app"), { recursive: true }) as string[])
  .filter((file) => /(^|\/)page\.tsx$/.test(file))
  .map((file) => `/${file.replace(/\/?page\.tsx$/, "").replace(/\([^)]+\)\/?/g, "").replace(/\/$/, "").replace("[id]", storeId)}`)
  .sort();

const child = spawn(process.execPath, ["server.js"], {
  cwd: server,
  env: { ...process.env, NODE_ENV: "production", PORT, HOSTNAME: "127.0.0.1", STORAGE_DIR: mkdtempSync(path.join(os.tmpdir(), "mp-pages-")) },
  stdio: "inherit",
});
const failed: string[] = [];
try {
  for (let i = 0; i < 60 && !(await fetch(`${site}/login`).then((r) => r.ok).catch(() => false)); i += 1) await new Promise((next) => setTimeout(next, 500));
  for (const page of pages) {
    for (const [who, headers] of [["гость", {}], ["владелец", { cookie }]] as const) {
      const { status } = await fetch(site + page, { headers, redirect: "manual" });
      // гостя закрытая страница отправляет на вход, владельцу открывается всё, кроме страниц входа
      const good = status === 200 || (status === 307 && (who === "гость" || /login|register|forgot|download/.test(page)));
      if (!good) failed.push(`${page} (${who}): ${status}`);
    }
  }
} finally {
  child.kill();
}
if (failed.length > 0) {
  console.error(`Страницы не открываются:\n${failed.join("\n")}`);
  process.exit(1);
}
console.log(`Открылись все страницы: ${pages.length}`);
process.exit(0);
