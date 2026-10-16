"use client";

import Link from "next/link";
import { type CSSProperties, useCallback, useEffect, useRef, useState } from "react";
import { ArrowRight, Check, Eye, EyeOff, KeyRound, LoaderCircle, LockKeyhole, MailCheck } from "lucide-react";
import { authClient, authErrorText } from "@/lib/auth-client";
import { useCaptcha } from "@/lib/captcha-client";
import { useLocale } from "@/i18n/client";
import auth from "@/i18n/dict/auth";
import CodeInput from "./CodeInput";

/** mail — письма уходят (настроен SMTP): без них код не придёт, и «Забыли пароль?» ведёт в поддержку */
export type Providers = { google: boolean; telegram: boolean; telegramBot: string | null; mail: boolean };
/** verify — код из письма после регистрации; login — код после верного пароля при входе;
 *  reset — код и новый пароль после «Забыли пароль?» */
type Mode = "signin" | "signup" | "forgot" | "verify" | "login" | "reset";

/** Код ошибки сервера «имя занято» (src/lib/names.ts). */
export const NAME_TAKEN = "NAME_TAKEN";

/**
 * Подсказка «имя занято», пока человек печатает (регистрация, профиль): через 0,4 с после последней буквы
 * спрашиваем /api/auth/name-available. Это только подсказка — решает проверка на сервере при сохранении.
 * takenName — значение поля, про которое известно «занято»: сравнивайте с текущим, тогда старый ответ
 * не повиснет под уже исправленным именем. markTaken — отметить по ответу сервера при сохранении.
 */
export function useNameCheck() {
  const [takenName, setTakenName] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const request = useRef<AbortController | null>(null);

  useEffect(
    () => () => {
      clearTimeout(timer.current);
      request.current?.abort();
    },
    [],
  );

  const check = useCallback((value: string) => {
    clearTimeout(timer.current);
    request.current?.abort();
    if (!value.trim()) return;
    timer.current = setTimeout(async () => {
      const ctrl = new AbortController();
      request.current = ctrl;
      try {
        const res = await fetch(`/api/auth/name-available?name=${encodeURIComponent(value)}`, { signal: ctrl.signal });
        if (!res.ok) return; // лимит или сбой — без подсказки, сервер всё равно проверит
        const { available } = (await res.json()) as { available?: boolean };
        setTakenName((cur) => (available === false ? value : cur === value ? null : cur));
      } catch {
        // запрос отменён новой буквой или сеть пропала — подсказка не обязательна
      }
    }, 400);
  }, []);

  return { takenName, check, markTaken: setTakenName };
}

const input =
  // На телефоне 16px: мельче — iOS приближает страницу при фокусе
  "h-11 w-full rounded-lg border border-line-strong bg-panel px-3.5 text-base outline-none transition-colors placeholder:text-faint focus:border-dim sm:text-[15px]";

