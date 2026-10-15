"use client";

import { type CSSProperties, type Ref, useState } from "react";

/**
 * Код из письма — шесть клеток (стили и движение — src/app/auth-code.css). Вводит человек в обычное поле:
 * оно прозрачное и лежит поверх клеток, так что вставка, автозаполнение кода из письма (one-time-code)
 * и экранные клавиатуры работают как всегда. Клетки только показывают цифры.
 * ghost — неверный код, который ещё трясётся красным, пока поле уже пустое; ok — код подошёл (клетки желтеют).
 */
export default function CodeInput({
  value,
  ghost,
  ok,
  label,
  inputRef,
  onChange,
}: {
  value: string;
  ghost: string | null;
  ok: boolean;
  label: string;
  inputRef?: Ref<HTMLInputElement>;
  onChange: (digits: string) => void;
}) {
  const [focused, setFocused] = useState(true);
  // Вставили код целиком — цифры падают волной; набирают по одной — каждая сразу
  const [burst, setBurst] = useState(false);
  const shown = ghost ?? value;
  const active = !ok && ghost === null && focused && value.length < 6 ? value.length : -1;

  return (
    <div className={`otp${ghost !== null ? " is-bad" : ""}${ok ? " is-ok" : ""}`}>
      <input
        ref={inputRef}
        id="auth-code"
        className="otp-input"
        autoFocus
        required
        disabled={ok}
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern="[0-9]{6}"
        maxLength={6}
        value={value}
        aria-label={label}
        title={label}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onChange={(e) => {
          const digits = e.target.value.replace(/\D/g, "").slice(0, 6);
          setBurst(digits.length - value.length > 1);
          onChange(digits);
        }}
      />
      <div className="otp-row" aria-hidden="true">
        {Array.from({ length: 6 }, (_, i) => (
          <div
            key={i}
            className={`otp-cell${shown[i] ? " is-filled" : ""}${i === active ? " is-active" : ""}`}
            style={{ "--i": i } as CSSProperties}
          >
            {shown[i] ? (
              <span className="otp-digit" style={{ "--d": burst ? `${i * 0.05}s` : "0s" } as CSSProperties}>
                {shown[i]}
              </span>
            ) : (
              i === active && <span className="otp-caret" />
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
