"use client";

import Link from "next/link";
import { useState } from "react";
import { Check, LoaderCircle, Send } from "lucide-react";
import { useLocale } from "@/i18n/client";
import supportDict from "@/i18n/dict/support";

/** Надписи бланка — декор (aria-hidden): графа под штамп и сам штамп «принято» */
const MARK = {
  ru: { box: "Отметка поддержки", ok: "Принято" },
  en: { box: "For support use", ok: "Received" },
};

/** Форма обращения: номер обращения показываем сразу, ответ приходит на почту. */
export default function SupportForm({ defaultEmail }: { defaultEmail: string }) {
  const locale = useLocale();
  const t = supportDict[locale].support;
  const m = MARK[locale];
  const [email, setEmail] = useState(defaultEmail);
  const [topic, setTopic] = useState("help");
  const [message, setMessage] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "error">("idle");
  const [error, setError] = useState("");
  const [sentId, setSentId] = useState<number | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setState("sending");
    setError("");
    try {
      const res = await fetch("/api/support", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, topic, message }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || t.failed);
      setSentId(data.id);
      setMessage("");
      setState("idle");
    } catch (err) {
      setError(err instanceof Error ? err.message : t.failed);
      setState("error");
    }
  }

  if (sentId !== null) {
    // Бланк принят: в графе поддержки — синий штамп «принято» с номером обращения
    return (
      <div className="flex flex-col gap-4" role="status">
        <div className="flex items-start gap-3">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-signal/20">
            <Check className="h-4 w-4" aria-hidden="true" />
          </span>
          <p className="pt-1 leading-relaxed">{t.sent(sentId)}</p>
        </div>
        <span className="pg-stamp pg-stamp-pen mr-2 self-end" aria-hidden="true">
          <b>{m.ok}</b>
          <small>№ {sentId}</small>
        </span>
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="space-y-6">
      <div>
        <div className="flex items-baseline gap-2.5">
          <span className="pg-no" aria-hidden="true">
            01
          </span>
          <label htmlFor="s-email" className="pg-label">
            {t.email}
          </label>
        </div>
        <input
          id="s-email"
          type="email"
          required
          autoComplete="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          aria-describedby="s-email-hint"
          className="pg-fill mt-1"
        />
        <p id="s-email-hint" className="mt-1.5 text-xs text-faint">
          {t.emailHint}
        </p>
      </div>
      <div>
        <div className="flex items-baseline gap-2.5">
          <span className="pg-no" aria-hidden="true">
            02
          </span>
          <label htmlFor="s-topic" className="pg-label">
            {t.topic}
          </label>
        </div>
        <select id="s-topic" value={topic} onChange={(e) => setTopic(e.target.value)} className="pg-fill pg-select mt-1 cursor-pointer">
          {Object.entries(t.topics).map(([k, label]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
        </select>
        {topic === "refund" && (
          <p className="mt-1.5 text-xs text-dim">
            {t.refundNote}{" "}
            <Link href="/terms" className="underline hover:text-fg">
              {t.refundLink}
            </Link>
            .
          </p>
        )}
      </div>
      <div>
        <div className="flex items-baseline gap-2.5">
          <span className="pg-no" aria-hidden="true">
            03
          </span>
          <label htmlFor="s-message" className="pg-label">
            {t.message}
          </label>
        </div>
        <textarea
          id="s-message"
          required
          minLength={10}
          maxLength={5000}
          rows={6}
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          placeholder={t.messageHint}
          className="pg-ruled mt-2 resize-y"
        />
      </div>
      {error && (
        <p className="text-sm text-rec" role="alert">
          {error}
        </p>
      )}
      <div className="flex flex-wrap items-center justify-between gap-4 pt-1">
        <button
          disabled={state === "sending"}
          className="inline-flex h-11 cursor-pointer items-center gap-2 rounded-full bg-fg px-6 font-semibold text-ink transition-transform hover:-rotate-1 disabled:opacity-60"
        >
          {state === "sending" ? (
            <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" />
          ) : (
            <Send className="h-4 w-4" aria-hidden="true" />
          )}
          {state === "sending" ? t.sending : t.send}
        </button>
        {/* пустая графа под штамп — после отправки туда ляжет «принято» */}
        <span className="pg-markbox hidden -rotate-1 sm:grid" aria-hidden="true">
          {m.box}
        </span>
      </div>
    </form>
  );
}
