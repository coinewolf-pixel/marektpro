import { CameraScanner } from "@marketpro/camera";
import wasmUrl from "zxing-wasm/reader/zxing_reader.wasm?url";
import type { Locale } from "@marketpro/shared";
import { dt } from "./i18n";
import { Icon } from "./Icon";

/** Касса на телефоне: сканером служит камера, а экранная клавиатура не должна всплывать сама. */
export const onPhone = (): boolean => window.marketpro.platform === "android";

export function CameraScan({ locale, message, paused, onScan, onClose }: { locale: Locale; message?: string; paused?: boolean; onScan: (code: string) => void; onClose: () => void }) {
  return (
    <CameraScanner
      wasmUrl={wasmUrl}
      message={message}
      paused={paused}
      onScan={onScan}
      onClose={onClose}
      texts={{
        hint: dt(locale, "camera.hint"),
        close: dt(locale, "pay.close"),
        light: dt(locale, "camera.light"),
        zoom: dt(locale, "camera.zoom"),
        denied: dt(locale, "camera.denied"),
        missing: dt(locale, "camera.missing"),
        failed: dt(locale, "camera.failed"),
      }}
    />
  );
}

/** Кнопка камеры есть только на телефоне: у компьютера кассы свой сканер. */
export function CameraButton({ locale, active, onClick }: { locale: Locale; active: boolean; onClick: () => void }) {
  if (!onPhone()) return null;
  return (
    <button type="button" className={`icon-btn camera-btn ${active ? "active" : ""}`} aria-pressed={active} aria-label={dt(locale, "camera.open")} title={dt(locale, "camera.open")} onClick={onClick}>
      <Icon name="camera" />
    </button>
  );
}
