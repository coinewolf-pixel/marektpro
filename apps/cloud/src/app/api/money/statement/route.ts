import { handleDomain, ok } from "@/lib/api";
import { statementRows } from "@/lib/bank-statement";
import { freshLines, saveStatement } from "@/lib/money";
import { STATEMENT_ROLES, columnsReady, guessColumns, readStatement, type StatementColumns } from "@/lib/money-statement";
import { jsonError, requirePermission } from "@/lib/rbac-http";

const MAX_BYTES = 15 * 1024 * 1024;
const SHOWN = 8;

/** Колонки, которые человек указал сам. Чужие значения не подходят. */
function askedColumns(value: FormDataEntryValue | null): StatementColumns | null {
  if (typeof value !== "string") return null;
  try {
    const raw = JSON.parse(value) as Record<string, unknown>;
    const index = (n: unknown) => (Number.isInteger(n) && (n as number) >= 0 && (n as number) < 200 ? (n as number) : null);
    return { header: index(raw.header) ?? 0, ...Object.fromEntries(STATEMENT_ROLES.map((role) => [role, index(raw[role])])) } as StatementColumns;
  } catch {
    return null;
  }
}

/** Выписка банка. Сначала показываем, что нашли; записываем только со словом `save`. */
export async function POST(request: Request) {
  const session = requirePermission(request, "payables");
  if (session instanceof Response) return session;
  try {
    const form = await request.formData();
    const file = form.get("file");
    if (!(file instanceof File)) return jsonError("file_required", 400);
    if (file.size > MAX_BYTES) return jsonError("statement_format", 413);
    const rows = statementRows(Buffer.from(await file.arrayBuffer()));
    if (!rows.some((row) => row.some(Boolean))) return jsonError("statement_format", 400);
    const columns = askedColumns(form.get("columns")) ?? guessColumns(rows);
    const { lines, totals } = readStatement(rows, columns);
    if (form.get("save") === "1") return ok({ added: columnsReady(columns) ? await saveStatement(session.storeId, lines) : 0 });
    const width = Math.max(0, ...rows.slice(0, 200).map((row) => row.length));
    const head = Array.from({ length: width }, (_, i) => rows[columns.header]?.[i] || rows[Math.max(0, columns.header - 1)]?.[i] || "");
    return ok({ columns, ready: columnsReady(columns), head, sample: rows.slice(columns.header + 1).filter((row) => row.some(Boolean)).slice(0, SHOWN), lines: lines.slice(0, SHOWN), totals, fresh: await freshLines(session.storeId, lines) });
  } catch (error) {
    return handleDomain(error);
  }
}
