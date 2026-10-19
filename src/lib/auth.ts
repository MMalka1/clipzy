import "server-only";
import { type BetterAuthOptions, betterAuth } from "better-auth";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { getMigrations } from "better-auth/db/migration";
import { nextCookies } from "better-auth/next-js";
import { anonymous, emailOTP } from "better-auth/plugins";
import { avatarAllowed, awardOf, parseUserImage } from "@/components/Avatar";
import type { Locale } from "@/i18n/config";
import authText from "@/i18n/dict/auth";
import { getLocale } from "@/i18n/server";
import { achievements } from "./achievements";
import { INVITE_COOKIE, promoFromCookie, readCookie, sourceFromCookie } from "./attribution";
import { powCaptcha } from "./captcha";
import { authDatabase, clientIp, queueGuestMove, recordEvent } from "./db";
import { codesOn, sendMail } from "./mail";
import { engineInternal } from "./engine-token";
import { loginCode } from "./login-code";
import { NAME_TAKEN, cleanName, freeName, nameCheck, nameKey, nameTaken } from "./names";
import { moveProjectStates } from "./project-state";
import { redeemInvite } from "./invite";
import { welcomeLater } from "./notify";
import { redeemPromo } from "./promo";
import { telegramAuth } from "./telegram-auth";

const google =
  process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET
    ? { clientId: process.env.GOOGLE_CLIENT_ID, clientSecret: process.env.GOOGLE_CLIENT_SECRET }
    : undefined;

export const providers = {
  google: Boolean(google),
  telegram: Boolean(process.env.TELEGRAM_BOT_TOKEN && process.env.NEXT_PUBLIC_TELEGRAM_BOT),
};

/** Язык для текста ошибки; вне запроса Next (нет cookies) — русский. */
async function locale(): Promise<Locale> {
  try {
    return await getLocale();
  } catch {
    return "ru";
  }
}

/** «Имя занято»: код NAME_TAKEN — формы показывают текст под полем имени. */
async function nameTakenError() {
  return new APIError("CONFLICT", { code: NAME_TAKEN, message: authText[await locale()].errors[NAME_TAKEN] });
}

/**
 * Имя нового аккаунта (не гостя) — уникальное среди зарегистрированных, см. names.ts.
 * Форма регистрации по почте: занятое имя — ошибка, человек выберет другое.
 * Google, Telegram и пустое поле имени (берём начало почты): подбираем свободное — «Имя 2», вход не блокируем.
 */
async function newUserName(raw: unknown, email: unknown, fromSignUpForm: boolean) {
  const name = cleanName(raw);
  if (fromSignUpForm && nameKey(name)) {
    if (await nameTaken(name)) throw await nameTakenError();
    return name;
  }
  return freeName(nameKey(name) ? name : cleanName(String(email ?? "").split("@")[0]) || "Clipzy");
}

/**
 * Коды на почту: при регистрации (без кода аккаунт не войдёт по паролю) и для нового пароля.
 * Требуем код, только когда письма правда уходят (на Vercel — с SMTP_HOST, локально код печатается в консоль):
 * без почты никто не смог бы ни зарегистрироваться, ни войти — тогда регистрация сразу пускает, как раньше
 */
const codes = codesOn();
const CODE_MINUTES = 10;

/**
 * Письмо с кодом отправляем сразу и ждём ответа почты: не ушло (SMTP отказал) — форма так и говорит
 * («не получилось отправить письмо»), а не ждёт код, который не придёт. При регистрации ошибка откатывает
 * создание аккаунта — можно просто повторить позже. (Прятать по времени ответа, есть ли почта в базе,
 * незачем: регистрация на занятую почту и так отвечает «войдите» — так решил владелец.)
 * Не в фоне (after/backgroundTasks): код Better Auth пишет в базу внутри транзакции регистрации
 */
async function mailNow(email: string, what: string, send: () => Promise<void>) {
  try {
    await send();
  } catch (e) {
    console.error(`[mail] ${what} не отправлено:`, e instanceof Error ? e.message : e);
    mailFailed.set(email, Date.now());
    throw await mailError();
  }
}

