"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { useLocale } from "@/i18n/client";
import growth from "@/i18n/dict/growth";

/**
 * Пока банк не подтвердил оплату — перечитываем страницу каждые 4 секунды (сервер при этом сам спрашивает статус
 * у Platega, если callback задерживается). Через 2 минуты перестаём и честно говорим, что ждём дольше обычного.
 */
export default function Refresh() {
  const t = growth[useLocale()].pay;
  const router = useRouter();
  const [round, setRound] = useState(0);
  const [late, setLate] = useState(false);

  useEffect(() => {
    const start = Date.now();
    const id = setInterval(() => {
      if (Date.now() - start > 120_000) {
        clearInterval(id);
        setLate(true);
      } else router.refresh();
    }, 4000);
    return () => clearInterval(id);
  }, [router, round]);

  if (!late) return null;
  return (
    <div className="mt-6 rounded-xl border border-line bg-panel p-5">
      <p role="status" className="text-[16px] leading-relaxed">
        {t.late}
      </p>
      <div className="mt-4 flex flex-wrap items-center gap-4">
        <button
          type="button"
          onClick={() => {
            setLate(false);
            setRound((r) => r + 1);
            router.refresh();
          }}
          className="h-10 cursor-pointer rounded-full bg-fg px-5 text-sm font-semibold text-ink transition-transform hover:-rotate-1"
        >
          {t.again}
        </button>
        <Link href="/support" className="text-sm font-semibold underline underline-offset-4">
          {t.support}
        </Link>
      </div>
    </div>
  );
}
