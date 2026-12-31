/** Страница или адрес сайта упали: причину видно в админке, «Ошибки». */
export async function onRequestError(error: unknown, request: { path: string }) {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { noteSiteError } = await import("./lib/site-errors");
  noteSiteError(error, request.path);
}

export async function register() {
  const { assertProductionDatabase, prismaEnabled } = await import("./lib/db-mode");
  assertProductionDatabase();
  // счета и напоминания выписываются сами, пока работает сайт
  if (process.env.NEXT_RUNTIME === "nodejs" && process.env.NODE_ENV === "production" && prismaEnabled()) {
    const { warmAccess } = await import("./lib/persistence");
    await warmAccess().catch(() => undefined);
    const { warmGuests } = await import("./lib/accountants");
    await warmGuests().catch(() => undefined);
    const { startBillingSchedule } = await import("./lib/billing-auto");
    startBillingSchedule();
    const { startOpenCatalogSchedule } = await import("./lib/open-catalog");
    startOpenCatalogSchedule();
    const { startTaxSchedule } = await import("./lib/tax-sync");
    startTaxSchedule();
  }
}
