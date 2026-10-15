import "server-only";
import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import type { BetterAuthPlugin } from "better-auth";
import { createAuthEndpoint } from "better-auth/api";

/**
 * Своя капча «Я не робот» — вычислительная задачка (proof-of-work, как у ALTCHA), без сторонних сервисов:
 * Cloudflare и Google в России открываются через раз, а с этой капчей регистрация работает везде и без ключей.
 *
 * Сервер загадывает число N до MAX и отдаёт sha256(salt + N), подписанный своим секретом. Браузер перебирает
 * числа, пока хеш не совпадёт (в среднем ~MAX/2 хешей — доли секунды), и шлёт ответ в заголовке
 * x-captcha-response вместе с регистрацией, входом или «Забыли пароль?». Человеку это незаметно, а скрипту,
 * который шлёт тысячи регистраций или писем на чужую почту, каждая попытка стоит процессорного времени.
 * Ответ одноразовый (помечаем в таблице verification) и живёт 10 минут.
 * Флуд по сети (DDoS) капча не останавливает — это защита Vercel; от перебора — лимиты rateLimit в auth.ts.
 */
const MAX = 120_000;
const TTL_S = 600;
const PATHS = new Set(["/sign-up/email", "/sign-in/email", "/sign-in/password-code", "/email-otp/request-password-reset"]);

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
// Ключ подписи — из секрета Better Auth, но не он сам: подпись капчи не должна совпадать ни с чем другим
const sign = (s: string) =>
  createHmac("sha256", sha256(`clipzy-captcha:${process.env.BETTER_AUTH_SECRET ?? "dev"}`)).update(s).digest("hex");

type Solution = { challenge: string; salt: string; signature: string; number: number };

function parse(header: string | null): Solution | null {
  if (!header || header.length > 1000) return null;
  try {
    const v = JSON.parse(Buffer.from(header, "base64").toString("utf8")) as Partial<Solution>;
    if (typeof v.challenge !== "string" || typeof v.salt !== "string" || typeof v.signature !== "string") return null;
    if (!Number.isInteger(v.number) || (v.number as number) < 0 || (v.number as number) > MAX) return null;
    return v as Solution;
  } catch {
    return null;
  }
}

function sameHex(a: string, b: string) {
  return a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
}

export const CAPTCHA_FAILED = "CAPTCHA_FAILED";

export const powCaptcha = () =>
  ({
    id: "pow-captcha",
    endpoints: {
      captchaChallenge: createAuthEndpoint("/captcha/challenge", { method: "GET" }, async (ctx) => {
        const expires = Math.floor(Date.now() / 1000) + TTL_S;
        const salt = `${randomBytes(12).toString("hex")}?expires=${expires}`;
        const challenge = sha256(salt + randomInt(MAX + 1));
        return ctx.json({ algorithm: "SHA-256", challenge, salt, signature: sign(challenge), maxnumber: MAX });
      }),
    },
    onRequest: async (request, ctx) => {
      if (request.method !== "POST") return;
      const path = new URL(request.url).pathname.replace(/^\/api\/auth/, "").replace(/\/$/, "");
      if (!PATHS.has(path)) return;
      const fail = () => ({
        response: Response.json(
          { code: CAPTCHA_FAILED, message: "Captcha check failed" },
          { status: 400 },
        ),
      });
      const s = parse(request.headers.get("x-captcha-response"));
      if (!s) return fail();
      const expires = Number(new URLSearchParams(s.salt.split("?")[1] ?? "").get("expires"));
      if (!expires || expires * 1000 < Date.now()) return fail();
      if (!sameHex(sign(s.challenge), s.signature) || !sameHex(sha256(s.salt + s.number), s.challenge)) return fail();
      // Одноразовый: тот же ответ второй раз не пройдёт (ни сразу, ни с другого адреса)
      const id = `captcha:${s.challenge}`;
      if (await ctx.internalAdapter.findVerificationValue(id)) return fail();
      await ctx.internalAdapter.createVerificationValue({ identifier: id, value: "used", expiresAt: new Date(expires * 1000) });
    },
    rateLimit: [{ pathMatcher: (p: string) => p === "/captcha/challenge", window: 60, max: 30 }],
  }) satisfies BetterAuthPlugin;
