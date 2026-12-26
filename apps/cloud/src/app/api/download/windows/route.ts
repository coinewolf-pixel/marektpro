import { handleWindowsDownload } from "../../../../lib/windows-download";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return handleWindowsDownload(request);
}

export async function HEAD(request: Request) {
  return handleWindowsDownload(request);
}
