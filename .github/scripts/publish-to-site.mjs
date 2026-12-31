// Кладёт готовые файлы на marketpro.am: node .github/scripts/publish-to-site.mjs файл файл …
// Ключей нет: GitHub подписывает сборке пропуск, сайт его проверяет (apps/cloud/src/lib/github-token.ts).
import { createHash } from "node:crypto";
import { open, stat } from "node:fs/promises";
import path from "node:path";

const SITE = process.env.SITE_RELEASES_URL || "https://marketpro.am/api/releases";
/** Сервер принимает за один запрос не больше 30 МБ (nexorum, edge/Caddyfile.tpl). */
const PART = 20_000_000;

async function pass() {
  const answer = await fetch(`${process.env.ACTIONS_ID_TOKEN_REQUEST_URL}&audience=${encodeURIComponent("https://marketpro.am/api/releases")}`, {
    headers: { authorization: `Bearer ${process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN}` },
  });
  if (!answer.ok) throw new Error(`GitHub не выдал пропуск: HTTP ${answer.status}`);
  return (await answer.json()).value;
}

/** Сайт может как раз перезапускаться: ждём до десяти минут, но на явный отказ не настаиваем. */
async function send(url, init) {
  for (let turn = 1; ; turn += 1) {
    let why;
    try {
      const answer = await fetch(url, { ...init, headers: { ...init.headers, authorization: `Bearer ${await pass()}` } });
      if (answer.ok) return await answer.json();
      why = `HTTP ${answer.status} ${(await answer.text()).slice(0, 200)}`;
      if (answer.status < 500 && answer.status !== 404 && answer.status !== 429) throw Object.assign(new Error(why), { final: true });
    } catch (error) {
      if (error.final) throw error;
      why = error.message;
    }
    if (turn === 20) throw new Error(why);
    console.log(`  ещё раз через 30 с: ${why}`);
    await new Promise((resolve) => setTimeout(resolve, 30_000));
  }
}

const sums = {};
for (const file of process.argv.slice(2)) {
  const name = path.basename(file);
  const { size } = await stat(file);
  const hash = createHash("sha256");
  const from = await open(file);
  for (let offset = 0; offset < size; offset += PART) {
    const part = Buffer.alloc(Math.min(PART, size - offset));
    await from.read(part, 0, part.length, offset);
    hash.update(part);
    await send(`${SITE}?file=${encodeURIComponent(name)}&offset=${offset}`, { method: "PUT", body: part, headers: { "content-type": "application/octet-stream" } });
  }
  await from.close();
  sums[name] = hash.digest("hex");
  console.log(`${name}: ${Math.round(size / 1000)} КБ`);
}
const { published } = await send(SITE, { method: "POST", body: JSON.stringify({ files: sums }), headers: { "content-type": "application/json" } });
console.log(`На сайте: ${published.join(", ")}`);
