import type { Locale } from "@/i18n/config";
import landing from "@/i18n/dict/landing";
import { SITE_URL } from "./support";

/** Структурированные данные schema.org для поисковиков (выводит компонент JsonLd). */
type Ld = Record<string, unknown>;

const CONTEXT = "https://schema.org";

/** Цена из прайса («2 490 ₽») — числом, как ждёт schema.org: «2490». */
const rub = (price: string) => price.replace(/\D/g, "");

/** Платные тарифы — разовая оплата за 30 дней доступа без автопродления: цена за 30 дней, а не помесячная подписка. */
const per30days = (price: string) => ({
  "@type": "UnitPriceSpecification",
  price: rub(price),
  priceCurrency: "RUB",
  referenceQuantity: { "@type": "QuantitativeValue", value: 30, unitCode: "DAY" },
});

/** Clipzy как веб-приложение. Цены — из прайса главной и всегда в рублях, подписи — на языке страницы. */
export function appLd(locale: Locale): Ld {
  const t = landing[locale];
  const rubPlans = landing.ru.pricing.plans;
  const offers: Ld[] = t.pricing.plans.map((p, i) => ({
    "@type": "Offer",
    name: p.name,
    // что входит в план — заметка из прайса; план, который пока не продаётся, — его статус («скоро»)
    description: p.now ? p.note : p.status,
    price: rub(rubPlans[i].price),
    priceCurrency: "RUB",
    ...(rub(rubPlans[i].price) !== "0" && { priceSpecification: per30days(rubPlans[i].price) }),
  }));
  return {
    "@context": CONTEXT,
    "@type": "SoftwareApplication",
    name: "Clipzy",
    applicationCategory: "MultimediaApplication",
    operatingSystem: "Web",
    url: SITE_URL,
    image: `${SITE_URL}/og/${locale}.png`,
    description: t.hero.lead,
    inLanguage: locale,
    featureList: t.features.items.map(([title]) => title),
    offers,
  };
}

/** Вопросы и ответы страницы — те же, что видны в блоке «Частые вопросы». */
export function faqLd(items: [string, string][]): Ld {
  return {
    "@context": CONTEXT,
    "@type": "FAQPage",
    mainEntity: items.map(([q, a]) => ({
      "@type": "Question",
      name: q,
      acceptedAnswer: { "@type": "Answer", text: a },
    })),
  };
}

/** «Хлебные крошки» для сниппета: главная → страница. */
export function breadcrumbLd(items: { name: string; url: string }[]): Ld {
  return {
    "@context": CONTEXT,
    "@type": "BreadcrumbList",
    itemListElement: items.map((it, i) => ({ "@type": "ListItem", position: i + 1, name: it.name, item: it.url })),
  };
}
