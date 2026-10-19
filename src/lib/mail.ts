import "server-only";
import type { Locale } from "@/i18n/config";
import authText from "@/i18n/dict/auth";

/** Письма уходят на самом деле: на сервере — когда настроен SMTP, локально — всегда (печатаются в консоль). */
export function mailReady() {
  return Boolean(process.env.SMTP_HOST) || !process.env.VERCEL;
}

/**
 * Коды на почту (регистрация, вход, «Забыли пароль?»). С 2026-10-16 были выключены — Gmail не пускал сайт в ящик;
 * с 2026-10-18 письма идут через Яндекс (clipzy-no-reply@yandex.ru, пароль приложения), коды снова включены.
 * Проверка почты — кнопка «Отправить тестовое письмо» в /admin#mail. Почта снова отказала — false: тогда вход
 * по паролю без кода, а «Забыли пароль?» ведёт в поддержку
 */
const EMAIL_CODES = true;

export function codesOn() {
  return EMAIL_CODES && mailReady();
}

export type MailExtra = {
  /** Заголовок в карточке письма */
  title?: string;
  /** Кнопка-ссылка */
  link?: string;
  /** Подпись кнопки; по умолчанию — тема письма */
  button?: string;
  /** Код подтверждения — крупно, на жёлтой плашке */
  code?: string;
  /** Мелкий текст под кодом или кнопкой: срок действия, «если это были не вы» */
  note?: string;
  /** Строка, которую почта показывает в списке писем рядом с темой */
  preheader?: string;
  locale?: Locale;
  /** Отписка у писем-напоминаний: page — ссылка в подвале (страница с кнопкой), post — отписка в один клик
   *  из самой почты (заголовки List-Unsubscribe, RFC 8058) */
  unsubscribe?: { page: string; post: string };
};

