import type { Viewport } from "next";

/**
 * Страницы на «бумаге» (главная, документы, вход, профиль, поддержка, оплата): на телефоне и планшете строка
 * браузера — цвета крафта, а не чёрная, как у тёмного редактора (layout). На компьютере — как было.
 * Подключается в page.tsx: export const viewport = PAPER_VIEWPORT
 */
export const PAPER_VIEWPORT: Viewport = {
  themeColor: [
    { media: "(max-width: 1023px)", color: "#f3eee3" },
    { media: "(min-width: 1024px)", color: "#0b0b0b" },
  ],
};
