import { ok } from "@/lib/api";
import { readGithubToken } from "@/lib/github-token";
import { refreshOpenCatalog } from "@/lib/open-catalog";
import { jsonError } from "@/lib/rbac-http";
import { ReleaseError, publishRelease, putPart } from "@/lib/release-store";

export const dynamic = "force-dynamic";

const refused = (error: unknown): Response => {
  if (error instanceof ReleaseError) return jsonError(error.message, 409);
  throw error;
};

/** Сборка на GitHub присылает файл частями. */
export async function PUT(request: Request) {
  const run = await readGithubToken(request.headers.get("authorization"));
  if (!run) return jsonError("forbidden", 403);
  if (!request.body) return jsonError("empty", 400);
  const query = new URL(request.url).searchParams;
  try {
    return ok({ size: await putPart(run, query.get("file") ?? "", Number(query.get("offset") ?? 0), request.body) });
  } catch (error) {
    return refused(error);
  }
}

/** Всё прислано: проверить и заменить прошлую версию. */
export async function POST(request: Request) {
  const run = await readGithubToken(request.headers.get("authorization"));
  if (!run) return jsonError("forbidden", 403);
  const { files } = (await request.json().catch(() => ({}))) as { files?: Record<string, string> };
  try {
    const published = await publishRelease(run, files ?? {});
    if (published.includes("barcodes.json")) void refreshOpenCatalog().catch((error: Error) => console.error("open barcode base not updated:", error.message));
    return ok({ published });
  } catch (error) {
    return refused(error);
  }
}
