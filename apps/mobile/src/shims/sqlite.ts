import { native } from "../native";

interface Answer {
  c?: string[];
  r?: unknown[][];
  n?: number;
  id?: number;
  e?: string;
}

/** Именованные параметры (@name) становятся номерными: так их понимает мост. Строки и комментарии не трогаем. */
export function numbered(sql: string): { sql: string; names: string[] } {
  const names: string[] = [];
  const text = sql.replace(/'(?:[^']|'')*'|"[^"]*"|--[^\n]*|\/\*[\s\S]*?\*\/|[@:$]([A-Za-z_]\w*)/g, (part, name: string | undefined) => {
    if (!name) return part;
    if (!names.includes(name)) names.push(name);
    return `?${names.indexOf(name) + 1}`;
  });
  return { sql: text, names };
}

/** Несколько команд подряд: мост выполняет по одной. */
export function splitStatements(script: string): string[] {
  const parts: string[] = [];
  let current = "";
  for (const [piece] of script.matchAll(/'(?:[^']|'')*'|"[^"]*"|--[^\n]*|\/\*[\s\S]*?\*\/|;|[^;'"\-/]+|[-/]/g)) {
    if (piece === ";") {
      parts.push(current);
      current = "";
    } else if (!piece.startsWith("--") && !piece.startsWith("/*")) current += piece;
  }
  return [...parts, current].map((part) => part.trim()).filter(Boolean);
}

function answerOf(json: string): Answer {
  const answer = JSON.parse(json) as Answer;
  if (answer.e !== undefined) throw new Error(answer.e);
  return answer;
}

const call = (sql: string, params: unknown[] = []) => answerOf(native().sql(sql, JSON.stringify(params)));

const BATCH = 1000;

/**
 * Каждый переход из страницы в телефон стоит времени, а каталог приходит тысячами строк.
 * Внутри транзакции записи копятся и уходят пачкой: перед чтением, перед COMMIT или когда их набралось много.
 */
class WriteQueue {
  private work: Array<[string, unknown[][]]> = [];
  private size = 0;

  add(sql: string, params: unknown[]): void {
    const last = this.work.at(-1);
    if (last?.[0] === sql) last[1].push(params);
    else this.work.push([sql, [params]]);
    if (++this.size >= BATCH) this.flush();
  }

  flush(): void {
    if (this.size === 0) return;
    const { work } = this;
    this.drop();
    answerOf(native().batch(JSON.stringify(work)));
  }

  drop(): void {
    this.work = [];
    this.size = 0;
  }
}

/** Те же правила, что у better-sqlite3: чего база не хранит, то ошибка, а не тихий null. */
function bindable(value: unknown): unknown {
  if (value === null || typeof value === "string") return value;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  throw new TypeError(`SQLite can only bind numbers, strings and null, got ${typeof value}`);
}

/** Запись ещё в пачке: сколько строк она изменит, пока не известно, и молча вернуть ноль было бы ошибкой. */
const DEFERRED = {
  get changes(): number {
    throw new Error("changes is not available inside a transaction");
  },
  get lastInsertRowid(): number {
    throw new Error("lastInsertRowid is not available inside a transaction");
  },
};

class Statement {
  private readonly text: string;
  private readonly names: string[];

  constructor(sql: string, private readonly db: Database) {
    const { sql: text, names } = numbered(sql);
    this.text = text;
    this.names = names;
  }

  private bind(args: unknown[]): unknown[] {
    const [first] = args;
    if (this.names.length > 0) {
      const row = first as Record<string, unknown>;
      return this.names.map((name) => {
        if (!row || !(name in row)) throw new RangeError(`Missing named parameter "${name}"`);
        return bindable(row[name]);
      });
    }
    return (args.length === 1 && Array.isArray(first) ? first : args).map(bindable);
  }

  all(...args: unknown[]): unknown[] {
    this.db.queue.flush();
    const { c = [], r = [] } = call(this.text, this.bind(args));
    return r.map((row) => Object.fromEntries(c.map((name, i) => [name, row[i]])));
  }

  get(...args: unknown[]): unknown {
    return this.all(...args)[0];
  }

  run(...args: unknown[]): { changes: number; lastInsertRowid: number } {
    const params = this.bind(args);
    if (this.db.inTransaction) {
      this.db.queue.add(this.text, params);
      return DEFERRED;
    }
    const { n = 0, id = 0 } = call(this.text, params);
    return { changes: n, lastInsertRowid: id };
  }
}

/** Замена better-sqlite3 на телефоне: та же база SQLite, только открывает её приложение. */
export default class Database {
  readonly queue = new WriteQueue();
  private depth = 0;

  get inTransaction(): boolean {
    return this.depth > 0;
  }

  prepare(sql: string): Statement {
    return new Statement(sql, this);
  }

  exec(script: string): this {
    this.queue.flush();
    for (const sql of splitStatements(script)) call(sql);
    return this;
  }

  pragma(text: string): void {
    call(`PRAGMA ${text}`);
  }

  /** Вложенная транзакция откатывается отдельно, как в better-sqlite3. */
  transaction<A extends unknown[], T>(fn: (...args: A) => T): (...args: A) => T {
    return (...args) => {
      const level = this.depth;
      const point = `mp_${level}`;
      this.queue.flush();
      call(level ? `SAVEPOINT ${point}` : "BEGIN IMMEDIATE");
      this.depth = level + 1;
      try {
        const result = fn(...args);
        this.queue.flush();
        call(level ? `RELEASE ${point}` : "COMMIT");
        return result;
      } catch (error) {
        this.queue.drop();
        for (const sql of level ? [`ROLLBACK TO ${point}`, `RELEASE ${point}`] : ["ROLLBACK"]) call(sql);
        throw error;
      } finally {
        this.depth = level;
      }
    };
  }

  close(): void {
    // база закрывается вместе с приложением
  }
}
