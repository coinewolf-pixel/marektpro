import { hasPermission } from "@marketpro/shared";
import { handleDomain, ok, readJson } from "@/lib/api";
import { DomainError } from "@/lib/domain-error";
import { EINVOICE_MAX_BYTES } from "@/lib/einvoice-xml";
import { canReceiveInvoices, openEInvoices, receiveEInvoice, type OpenInvoice, type ReceiveInvoiceInput } from "@/lib/einvoices";
import { jsonError, requirePermission, scopedBranchId } from "@/lib/rbac-http";

/** Файл: что в нём за счета. JSON: принять один счёт на склад. */
export async function POST(request: Request) {
  const session = requirePermission(request, "stock");
  if (session instanceof Response) return session;
  if (!canReceiveInvoices(session.role)) return jsonError("forbidden", 403);
  try {
    if ((request.headers.get("content-type") ?? "").includes("multipart/form-data")) {
      const files = (await request.formData()).getAll("file").filter((file): file is File => file instanceof File);
      if (files.length === 0) return jsonError("file_required", 400);
      if (files.reduce((sum, file) => sum + file.size, 0) > EINVOICE_MAX_BYTES) {
        throw new DomainError("file_too_big", 413, "Ֆայլը չափազանց մեծ է", "Файл слишком большой");
      }
      const invoices: OpenInvoice[] = [];
      for (const file of files) invoices.push(...(await openEInvoices(session.storeId, await file.text())));
      // один и тот же счёт бывает в двух выбранных файлах
      return ok({ invoices: [...new Map(invoices.map((row) => [`${row.supplierTin}|${row.number}`, row])).values()] });
    }
    const body = await readJson<ReceiveInvoiceInput>(request);
    return ok(
      await receiveEInvoice(session.storeId, {
        ...body,
        branchId: scopedBranchId(session, body.branchId ?? undefined),
        paid: body.paid && hasPermission(session.role, "payables") ? body.paid : undefined,
        author: session.name,
      })
    );
  } catch (error) {
    return handleDomain(error);
  }
}
