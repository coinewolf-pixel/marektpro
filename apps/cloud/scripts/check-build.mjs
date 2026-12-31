/**
 * Все ли страницы попали в сборку. Next.js может потерять страницу и не сказать об этом: сборка «успешная»,
 * а вместо страницы у магазина ошибка. С таким сайтом сборка останавливается, и на сервере остаётся прежний.
 */
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { runInNewContext } from "node:vm";

const root = path.join(import.meta.dirname, "..");
const built = path.join(root, ".next", "server", "app");
const lost = [];
let pages = 0;

for (const file of readdirSync(built, { recursive: true })) {
  if (!/(^|\/)page_client-reference-manifest\.js$/.test(file)) continue;
  const scope = {};
  scope.globalThis = scope;
  runInNewContext(readFileSync(path.join(built, file), "utf8"), scope);
  for (const [route, { clientModules }] of Object.entries(scope.__RSC_MANIFEST)) {
    pages += 1;
    const known = new Set(Object.keys(clientModules));
    // части страницы, которые сервер отдаёт браузеру: у каждой должен быть адрес в описании сборки
    const server = readFileSync(path.join(built, file.replace("page_client-reference-manifest.js", "page.js")), "utf8");
    for (const [, source] of server.matchAll(/"(\/[^"\n]+\.tsx?)",\s*"[^"\n]+"\)/g)) {
      if (!known.has(source)) lost.push(`${route}: ${path.relative(root, source)}`);
    }
  }
}

if (pages === 0) throw new Error("check-build: в сборке нет ни одной страницы");
if (lost.length > 0) {
  console.error(`check-build: страницы собраны не полностью, такой сайт выпускать нельзя:\n${[...new Set(lost)].join("\n")}`);
  process.exit(1);
}
console.log(`check-build: страниц ${pages}, все на месте`);
