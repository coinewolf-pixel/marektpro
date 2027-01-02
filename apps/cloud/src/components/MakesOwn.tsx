"use client";

import { createContext, useContext } from "react";

/** Магазин делает что-то сам (пекарня, кулинария). Остальным магазинам сырьё и рецепты не показываем. */
export const MakesOwn = createContext(false);
export const useMakesOwn = (): boolean => useContext(MakesOwn);
