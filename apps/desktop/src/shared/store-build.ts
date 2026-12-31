/**
 * Программа из Microsoft Store. Обновляет её сам Store, а папка с данными у неё своя:
 * Windows показывает такой программе общие файлы пользователя, но новые прячет в её хранилище. Если открыть базу обычной
 * установки, сама база осталась бы общей, а её журнал (-wal) стал бы своим, и чеки могли бы потеряться.
 */
export const storeBuild = (): boolean => Boolean((process as { windowsStore?: boolean }).windowsStore);

/** Папка данных рядом с обычной: «MarketPro POS» и «MarketPro POS (Store)» друг другу не мешают. */
export function dataFolder(userData: string): string {
  return storeBuild() ? `${userData} (Store)` : userData;
}
