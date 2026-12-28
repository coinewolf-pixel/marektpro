import { newYearSeason, type NewYearSeason } from "./new-year";
import { readSetting, writeSetting } from "./platform-settings";

const KEY = "new-year";

/** Владелец платформы может убрать праздничное оформление раньше срока. */
export async function newYearEnabled(): Promise<boolean> {
  return (await readSetting<{ enabled: boolean }>(KEY))?.enabled ?? true;
}

export async function saveNewYear(enabled: boolean): Promise<void> {
  await writeSetting(KEY, { enabled });
}

export async function siteSeason(): Promise<NewYearSeason | null> {
  return (await newYearEnabled()) ? newYearSeason() : null;
}
