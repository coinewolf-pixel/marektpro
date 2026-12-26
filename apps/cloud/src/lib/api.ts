import { DomainError } from "./domain";
import { EmailValidationError } from "./email";
import { jsonError } from "./rbac-http";

export async function readJson<T>(request: Request): Promise<T> {
  return (await request.json()) as T;
}

export function handleDomain(error: unknown): Response {
  if (error instanceof EmailValidationError) {
    return new Response(JSON.stringify({ error: error.message }), {
      status: error.status,
      headers: { "content-type": "application/json" },
    });
  }
  if (error instanceof DomainError) {
    return new Response(
      JSON.stringify({
        error: error.message,
        messageHy: error.messageHy,
        messageRu: error.messageRu,
      }),
      {
        status: error.status,
        headers: { "content-type": "application/json" },
      }
    );
  }
  const message = error instanceof Error ? error.message : "error";
  return jsonError(message, 500);
}

export function ok(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json" },
  });
}

export function branchParam(request: Request): string | null {
  return new URL(request.url).searchParams.get("branchId");
}

export function terminalParam(request: Request): string | null {
  return new URL(request.url).searchParams.get("terminalId");
}

/** Редирект с cookie. Response.redirect() создаёт неизменяемые заголовки, поэтому собираем ответ вручную. */
export function redirectWithCookies(location: URL | string, cookies: string[] = []): Response {
  const headers = new Headers({ location: location.toString() });
  for (const cookie of cookies) headers.append("set-cookie", cookie);
  return new Response(null, { status: 302, headers });
}
