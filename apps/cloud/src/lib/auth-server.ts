import { cookies } from "next/headers";
import { readSession, SESSION_COOKIE, type SessionPayload } from "./session";

export async function getServerSession(): Promise<SessionPayload | null> {
  const jar = await cookies();
  return readSession(jar.get(SESSION_COOKIE)?.value);
}
