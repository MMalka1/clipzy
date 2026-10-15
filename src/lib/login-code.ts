import "server-only";
import type { BetterAuthPlugin } from "better-auth";
import { APIError, createAuthEndpoint } from "better-auth/api";
import { setSessionCookie } from "better-auth/cookies";

/**
 * Вход по паролю — в два шага, когда письма уходят (auth.ts, codes):
 * 1) POST /sign-in/password-code {email, password} — пароль верный → код на почту (сессии ещё нет);
 * 2) POST /sign-in/email-otp {email, otp} (плагин emailOTP) — код верный → вход.
 * Обычный /sign-in/email в это время выключен (disabledPaths), иначе код можно было бы обойти.
 * Код для входа выдаёт только шаг 1: просить его через /email-otp/send-verification-otp нельзя (хук в auth.ts) —
 * без пароля код не придёт.
 *
 * POST /sign-in/new-password {email, otp, password} — «Забыли пароль?»: код из письма + новый пароль, и сразу вход
 * (почту человек только что подтвердил кодом — второй код не нужен).
 *
 * Пути начинаются с /sign-in — плагин anonymous переносит в аккаунт проекты гостя, когда здесь появляется сессия.
 */
export function loginCode({
  enabled,
  issue,
  resetPassword,
}: {
  enabled: boolean;
  /** Код для входа (тот же, пока прежний жив) — и письмо с ним */
  issue: (email: string) => Promise<void>;
  /** Проверка кода «Забыли пароль?» и смена пароля (плагин emailOTP); неверный код — APIError */
  resetPassword: (body: { email: string; otp: string; password: string }) => Promise<unknown>;
}) {
  const field = (body: unknown, key: string) => {
    const v = body && typeof body === "object" ? (body as Record<string, unknown>)[key] : undefined;
    return typeof v === "string" ? v : "";
  };

  return {
    id: "login-code",
    endpoints: {
      passwordCode: createAuthEndpoint("/sign-in/password-code", { method: "POST" }, async (ctx) => {
        if (!enabled) throw new APIError("NOT_FOUND");
        const email = field(ctx.body, "email").trim().toLowerCase();
        const password = field(ctx.body, "password");
        const found = email ? await ctx.context.internalAdapter.findUserByEmail(email, { includeAccounts: true }) : null;
        const credential = found?.accounts.find((a) => a.providerId === "credential" && a.accountId === found.user.id);
        // Нет такого аккаунта или у него нет пароля (вход через Telegram/Google) — тот же ответ и то же время,
        // что при неверном пароле: по ответу не понять, есть ли почта в базе
        if (!found || !credential?.password) {
          await ctx.context.password.hash(password || "-");
          throw APIError.from("UNAUTHORIZED", { code: "INVALID_EMAIL_OR_PASSWORD", message: "Invalid email or password" });
        }
        if (!(await ctx.context.password.verify({ hash: credential.password, password }))) {
          throw APIError.from("UNAUTHORIZED", { code: "INVALID_EMAIL_OR_PASSWORD", message: "Invalid email or password" });
        }
        await issue(email);
        return ctx.json({ success: true });
      }),

      newPassword: createAuthEndpoint("/sign-in/new-password", { method: "POST" }, async (ctx) => {
        if (!enabled) throw new APIError("NOT_FOUND");
        const email = field(ctx.body, "email").trim().toLowerCase();
        await resetPassword({ email, otp: field(ctx.body, "otp"), password: field(ctx.body, "password") });
        const found = await ctx.context.internalAdapter.findUserByEmail(email);
        if (!found) throw APIError.from("BAD_REQUEST", { code: "INVALID_OTP", message: "Invalid OTP" });
        const session = await ctx.context.internalAdapter.createSession(found.user.id);
        await setSessionCookie(ctx, { session, user: found.user });
        return ctx.json({ success: true });
      }),
    },
  } satisfies BetterAuthPlugin;
}
