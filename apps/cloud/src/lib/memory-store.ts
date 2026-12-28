import { ensureChainShape } from "./chain";
import { normalizeDatabase } from "./normalize";
import { emptyDatabase, type DatabaseShape } from "./types";

let memory: DatabaseShape = normalizeDatabase(emptyDatabase());
let writeChain: Promise<void> = Promise.resolve();

export function readMemoryDb(): DatabaseShape {
  return ensureChainShape(normalizeDatabase(memory));
}

export async function mutateMemoryDb<T>(fn: (db: DatabaseShape) => T): Promise<T> {
  const run = writeChain.then(() => {
    // как в настоящей базе: ошибка посреди изменения не оставляет половину записанной
    const db = ensureChainShape(normalizeDatabase(structuredClone(memory)));
    const result = fn(db);
    memory = db;
    return result;
  });
  writeChain = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

export function resetMemoryStore(db: DatabaseShape = emptyDatabase()): void {
  memory = ensureChainShape(normalizeDatabase(db));
}
