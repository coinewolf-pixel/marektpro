/** Файлы, которые на Windows лежат рядом с программой: схема базы и справочники ՊԵԿ. Их кладёт сюда запуск. */
const files = new Map<string, string>();

export const addFile = (path: string, text: string) => void files.set(path, text);

export const existsSync = (path: string) => files.has(path);
export const mkdirSync = () => undefined;
export const statSync = (path: string) => ({ size: files.get(path)?.length ?? 0 });
export function readFileSync(path: string): string {
  const text = files.get(path);
  if (text === undefined) throw new Error(`ENOENT: no such file, open '${path}'`);
  return text;
}

export default { existsSync, mkdirSync, statSync, readFileSync };
