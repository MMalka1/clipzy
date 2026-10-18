"use client";

import { useEffect, useState } from "react";
import { Check, Copy, Send } from "lucide-react";
import { Note } from "@/components/Hand";
import { useLocale } from "@/i18n/client";
import profile from "@/i18n/dict/profile";

type Invite = { code: string; friends: number; days: number; perMonth: number; bonus: number };

/**
 * «Приведи друга» — пригласительный на двоих: слева — ваша половина (ссылка, «Скопировать», «Отправить
 * в Telegram», сколько друзей пришло), справа — жёлтый корешок «+1 Pro», который как бы отрываешь другу.
 * Ссылка — /i/<код> этого сайта (src/app/i/[code]/route.ts), код и счётчики — /api/invite
 */
export default function InviteCard() {
  const t = profile[useLocale()].invite;
  const [invite, setInvite] = useState<Invite | null>(null);
  const [failed, setFailed] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let alive = true;
    fetch("/api/invite", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((d: Invite) => {
        if (alive) setInvite(d);
      })
      .catch(() => {
        if (alive) setFailed(true);
      });
    return () => {
      alive = false;
    };
  }, []);

  const link = invite ? `${window.location.origin}/i/${invite.code}` : "";
  const shown = link.replace(/^https?:\/\//, "");
  const share = link ? `https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent(t.shareText)}` : "";

  async function copy() {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
    } catch {
      // буфер обмена недоступен — выделяем ссылку, скопируют сами
      (document.getElementById("invite-link") as HTMLInputElement | null)?.select();
      return;
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  }

  return (
    <section aria-labelledby="invite-title" className="pf-invite">
      <div className="pf-invite-main">
        <p className="pf-invite-kicker" aria-hidden="true">
          Clipzy · {t.kicker}
        </p>
        <h2 id="invite-title" className="mt-3 text-xl font-bold">
          {t.title}
        </h2>
        <p className="mt-1.5 text-[15px] leading-relaxed text-dim">{t.lead(invite?.bonus ?? 1)}</p>

        <label htmlFor="invite-link" className="mt-5 block text-sm text-dim">
          {t.link}
        </label>
        <div className="mt-1.5 flex flex-wrap gap-2">
          <input
            id="invite-link"
            readOnly
            value={shown}
            placeholder={failed ? t.failed : "…"}
            onFocus={(e) => e.currentTarget.select()}
            className="h-11 min-w-0 grow-[999] basis-52 rounded-lg border border-line-strong bg-ink px-3.5 font-mono text-[14px] outline-none focus:border-dim"
          />
          <button
            type="button"
            onClick={copy}
            disabled={!link}
            className="flex h-11 shrink-0 grow cursor-pointer items-center justify-center gap-2 rounded-lg bg-fg px-4 text-sm font-semibold text-ink disabled:cursor-default disabled:opacity-40"
          >
            {copied ? <Check className="h-4 w-4" aria-hidden="true" /> : <Copy className="h-4 w-4" aria-hidden="true" />}
            <span aria-live="polite">{copied ? t.copied : t.copy}</span>
          </button>
        </div>
        {share && (
          <a
            href={share}
            target="_blank"
            rel="noopener noreferrer"
            className="mt-2 inline-flex h-10 items-center gap-2 rounded-full border border-line-strong px-4 text-sm transition-colors hover:bg-raised"
          >
            <Send className="h-4 w-4" aria-hidden="true" /> {t.share}
          </a>
        )}
        <p className="mt-4 text-sm text-dim" role="status">
          {invite ? t.stats(invite.friends, invite.days) : failed ? <span className="text-rec">{t.failed}</span> : null}
        </p>
        {invite && <p className="mt-0.5 text-xs text-faint">{t.limit(invite.perMonth)}</p>}
      </div>

      {/* Корешок другу: отрывается по пунктиру */}
      <div className="pf-invite-stub" aria-hidden="true">
        <span className="pf-invite-plus">+{invite?.bonus ?? 1}</span>
        <span className="pf-invite-pro">{t.stubPro}</span>
        <Note className="pf-invite-note">{t.note}</Note>
      </div>
    </section>
  );
}
