import { PUBLIC_DATA, sendRelease } from "@/lib/release-store";

type Ctx = { params: Promise<{ file: string }> };

/** Открытая база штрихкодов: по её лицензии (ODbL) готовый файл должен быть доступен каждому. */
export async function GET(request: Request, ctx: Ctx) {
  const { file } = await ctx.params;
  const found = (PUBLIC_DATA as readonly string[]).includes(file) ? sendRelease(request, file, { "cache-control": "public, max-age=3600" }) : null;
  return found ?? new Response("Not found", { status: 404 });
}

export const HEAD = GET;
