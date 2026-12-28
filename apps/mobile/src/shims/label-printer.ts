import { buildLabelsHtml, labelDimensions, type LabelItem } from "@marketpro/shared";
import { native } from "../native";

/** Ценники печатает сама система Android: в её окне видны принтеры магазина и «Сохранить в PDF». */
export const listWindowsPrinters = async (): Promise<string[]> => ["Android"];

export async function printLabels(items: LabelItem[], target: { printer: string; size: string }): Promise<void> {
  const { width, height } = labelDimensions(target.size);
  native().printHtml(buildLabelsHtml(items, target.size), width, height);
}
