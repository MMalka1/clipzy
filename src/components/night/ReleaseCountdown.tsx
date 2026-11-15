"use client";

import { useEffect, useState } from "react";

/**
 * Обратный отсчёт до даты (мс): дни, часы, минуты, секунды. До загрузки в браузере — прочерки (время на сервере
 * и у посетителя разное); когда дата наступила — блок исчезает.
 */
export default function ReleaseCountdown({ target, units, label }: { target: number; units: string[]; label: string }) {
  const [left, setLeft] = useState<number | null>(null);

  useEffect(() => {
    const tick = () => setLeft(target - Date.now());
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [target]);

  if (left !== null && left <= 0) return null;
  const s = left === null ? null : Math.floor(left / 1000);
  const parts = s === null ? [null, null, null, null] : [Math.floor(s / 86400), Math.floor(s / 3600) % 24, Math.floor(s / 60) % 60, s % 60];

  return (
    <div className="n-count" role="timer" aria-label={label}>
      {parts.map((v, i) => (
        <div key={i} className="n-count-cell">
          <b suppressHydrationWarning>{v === null ? "––" : String(v).padStart(2, "0")}</b>
          <span>{units[i]}</span>
        </div>
      ))}
      <p className="n-count-label">{label}</p>
    </div>
  );
}
