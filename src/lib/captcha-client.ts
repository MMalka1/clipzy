"use client";

import { useCallback, useRef, useState } from "react";

/**
 * Решение капчи «Я не робот» в браузере (сервер — src/lib/captcha.ts): перебираем числа, пока sha256(salt + n)
 * не совпадёт с загадкой. Перебор — в фоновых потоках (Web Worker), диапазон делим между ядрами: страница
 * не подвисает, на телефоне — около секунды.
 */
type Challenge = { challenge: string; salt: string; signature: string; maxnumber: number };

const WORKER = `
const enc = new TextEncoder();
onmessage = async ({ data }) => {
  const target = new Uint8Array(data.challenge.match(/../g).map((h) => parseInt(h, 16)));
  for (let n = data.from; n <= data.to; n++) {
    const h = new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(data.salt + n)));
    let i = 0;
    while (i < 32 && h[i] === target[i]) i++;
    if (i === 32) return postMessage(n);
  }
  postMessage(-1);
};`;

async function bruteForce(ch: Challenge, from: number, to: number) {
  const enc = new TextEncoder();
  for (let n = from; n <= to; n++) {
    const h = new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(ch.salt + n)));
    if (Array.from(h, (b) => b.toString(16).padStart(2, "0")).join("") === ch.challenge) return n;
  }
  return -1;
}

function solve(ch: Challenge): Promise<number> {
  if (typeof Worker === "undefined") return bruteForce(ch, 0, ch.maxnumber); // без потоков — прямо на странице
  const url = URL.createObjectURL(new Blob([WORKER], { type: "text/javascript" }));
  const k = Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 2) - 1));
  const step = Math.ceil((ch.maxnumber + 1) / k);
  const workers = Array.from({ length: k }, () => new Worker(url));
  const stop = () => {
    workers.forEach((w) => w.terminate());
    URL.revokeObjectURL(url);
  };
  return new Promise((resolve) => {
    let left = k;
    workers.forEach((w, i) => {
      w.onmessage = ({ data }: MessageEvent<number>) => {
        left--;
        if (data >= 0 || left === 0) {
          stop();
          resolve(data);
        }
      };
      w.onerror = () => {
        stop();
        resolve(bruteForce(ch, 0, ch.maxnumber)); // поток не запустился (старый браузер) — на странице
      };
      w.postMessage({ challenge: ch.challenge, salt: ch.salt, from: i * step, to: Math.min(ch.maxnumber, (i + 1) * step - 1) });
    });
  });
}

/** Готовый ответ для заголовка x-captcha-response */
async function captchaToken() {
  const res = await fetch("/api/auth/captcha/challenge", { cache: "no-store" });
  if (!res.ok) throw new Error(`captcha challenge ${res.status}`);
  const ch = (await res.json()) as Challenge;
  const number = await solve(ch);
  if (number < 0) throw new Error("captcha unsolved");
  return btoa(JSON.stringify({ challenge: ch.challenge, salt: ch.salt, signature: ch.signature, number }));
}

/** Ответ живёт 10 минут на сервере — старше 8 минут решаем заново */
const FRESH_MS = 8 * 60_000;

/**
 * Капча для формы: start() — начать решать (форма зовёт при первом касании), take() — ответ для одного запроса
 * (следующий сразу начинает решаться в фоне: для повтора и «Отправить код ещё раз»).
 * verified — человек уже прошёл проверку: галочка «Вы не робот» больше не снимается, фоновые решения её не трогают.
 */
export function useCaptcha() {
  const [state, setState] = useState<"idle" | "solving" | "error">("idle");
  const [verified, setVerified] = useState(false);
  const pending = useRef<{ token: Promise<string>; at: number } | null>(null);

  const start = useCallback(() => {
    if (pending.current && Date.now() - pending.current.at < FRESH_MS) return pending.current.token;
    setState("solving");
    const token = captchaToken();
    const entry = { token, at: Date.now() };
    pending.current = entry;
    token.then(
      () => {
        setVerified(true);
        setState("idle");
      },
      () => {
        if (pending.current === entry) pending.current = null;
        setState("error");
      },
    );
    return token;
  }, []);

  const take = useCallback(async () => {
    const token = await start().catch(() => {
      throw { code: "CAPTCHA_FAILED" }; // форма покажет «проверка не прошла» из словаря
    });
    pending.current = null;
    void start().catch(() => {}); // следующий — заранее
    return { "x-captcha-response": token };
  }, [start]);

  return { solving: state === "solving" && !verified, failed: state === "error" && !verified, verified, start, take };
}
