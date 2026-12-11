"use client";

import Script from "next/script";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import CookieNotice from "./CookieNotice";

// В адресе страницы отписки есть ID пользователя и подпись. Служебные страницы тоже не отслеживаем.
const PRIVATE = ["/admin", "/support/inbox", "/unsubscribe"];

/** Адрес для Метрики: путь и только рекламные метки — без токенов и прочих параметров. */
function cleanUrl(pathname: string) {
  const u = new URL(window.location.href);
  const keep = new URLSearchParams();
  for (const [k, v] of u.searchParams) if (/^(utm_[a-z]+|ref|promo)$/.test(k)) keep.set(k, v);
  const q = keep.toString();
  return u.origin + pathname + (q ? `?${q}` : "");
}

function cleanReferrer() {
  if (!document.referrer) return "";
  const u = new URL(document.referrer);
  return u.origin + u.pathname;
}

/**
 * Счётчик Яндекс Метрики: карта кликов и точный показатель отказов. Вебвизор выключен (он записывал бы тексты
 * видео пользователей в редакторе), внешние ссылки — тоже (ссылка скачивания клипа несёт токен доступа).
 * Переходы внутри сайта (Next меняет страницы без перезагрузки) отправляем сами — с очищенным адресом.
 */
export default function YandexMetrica({ id }: { id: number }) {
  const pathname = usePathname();
  const last = useRef<string | null>(null);
  const hidden = PRIVATE.some((p) => pathname === p || pathname.startsWith(`${p}/`));
  const [firstPrivate] = useState(hidden); // сайт открыли сразу на служебной странице — счётчик не грузим

  const report = useCallback(() => {
    if (firstPrivate || hidden || !window.ym) return;
    const url = cleanUrl(pathname);
    if (last.current === url) return;
    window.ym(id, "hit", url, { referer: last.current ?? cleanReferrer() });
    last.current = url;
  }, [id, pathname, firstPrivate, hidden]);

  useEffect(() => {
    report();
  }, [report]);

  if (firstPrivate) return null;
  return (
    <>
      {/* Встроенный скрипт Next выполняется после onReady. Вызываем первый hit после его вставки. */}
      <Script id="yandex-metrica" strategy="afterInteractive" onReady={() => queueMicrotask(report)}>
        {`(function(m,e,t,r,i,k,a){m[i]=m[i]||function(){(m[i].a=m[i].a||[]).push(arguments)};
m[i].l=1*new Date();
for (var j = 0; j < document.scripts.length; j++) {if (document.scripts[j].src === r) { return; }}
k=e.createElement(t),a=e.getElementsByTagName(t)[0],k.async=1,k.src=r,a.parentNode.insertBefore(k,a)})
(window, document, "script", "https://mc.yandex.ru/metrika/tag.js", "ym");
ym(${id}, "init", { defer: true, clickmap: true, trackLinks: false, accurateTrackBounce: true, webvisor: false });`}
      </Script>
      <CookieNotice />
    </>
  );
}
