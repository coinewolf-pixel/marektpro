import { useEffect, useRef, useState } from "react";
import { ICON_PATHS } from "@marketpro/shared";
import { createDecoder } from "./decoder.js";
import { ScanGate, centerPart, visiblePart } from "./gate.js";

const FRAME_MS = 90;
const DECODE_WIDTH = 900;

export type CameraProblem = "denied" | "missing" | "failed";

export interface CameraTexts {
  hint: string;
  close: string;
  light: string;
  zoom: string;
  denied: string;
  missing: string;
  failed: string;
}

/** Высокий короткий сигнал, как у ручного сканера: на экран при этом смотреть не нужно. */
function beep(audio: AudioContext | null): void {
  if (!audio) return;
  const tone = audio.createOscillator();
  const volume = audio.createGain();
  tone.frequency.value = 1900;
  volume.gain.setValueAtTime(0.12, audio.currentTime);
  volume.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + 0.09);
  tone.connect(volume).connect(audio.destination);
  tone.start();
  tone.stop(audio.currentTime + 0.1);
}

interface Abilities {
  torch?: boolean;
  zoom?: { min: number; max: number };
  width?: { max?: number };
}
const abilities = (track: MediaStreamTrack | null): Abilities => (track?.getCapabilities?.() as Abilities | undefined) ?? {};
/** Камера не видит резко ближе ладони, а код маркировки меньше сантиметра: приближаем и держим пачку дальше. */
const NEAR = 2;
const canZoom = (track: MediaStreamTrack | null): boolean => (abilities(track).zoom?.max ?? 1) >= NEAR;

/** Резкость, приближение и подсветка задаются вместе: отдельный вызов отменил бы остальные. */
function tune(track: MediaStreamTrack | null, { near, light }: { near: boolean; light: boolean }): Promise<void> {
  const can = abilities(track);
  const advanced: object[] = [{ focusMode: "continuous" }];
  if (can.zoom) advanced.push({ zoom: near ? Math.min(NEAR, can.zoom.max) : Math.max(1, can.zoom.min) });
  if (can.torch) advanced.push({ torch: light });
  // приблизить нельзя: просим кадр крупнее, тогда мелкий код в нём тоже виден
  const size = !canZoom(track) && (can.width?.max ?? 0) >= 2560 ? { width: { ideal: 3840 }, height: { ideal: 2160 } } : {};
  return track?.applyConstraints({ ...size, advanced: advanced as MediaTrackConstraintSet[] }) ?? Promise.resolve();
}

function problemOf(error: unknown): CameraProblem {
  const name = (error as { name?: string })?.name ?? "";
  if (name === "NotAllowedError" || name === "SecurityError") return "denied";
  return name === "NotFoundError" || name === "OverconstrainedError" ? "missing" : "failed";
}

/** Камера как сканер: окошко остаётся открытым, товары подносят один за другим. */
export function CameraScanner({ wasmUrl, texts, message, paused = false, onScan, onClose }: {
  wasmUrl: string;
  texts: CameraTexts;
  /** Что касса ответила на последний скан: название и цена или «не найдено». */
  message?: string;
  paused?: boolean;
  onScan: (code: string) => void;
  onClose: () => void;
}) {
  const boxRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [problem, setProblem] = useState<CameraProblem | null>(null);
  const [track, setTrack] = useState<MediaStreamTrack | null>(null);
  const [light, setLight] = useState(false);
  const [near, setNear] = useState(true);
  const [flash, setFlash] = useState(0);
  const latest = useRef({ onScan, paused });
  latest.current = { onScan, paused };

  useEffect(() => {
    boxRef.current?.scrollIntoView({ block: "center" });
  }, []);
  useEffect(() => {
    let stopped = false;
    let stream: MediaStream | null = null;
    let timer = 0;
    const audio = typeof AudioContext === "undefined" ? null : new AudioContext();
    const gate = new ScanGate();

    const open = async () => {
      if (!navigator.mediaDevices?.getUserMedia) throw Object.assign(new Error("no camera api"), { name: "NotFoundError" });
      const [camera, decode] = await Promise.all([
        navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1080 } } }),
        createDecoder(wasmUrl),
      ]);
      stream = camera;
      const video = videoRef.current;
      if (stopped || !video) return camera.getTracks().forEach((t) => t.stop());
      const main = camera.getVideoTracks()[0] ?? null;
      await tune(main, { near: true, light: false }).catch(() => undefined);
      setTrack(main);
      video.srcObject = camera;
      await video.play();

      const canvas = document.createElement("canvas");
      const context = canvas.getContext("2d", { willReadFrequently: true })!;
      let close = false;
      const look = async () => {
        if (stopped) return;
        if (!latest.current.paused && !document.hidden && video.videoWidth > 0) {
          // через кадр смотрим только середину без уменьшения: квадратик маркировки на пачке меньше сантиметра
          close = !close;
          const seen = visiblePart({ width: video.videoWidth, height: video.videoHeight }, { width: video.clientWidth, height: video.clientHeight });
          const part = close ? centerPart(seen, DECODE_WIDTH) : seen;
          const scale = Math.min(1, DECODE_WIDTH / part.width);
          canvas.width = Math.round(part.width * scale);
          canvas.height = Math.round(part.height * scale);
          context.drawImage(video, part.x, part.y, part.width, part.height, 0, 0, canvas.width, canvas.height);
          const code = await decode(canvas, context).catch(() => null);
          if (!stopped && code && gate.see(code.trim(), performance.now())) {
            beep(audio);
            navigator.vibrate?.(60);
            setFlash((n) => n + 1);
            latest.current.onScan(code.trim());
          }
        }
        timer = window.setTimeout(() => void look(), FRAME_MS);
      };
      void look();
    };
    void open().catch((error: unknown) => {
      if (!stopped) setProblem(problemOf(error));
    });
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      stream?.getTracks().forEach((t) => t.stop());
      void audio?.close();
    };
  }, [wasmUrl]);

  const canLight = Boolean(abilities(track).torch);
  const change = (next: { near: boolean; light: boolean }) =>
    void tune(track, next).then(
      () => {
        setNear(next.near);
        setLight(next.light);
      },
      () => undefined
    );

  return (
    <div className="camera-scan" ref={boxRef}>
      {problem ? <p className="camera-problem">{texts[problem]}</p> : <video ref={videoRef} playsInline muted autoPlay />}
      {problem ? null : <i key={flash} className={flash ? "camera-line hit" : "camera-line"} aria-hidden="true" />}
      <div className="camera-bar">
        <span aria-live="polite">{message || (problem ? "" : texts.hint)}</span>
        {canZoom(track) ? (
          <button type="button" className="camera-zoom" aria-pressed={near} aria-label={texts.zoom} title={texts.zoom} onClick={() => change({ near: !near, light })}>
            {near ? NEAR : 1}×
          </button>
        ) : null}
        {canLight ? (
          <button type="button" className={light ? "active" : ""} aria-pressed={light} aria-label={texts.light} title={texts.light} onClick={() => change({ near, light: !light })}>
            <CameraIcon name="sun" />
          </button>
        ) : null}
        <button type="button" data-back aria-label={texts.close} title={texts.close} onClick={onClose}>
          <CameraIcon name="close" />
        </button>
      </div>
    </div>
  );
}

function CameraIcon({ name }: { name: "sun" | "close" }) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={ICON_PATHS[name]} />
    </svg>
  );
}