export default function AuthForm({
  providers,
  initialMode = "signup",
  callbackURL = "/app",
  onSuccess,
}: {
  providers: Providers;
  initialMode?: "signin" | "signup" | "forgot";
  callbackURL?: string;
  /** Для окна в редакторе: не уходить со страницы, а продолжить работу */
  onSuccess?: () => void;
}) {
  const locale = useLocale();
  const t = auth[locale].form;
  const [mode, setMode] = useState<Mode>(initialMode);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  // Секунд до «Отправить код ещё раз»: сразу после письма не даём слать новое
  const [wait, setWait] = useState(0);
  // Неверный код ещё секунду трясётся красным в клетках (поле уже пустое); ok — код подошёл, на клетках штамп
  const [wrong, setWrong] = useState<string | null>(null);
  const [ok, setOk] = useState(false);
  const tried = useRef("");
  const wrongTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const nameInput = useRef<HTMLInputElement>(null);
  const passwordInput = useRef<HTMLInputElement>(null);
  const codeInput = useRef<HTMLInputElement>(null);
  const { takenName, check: checkName, markTaken } = useNameCheck();
  // Имя занято — пишем под полем имени, а не общей ошибкой; почта и пароль остаются в полях
  const nameTaken = mode === "signup" && takenName !== null && takenName === name;
  const codeStep = mode === "verify" || mode === "login" || mode === "reset";
  // «Я не робот» — на регистрации, входе и «Забыли пароль?»; решается в фоне с первого касания формы
  const captcha = useCaptcha();
  const robotStep = mode === "signup" || mode === "signin" || (mode === "forgot" && providers.mail);

  useEffect(() => () => clearTimeout(wrongTimer.current), []);

  useEffect(() => {
    if (!wait) return;
    const id = setTimeout(() => setWait((s) => Math.max(0, s - 1)), 1000);
    return () => clearTimeout(id);
  }, [wait]);

  function switchMode(next: Mode) {
    setMode(next);
    setError("");
    setNotice("");
  }

  /** Код ушёл на почту — показываем поле для него */
  function askCode(next: "verify" | "login" | "reset") {
    switchMode(next);
    setCode("");
    if (next === "reset") setPassword("");
    setWait(60);
  }

  function done() {
    if (onSuccess) onSuccess();
    else window.location.href = callbackURL;
  }

  async function run(action: () => Promise<void>) {
    setError("");
    setNotice("");
    setBusy(true);
    try {
      await action();
    } catch (err) {
      const failure = err as { code?: string; message?: string; status?: number };
      if (mode === "signup" && failure.code === NAME_TAKEN) {
        markTaken(name);
        nameInput.current?.focus();
      } else {
        // Неверный или устаревший код — поле пустое и в фокусе: сразу вводить заново, без стирания
        if (codeStep && failure.code?.includes("OTP")) {
          setWrong(tried.current);
          setCode("");
          codeInput.current?.focus();
          clearTimeout(wrongTimer.current);
          wrongTimer.current = setTimeout(() => setWrong(null), 700);
        }
        setError(authErrorText(failure, locale));
      }
    } finally {
      setBusy(false);
    }
  }

  /** Код подошёл: клетки переворачиваются жёлтым, штамп «Принято» — и только потом уходим со страницы */
  async function celebrate() {
    setOk(true);
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    await new Promise((resolve) => setTimeout(resolve, still ? 400 : 1150));
    done();
  }

  async function confirm(otp: string) {
    tried.current = otp;
    const { error } =
      mode === "login"
        ? await authClient.signIn.emailOtp({ email, otp })
        : await authClient.emailOtp.verifyEmail({ email, otp });
    if (error) throw error;
    await celebrate(); // код верный — сервер уже впустил в аккаунт
  }

  /** Вход с кодом, шаг 1: пароль верный — сервер шлёт код на почту (сессии ещё нет) */
  async function passwordCode() {
    const { error } = await authClient.$fetch("/sign-in/password-code", {
      method: "POST",
      body: { email, password },
      headers: await captcha.take(),
    });
    if (error) throw error;
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    void run(async () => {
      if (mode === "forgot") {
        const { error } = await authClient.emailOtp.requestPasswordReset({ email }, { headers: await captcha.take() });
        if (error) throw error;
        askCode("reset");
      } else if (mode === "verify" || mode === "login") {
        await confirm(code);
      } else if (mode === "reset") {
        tried.current = code;
        // Код верный — пароль сменён и сразу вход: почту человек только что подтвердил, второй код не нужен
        const { error } = await authClient.$fetch("/sign-in/new-password", {
          method: "POST",
          body: { email, otp: code, password },
        });
        if (error) throw error;
        authClient.$store.notify("$sessionSignal");
        await celebrate();
      } else if (mode === "signup") {
        // Пустое имя сервер заменит началом почты, а если такое занято — свободным вариантом («ivan 2»)
        const { data, error } = await authClient.signUp.email(
          { name: name.trim(), email, password },
          { headers: await captcha.take() },
        );
        if (error) throw error;
        // Без сессии — значит, сервер ждёт код из письма; с сессией — почта не настроена, аккаунт готов сразу
        if (data?.token) done();
        else askCode("verify");
      } else if (providers.mail) {
        // Пароль, потом код с почты: без доступа к почте в аккаунт не войти, даже зная пароль
        await passwordCode();
        askCode("login");
      } else {
        const { error } = await authClient.signIn.email({ email, password }, { headers: await captcha.take() });
        if (error) throw error;
        done();
      }
    });
  }

  function onCode(digits: string) {
    setCode(digits);
    setWrong(null);
    if (digits.length < 6 || busy) return;
    // Все 6 цифр (или вставили из письма) — подтверждаем сами; для пароля — переходим к новому паролю
    if (mode !== "reset") void run(() => confirm(digits));
    else passwordInput.current?.focus();
  }

  function resend() {
    void run(async () => {
      if (mode === "login") await passwordCode();
      else {
        const { error } =
          mode === "reset"
            ? await authClient.emailOtp.requestPasswordReset({ email }, { headers: await captcha.take() })
            : await authClient.emailOtp.sendVerificationOtp({ email, type: "email-verification" });
        if (error) throw error;
      }
      setNotice(t.resent);
      setWait(60);
    });
  }

  async function google() {
    setError("");
    const { error } = await authClient.signIn.social({ provider: "google", callbackURL });
    if (error) setError(authErrorText(error, locale));
  }

  return (
    <div onFocusCapture={() => robotStep && void captcha.start().catch(() => {})} onPointerDownCapture={() => robotStep && void captcha.start().catch(() => {})}>
      {(mode === "signup" || mode === "signin") && (
        <div role="tablist" className="mb-6 grid grid-cols-2 rounded-lg border border-line-strong p-1">
          {(
            [
              ["signup", t.signup],
              ["signin", t.signin],
            ] as const
          ).map(([m, label]) => (
            <button
              key={m}
              role="tab"
              aria-selected={mode === m}
              onClick={() => switchMode(m)}
              className={`h-9 cursor-pointer rounded-md text-sm font-medium transition-colors ${
                mode === m ? "bg-fg text-ink" : "text-dim hover:text-fg"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      )}

      {(mode === "signup" || mode === "signin") && (providers.google || providers.telegram) && (
        <>
          <div className="space-y-2.5">
            {providers.telegram && providers.telegramBot && (
              <TelegramButton bot={providers.telegramBot} callbackURL={callbackURL} lang={locale} />
            )}
            {providers.google && (
              <button
                onClick={google}
                className="flex h-11 w-full cursor-pointer items-center justify-center gap-2.5 rounded-lg border border-line-strong bg-panel text-[15px] font-medium transition-colors hover:bg-raised"
              >
                <GoogleIcon /> {t.google}
              </button>
            )}
          </div>
          <div className="my-5 flex items-center gap-3 font-mono text-[11px] uppercase tracking-wider text-faint">
            <div className="h-px flex-1 bg-line" /> {t.orEmail} <div className="h-px flex-1 bg-line" />
          </div>
        </>
      )}

      {codeStep && (
        <div className="relative mb-4">
          <span className={`otp-badge${ok ? " is-ok" : ""}`}>
            {ok ? (
              <Check className="h-5 w-5" strokeWidth={2.6} />
            ) : mode === "verify" ? (
              <MailCheck className="h-5 w-5" />
            ) : mode === "login" ? (
              <LockKeyhole className="h-5 w-5" />
            ) : (
              <KeyRound className="h-5 w-5" />
            )}
          </span>
          <p className="mt-3 font-medium" aria-live="polite">
            {ok
              ? { verify: t.verifiedTitle, login: t.loggedIn, reset: t.passwordSaved }[mode as "verify"]
              : { verify: t.verifyTitle, login: t.loginTitle, reset: t.resetTitle }[mode as "verify"]}
          </p>
          <p className="mt-1 text-sm leading-relaxed text-dim">
            {ok ? t.loggingIn : { verify: t.verifyText, login: t.loginText, reset: t.resetText }[mode as "verify"](email)}
          </p>
          {ok && (
            <span className="otp-stamp" aria-hidden="true">
              <b>{t.stamp[0]}</b>
              <small>{t.stamp[1]}</small>
            </span>
          )}
        </div>
      )}

      {mode === "forgot" && !providers.mail ? (
        <p className="text-sm leading-relaxed text-dim">
          {t.noMailReset[0]}
          <Link href="/support" className="text-fg underline underline-offset-4">
            {t.noMailReset[1]}
          </Link>
          {t.noMailReset[2]}
        </p>
      ) : (
        <form onSubmit={submit} className="space-y-3">
          {mode === "forgot" && (
            <p className="text-sm text-dim">{t.forgotHint}</p>
          )}
          {mode === "signup" && (
            <div>
              <label htmlFor="auth-name" className="sr-only">{t.name}</label>
              <input
                id="auth-name"
                ref={nameInput}
                value={name}
                maxLength={60}
                onChange={(e) => {
                  setName(e.target.value);
                  checkName(e.target.value);
                }}
                placeholder={t.name}
                autoComplete="name"
                aria-invalid={nameTaken || undefined}
                aria-describedby={nameTaken ? "auth-name-error" : undefined}
                className={nameTaken ? input.replace("border-line-strong", "border-rec").replace("focus:border-dim", "focus:border-rec") : input}
              />
              {nameTaken && (
                <p id="auth-name-error" role="alert" className="mt-1.5 text-sm text-rec">
                  {auth[locale].errors[NAME_TAKEN]}
                </p>
              )}
            </div>
          )}
          {!codeStep && (
            <div>
              <label htmlFor="auth-email" className="sr-only">{t.email}</label>
              <input
                id="auth-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder={t.email}
                autoComplete="email"
                className={input}
              />
            </div>
          )}
          {codeStep && (
            <CodeInput
              key={mode}
              value={code}
              ghost={wrong}
              ok={ok}
              label={t.code}
              inputRef={codeInput}
              onChange={onCode}
            />
          )}
          {(mode === "signup" || mode === "signin" || mode === "reset") && (
            <div className="relative">
              <label htmlFor="auth-password" className="sr-only">{t.password}</label>
              <input
                id="auth-password"
                ref={passwordInput}
                type={show ? "text" : "password"}
                required
                minLength={8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={mode === "signup" ? t.passwordNew : mode === "reset" ? t.newPassword : t.password}
                autoComplete={mode === "signin" ? "current-password" : "new-password"}
                className={`${input} pr-11`}
              />
              <button
                type="button"
                onClick={() => setShow((v) => !v)}
                aria-label={show ? t.hidePassword : t.showPassword}
                className="absolute right-2 top-1/2 flex h-8 w-8 -translate-y-1/2 cursor-pointer items-center justify-center text-faint hover:text-fg"
              >
                {show ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          )}
          {robotStep && (
            <button
              type="button"
              onClick={() => void captcha.start().catch(() => {})}
              disabled={captcha.solving || captcha.verified}
              className={`robot${captcha.verified ? " is-ok" : ""}`}
              aria-live="polite"
            >
              <span className="robot-box" aria-hidden="true">
                {captcha.verified ? (
                  <Check className="h-3.5 w-3.5" strokeWidth={3} />
                ) : (
                  captcha.solving && <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
                )}
              </span>
              <span className="flex-1 text-left">
                {captcha.verified ? t.robotOk : captcha.solving ? t.robotChecking : captcha.failed ? t.robotRetry : t.robot}
              </span>
              <span className="robot-tag">{t.robotTag}</span>
            </button>
          )}
          {error && (
            <p role="alert" className="text-sm text-rec">
              {error}
            </p>
          )}
          {notice && !error && (
            <p role="status" className="flex items-center gap-1.5 text-sm text-dim">
              <Check className="h-4 w-4 text-signal" /> {notice}
            </p>
          )}
          <button
            disabled={busy}
            className={`flex h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-lg bg-signal font-semibold text-on-signal transition-opacity hover:opacity-90 ${ok ? "" : "disabled:opacity-60"}`}
          >
            {ok ? (
              <Check className="h-5 w-5" strokeWidth={2.6} />
            ) : busy ? (
              <LoaderCircle className="h-4 w-4 animate-spin" />
            ) : (
              <>
                {
                  {
                    signup: t.createAccount,
                    signin: t.logIn,
                    forgot: t.sendCode,
                    verify: t.confirm,
                    login: t.confirm,
                    reset: t.savePassword,
                  }[mode]
                }
                <ArrowRight className="h-4 w-4" />
              </>
            )}
          </button>
        </form>
      )}

      <div className="mt-4 text-center text-sm">
        {mode === "signin" && (
          <button onClick={() => switchMode("forgot")} className="cursor-pointer text-dim hover:text-fg">
            {t.forgot}
          </button>
        )}
        {mode === "forgot" && (
          <button onClick={() => switchMode("signin")} className="cursor-pointer text-dim hover:text-fg">
            {t.remembered}
          </button>
        )}
        {codeStep && !ok && (
          <>
            <div className="flex items-center justify-center gap-4">
              <button
                onClick={resend}
                disabled={wait > 0 || busy}
                className="cursor-pointer text-dim hover:text-fg disabled:cursor-default disabled:text-faint disabled:hover:text-faint"
              >
                {wait > 0 ? (
                  <span className="otp-wait" style={{ "--left": wait / 60 } as CSSProperties}>
                    {t.resendIn(wait)}
                  </span>
                ) : (
                  t.resend
                )}
              </button>
              <span className="h-3.5 w-px bg-line" aria-hidden="true" />
              <button
                onClick={() => switchMode({ verify: "signup", login: "signin", reset: "forgot" }[mode as "verify"] as Mode)}
                className="cursor-pointer text-dim hover:text-fg"
              >
                {t.otherEmail}
              </button>
            </div>
            <p className="mt-3 text-xs leading-relaxed text-faint">{t.noMail}</p>
          </>
        )}
        {/* Вход через Google или Telegram тоже создаёт аккаунт — согласие показываем и там */}
        {(mode === "signup" || (mode === "signin" && (providers.google || providers.telegram))) && (
          <p className="text-xs leading-relaxed text-faint">
            {t.terms[0]}
            <a href="/terms" target="_blank" className="underline hover:text-fg">
              {t.terms[1]}
            </a>
            {t.terms[2]}
            <a href="/privacy" target="_blank" className="underline hover:text-fg">
              {t.terms[3]}
            </a>
            {t.terms[4]}
          </p>
        )}
      </div>
    </div>
  );
}

/** Официальный виджет Telegram: после входа Telegram сам перенаправит на наш адрес с подписью. */
function TelegramButton({ bot, callbackURL, lang }: { bot: string; callbackURL: string; lang: string }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const s = document.createElement("script");
    s.src = "https://telegram.org/js/telegram-widget.js?22";
    s.async = true;
    s.setAttribute("data-telegram-login", bot);
    s.setAttribute("data-size", "large");
    s.setAttribute("data-radius", "8");
    s.setAttribute("data-request-access", "write");
    s.setAttribute("data-lang", lang);
    s.setAttribute(
      "data-auth-url",
      `${window.location.origin}/api/auth/sign-in/telegram?callbackURL=${encodeURIComponent(callbackURL)}`,
    );
    el.replaceChildren(s);
  }, [bot, callbackURL, lang]);
  return <div ref={box} className="flex min-h-11 justify-center" />;
}

function GoogleIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-4 w-4" aria-hidden="true">
      <path fill="#EA4335" d="M12 10.2v3.9h5.4c-.2 1.3-1.6 3.9-5.4 3.9-3.3 0-5.9-2.7-5.9-6s2.7-6 5.9-6c1.9 0 3.1.8 3.8 1.5l2.6-2.5C16.8 3.4 14.6 2.5 12 2.5 6.8 2.5 2.6 6.7 2.6 12s4.2 9.5 9.4 9.5c5.4 0 9-3.8 9-9.2 0-.6-.1-1.1-.2-1.6H12z" />
    </svg>
  );
}
