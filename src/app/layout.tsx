import type { Metadata, Viewport } from "next";
import { Caveat, JetBrains_Mono, Onest, Oswald, Playfair_Display, Unbounded } from "next/font/google";
import "./globals.css";
import "./cinema.css";
import Attribution from "@/components/Attribution";
import YandexMetrica from "@/components/YandexMetrica";
import { LocaleProvider } from "@/i18n/client";
import { getLocale } from "@/i18n/server";
import { YM_ID } from "@/lib/analytics";

const onest = Onest({
  variable: "--font-onest",
  subsets: ["latin", "cyrillic"],
});

// Акцентный шрифт: логотип, бегущая строка, отдельные стили субтитров
// Предзагружаем только то, что видно на первом экране главной: основной шрифт и рукописные пометки. Остальные
// грузятся, когда встретятся на странице, — на медленном интернете их предзагрузка отнимала канал у стилей
// и откладывала первую отрисовку на секунды
const unbounded = Unbounded({
  variable: "--font-unbounded",
  subsets: ["latin", "cyrillic"],
  weight: ["800"],
  // огромное CLIPZY на первом экране главной — этим шрифтом: без предзагрузки он бы «прыгал» при загрузке
  preload: true,
});

// Рукописные пометки на сайте
const caveat = Caveat({
  variable: "--font-caveat",
  subsets: ["latin", "cyrillic"],
  weight: ["500", "700"],
});

// Стиль монтажа «Кино»: узкий плакатный (титры, хук, суммы) и курсив с засечками (цитата) — те же, что в движке
const oswald = Oswald({
  variable: "--font-oswald",
  subsets: ["latin", "cyrillic"],
  weight: ["700"],
  preload: false,
});

const playfair = Playfair_Display({
  variable: "--font-playfair",
  subsets: ["latin", "cyrillic"],
  weight: ["500"],
  style: ["italic"],
  preload: false,
});

const jetbrains = JetBrains_Mono({
  variable: "--font-jetbrains",
  subsets: ["latin", "cyrillic"],
  weight: ["400", "500"],
  preload: false,
});

const META = {
  ru: {
    title: "Clipzy — рилсы с субтитрами из длинного видео",
    description:
      "Загрузите эфир, подкаст или интервью. Clipzy расшифрует речь, найдёт сильные моменты, кадрирует под 9:16 и наложит субтитры.",
  },
  en: {
    title: "Clipzy — captioned shorts from your long videos",
    description:
      "Upload a stream, podcast or interview. Clipzy transcribes it, finds the best moments, reframes to 9:16 and adds animated captions.",
  },
};

const OG_ALT = {
  ru: "Clipzy — режет длинные видео на рилсы с субтитрами",
  en: "Clipzy turns long videos into captioned vertical clips",
};

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  // Картинка-превью ссылки — на языке посетителя (соцсети и мессенджеры шлют свой Accept-Language)
  const image = { url: `/og/${locale}.png`, width: 1200, height: 630, alt: OG_ALT[locale] };
  return {
    ...META[locale],
    metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000"),
    openGraph: { ...META[locale], images: [image], locale: locale === "ru" ? "ru_RU" : "en_US", type: "website" },
    twitter: { card: "summary_large_image", ...META[locale], images: [image.url] },
  };
}

export const viewport: Viewport = {
  themeColor: "#0b0b0b",
};

export default async function RootLayout({ children }: LayoutProps<"/">) {
  const locale = await getLocale();
  return (
    <html lang={locale} className={`${onest.variable} ${jetbrains.variable} ${unbounded.variable} ${caveat.variable} ${oswald.variable} ${playfair.variable} h-full antialiased`}>
      <body className="flex min-h-full flex-col font-sans">
        <LocaleProvider locale={locale}>
          {children}
          {/* Откуда пришёл посетитель (метки рекламы, промокод) и Яндекс Метрика — если задан NEXT_PUBLIC_YM_ID */}
          <Attribution />
          {YM_ID > 0 && <YandexMetrica id={YM_ID} />}
        </LocaleProvider>
      </body>
    </html>
  );
}
