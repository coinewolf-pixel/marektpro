import { ensureChainShape } from "./chain";
import { guarded, pickRows, type DbScope } from "./db-scope";
import { normalizeDatabase } from "./normalize";
import { emptyDatabase, type DatabaseShape } from "./types";

let memory: DatabaseShape = normalizeDatabase(emptyDatabase());
let writeChain: Promise<void> = Promise.resolve();

const whole = (db: DatabaseShape) => ensureChainShape(normalizeDatabase(db));

export function readMemoryDb(scope: DbScope | null = null): DatabaseShape {
  // копия, как из настоящей базы: правка прочитанного ничего не сохраняет
  return scope ? whole(structuredClone(pickRows(memory, scope))) : whole(memory);
}

const keyOf = (row: object) => {
  const { id, branchId, productId } = row as { id?: string; branchId?: string; productId?: string };
  return id ?? `${branchId}:${productId}`;
};

/** Возвращает изменённую часть на место: остальные строки операция не видела и не трогает. */
function mergeBack(seen: DatabaseShape, after: DatabaseShape): void {
  for (const table of Object.keys(after) as Array<keyof DatabaseShape>) {
    if (!Array.isArray(after[table])) continue;
    const next = new Map((after[table] as object[]).map((row) => [keyOf(row), row]));
    const old = new Map((seen[table] as unknown as object[]).map((row) => [keyOf(row), JSON.stringify(row)]));
    const rows: object[] = [];
    for (const row of memory[table] as unknown as object[]) {
      const key = keyOf(row);
      const found = next.get(key);
      // не изменилась: остаётся прежняя строка, у операции могла быть её неполная копия
      if (found) rows.push(old.get(key) === JSON.stringify(found) ? row : found);
      else if (!old.has(key)) rows.push(row);
      next.delete(key);
    }
    (memory as unknown as Record<string, object[]>)[table] = [...rows, ...next.values()];
  }
}

export async function mutateMemoryDb<T>(scope: DbScope | null, fn: (db: DatabaseShape) => T, done: (db: DatabaseShape) => void): Promise<T> {
  const run = writeChain.then(() => {
    const seen = scope ? pickRows(memory, scope) : memory;
    // как в настоящей базе: ошибка посреди изменения не оставляет половину записанной
    const db = whole(structuredClone(seen));
    const result = fn(scope ? guarded(db, scope) : db);
    if (scope) mergeBack(seen, whole(db));
    else memory = db;
    done(db);
    return result;
  });
  writeChain = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

export function resetMemoryStore(db: DatabaseShape = emptyDatabase()): void {
  memory = whole(db);
}
