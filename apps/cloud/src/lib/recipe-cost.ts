import { roundMoney } from "@marketpro/shared";
import type { Recipe } from "./types";

/** Себестоимость единицы готового. Если хотя бы у одного продукта нет закупочной цены, её не угадываем. */
export function recipeCost(recipe: Pick<Recipe, "yieldQty" | "lines">, costOf: (productId: string) => number | null): number | null {
  let sum = 0;
  for (const line of recipe.lines) {
    const cost = costOf(line.productId);
    if (cost === null) return null;
    sum += cost * line.qty;
  }
  return recipe.yieldQty > 0 ? roundMoney(sum / recipe.yieldQty) : null;
}