async function mailError() {
  return new APIError("SERVICE_UNAVAILABLE", { code: "MAIL_FAILED", message: authText[await locale()].errors.MAIL_FAILED });
}

/**
 * Почта отказала в этом запросе. Письма регистрации, «Отправить ещё раз» и «Забыли пароль?» шлёт плагин emailOTP
 * через runInBackgroundOrAwait — тот ошибку только пишет в журнал и отвечает «отправлено». Хук after (ниже)
 * по этой отметке отвечает форме ошибкой, а недосозданный аккаунт удаляет
 */
const mailFailed = new Map<string, number>();

/** Письмо с кодом: подтвердить почту, войти или задать новый пароль */
async function codeMail(email: string, otp: string, kind: "verify" | "login" | "reset") {
  const lang = await locale();
  const m = authText[lang].mail[kind];
  await mailNow(email, `код (${kind})`, () =>
    sendMail(email, m.subject(otp), m.text, {
      title: m.title,
      code: otp,
      note: m.note,
      preheader: authText[lang].mail.preheader(otp),
      locale: lang,
    }),
  );
}

const options = {
  appName: "Clipzy",
  // Аккаунты: Postgres на сервере (DATABASE_URL), SQLite-файл локально — см. db.ts
  database: authDatabase,
  emailAndPassword: {
    enabled: true,
    minPasswordLength: 8,
    autoSignIn: true,
    requireEmailVerification: codes,
    // Сменили пароль по коду — выкидываем аккаунт со всех устройств: если пароль кто-то узнал, его сессия кончится
    revokeSessionsOnPasswordReset: true,
  },
  // Письмо с кодом шлёт плагин emailOTP (overrideDefaultEmailVerification): своё sendVerificationEmail здесь
  // не задаём — оно перекрыло бы код ссылкой
  emailVerification: {
    sendOnSignUp: codes,
    autoSignInAfterVerification: true,
    // Почта подтверждена кодом — приветственное письмо (один раз, см. notify.ts) и день Pro за приглашение друга:
    // по приглашению награждаем только подтверждённую почту, иначе бонус собирали бы на выдуманные адреса
    afterEmailVerification: async (user, request) => {
      welcomeLater(user, await locale());
      const invite = readCookie(request?.headers.get("cookie"), INVITE_COOKIE);
      if (!invite) return;
      try {
        const r = await redeemInvite(user as typeof user & { isAnonymous?: boolean | null }, invite, request ? clientIp(request.headers) : undefined);
        if (r !== "ok") console.info(`[auth] приглашение после подтверждения почты не засчитано: ${r}`);
      } catch (e) {
        console.error("[auth] приглашение не засчитано:", e instanceof Error ? e.message : e);
      }
    },
  },
  hooks: {
    before: createAuthMiddleware(async (ctx) => {
      // Почта уже есть в базе — второй аккаунт на неё не заводим и не «перепривязываем»: сразу «войдите»
      // (владелец решил так 2026-10-15, хотя это и показывает, что почта зарегистрирована)
      if (ctx.path === "/sign-up/email") {
        const email = typeof ctx.body?.email === "string" ? ctx.body.email.trim().toLowerCase() : "";
        if (email && (await ctx.context.internalAdapter.findUserByEmail(email))) {
          throw new APIError("UNPROCESSABLE_ENTITY", {
            code: "USER_ALREADY_EXISTS",
            message: authText[await locale()].errors.USER_ALREADY_EXISTS,
          });
        }
      }
      // Код для входа выдаёт только /sign-in/password-code — после верного пароля (login-code.ts)
      if (ctx.path === "/email-otp/send-verification-otp" && ctx.body?.type === "sign-in") {
        throw new APIError("BAD_REQUEST", { message: "Use /sign-in/password-code" });
      }
    }),
    after: createAuthMiddleware(async (ctx) => {
      if (ctx.path !== "/sign-up/email" && ctx.path !== "/email-otp/send-verification-otp" && ctx.path !== "/email-otp/request-password-reset") return;
      const email = typeof ctx.body?.email === "string" ? ctx.body.email.trim().toLowerCase() : "";
      const at = mailFailed.get(email);
      if (!at) return;
      mailFailed.delete(email);
      if (Date.now() - at > 30_000) return;
      // Код не ушёл — аккаунт без него не войдёт: удаляем, чтобы через минуту можно было просто зарегистрироваться снова
      if (ctx.path === "/sign-up/email") {
        const found = await ctx.context.internalAdapter.findUserByEmail(email);
        if (found && !found.user.emailVerified) await ctx.context.internalAdapter.deleteUser(found.user.id);
      }
      throw await mailError();
    }),
  },
  socialProviders: google ? { google } : {},
  user: {
    additionalFields: {
      plan: { type: "string", defaultValue: "free", input: false },
      // Откуда пришёл: «utm_source/utm_medium/utm_campaign» или «ref:…» — для сводки на /admin
      source: { type: "string", required: false, input: false },
      // До какого момента действует план (пробный Pro по промокоду); пусто — без срока
      planUntil: { type: "date", required: false, input: false },
    },
  },
  databaseHooks: {
    user: {
      create: {
        // Метки рекламы из cookie cz_src (ставит компонент Attribution) — и гостю, и зарегистрированному.
        // Имя — уникальное среди зарегистрированных; гостей («Гость») не проверяем. Гость, который регистрируется
        // (onLinkAccount ниже), получает новый аккаунт — его имя проверяется здесь же, как у всех
        before: async (user, ctx) => {
          const source = sourceFromCookie(ctx?.getHeader("cookie"));
          const data = source ? { ...user, source } : { ...user };
          if (!(user as { isAnonymous?: boolean | null }).isAnonymous) {
            data.name = await newUserName(user.name, user.email, ctx?.path === "/sign-up/email");
          }
          return { data };
        },
        // Счётчик для /admin, промокод и приглашение друга из ссылки: зарегистрировался — пробный Pro включается сам.
        // Better Auth зовёт этот хук уже после транзакции регистрации — запись о человеке в базе есть.
        // Ошибки здесь не должны мешать регистрации
        after: async (user, ctx) => {
          const u = user as typeof user & { isAnonymous?: boolean | null; source?: string | null; plan?: string };
          try {
            await recordEvent(u.isAnonymous ? "guest" : "signup", u.id, u.source ?? null);
            const code = u.isAnonymous ? null : promoFromCookie(ctx?.getHeader("cookie"));
            const ip = clientIp(new Headers({ "x-forwarded-for": ctx?.getHeader("x-forwarded-for") ?? "", "x-real-ip": ctx?.getHeader("x-real-ip") ?? "" }));
            if (code) {
              const r = await redeemPromo({ ...u, planUntil: null }, code, ip);
              if (!r.ok) console.info(`[auth] промокод ${code} при регистрации не включён: ${r.error}`);
            }
            // Почта уже подтверждена (вход через Google) — приветствие сразу; по почте — после кода (afterEmailVerification)
            if (!u.isAnonymous && (u as { emailVerified?: boolean }).emailVerified) welcomeLater(u, await locale());
            // Пришёл по ссылке друга (/i/<код>): обоим по дню Pro — после промокода, чтобы день лёг сверху.
            // Только с подтверждённой почтой (Google) или когда коды выключены; по почте с кодом — afterEmailVerification
            const verified = Boolean((u as { emailVerified?: boolean }).emailVerified) || !codes;
            const invite = u.isAnonymous || !verified ? null : readCookie(ctx?.getHeader("cookie"), INVITE_COOKIE);
            if (invite) {
              const r = await redeemInvite(u, invite, ip);
              if (r !== "ok") console.info(`[auth] приглашение при регистрации не засчитано: ${r}`);
            }
          } catch (e) {
            console.error("[auth] событие или промокод после регистрации:", e instanceof Error ? e.message : e);
          }
        },
      },
      update: {
        before: async (data, ctx) => {
          const next = { ...data };
          if ("image" in next && next.image != null && next.image !== "") {
            const img = parseUserImage(String(next.image));
            if (!img) return false; // только наклейка preset:<id> или фото по https-ссылке
            // Эксклюзивные наклейки («Создатель») — только своему плану; план берём из сессии, не из запроса
            const plan = (ctx?.context.session?.user as { plan?: string } | undefined)?.plan;
            // Наклейки за достижения — только открытые (считаем по событиям, src/lib/achievements.ts)
            if ("preset" in img && awardOf(img.preset)) {
              const me = ctx?.context.session?.user as { id: string } | undefined;
              if (!me || !avatarAllowed(img.preset, plan, await achievements(me.id))) return false;
            } else if ("preset" in img && !avatarAllowed(img.preset, plan)) return false;
          }
          // /update-user пропускает в name что угодно ({ "name": 123 } записалось бы как «123» мимо проверки ниже)
          if (next.name !== undefined && typeof next.name !== "string") return false;
          if (typeof next.name === "string") {
            const name = cleanName(next.name);
            if (!nameKey(name)) return false;
            next.name = name;
            // Смена имени в профиле (/update-user): занятое другим зарегистрированным — ошибка.
            // Проверяем только саму смену: то же имя другими буквами («тест» → «Тест») — своё, его можно;
            // у кого имя совпало с чужим ещё до проверки, тот сохраняет остальное, не переименовываясь.
            // Гость не проверяется. Других путей смены имени нет: перезапись имени из Google при входе
            // (overrideUserInfo, updateUserInfoOnLink) выключена — включите её, и сюда нужен подбор freeName
            const me = ctx?.context.session?.user as { id: string; name?: string; isAnonymous?: boolean | null } | undefined;
            if (ctx?.path === "/update-user" && me && !me.isAnonymous && nameKey(name) !== nameKey(cleanName(me.name))) {
              if (await nameTaken(name, me.id)) throw await nameTakenError();
            }
          }
          return { data: next };
        },
      },
    },
  },
  account: {
    accountLinking: { enabled: true, trustedProviders: ["google"] },
  },
  // Счётчики — в базе: на Vercel у каждого экземпляра функции своя память, и лимит в памяти не работает
  rateLimit: {
    enabled: true,
    storage: "database",
    window: 60,
    max: 60,
    customRules: {
      "/get-session": false, // зовётся на каждой странице — не тратим на неё запись в базу
      "/sign-in/anonymous": { window: 3600, max: 10 }, // гостей с одного адреса — не больше 10 в час
      "/sign-up/email": { window: 3600, max: 10 },
      "/sign-in/email": { window: 60, max: 10 }, // подбор пароля
      "/sign-in/password-code": { window: 60, max: 10 }, // то же — вход с кодом, шаг 1
      "/sign-in/email-otp": { window: 60, max: 10 },
      "/sign-in/new-password": { window: 60, max: 10 },
      "/captcha/challenge": { window: 60, max: 30 },
      // Коды: отправить — 10 писем в час с адреса (не завалить чужой ящик), ввести — 10 попыток в минуту
      // (у каждого кода своих попыток 5, потом нужен новый)
      "/email-otp/send-verification-otp": { window: 3600, max: 10 },
      "/email-otp/request-password-reset": { window: 3600, max: 10 },
      "/email-otp/verify-email": { window: 60, max: 10 },
      "/email-otp/reset-password": { window: 60, max: 10 },
      "/name-available": false, // подсказка «имя занято» считает запросы сама (hit() в names.ts)
    },
  },
  // Пути плагина кодов, которыми сайт не пользуется: смена почты, старые ссылки. С кодами вход по одному паролю
  // (/sign-in/email) и смена пароля без входа выключены — их заменяют шаги из login-code.ts
  disabledPaths: [
    ...(codes ? ["/sign-in/email", "/email-otp/reset-password"] : ["/sign-in/email-otp"]),
    "/forget-password/email-otp",
    "/email-otp/check-verification-otp",
    "/email-otp/request-email-change",
    "/email-otp/change-email",
    "/request-password-reset",
    "/send-verification-email",
  ],
  advanced: {
    // Vercel кладёт настоящий адрес посетителя в x-forwarded-for (подменить его снаружи нельзя)
    ipAddress: { ipAddressHeaders: ["x-forwarded-for", "x-real-ip"] },
  },
  plugins: [
    anonymous({
      emailDomainName: "guest.clipzy.invalid",
      generateName: () => "Гость",
      // Гость зарегистрировался — его проекты переходят в новый аккаунт.
      // Имя нового аккаунта уже проверено на уникальность в databaseHooks.user.create.before
      onLinkAccount: async ({ anonymousUser, newUser }) => {
        const move = { from: anonymousUser.user.id, to: newUser.user.id };
        // Сохранённые правки проектов — в базе сайта: переносим сразу, пока гостя не удалили (плагин удалит его
        // сразу после этого хука). Не вышло — правки останутся в браузере и дошлются при открытии проекта
        await moveProjectStates(move.from, move.to).catch((e) =>
          console.error("[auth] правки проектов гостя не перенесли:", e instanceof Error ? e.message : e),
        );
        await engineInternal("/internal/reassign", move).catch(async (e) => {
          // Движок спит или недоступен — перенесём, когда проснётся
          console.error("[auth] проекты гостя перенесём позже:", e instanceof Error ? e.message : e);
          await queueGuestMove(move.from, move.to).catch((err) => console.error("[auth] не удалось запомнить перенос:", err));
        });
      },
    }),
    emailOTP({
      otpLength: 6,
      expiresIn: CODE_MINUTES * 60,
      allowedAttempts: 5,
      // В базе — зашифрованным; «Отправить ещё раз» шлёт тот же код, пока он жив: оба письма подходят
      storeOTP: "encrypted",
      resendStrategy: "reuse",
      overrideDefaultEmailVerification: true,
      disableSignUp: true, // код не создаёт аккаунт — только подтверждает почту или меняет пароль
      // Код для входа шлёт login-code.ts сам (после пароля); смены почты по коду нет
      sendVerificationOTP: async ({ email, otp, type }) => {
        if (type === "email-verification") await codeMail(email, otp, "verify");
        if (type === "forget-password") await codeMail(email, otp, "reset");
      },
    }),
    loginCode({
      enabled: codes,
      // Тот же код, пока прежний жив («Отправить ещё раз» — оба письма подходят); нет — новый
      issue: async (email): Promise<void> => {
        const { otp } = await auth.api.getVerificationOTP({ query: { email, type: "sign-in" } });
        await codeMail(email, otp ?? (await auth.api.createVerificationOTP({ body: { email, type: "sign-in" } })), "login");
      },
      resetPassword: async (body): Promise<void> => {
        await auth.api.resetPasswordEmailOTP({ body });
      },
    }),
    powCaptcha(), // «Я не робот» на регистрации, входе и «Забыли пароль?» (captcha.ts)
    telegramAuth(),
    nameCheck(), // GET /api/auth/name-available — подсказка «имя занято» в формах
    nextCookies(), // должен быть последним
  ],
} satisfies BetterAuthOptions;

export const auth = betterAuth(options);

/** Таблицы создаются автоматически при первом обращении.
 *  Ошибку не кэшируем (обрыв связи с базой, гонка двух холодных стартов) — следующий запрос попробует снова. */
let ready: Promise<void> | null = null;
async function migrate() {
  for (let i = 0; ; i++) {
    try {
      await (await getMigrations(options)).runMigrations();
      return;
    } catch (e) {
      if (i >= 2) throw e;
      await new Promise((r) => setTimeout(r, 400 * (i + 1)));
    }
  }
}
export function authReady() {
  ready ??= migrate().catch((e) => {
    ready = null;
    throw e;
  });
  return ready;
}
