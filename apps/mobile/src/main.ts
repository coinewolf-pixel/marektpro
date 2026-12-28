import "./env";
import atgUrl from "../../../data/classifiers/atg_aa_2026_official.json?url";
import adgtUrl from "../../../data/classifiers/adgt_services_official.json?url";
import schema from "../../desktop/db/schema.sql?raw";
import { createRuntime } from "../../desktop/src/main/runtime";
import { registerIpc } from "../../desktop/src/main/ipc";
import "../../desktop/src/preload/index";
import { installFetch } from "./fetch";
import { addFile } from "./shims/fs";
import { AppUpdater } from "./shims/updater";

/** Кнопка «Назад» на телефоне закрывает верхнее окно кассы. false: закрывать нечего, касса сворачивается. */
window.mpBack = () => {
  const open = [...document.querySelectorAll<HTMLElement>("[data-back]")].filter((button) => button.getClientRects().length > 0).at(-1);
  open?.click();
  return Boolean(open);
};

async function boot(): Promise<void> {
  installFetch();
  const text = (url: string) => fetch(url).then((res) => res.text());
  const [atg, adgt] = await Promise.all([text(atgUrl), text(adgtUrl)]);
  addFile("/db/schema.sql", schema);
  addFile("/res/classifiers/atg_aa_2026_official.json", atg);
  addFile("/res/classifiers/adgt_services_official.json", adgt);

  const runtime = await createRuntime("/data/marketpro.sqlite");
  const updater = new AppUpdater(() => runtime.db.getSettings().cloudUrl);
  registerIpc(runtime, updater);
  updater.start();
  await import("../../desktop/src/renderer/main");
}

void boot().catch((error: unknown) => {
  // без базы касса работать не может: показываем причину, а не пустой экран
  const box = document.createElement("pre");
  box.style.cssText = "margin:0;padding:24px;white-space:pre-wrap;font:16px/1.5 sans-serif;color:#fff;background:#8b1e1e;min-height:100vh;box-sizing:border-box";
  box.textContent = `MarketPro\n\n${(error as Error)?.message ?? String(error)}`;
  document.body.style.margin = "0";
  document.body.replaceChildren(box);
});
