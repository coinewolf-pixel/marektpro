import { adminFromRequest } from "@/lib/admin";
import { ok } from "@/lib/api";
import { backupDownload, backupStatus } from "@/lib/backups";
import { jsonError } from "@/lib/rbac-http";
import { notifyOwner } from "@/lib/telegram-bot";

export const dynamic = "force-dynamic";

/** Состояние копий или сам файл (`?file=1`). В нём данные всех магазинов: только владелец платформы, и он узнаёт о каждом скачивании. */
export async function GET(request: Request) {
  const admin = await adminFromRequest(request);
  if (!admin) return jsonError("forbidden", 403);
  if (!new URL(request.url).searchParams.get("file")) return ok(await backupStatus());
  const file = await backupDownload();
  if (!file) return jsonError("not_found", 404);
  await notifyOwner((t) => `💾 ${t("bot.backupTaken")}\n${admin.email}`);
  return file;
}
