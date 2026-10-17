"use client";

import { type RefObject, useEffect, useState } from "react";

/**
 * Элемент уже близко к экрану (за экран-полтора до него) — пора грузить его ролик и обложку. Раз став true, не
 * сбрасывается. on = false — сразу true: то, что видно на первом экране, грузится как обычно, без ожидания JS.
 * Нужно главной на медленном интернете: ролики и обложки ниже первого экрана не отнимают канал у стилей и шрифтов.
 */
export function useNear(ref: RefObject<Element | null>, on = true, margin = "900px 0px") {
  const [near, setNear] = useState(!on);
  useEffect(() => {
    const el = ref.current;
    if (near || !el) return;
    const io = new IntersectionObserver(
      ([e]) => {
        if (e.isIntersecting) {
          setNear(true);
          io.disconnect();
        }
      },
      { rootMargin: margin },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [ref, near, margin]);
  return near;
}
