/**
 * Прайсы сербских сетей: закон обязывает публиковать их на портале открытых данных data.gov.rs.
 *   node tools/barcodes/fetch-serbia.ts <папка>
 * Кладёт в папку файлы и sources.json: издатель, адрес и дата, как требует лицензия портала.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

const folder = process.argv[2];
if (!folder) throw new Error("node tools/barcodes/fetch-serbia.ts <папка>");
mkdirSync(folder, { recursive: true });

const API = "https://data.gov.rs/api/1/datasets/";
const QUERIES = ["Ценовници производа према Правилнику о условима", "Ценовници производа", "cenovnici proizvoda", "cenovnik", "ценовник", "cene proizvoda", "Aktivne cene"];
const HEADERS = { "user-agent": "MarketPro barcode base (+https://marketpro.am)" };

interface Resource { url: string; format?: string }
interface Dataset { id: string; title: string; license?: string; organization?: { name?: string }; resources: Resource[] }

async function json<T>(url: string): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      const reply = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(60_000) });
      if (!reply.ok) throw new Error(`${reply.status} ${url}`);
      return (await reply.json()) as T;
    } catch (error) {
      if (attempt === 4) throw error;
      await new Promise((done) => setTimeout(done, attempt * 3_000));
    }
  }
}

const found = new Map<string, Dataset>();
for (const query of QUERIES) {
  for (let page = 1; page <= 5; page += 1) {
    const reply = await json<{ data: Dataset[]; next_page: string | null }>(`${API}?q=${encodeURIComponent(query)}&page_size=100&page=${page}`);
    for (const dataset of reply.data) if (/cenovni|cene|ценовни|цене/i.test(dataset.title)) found.set(dataset.id, dataset);
    if (!reply.next_page) break;
  }
}

const jobs: { publisher: string; title: string; url: string }[] = [];
for (const id of found.keys()) {
  const dataset = await json<Dataset>(`${API}${id}/`);
  if (dataset.license !== "sodl") continue;
  for (const resource of dataset.resources) {
    if (resource.format?.toLowerCase() === "csv") jobs.push({ publisher: dataset.organization?.name?.trim() ?? "", title: dataset.title, url: resource.url });
  }
}

const saved: { file: string; publisher: string; title: string; url: string; downloadedAt: string }[] = [];
async function worker(): Promise<void> {
  for (let job = jobs.shift(); job; job = jobs.shift()) {
    try {
      const reply = await fetch(job.url, { headers: HEADERS, signal: AbortSignal.timeout(240_000) });
      if (!reply.ok) throw new Error(String(reply.status));
      const file = `${String(saved.length + 1).padStart(3, "0")}.csv`;
      saved.push({ file, ...job, url: job.url.split("?")[0]!, downloadedAt: new Date().toISOString().slice(0, 10) });
      writeFileSync(path.join(folder!, file), Buffer.from(await reply.arrayBuffer()));
    } catch (error) {
      // одна закрытая сеть не повод оставаться без остальных; сколько всего вышло, проверит сборка
      console.log(`пропущено: ${job.publisher}: ${(error as Error).message}`);
    }
  }
}
await Promise.all(Array.from({ length: 6 }, worker));
writeFileSync(path.join(folder, "sources.json"), `${JSON.stringify({ portal: "https://data.gov.rs", license: "https://data.gov.rs/sr/terms/", files: saved }, null, 2)}\n`);
console.log(`файлов: ${saved.length}`);
