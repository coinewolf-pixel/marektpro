import { appUrl } from "@/lib/google-oauth";

/**
 * Сюда Idram возвращает человека после оплаты. Доступ открывает не этот адрес, а подписанный ответ Idram серверу
 * (callback), поэтому здесь только переход в кабинет: он покажет, что оплата прошла.
 */
function back(request: Request): Response {
  const ok = new URL(request.url).searchParams.get("ok") === "1";
  return new Response(null, { status: 303, headers: { location: `${appUrl().replace(/\/+$/, "")}/app/billing?${ok ? "paid" : "failed"}=1` } });
}

export const GET = back;
export const POST = back;
