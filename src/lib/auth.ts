import "server-only";
import { type BetterAuthOptions, betterAuth } from "better-auth";
import { APIError } from "better-auth/api";
import { getMigrations } from "better-auth/db/migration";
import { nextCookies } from "better-auth/next-js";
import { anonymous } from "better-auth/plugins";
import { avatarAllowed, parseUserImage } from "@/components/Avatar";
import type { Locale } from "@/i18n/config";
import authText from "@/i18n/dict/auth";
import { getLocale } from "@/i18n/server";
import { promoFromCookie, sourceFromCookie } from "./attribution";
import { authDatabase, clientIp, queueGuestMove, recordEvent } from "./db";
import { sendMail } from "./mail";
import { engineInternal } from "./engine-token";
import { NAME_TAKEN, cleanName, freeName, nameCheck, nameKey, nameTaken } from "./names";
import { moveProjectStates } from "./project-state";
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

const options = {
  appName: "Clipzy",
  // Аккаунты: Postgres на сервере (DATABASE_URL), SQLite-файл локально — см. db.ts
  database: authDatabase,
  emailAndPassword: {
    enabled: true,
    minPasswordLength: 8,
    autoSignIn: true,
    sendResetPassword: async ({ user, url }) => {
      await sendMail(user.email, "Сброс пароля", "Чтобы задать новый пароль для Clipzy, откройте ссылку:", url);
    },
  },
  emailVerification: {
    sendOnSignUp: true,
    autoSignInAfterVerification: true,
    sendVerificationEmail: async ({ user, url }) => {
      await sendMail(user.email, "Подтвердите почту", "Подтвердите почту, чтобы не потерять доступ к Clipzy:", url);
    },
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
        // Счётчик для /admin и промокод из ссылки: зарегистрировался — пробный Pro включается сам.
        // Ошибки здесь не должны мешать регистрации
        after: async (user, ctx) => {
          const u = user as typeof user & { isAnonymous?: boolean | null; source?: string | null; plan?: string };
          try {
            await recordEvent(u.isAnonymous ? "guest" : "signup", u.id, u.source ?? null);
            const code = u.isAnonymous ? null : promoFromCookie(ctx?.getHeader("cookie"));
            if (code) {
              const ip = clientIp(new Headers({ "x-forwarded-for": ctx?.getHeader("x-forwarded-for") ?? "", "x-real-ip": ctx?.getHeader("x-real-ip") ?? "" }));
              const r = await redeemPromo({ ...u, planUntil: null }, code, ip);
              if (!r.ok) console.info(`[auth] промокод ${code} при регистрации не включён: ${r.error}`);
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
            if ("preset" in img && !avatarAllowed(img.preset, plan)) return false;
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
      "/request-password-reset": { window: 3600, max: 5 },
      "/send-verification-email": { window: 3600, max: 5 },
      "/name-available": false, // подсказка «имя занято» считает запросы сама (hit() в names.ts)
    },
  },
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
