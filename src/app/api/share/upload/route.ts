import { type HandleUploadBody, handleUpload } from "@vercel/blob/client";
import { headers } from "next/headers";
import { auth, authReady } from "@/lib/auth";
import { getShare } from "@/lib/db";
import { POSTER_MAX, VIDEO_MAX, parseSharePath, shareEnabled } from "@/lib/share";

/**
 * Токен для загрузки файла ссылки на клип прямо из браузера в Vercel Blob (см. src/lib/share.ts).
 * Только хозяину ссылки, только в её папку share/<id>/ и только пока она не готова; ролик — mp4, обложка — jpeg
 */
export async function POST(request: Request) {
  if (!shareEnabled()) return Response.json({ error: "disabled" }, { status: 404 });
  const body = (await request.json().catch(() => null)) as HandleUploadBody | null;
  if (!body) return Response.json({ error: "bad request" }, { status: 400 });
  try {
    const result = await handleUpload({
      body,
      request,
      onBeforeGenerateToken: async (pathname) => {
        await authReady();
        const session = await auth.api.getSession({ headers: await headers() });
        const user = session?.user as { id: string; isAnonymous?: boolean | null } | undefined;
        const path = parseSharePath(pathname);
        const share = path ? await getShare(path.id) : null;
        if (!user || user.isAnonymous || !path || !share || share.userId !== user.id || share.status !== "pending") {
          throw new Error("not allowed");
        }
        return {
          allowedContentTypes: path.kind === "clip" ? ["video/mp4"] : ["image/jpeg"],
          maximumSizeInBytes: path.kind === "clip" ? VIDEO_MAX : POSTER_MAX,
          addRandomSuffix: true, // адрес файла не угадать по id ссылки
          validUntil: Date.now() + 30 * 60_000,
        };
      },
    });
    return Response.json(result);
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : "upload failed" }, { status: 400 });
  }
}
