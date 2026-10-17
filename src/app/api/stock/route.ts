/**
 * Настоящие видео для вставок «Кино» — со стоков с бесплатной лицензией (можно в коммерческих видео, подпись
 * не обязательна): Pexels (ключ PEXELS_API_KEY) или Pixabay (PIXABAY_API_KEY). Есть ключ Pexels — берём его,
 * иначе Pixabay (Pexels с осени 2026 новые ключи не выдаёт). Ключи — только здесь, на сервере. Нет ни одного —
 * список пустой, вставки рисованные.
 *
 * GET /api/stock?theme=money&orient=portrait → { clips: [{ id, url, preview?, width, height, duration, page, user, source }] }.
 * url — файл для движка (чёткий для 1080p), preview — полегче, для превью в редакторе (если есть).
 * Какой ролик из списка взять, решает редактор (по номеру проекта — всегда один и тот же); тот же уходит в рендер.
 * Ответ кэшируется на сутки и у стока, и в CDN: тем шесть, ориентаций две — запросов к API почти нет
 * (Pixabay и требует кэшировать ответы сутки).
 */

const QUERIES: Record<string, string> = {
  money: "money cash coins",
  time: "clock time",
  growth: "sunrise mountain summit",
  work: "city night business",
  audience: "concert crowd lights",
  idea: "thinking light bulb idea",
};

type Clip = {
  id: number;
  url: string;
  preview?: string;
  width: number;
  height: number;
  duration: number;
  page: string;
  user: string;
  source: "pexels" | "pixabay";
};

const DAY = { next: { revalidate: 86400 } };
const fits = (d: number) => d >= 4 && d <= 60;

type PexelsFile = { link: string; width: number; height: number; file_type: string; quality: string | null };
type PexelsVideo = { id: number; url: string; duration: number; user?: { name?: string }; video_files: PexelsFile[] };

async function pexels(key: string, query: string, portrait: boolean): Promise<Clip[]> {
  const api = new URL("https://api.pexels.com/videos/search");
  api.searchParams.set("query", query);
  api.searchParams.set("orientation", portrait ? "portrait" : "landscape");
  api.searchParams.set("size", "medium");
  api.searchParams.set("per_page", "20");
  const res = await fetch(api, { headers: { Authorization: key }, ...DAY });
  if (!res.ok) throw new Error(`Pexels ${res.status}`);
  const data = (await res.json()) as { videos?: PexelsVideo[] };
  return (data.videos ?? [])
    .filter((v) => fits(v.duration))
    .flatMap((v): Clip[] => {
      // Файл: mp4 нужной ориентации, короткая сторона 720–1080 — чётко в 1080p и быстро скачивается
      const short = (f: PexelsFile) => Math.min(f.width, f.height);
      const files = v.video_files
        .filter((f) => f.file_type === "video/mp4" && f.width && f.height && (f.height > f.width) === portrait)
        .filter((f) => /^https:\/\/(videos\.pexels\.com|player\.vimeo\.com)\//.test(f.link))
        .sort((a, b) => Math.abs(short(a) - 1080) - Math.abs(short(b) - 1080));
      const f = files.find((x) => short(x) >= 720 && short(x) <= 1080) ?? files[0];
      return f
        ? [{ id: v.id, url: f.link, width: f.width, height: f.height, duration: v.duration, page: v.url, user: v.user?.name ?? "", source: "pexels" }]
        : [];
    });
}

type PixabayFile = { url: string; width: number; height: number; size: number };
type PixabayHit = {
  id: number;
  pageURL: string;
  duration: number;
  user?: string;
  videos: { large?: PixabayFile; medium?: PixabayFile; small?: PixabayFile; tiny?: PixabayFile };
};

/** Файл не больше этого — движок скачает быстро (у движка свой предел — 60 МБ) */
const PIXABAY_MAX = 45 * 1024 * 1024;

async function pixabay(key: string, query: string, portrait: boolean): Promise<Clip[]> {
  const api = new URL("https://pixabay.com/api/videos/");
  api.searchParams.set("key", key);
  api.searchParams.set("q", query);
  api.searchParams.set("video_type", "film");
  api.searchParams.set("safesearch", "true");
  api.searchParams.set("per_page", "50");
  const res = await fetch(api, DAY);
  if (!res.ok) throw new Error(`Pixabay ${res.status}`);
  const data = (await res.json()) as { hits?: PixabayHit[] };
  const ok = (f?: PixabayFile): f is PixabayFile =>
    Boolean(f?.url && f.width && f.height && /^https:\/\/cdn\.pixabay\.com\//.test(f.url));
  const clips = (data.hits ?? [])
    .filter((h) => fits(h.duration))
    .flatMap((h): Clip[] => {
      const { large, medium, small, tiny } = h.videos;
      // Для движка — самый чёткий файл разумного размера: вертикаль 1080×1920 вырезается из 4K без растяжения.
      // Для превью — лёгкий: в редакторе ролик 360 px шириной
      const main = [large, medium, small].find((f) => ok(f) && f.size > 0 && f.size <= PIXABAY_MAX);
      if (!main) return [];
      const light = [small, tiny, medium].find(ok);
      return [
        {
          id: h.id,
          url: main.url,
          preview: light?.url,
          width: main.width,
          height: main.height,
          duration: h.duration,
          page: h.pageURL,
          user: h.user ?? "",
          source: "pixabay",
        },
      ];
    });
  // Ориентации в поиске видео у Pixabay нет: свои (вертикальные для 9:16) — первыми, остальные кадрируем.
  // Кадр после обрезки должен быть не уже 600 px (вертикаль из 1280×720 — полоска 405 px, в 1080p мутная)
  const own = (c: Clip) => (c.height > c.width) === portrait;
  const sharp = (c: Clip) => (portrait ? Math.min(c.width, (c.height * 9) / 16) : Math.min(c.height, (c.width * 9) / 16)) >= 600;
  return [...clips.filter(own), ...clips.filter((c) => !own(c))].filter(sharp);
}

export async function GET(request: Request) {
  const q = new URL(request.url).searchParams;
  const theme = q.get("theme") ?? "";
  const portrait = q.get("orient") !== "landscape";
  const pexelsKey = process.env.PEXELS_API_KEY?.trim();
  const pixabayKey = process.env.PIXABAY_API_KEY?.trim();
  if ((!pexelsKey && !pixabayKey) || !QUERIES[theme]) {
    return Response.json({ clips: [] }, { headers: { "Cache-Control": "public, s-maxage=600" } });
  }
  try {
    const clips = pexelsKey ? await pexels(pexelsKey, QUERIES[theme], portrait) : await pixabay(pixabayKey!, QUERIES[theme], portrait);
    return Response.json(
      { clips: clips.slice(0, 12) },
      { headers: { "Cache-Control": "public, s-maxage=86400, stale-while-revalidate=86400" } },
    );
  } catch (e) {
    console.error("[stock]", e instanceof Error ? e.message : e);
    return Response.json({ clips: [] }, { headers: { "Cache-Control": "public, s-maxage=300" } });
  }
}
