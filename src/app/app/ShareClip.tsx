"use client";

import { useEffect, useState } from "react";
import { Check, Copy, ExternalLink, Link2, LoaderCircle, Send } from "lucide-react";
import { useLocale } from "@/i18n/client";
import shareText from "@/i18n/dict/share";
import { renderFileUrl } from "@/lib/engine";

/** Кадр-обложка и размер ролика: первый внятный кадр (не чёрная проявка) — JPEG шириной 540 */
async function posterOf(video: Blob): Promise<{ poster: Blob | null; width: number; height: number }> {
  const url = URL.createObjectURL(video);
  try {
    const v = document.createElement("video");
    v.muted = true;
    v.playsInline = true;
    v.preload = "auto";
    v.src = url;
    await new Promise<void>((ok, fail) => {
      v.onloadeddata = () => ok();
      v.onerror = () => fail(new Error("video"));
    });
    const width = v.videoWidth;
    const height = v.videoHeight;
    v.currentTime = Math.min(0.8, (v.duration || 1) / 3);
    await new Promise<void>((ok) => (v.onseeked = () => ok()));
    const c = document.createElement("canvas");
    c.width = 540;
    c.height = Math.round((540 * height) / Math.max(width, 1));
    c.getContext("2d")!.drawImage(v, 0, 0, c.width, c.height);
    const poster = await new Promise<Blob | null>((ok) => c.toBlob(ok, "image/jpeg", 0.85));
    return { poster, width, height };
  } catch {
    return { poster: null, width: 1080, height: 1920 };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * «Ссылка на клип» в окне экспорта: браузер берёт готовый ролик с движка, грузит его и обложку в Vercel Blob
 * (клиентская загрузка, токен — /api/share/upload) и получает страницу /c/<id> (src/lib/share.ts).
 * Хранилище не подключено или человек не вошёл — кнопки нет
 */
export default function ShareClip({ renderId, title }: { renderId: string; title: string }) {
  const t = shareText[useLocale()];
  const [enabled, setEnabled] = useState(false);
  const [state, setState] = useState<"idle" | "poster" | "upload" | "done" | "error">("idle");
  const [pct, setPct] = useState(0);
  const [url, setUrl] = useState("");
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let alive = true;
    fetch("/api/share", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { enabled?: boolean } | null) => {
        if (alive) setEnabled(Boolean(d?.enabled));
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  async function make() {
    setState("poster");
    setError("");
    setPct(0);
    try {
      const res = await fetch(renderFileUrl(renderId));
      if (!res.ok) throw new Error(t.failed);
      const video = await res.blob();
      const { poster, width, height } = await posterOf(video);
      const start = await fetch("/api/share", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title }),
      });
      if (start.status === 429) throw new Error(t.tooMany);
      if (!start.ok) throw new Error(t.failed);
      const { id } = (await start.json()) as { id: string };
      const { upload } = await import("@vercel/blob/client");
      setState("upload");
      const p = poster
        ? await upload(`share/${id}/poster.jpg`, poster, { access: "public", handleUploadUrl: "/api/share/upload", contentType: "image/jpeg" })
        : null;
      const v = await upload(`share/${id}/clip.mp4`, video, {
        access: "public",
        handleUploadUrl: "/api/share/upload",
        contentType: "video/mp4",
        onUploadProgress: (e) => setPct(e.percentage),
      });
      const done = await fetch("/api/share", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, video: v.url, poster: p?.url ?? null, width, height }),
      });
      if (!done.ok) throw new Error(t.failed);
      setUrl(((await done.json()) as { url: string }).url);
      setState("done");
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : t.failed);
      setState("error");
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // буфер обмена недоступен — ссылка видна в поле, её можно выделить
    }
  }

  if (!enabled) return null;
  const busy = state === "poster" || state === "upload";
  return (
    <div className="mt-4 border-t border-dashed border-line-strong pt-4">
      {state !== "done" ? (
        <>
          <button
            type="button"
            onClick={make}
            disabled={busy}
            className="flex h-10 w-full cursor-pointer items-center justify-center gap-2 rounded-lg border border-line-strong text-sm font-semibold transition-colors hover:bg-raised disabled:cursor-wait disabled:opacity-70"
          >
            {busy ? <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Link2 className="h-4 w-4" aria-hidden="true" />}
            {state === "poster" ? t.preparing : state === "upload" ? t.uploading(pct) : t.button}
          </button>
          <p className="mt-1.5 text-center text-xs text-faint" role="status">
            {state === "error" ? <span className="text-rec">{error}</span> : t.hint}
          </p>
        </>
      ) : (
        <div className="space-y-2">
          <div className="flex gap-2">
            <input
              readOnly
              value={url.replace(/^https?:\/\//, "")}
              onFocus={(e) => e.currentTarget.select()}
              aria-label={t.button}
              className="h-10 min-w-0 flex-1 rounded-lg border border-line-strong bg-ink px-3 font-mono text-[13px] outline-none"
            />
            <button
              type="button"
              onClick={copy}
              className="flex h-10 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg bg-fg px-3 text-sm font-semibold text-ink"
            >
              {copied ? <Check className="h-4 w-4" aria-hidden="true" /> : <Copy className="h-4 w-4" aria-hidden="true" />}
              <span aria-live="polite">{copied ? t.copied : t.copy}</span>
            </button>
          </div>
          <div className="flex flex-wrap gap-2">
            <a
              href={`https://t.me/share/url?url=${encodeURIComponent(url)}&text=${encodeURIComponent(t.shareText)}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-9 items-center gap-1.5 rounded-full border border-line-strong px-3.5 text-[13px] hover:bg-raised"
            >
              <Send className="h-3.5 w-3.5" aria-hidden="true" /> {t.telegram}
            </a>
            <a
              href={url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-9 items-center gap-1.5 rounded-full border border-line-strong px-3.5 text-[13px] hover:bg-raised"
            >
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" /> {t.open}
            </a>
          </div>
        </div>
      )}
    </div>
  );
}
