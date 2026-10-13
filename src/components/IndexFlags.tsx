"use client";

import { useEffect, useState } from "react";
import { useLocale } from "@/i18n/client";
import type landing from "@/i18n/dict/landing";

type Nav = (typeof landing)["ru"]["nav"];

// Подписи, которых нет в меню шапки: пункта «Стили» там нет, а у полоски закладок — своё имя для скринридера,
// чтобы два <nav> на странице не звучали одинаково
const TEXT = {
  ru: { label: "Закладки по разделам", styles: "Стили" },
  en: { label: "Section tabs", styles: "Styles" },
};

const IDS = ["example", "features", "styles", "pricing", "faq"] as const;

/**
 * Флажки-закладки у правого края экрана (только с 1280px, где справа от колонки есть поле): пять разделов
 * главной, обычные ссылки-якоря. Флажок раздела, который сейчас посередине экрана, выдвинут чуть дальше —
 * следим IntersectionObserver'ом по узкой полосе в середине окна, без обработчиков прокрутки.
 * Вид и движение — paper-final.css.
 */
export default function IndexFlags({ nav }: { nav: Nav }) {
  const t = TEXT[useLocale()];
  const labels: Record<(typeof IDS)[number], string> = { ...nav, styles: t.styles };
  const [current, setCurrent] = useState("");

  useEffect(() => {
    const inBand = new Map<string, boolean>();
    const io = new IntersectionObserver(
      (entries) => {
        entries.forEach((e) => inBand.set(e.target.id, e.isIntersecting));
        // разделы идут подряд, в полосу попадает максимум два — берём верхний
        setCurrent(IDS.find((id) => inBand.get(id)) ?? "");
      },
      { rootMargin: "-42% 0px -52% 0px" },
    );
    IDS.forEach((id) => {
      const el = document.getElementById(id);
      if (el) io.observe(el);
    });
    return () => io.disconnect();
  }, []);

  return (
    <nav aria-label={t.label} className="flags hidden xl:block">
      <ol>
        {IDS.map((id, i) => (
          <li key={id}>
            <a href={`#${id}`} className="flag-link" aria-current={current === id ? "true" : undefined}>
              <span className="flag-no" aria-hidden="true">{String(i + 1).padStart(2, "0")}</span>
              {labels[id]}
            </a>
          </li>
        ))}
      </ol>
    </nav>
  );
}
