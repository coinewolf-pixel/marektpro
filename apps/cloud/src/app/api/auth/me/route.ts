import { getUserById } from "@/lib/domain";
import { jsonError, requireSession } from "@/lib/rbac-http";
import { ok } from "@/lib/api";

export async function GET(request: Request) {
  const session = requireSession(request);
  if (session instanceof Response) return session;
  const user = await getUserById(session.userId);
  if (!user) return jsonError("unauthorized", 401);
  return ok({ user, session });
}
