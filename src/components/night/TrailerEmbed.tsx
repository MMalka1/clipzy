"use client";

import { useEffect, useRef, useState } from "react";
import { saveData } from "@/components/saveData";

/**
 * Официальный ролик с YouTube в окне (без звука, по кругу, без управления): плеер встраивается с самого YouTube —
 * чужое видео мы к себе не копируем. Грузится, только когда до него докрутили; с reduced-motion, экономией
 * трафика или если YouTube не открылся — под ним остаётся то, что нарисовано в окне.
 */
export default function TrailerEmbed({ id, start = 0, title }: { id: string; start?: number; title: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [on, setOn] = useState(false);

  useEffect(() => {
    const el = ref.current;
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

  const src = `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&mute=1&controls=0&loop=1&playlist=${id}&playsinline=1&rel=0&disablekb=1&iv_load_policy=3&start=${start}`;
  return (
    <div ref={ref} className="n-embed">
      {on && <iframe src={src} title={title} allow="autoplay; encrypted-media" loading="lazy" tabIndex={-1} />}
    </div>
  );
}
