import { handleUpdateFeed } from "@/lib/desktop-updates";

type Ctx = { params: Promise<{ file: string }> };

export async function GET(request: Request, ctx: Ctx) {
  return handleUpdateFeed(request, (await ctx.params).file);
}

export async function HEAD(request: Request, ctx: Ctx) {
  return handleUpdateFeed(request, (await ctx.params).file);
}
