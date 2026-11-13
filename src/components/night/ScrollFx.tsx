"use client";

import { useEffect } from "react";

type Kind = "pin" | "view" | "enter";
type Scene = { el: HTMLElement; kind: Kind; cur: number; target: number; scrub: { el: HTMLElement; total: number; end: number }[] };

const two = (n: number) => String(Math.floor(n)).padStart(2, "0");
/** Секунды → «мм:сс» (шкала записи) */
const clock = (s: number) => `${two(s / 60)}:${two(s % 60)}`;
/** Секунды → таймкод «чч:мм:сс:кк» при 24 кадрах в секунду */
const timecode = (s: number) => `${two(s / 3600)}:${two((s / 60) % 60)}:${two(s % 60)}:${two((s % 1) * 24)}`;

/**
 * Движение тёмной главной за прокруткой — один цикл на всю страницу.
 *  - [data-fx="pin"]  — сцена с липким экраном: --p 0, когда её верх у верха окна, 1 — когда низ у низа.
 *  - [data-fx="view"] — от появления снизу (0) до ухода за верх (1).
 *  - [data-fx="enter"] — пока элемент въезжает снизу: 0 — показался край, 1 — виден целиком (или дошёл до верха).
 *    --p догоняет прокрутку плавно (экспоненциальное сглаживание): колесо мыши шагает рывками, сцена — нет.
 *  - [data-scrub="сек"] внутри сцены — время под плейхедом: текст «мм:сс» по --p (data-scrub-end — доля сцены,
 *    к которой плейхед доходит до конца).
 *  - [data-zoom] — слово, сквозь букву [data-zoom-at] которого пролетает камера: ставим transform-origin в её центр.
 *  - [data-in] — одноразовое появление (класс is-in), [data-spot] — свет под мышью (--mx/--my в px,
 *    --nx/--ny от −1 до 1 — для наклона в 3D).
 *  - [data-tc] — таймкод страницы: вся прокрутка — «минутный ролик».
 * Класс fx-on на <html> включает всё это в CSS. Без JS и с reduced-motion его нет — страница статична.
 */
export default function ScrollFx() {
  useEffect(() => {
    const root = document.documentElement;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    const reveal = Array.from(document.querySelectorAll<HTMLElement>("[data-in]"));
    for (const el of reveal) {
      const r = el.getBoundingClientRect();
      if (r.top < innerHeight && r.bottom > 0) el.classList.add("is-in"); // уже на экране — без мигания
    }
    root.classList.add("fx-on");

    const seen = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (!e.isIntersecting) continue;
          e.target.classList.add("is-in");
          seen.unobserve(e.target);
        }
      },
      { rootMargin: "0px 0px -8% 0px", threshold: 0.12 },
    );
    for (const el of reveal) if (!el.classList.contains("is-in")) seen.observe(el);

    const scenes: Scene[] = Array.from(document.querySelectorAll<HTMLElement>("[data-fx]")).map((el) => ({
      el,
      kind: (el.dataset.fx as Kind) || "view",
      cur: -1,
      target: 0,
      scrub: Array.from(el.querySelectorAll<HTMLElement>("[data-scrub]")).map((s) => ({
        el: s,
        total: Number(s.dataset.scrub) || 0,
        end: Number(s.dataset.scrubEnd) || 1,
      })),
    }));
    const live = new Set<Scene>();
    const tcs = Array.from(document.querySelectorAll<HTMLElement>("[data-tc]"));
    const hud = document.querySelector<HTMLElement>("[data-hud]");

    const measure = () => {
      for (const word of document.querySelectorAll<HTMLElement>("[data-zoom]")) {
        const at = word.querySelector<HTMLElement>("[data-zoom-at]");
        // offset* не зависят от transform — можно мерить посреди пролёта
        if (at) word.style.transformOrigin = `${at.offsetLeft + at.offsetWidth / 2}px ${at.offsetTop + at.offsetHeight / 2}px`;
      }
    };

    let raf = 0;
    let last = 0;
    const frame = (now: number) => {
      raf = 0;
      // кадры идут редко (вкладка в фоне, слабое устройство) — сцена догоняет прокрутку сразу, а не «плывёт» за ней
      const dt = last ? Math.min((now - last) / 1000, 0.3) : 0.016;
      last = now;
      const h = innerHeight;
      const k = 1 - Math.exp(-dt * 9);
      let moving = false;
      for (const s of live) {
        const r = s.el.getBoundingClientRect();
        const raw =
          s.kind === "pin"
            ? -r.top / Math.max(r.height - h, 1)
            : s.kind === "enter"
              ? (h - r.top) / Math.min(r.height, h)
              : (h - r.top) / (r.height + h);
        s.target = Math.min(Math.max(raw, 0), 1);
        const next = s.cur < 0 ? s.target : s.cur + (s.target - s.cur) * k;
        s.cur = Math.abs(s.target - next) < 0.0004 ? s.target : next;
        if (s.cur !== s.target) moving = true;
        s.el.style.setProperty("--p", s.cur.toFixed(4));
        for (const x of s.scrub) x.el.textContent = clock(Math.min(s.cur / x.end, 1) * x.total);
      }
      const page = Math.min(Math.max(scrollY / Math.max(root.scrollHeight - h, 1), 0), 1);
      hud?.style.setProperty("--page", page.toFixed(4));
      const tc = timecode(page * 60);
      for (const el of tcs) el.textContent = tc;
      if (moving) raf = requestAnimationFrame(frame);
      else last = 0;
    };
    const wake = () => {
      if (!raf) raf = requestAnimationFrame(frame);
    };

    const near = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          const s = scenes.find((x) => x.el === e.target);
          if (!s) continue;
          if (e.isIntersecting) live.add(s);
          else {
            // ушла за экран — крайнее положение: при быстрой прокрутке сцена не застрянет посередине
            const edge = s.el.getBoundingClientRect().top > 0 ? 0 : 1;
            s.cur = s.target = edge;
            s.el.style.setProperty("--p", String(edge));
            live.delete(s);
          }
        }
        wake();
      },
      { rootMargin: "25% 0px" },
    );
    for (const s of scenes) near.observe(s.el);

    const onMove = (e: PointerEvent) => {
      const el = (e.target as Element | null)?.closest?.<HTMLElement>("[data-spot]");
      if (!el) return;
      const r = el.getBoundingClientRect();
      el.style.setProperty("--mx", `${e.clientX - r.left}px`);
      el.style.setProperty("--my", `${e.clientY - r.top}px`);
      el.style.setProperty("--nx", (((e.clientX - r.left) / r.width) * 2 - 1).toFixed(3));
      el.style.setProperty("--ny", (((e.clientY - r.top) / r.height) * 2 - 1).toFixed(3));
    };
    const onResize = () => {
      measure();
      wake();
    };

    measure();
    // шрифт заставки догружается — буквы встают на свои места, центр буквы меряем заново
    document.fonts?.ready.then(measure).catch(() => {});
    addEventListener("scroll", wake, { passive: true });
    addEventListener("resize", onResize);
    document.addEventListener("pointermove", onMove, { passive: true });
    wake();
    return () => {
      cancelAnimationFrame(raf);
      seen.disconnect();
      near.disconnect();
      removeEventListener("scroll", wake);
      removeEventListener("resize", onResize);
      document.removeEventListener("pointermove", onMove);
      root.classList.remove("fx-on");
    };
  }, []);
  return null;
}
