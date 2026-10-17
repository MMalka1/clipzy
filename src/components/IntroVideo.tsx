"use client";

import { useEffect, useRef } from "react";
import { saveData } from "./saveData";
import { useNear } from "./useNear";

// Фотоуголки из крафта — по одному на каждый угол снимка (paper-example.css)
const CORNERS = ["tl", "tr", "br", "bl"] as const;

/**
 * Короткий ролик «как это работает»: без звука, по кругу. Кто просил меньше движения — видит обложку.
 * Снимок держится в альбомных фотоуголках: они ложатся на углы рамки .photo, в которую вложен ролик,
 * а скотч на этой рамке прячется стилями — крепление у снимка одно.
 */
export default function IntroVideo({ label }: { label: string }) {
  const ref = useRef<HTMLVideoElement>(null);
  // Ниже первого экрана: ролик и обложка грузятся, когда до них докрутили
  const near = useNear(ref);

  useEffect(() => {
    const v = ref.current;
    if (!v) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
    if (saveData()) return; // экономия трафика — только обложка
    // Крутим, только пока ролик на экране: не тратим батарею и трафик
    const io = new IntersectionObserver(
      ([e]) => {
        if (e.isIntersecting && !reduce.matches) v.play().catch(() => {});
        else v.pause();
      },
      { threshold: 0.25 },
    );
    io.observe(v);
    return () => io.disconnect();
  }, [near]);

  return (
    <>
      <video
        ref={ref}
        src={near ? "/demo/clipzy-intro.mp4" : undefined}
        poster={near ? "/demo/clipzy-intro.jpg" : undefined}
        muted
        loop
        playsInline
        preload={near ? "metadata" : "none"}
        aria-label={label}
        className="block aspect-[1280/946] w-full bg-[#efe9dc] object-cover"
      />
      {CORNERS.map((c) => (
        <span key={c} className="pcorner" data-c={c} aria-hidden="true" />
      ))}
    </>
  );
}
