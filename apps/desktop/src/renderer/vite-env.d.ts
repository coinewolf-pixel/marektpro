/// <reference types="vite/client" />

import type { MarketProBridge } from "../shared/bridge";

declare global {
  interface Window {
    marketpro: MarketProBridge;
  }
}

export {};
