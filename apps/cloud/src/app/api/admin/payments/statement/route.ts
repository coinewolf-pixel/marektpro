import { adminFromRequest } from "@/lib/admin";
import { handleDomain, ok } from "@/lib/api";
import { applyStatement, statementRows } from "@/lib/bank-statement";
import { jsonError } from "@/lib/rbac-http";

const MAX_BYTES = 10 * 1024 * 1024;

/** Выписка банка: оплаты засчитываются по номеру счёта и сумме. Сам файл нигде не сохраняется. */
export async function POST(request: Request) {
  if (!(await adminFromRequest(request))) return jsonError("forbidden", 403);
  try {
    const file = (await request.formData()).get("file");
    if (!(file instanceof File) || file.size > MAX_BYTES) return jsonError("file_required", 400);
    const rows = statementRows(Buffer.from(await file.arrayBuffer()));
    if (!rows.some((row) => row.some(Boolean))) return jsonError("statement_format", 400);
    return ok({ hits: await applyStatement(rows) });
  } catch (error) {
    return handleDomain(error);
  }
}
