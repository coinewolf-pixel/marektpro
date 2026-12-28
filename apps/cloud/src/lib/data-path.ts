import { existsSync } from "node:fs";
import path from "node:path";

/** Файл из папки data: в сборке она лежит рядом с сервером, в разработке и тестах выше на один-два уровня. */
export function dataPath(folder: string, file: string): string {
  const candidates = [".", "../..", ".."].map((up) => path.join(process.cwd(), up, "data", folder, file));
  return candidates.find((candidate) => existsSync(candidate)) ?? candidates[0]!;
}
