import type { Metadata, Viewport } from "next";
import PromoBanner from "@/components/PromoBanner";
import editor from "@/i18n/dict/editor";
import { getLocale } from "@/i18n/server";
import Editor from "./Editor";

/** Весь /app — чёрный (загрузка, обработка, монтажная): строка браузера на телефоне того же цвета */
export const viewport: Viewport = { themeColor: "#050505" };

export async function generateMetadata(): Promise<Metadata> {
  return { title: editor[await getLocale()].metaTitle };
}

export default function AppPage() {
  return (
    <>
      <Editor />
      {/* Промокод из ссылки — карточкой внизу: вёрстку редактора (во весь экран) не сдвигает */}
      <PromoBanner variant="float" />
    </>
  );
}