/** Отправка писем. Пока SMTP не настроен — письмо печатается в консоль сервера (удобно для разработки). */
export async function sendMail(to: string, subject: string, text: string, extra: MailExtra = {}) {
  const { link, code, note } = extra;
  const host = process.env.SMTP_HOST;
  if (!host) {
    if (process.env.VERCEL) {
      // на сервере логи видят не только вы — ссылку с токеном и код туда не пишем
      console.warn(`[mail] SMTP не настроен — письмо «${subject}» не отправлено`);
      return;
    }
    console.log(
      `\n📧 Письмо для ${to}\n   Тема: ${subject}\n   ${text}${code ? `\n   Код: ${code}` : ""}${link ? `\n   Ссылка: ${link}` : ""}\n`,
    );
    return;
  }
  const nodemailer = await import("nodemailer");
  const transport = nodemailer.createTransport({
    host,
    port: Number(process.env.SMTP_PORT || 465),
    secure: Number(process.env.SMTP_PORT || 465) === 465,
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
  });
  const plain = [extra.title, text, code, link, note].filter(Boolean).join("\n\n");
  // Отписка в один клик из самой почты (кнопка у Gmail, Яндекса, Mail.ru) — POST на эту же ссылку
  const headers = extra.unsubscribe
    ? { "List-Unsubscribe": `<${extra.unsubscribe.post}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" }
    : undefined;
  await transport.sendMail({ from: process.env.MAIL_FROM, to, subject, text: plain, html: renderMail(subject, text, extra), headers });
}

/** Адрес сайта для логотипа и ссылки в подвале; без него логотип — текстом */
function siteUrl() {
  return (process.env.BETTER_AUTH_URL || process.env.NEXT_PUBLIC_SITE_URL || "").replace(/\/$/, "");
}

// Цвета — бумажная тема сайта (globals.css, .paper): почтовики не знают CSS-переменных, поэтому прямо здесь
const C = {
  desk: "#ece6d8",
  card: "#fbf8f1",
  line: "#dbd2c1",
  lineStrong: "#c7bca8",
  red: "#dca394", // красная линия учётной карточки (#b8361a на 50%) — без прозрачности, её понимают не все почтовики
  fg: "#17140f",
  dim: "#5c5549",
  faint: "#6f675b",
  signal: "#f9dc0c",
  ink: "#0b0b0b",
};
const SANS = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const MONO = "'SFMono-Regular',Menlo,Consolas,'Liberation Mono','Courier New',monospace";

/**
 * Письмо в стиле сайта: карточка-«пропуск» со страницы входа (шапка «Пропуск · Clipzy», красная линия,
 * отрывной корешок), код — на жёлтой плашке. Вёрстка таблицами и стилями в атрибутах: так её одинаково
 * показывают Gmail, Яндекс, Mail.ru, Outlook и почта на телефоне. Код — одной строкой без пробелов:
 * выделяется двойным нажатием и вставляется целиком
 */
export function renderMail(subject: string, text: string, extra: MailExtra = {}) {
  const { title, link, button, code, note, preheader, unsubscribe, locale = "ru" } = extra;
  const t = authText[locale].mail;
  const site = siteUrl();
  const logo = site
    ? `<img src="${site}/brand/mail-logo.png" width="132" height="47" alt="clipzy" style="display:block;border:0;outline:none;width:132px;height:47px;font:800 24px ${SANS};color:${C.fg}">`
    : `<span style="display:inline-block;background:${C.ink};color:#f4efe6;font:800 24px/1 ${SANS};padding:10px 16px;border-radius:12px">clip<span style="color:${C.signal}">zy</span></span>`;

  return `<!doctype html>
<html lang="${locale}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<title>${escapeHtml(subject)}</title>
</head>
<body style="margin:0;padding:0;background:${C.desk};-webkit-text-size-adjust:100%">
${preheader ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:${C.desk}">${escapeHtml(preheader)}&#8199;&#847;&#8199;&#847;&#8199;&#847;&#8199;&#847;&#8199;&#847;</div>` : ""}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${C.desk}">
<tr><td align="center" style="padding:32px 16px 40px">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:480px">
  <tr><td style="padding:0 4px 20px">${site ? `<a href="${site}" style="text-decoration:none">${logo}</a>` : logo}</td></tr>
  <tr><td style="background:${C.card};border:1px solid ${C.line};border-radius:18px;box-shadow:0 1px 2px rgba(60,40,10,.08),0 12px 28px -12px rgba(60,40,10,.25)">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
    <tr><td style="padding:22px 28px 0">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-bottom:1.5px solid ${C.red}">
      <tr>
        <td style="padding:0 0 10px;font:700 11px/1.3 ${MONO};letter-spacing:.18em;text-transform:uppercase;color:${C.fg}">${escapeHtml(t.passHead)}</td>
        <td align="right" style="padding:0 0 10px;font:700 11px/1.3 ${MONO};letter-spacing:.12em;color:${C.dim}">&#8470;&nbsp;9:16</td>
      </tr>
      </table>
    </td></tr>
    <tr><td style="padding:26px 28px 6px">
      ${title ? `<h1 style="margin:0 0 10px;font:700 23px/1.25 ${SANS};letter-spacing:-.01em;color:${C.fg}">${escapeHtml(title)}</h1>` : ""}
      <p style="margin:0;font:400 16px/1.55 ${SANS};color:${C.dim}">${escapeHtml(text).replace(/\n/g, "<br>")}</p>
    </td></tr>
    ${
      code
        ? `<tr><td style="padding:18px 28px 4px">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
      <tr><td align="center" style="background:${C.signal};border-radius:14px;padding:20px 8px 18px">
        <div style="font:800 40px/1 ${MONO};letter-spacing:12px;padding-left:12px;color:${C.ink}">${escapeHtml(code)}</div>
      </td></tr>
      </table>
    </td></tr>`
        : ""
    }
    ${
      link
        ? `<tr><td style="padding:20px 28px 4px">
      <a href="${link}" style="display:inline-block;background:${C.signal};color:${C.ink};font:700 16px/1 ${SANS};padding:15px 26px;border-radius:10px;text-decoration:none">${escapeHtml(button ?? subject)}&nbsp;&rarr;</a>
    </td></tr>`
        : ""
    }
    ${note ? `<tr><td style="padding:16px 28px 0;font:400 13px/1.55 ${SANS};color:${C.faint}">${escapeHtml(note)}</td></tr>` : ""}
    <tr><td style="padding:24px 0 0">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-top:1.5px dashed ${C.lineStrong}">
      <tr>
        <td style="padding:14px 28px 18px;font:700 11px/1.5 ${MONO};letter-spacing:.14em;text-transform:uppercase;color:${C.fg}">${escapeHtml(t.stub)}<br><span style="font-weight:400;color:${C.faint}">${escapeHtml(t.stubSmall)}</span></td>
        <td align="right" style="padding:14px 28px 18px;font:400 18px/1 ${SANS};color:${C.lineStrong}">&#9654;</td>
      </tr>
      </table>
    </td></tr>
    </table>
  </td></tr>
  <tr><td style="padding:22px 8px 0;font:400 13px/1.6 ${SANS};color:${C.faint};text-align:center">
    ${escapeHtml(t.footerAbout)}${site ? `<br><a href="${site}" style="color:${C.dim};text-decoration:underline">${escapeHtml(site.replace(/^https?:\/\//, ""))}</a>` : ""}
    <br><span style="font-size:12px">${escapeHtml(t.footerAuto)}</span>
    ${unsubscribe ? `<br><a href="${unsubscribe.page}" style="font-size:12px;color:${C.faint};text-decoration:underline">${escapeHtml(t.unsubscribe)}</a>` : ""}
  </td></tr>
  </table>
</td></tr>
</table>
</body>
</html>`;
}

/** В письмо может попасть текст пользователя (обращение в поддержку) — HTML из него не исполняем. */
function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}
