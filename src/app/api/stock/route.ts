/**
 * Настоящие видео для вставок «Кино» — с Pexels (бесплатная лицензия: можно в коммерческих видео, подпись не
 * обязательна). Ключ PEXELS_API_KEY — только здесь, на сервере. Без ключа список пустой — вставки рисованные.
 *
 * GET /api/stock?theme=money&orient=portrait → { clips: [{ id, url, width, height, duration, page, user }] }.
 * Какой ролик из списка взять, решает редактор (по номеру проекта — всегда один и тот же); тот же уходит в рендер.
 * Ответ кэшируется на сутки и у Pexels, и в CDN: тем шесть, ориентаций две — запросов к API почти нет.
 */

const QUERIES: Record<string, string> = {
  money: "money cash coins",
  time: "clock time",
  growth: "sunrise mountain summit",
  work: "city night business",
  audience: "concert crowd lights",
  idea: "thinking light bulb idea",
};

type PexelsFile = { link: string; width: number; height: number; file_type: string; quality: string | null };
type PexelsVideo = { id: number; url: string; duration: number; user?: { name?: string }; video_files: PexelsFile[] };

export async function GET(request: Request) {
  const q = new URL(request.url).searchParams;
  const theme = q.get("theme") ?? "";
  const portrait = q.get("orient") !== "landscape";
  const key = process.env.PEXELS_API_KEY?.trim();
  if (!key || !QUERIES[theme]) return Response.json({ clips: [] }, { headers: { "Cache-Control": "public, s-maxage=600" } });

  const api = new URL("https://api.pexels.com/videos/search");
  api.searchParams.set("query", QUERIES[theme]);
  api.searchParams.set("orientation", portrait ? "portrait" : "landscape");
  api.searchParams.set("size", "medium");
  api.searchParams.set("per_page", "20");
  try {
    const res = await fetch(api, { headers: { Authorization: key }, next: { revalidate: 86400 } });
    if (!res.ok) throw new Error(`Pexels ${res.status}`);
    const data = (await res.json()) as { videos?: PexelsVideo[] };
    const clips = (data.videos ?? [])
      .filter((v) => v.duration >= 4 && v.duration <= 60)
      .map((v) => {
        // Файл: mp4 нужной ориентации, короткая сторона 720–1080 — чётко в 1080p и быстро скачивается
        const short = (f: PexelsFile) => Math.min(f.width, f.height);
        const files = v.video_files
          .filter((f) => f.file_type === "video/mp4" && f.width && f.height && (f.height > f.width) === portrait)
          .filter((f) => /^https:\/\/(videos\.pexels\.com|player\.vimeo\.com)\//.test(f.link))
          .sort((a, b) => Math.abs(short(a) - 1080) - Math.abs(short(b) - 1080));
        const f = files.find((x) => short(x) >= 720 && short(x) <= 1080) ?? files[0];
        return f
          ? { id: v.id, url: f.link, width: f.width, height: f.height, duration: v.duration, page: v.url, user: v.user?.name ?? "" }
          : null;
      })
      .filter(Boolean)
      .slice(0, 12);
    return Response.json({ clips }, { headers: { "Cache-Control": "public, s-maxage=86400, stale-while-revalidate=86400" } });
  } catch (e) {
    console.error("[stock]", e instanceof Error ? e.message : e);
    return Response.json({ clips: [] }, { headers: { "Cache-Control": "public, s-maxage=300" } });
  }
}
