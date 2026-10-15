import "server-only";

/** Письма уходят на самом деле: на сервере — когда настроен SMTP, локально — всегда (печатаются в консоль). */
export function mailReady() {
  return Boolean(process.env.SMTP_HOST) || !process.env.VERCEL;
}

type Extra = {
  /** Кнопка-ссылка в письме */
  link?: string;
  /** Подпись кнопки; по умолчанию — тема письма */
  button?: string;
  /** Код подтверждения — крупно, отдельной строкой */
  code?: string;
  /** Мелкий текст в конце: срок действия, «если это были не вы» */
  note?: string;
};

/** Отправка писем. Пока SMTP не настроен — письмо печатается в консоль сервера (удобно для разработки). */
export async function sendMail(to: string, subject: string, text: string, extra: Extra = {}) {
  const { link, button, code, note } = extra;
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
  const html = `
    <div style="font-family:Arial,sans-serif;max-width:480px;margin:0 auto;padding:24px;color:#111">
      <p style="font-size:22px;font-weight:800;margin:0 0 16px">clip<span style="color:#e0b800">zy</span></p>
      <p style="font-size:16px;line-height:1.5">${escapeHtml(text).replace(/\n/g, "<br>")}</p>
      ${code ? `<p style="font-family:'Courier New',monospace;font-size:34px;font-weight:700;letter-spacing:8px;background:#f4f1e8;border-radius:10px;padding:14px 0;text-align:center;margin:20px 0">${escapeHtml(code)}</p>` : ""}
      ${link ? `<p><a href="${link}" style="display:inline-block;background:#ffd60a;color:#111;padding:12px 20px;border-radius:8px;text-decoration:none;font-weight:700">${escapeHtml(button ?? subject)}</a></p>` : ""}
      ${note ? `<p style="font-size:13px;line-height:1.5;color:#777">${escapeHtml(note)}</p>` : ""}
    </div>`;
  const plain = [text, code, link, note].filter(Boolean).join("\n\n");
  await transport.sendMail({ from: process.env.MAIL_FROM, to, subject, text: plain, html });
}

/** В письмо может попасть текст пользователя (обращение в поддержку) — HTML из него не исполняем. */
function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}
