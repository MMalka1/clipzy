"use client";

import type { ReactNode } from "react";

/**
 * Кнопка на карточке тарифа: выбирает этот тариф в BuyPro ниже (событие clipzy:plan) и прокручивает к нему —
 * оплата начинается только там, по кнопке «Купить».
 */
export default function PlanPick({ plan, className, children }: { plan: "pro" | "studio"; className?: string; children: ReactNode }) {
  return (
    <a
      href="#buy"
      className={className}
      onClick={() => window.dispatchEvent(new CustomEvent("clipzy:plan", { detail: plan }))}
    >
      {children}
    </a>
  );
}
