"use client";

import { CameraScanner } from "@marketpro/camera";
import { useLocale } from "@/components/LocaleProvider";
import { Icon } from "@/components/Icon";

const WASM_URL = new URL("zxing-wasm/reader/zxing_reader.wasm", import.meta.url).toString();

export function CameraScan({ message, paused, onScan, onClose }: { message?: string; paused?: boolean; onScan: (code: string) => void; onClose: () => void }) {
  const { t } = useLocale();
  return (
    <CameraScanner
      wasmUrl={WASM_URL}
      message={message}
      paused={paused}
      onScan={onScan}
      onClose={onClose}
      texts={{
        hint: t("camera.hint"),
        close: t("common.close"),
        light: t("camera.light"),
        zoom: t("camera.zoom"),
        denied: t("camera.denied"),
        missing: t("camera.missing"),
        failed: t("camera.failed"),
      }}
    />
  );
}

export function CameraButton({ active, onClick }: { active: boolean; onClick: () => void }) {
  const { t } = useLocale();
  return (
    <button type="button" className={active ? "icon-btn camera-btn active" : "icon-btn camera-btn"} aria-pressed={active} aria-label={t("camera.open")} title={t("camera.open")} onClick={onClick}>
      <Icon name="camera" />
    </button>
  );
}

/** На телефоне курсор в поле поднимает клавиатуру и закрывает пол-экрана; сканер и камера работают и без него. */
export function isTouch(): boolean {
  return window.matchMedia("(pointer: coarse)").matches;
}
