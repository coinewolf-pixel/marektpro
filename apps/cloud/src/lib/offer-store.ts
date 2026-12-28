import { DomainError } from "./domain-error";
import { DEFAULT_OFFER, offerIssue, type YearOffer } from "./offer";
import { readSetting, writeSetting } from "./platform-settings";

const KEY = "year-offer";

/** Условия годовой оплаты: меняет владелец платформы в /admin/plans. */
export async function yearOffer(): Promise<YearOffer> {
  return (await readSetting<YearOffer>(KEY)) ?? DEFAULT_OFFER;
}

export async function saveYearOffer(input: { yearMonths?: unknown; promo?: { enabled?: unknown; percent?: unknown; until?: unknown } }): Promise<YearOffer> {
  const next: YearOffer = {
    yearMonths: Number(input.yearMonths),
    promo: { enabled: Boolean(input.promo?.enabled), percent: Number(input.promo?.percent), until: String(input.promo?.until ?? "") },
  };
  if (offerIssue(next)) throw new DomainError("invalid_offer");
  await writeSetting(KEY, next);
  return next;
}
