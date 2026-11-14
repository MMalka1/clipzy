"use client";

import { useEffect, useRef, useState } from "react";

/**
 * Число, которое досчитывает до value, когда до него докрутили. На сервере и без JS — сразу итог.
 * Полоса рядом (CSS, .n-stat.is-in) заполняется вместе с ним.
 */
export default function CountUp({
  value,
  decimals = 0,
  suffix = "",
  locale,
}: {
  value: number;
  decimals?: number;
  suffix?: string;
  locale: string;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const [shown, setShown] = useState(value);

  useEffect(() => {
    const el = ref.current;
    if (!el || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let raf = 0;
    const io = new IntersectionObserver(
      ([e]) => {
        if (!e.isIntersecting) return;
        io.disconnect();
        const t0 = performance.now();
        const DUR = 1600;
        const tick = (now: number) => {
          const x = Math.min((now - t0) / DUR, 1);
          const eased = x === 1 ? 1 : 1 - Math.pow(2, -10 * x); // быстро в начале, мягко в конце
          setShown(value * eased);
          if (x < 1) raf = requestAnimationFrame(tick);
        };
        raf = requestAnimationFrame(tick);
      },
      // срабатывает чуть раньше, чем число покажется снизу, — итог не мелькает перед нулём
      { rootMargin: "0px 0px 15% 0px" },
    );
    io.observe(el);
    return () => {
      io.disconnect();
      cancelAnimationFrame(raf);
    };
  }, [value]);

  const text = new Intl.NumberFormat(locale, { minimumFractionDigits: decimals, maximumFractionDigits: decimals }).format(shown);
  return (
    <span ref={ref} className="tabular-nums">
      {text}
      {suffix && <span className="n-stat-unit">{suffix.trim()}</span>}
    </span>
  );
}
