"use client";

import { useEffect, useRef, useState } from "react";
import { saveData } from "@/components/saveData";

const CHROME_MS = 3600; // столько плеер YouTube держит на экране свои кнопки после старта (на телефоне — поверх видео)

/**
 * Официальный ролик с YouTube в окне (без звука, отрезок start…end по кругу): плеер встраивается с самого YouTube —
 * чужое видео мы к себе не копируем. Грузится, только когда до него докрутили.
 *
 * Плеер показывает свои кнопки («пауза», «другие видео») при старте и на паузе, поэтому окно с ним прозрачно,
 * пока ролик не заиграл и кнопки не погасли; на паузе — снова прячется и мы просим играть дальше. Круг делаем
 * перемоткой (seekTo), а не перезапуском: перезапуск опять показал бы кнопки. Управление — сообщениями плееру
 * (enablejsapi), без загрузки скрипта YouTube. С reduced-motion, экономией трафика или если YouTube не открылся —
 * видно то, что нарисовано под плеером.
 */
export default function TrailerEmbed({ id, start = 0, end, title }: { id: string; start?: number; end: number; title: string }) {
  const box = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const [on, setOn] = useState(false);
  const [shown, setShown] = useState(false);

  useEffect(() => {
    const el = box.current;
    if (!el || matchMedia("(prefers-reduced-motion: reduce)").matches || saveData()) return;
    const io = new IntersectionObserver(
      ([e]) => {
        if (!e.isIntersecting) return;
        io.disconnect();
        setOn(true);
      },
      { rootMargin: "30% 0px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (!on) return;
    const send = (msg: object) => frame.current?.contentWindow?.postMessage(JSON.stringify(msg), "https://www.youtube-nocookie.com");
    const call = (func: string, args: unknown[] = []) => send({ event: "command", func, args });
    let heard = false;
    let reveal = 0;
    // плеер начинает присылать состояние только после «listening» — повторяем, пока не ответит
    const hello = setInterval(() => !heard && send({ event: "listening", id: 1, channel: "widget" }), 400);
    const hide = () => {
      clearTimeout(reveal);
      reveal = 0;
      setShown(false);
    };
    const onMessage = (e: MessageEvent) => {
      if (e.source !== frame.current?.contentWindow || typeof e.data !== "string") return;
      let info: { playerState?: number; currentTime?: number } | undefined;
      try {
        info = JSON.parse(e.data)?.info;
      } catch {
        return;
      }
      heard = true;
      if (!info) return;
      if (typeof info.currentTime === "number" && info.currentTime >= end) call("seekTo", [start, true]);
      if (info.playerState === 1) {
        if (!reveal) reveal = window.setTimeout(() => setShown(true), CHROME_MS);
      } else if (info.playerState === 2 || info.playerState === 0) {
        hide(); // пауза или конец: на экране кнопки и «другие видео» — прячем и запускаем снова
        if (info.playerState === 0) call("seekTo", [start, true]);
        call("playVideo");
      }
    };
    window.addEventListener("message", onMessage);
    return () => {
      clearInterval(hello);
      clearTimeout(reveal);
      window.removeEventListener("message", onMessage);
    };
  }, [on, start, end]);

  const origin = typeof window === "undefined" ? "" : `&origin=${encodeURIComponent(window.location.origin)}`;
  const src = `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&mute=1&controls=0&playsinline=1&rel=0&disablekb=1&fs=0&iv_load_policy=3&enablejsapi=1&start=${start}${origin}`;
  return (
    <div ref={box} className="n-embed" style={{ opacity: shown ? 1 : 0 }}>
      {on && <iframe ref={frame} src={src} title={title} allow="autoplay; encrypted-media" tabIndex={-1} />}
    </div>
  );
}
