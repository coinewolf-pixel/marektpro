import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { BrowserWindow } from "electron";
import { buildLabelsHtml, labelDimensions, type LabelItem } from "@marketpro/shared";

/**
 * Принтеры этикеток (Xprinter, TSC, Zebra…), установленные в Windows по USB или по сети.
 * Печатает их драйвер, поэтому команды конкретной модели знать не нужно.
 */
const PRINT_TIMEOUT_MS = 60_000;
const MICRONS_PER_MM = 1000;

export async function listWindowsPrinters(): Promise<string[]> {
  const window = BrowserWindow.getAllWindows()[0];
  return window ? (await window.webContents.getPrintersAsync()).map((printer) => printer.name) : [];
}

export async function printLabels(items: LabelItem[], target: { printer: string; size: string }): Promise<void> {
  if (!(await listWindowsPrinters()).includes(target.printer)) throw new Error("label_printer_missing");
  const file = path.join(os.tmpdir(), `marketpro-labels-${randomUUID()}.html`);
  const window = new BrowserWindow({ show: false, webPreferences: { javascript: false, sandbox: true, contextIsolation: true } });
  let timer: NodeJS.Timeout | undefined;
  try {
    await fs.writeFile(file, buildLabelsHtml(items, target.size), "utf8");
    await window.loadFile(file);
    const { width, height } = labelDimensions(target.size);
    await new Promise<void>((resolve, reject) => {
      timer = setTimeout(() => reject(new Error("label_print_timeout")), PRINT_TIMEOUT_MS);
      window.webContents.print(
        {
          silent: true,
          deviceName: target.printer,
          printBackground: true,
          margins: { marginType: "none" },
          pageSize: { width: width * MICRONS_PER_MM, height: height * MICRONS_PER_MM },
        },
        (success, reason) => (success ? resolve() : reject(new Error(`label_print_failed: ${reason}`)))
      );
    });
  } finally {
    clearTimeout(timer);
    window.destroy();
    await fs.rm(file, { force: true }).catch(() => undefined);
  }
}
