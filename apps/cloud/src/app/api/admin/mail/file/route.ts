import { adminFromRequest } from "@/lib/admin";
import { handleDomain } from "@/lib/api";
import { letterFile } from "@/lib/mail-inbox";
import { jsonError } from "@/lib/rbac-http";

/** Вложение письма. Всегда скачивается, а не открывается: файл прислал посторонний. */
export async function GET(request: Request) {
  if (!(await adminFromRequest(request))) return jsonError("forbidden", 403);
  try {
    const params = new URL(request.url).searchParams;
    const { name, content } = await letterFile(Number(params.get("uid")), Number(params.get("i")));
    return new Response(new Uint8Array(content), {
      headers: {
        "content-type": "application/octet-stream",
        "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(name)}`,
        "x-content-type-options": "nosniff",
        "cache-control": "private, no-store",
      },
    });
  } catch (error) {
    return handleDomain(error);
  }
}
