import { prismaEnabled } from "./db-mode";
import { getPrismaClient } from "./prisma-client";

/**
 * Настройки платформы. Читаются почти на каждой странице, а меняются раз в месяц, поэтому лежат в памяти процесса
 * (сайт работает одним экземпляром) и обновляются в момент сохранения.
 */
let cache: Map<string, unknown> | null = null;

async function all(): Promise<Map<string, unknown>> {
  if (cache) return cache;
  const rows = prismaEnabled() ? await getPrismaClient().platformSetting.findMany() : [];
  cache = new Map(rows.map((row) => [row.key, row.value as unknown]));
  return cache;
}

export async function readSetting<T>(key: string): Promise<T | null> {
  return ((await all()).get(key) as T | undefined) ?? null;
}

/** `null` удаляет настройку. */
export async function writeSetting(key: string, value: object | null): Promise<void> {
  const settings = await all();
  if (prismaEnabled()) {
    const table = getPrismaClient().platformSetting;
    if (value === null) await table.deleteMany({ where: { key } });
    else await table.upsert({ where: { key }, create: { key, value }, update: { value } });
  }
  if (value === null) settings.delete(key);
  else settings.set(key, value);
}

export async function resetPlatformSettingsForTests(): Promise<void> {
  if (prismaEnabled()) await getPrismaClient().platformSetting.deleteMany();
  cache = null;
}
