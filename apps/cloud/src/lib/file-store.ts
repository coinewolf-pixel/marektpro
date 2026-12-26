import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import path from "node:path";
import { ensureChainShape } from "./chain";
import { emptyDatabase, type DatabaseShape } from "./types";

const DATA_FILE = path.join(process.cwd(), "apps", "cloud", ".runtime", "store.db");
const FALLBACK_FILE = path.join(process.cwd(), ".runtime", "store.db");

function resolveFile(): string {
  if (existsSync(path.join(process.cwd(), "apps", "cloud"))) return DATA_FILE;
  return FALLBACK_FILE;
}

let memory: DatabaseShape | null = null;
let writeChain: Promise<void> = Promise.resolve();

function load(): DatabaseShape {
  if (memory) return memory;
  const file = resolveFile();
  if (!existsSync(file)) {
    memory = emptyDatabase();
    return memory;
  }
  try {
    memory = ensureChainShape(JSON.parse(readFileSync(file, "utf8")) as DatabaseShape);
    return memory;
  } catch {
    memory = emptyDatabase();
    return memory;
  }
}

function persist(db: DatabaseShape): void {
  const file = resolveFile();
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(db, null, 2), "utf8");
}

export function readDb(): DatabaseShape {
  return ensureChainShape(load());
}

export async function mutateDb<T>(fn: (db: DatabaseShape) => T): Promise<T> {
  const run = writeChain.then(() => {
    const db = ensureChainShape(load());
    const result = fn(db);
    persist(db);
    return result;
  });
  writeChain = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

export function resetFileStoreForTests(db: DatabaseShape = emptyDatabase()): void {
  memory = ensureChainShape(db);
  persist(memory);
}
