"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { newYearSeason, type NewYearSeason } from "@/lib/new-year";
import { useLocale } from "./LocaleProvider";

interface Flake {
  x: number;
  y: number;
  r: number;
  speed: number;
  sway: number;
  phase: number;
}

interface Spark {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  r: number;
}

const MAX_FLAKES = 110;

/** Снег и золотой след за санями. Рисуется, только пока картина видна на экране. */
function useSnow(canvasRef: { current: HTMLCanvasElement | null }, sleighRef: { current: HTMLElement | null }, textRef: { current: HTMLElement | null }) {
  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let width = 0;
    let height = 0;
    let flakes: Flake[] = [];
    let sparks: Spark[] = [];
    let frame = 0;
    let visible = true;
    let last = performance.now();
    /** Под текстом снег почти прозрачный: белые точки между буквами читались бы как запятые. */
    let quiet = { left: 0, top: 0, right: 0, bottom: 0 };

    const flake = (anywhere: boolean): Flake => {
      const depth = Math.random();
      return { x: Math.random() * width, y: anywhere ? Math.random() * height : -6, r: 0.8 + depth * 2.4, speed: 16 + depth * 38, sway: 6 + Math.random() * 16, phase: Math.random() * 6.28 };
    };

    const resize = () => {
      const ratio = Math.min(2, window.devicePixelRatio || 1);
      width = canvas.clientWidth;
      height = canvas.clientHeight;
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      const home = canvas.getBoundingClientRect();
      const text = textRef.current?.getBoundingClientRect();
      if (text) quiet = { left: text.left - home.left - 12, top: text.top - home.top - 12, right: text.right - home.left + 12, bottom: text.bottom - home.top + 12 };
      flakes = Array.from({ length: Math.min(MAX_FLAKES, Math.round((width * height) / 7500)) }, () => flake(true));
      if (still) draw(0);
    };

    const draw = (dt: number) => {
      ctx.clearRect(0, 0, width, height);
      ctx.fillStyle = "#ffffff";
      for (const f of flakes) {
        f.y += f.speed * dt;
        f.phase += dt;
        if (f.y > height + 6) Object.assign(f, flake(false));
        const x = f.x + Math.sin(f.phase) * f.sway;
        const hush = x > quiet.left && x < quiet.right && f.y > quiet.top && f.y < quiet.bottom;
        ctx.globalAlpha = (0.35 + (f.r / 3.2) * 0.55) * (hush ? 0.22 : 1);
        ctx.beginPath();
        ctx.arc(x, f.y, f.r, 0, 6.283);
        ctx.fill();
      }
      const sleigh = sleighRef.current;
      if (sleigh && dt > 0) {
        const box = sleigh.getBoundingClientRect();
        const home = canvas.getBoundingClientRect();
        const count = Math.random() < 0.75 ? 1 : 2;
        for (let i = 0; i < count; i += 1) {
          sparks.push({
            x: box.left - home.left + box.width * (0.02 + Math.random() * 0.2),
            y: box.top - home.top + box.height * (0.78 + Math.random() * 0.2),
            vx: -26 - Math.random() * 60,
            vy: 4 + Math.random() * 22,
            life: 1,
            r: 0.7 + Math.random() * 1.7,
          });
        }
      }
      ctx.fillStyle = "#ffd98a";
      sparks = sparks.filter((s) => s.life > 0);
      for (const s of sparks) {
        s.x += s.vx * dt;
        s.y += s.vy * dt;
        s.life -= dt / 1.9;
        ctx.globalAlpha = Math.max(0, s.life) * (0.55 + Math.random() * 0.45);
        ctx.beginPath();
        ctx.arc(s.x, s.y, s.r, 0, 6.283);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    };

    const loop = (now: number) => {
      // после возврата на вкладку снег продолжает падать, а не прыгает
      draw(Math.min(0.05, (now - last) / 1000));
      last = now;
      frame = requestAnimationFrame(loop);
    };
    const start = () => {
      cancelAnimationFrame(frame);
      if (still || !visible || document.hidden) return;
      last = performance.now();
      frame = requestAnimationFrame(loop);
    };

    resize();
    start();
    const watcher = new IntersectionObserver(([entry]) => {
      visible = Boolean(entry?.isIntersecting);
      start();
    });
    watcher.observe(canvas);
    window.addEventListener("resize", resize);
    document.addEventListener("visibilitychange", start);
    return () => {
      cancelAnimationFrame(frame);
      watcher.disconnect();
      window.removeEventListener("resize", resize);
      document.removeEventListener("visibilitychange", start);
    };
  }, [canvasRef, sleighRef, textRef]);
}

/** Первый экран на праздники: ночная улица под Араратом, снег и Дед Мороз на санях. */
export function NewYearHero({ season: initial, children }: { season: NewYearSeason; children: ReactNode }) {
  const { t } = useLocale();
  const [season, setSeason] = useState(initial);
  const canvas = useRef<HTMLCanvasElement | null>(null);
  const sleigh = useRef<HTMLImageElement | null>(null);
  const words = useRef<HTMLDivElement | null>(null);
  useSnow(canvas, sleigh, words);

  // кто встретил полночь на сайте, увидит, как поздравление меняется
  useEffect(() => {
    const timer = window.setInterval(() => setSeason((now) => newYearSeason() ?? now), 15_000);
    return () => window.clearInterval(timer);
  }, []);

  const text = (key: "ny.eve" | "ny.new" | "ny.eveWish" | "ny.newWish") => t(key).replace("{year}", String(season.year));
  return (
    <section className="ny">
      <picture>
        <source media="(max-width: 860px)" srcSet="/holiday/night-s.webp" />
        <img className="ny-sky" src="/holiday/night.webp" alt="" fetchPriority="high" />
      </picture>
      <canvas ref={canvas} className="ny-snow" aria-hidden="true" />
      <div className="wrap ny-inner">
        <div className="ny-flight">
          <img
            ref={sleigh}
            className="ny-sleigh"
            src="/holiday/sleigh.webp"
            srcSet="/holiday/sleigh-s.webp 760w, /holiday/sleigh.webp 1400w"
            sizes="(max-width: 860px) 100vw, 720px"
            width={1400}
            height={550}
            alt={t("ny.alt")}
          />
        </div>
        <div className="ny-text" ref={words}>
          <p className="ny-greet">{text(season.phase === "eve" ? "ny.eve" : "ny.new")}</p>
          <p className="ny-wish">{text(season.phase === "eve" ? "ny.eveWish" : "ny.newWish")}</p>
          {children}
        </div>
      </div>
    </section>
  );
}
