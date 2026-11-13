"use client";

import { useEffect, useRef, useState } from "react";
import { saveData } from "@/components/saveData";

/**
 * Ролик без звука по кругу: грузится, когда до него почти докрутили, играет, только пока виден.
 * С reduced-motion или экономией трафика — остаётся обложка.
 */
export default function AutoVideo({
  src,
  poster,
  label,
  className = "",
}: {
  src: string;
  poster: string;
  label: string;
  className?: string;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  const [near, setNear] = useState(false);

  useEffect(() => {
    const v = ref.current;
    if (!v) return;
    const calm = matchMedia("(prefers-reduced-motion: reduce)").matches || saveData();
    const load = new IntersectionObserver(
      ([e]) => {
        if (!e.isIntersecting) return;
        load.disconnect();
        if (!calm) setNear(true);
      },
      { rootMargin: "60% 0px" },
    );
    const play = new IntersectionObserver(
      ([e]) => {
        if (e.isIntersecting && !calm) v.play().catch(() => {});
        else v.pause();
      },
      { threshold: 0.2 },
    );
    load.observe(v);
    play.observe(v);
    return () => {
      load.disconnect();
      play.disconnect();
    };
  }, [src]);

  return (
    <video
      ref={ref}
      src={near ? src : undefined}
      poster={poster}
      muted
      loop
      playsInline
      preload="none"
      aria-label={label}
      className={className}
    />
  );
}
