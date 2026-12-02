/**
 * Money on screen, in whatever currency the data carries.
 *
 * Amounts arrive as integers in the currency's minor unit, exactly as Stripe
 * reports them (cents for USD, yen for JPY, which has none). `Intl` knows how
 * many decimals each currency has, so nothing here assumes two.
 */

import type { PlanView } from "@/lib/types";

const LOCALE = "en-GB";

function digitsOf(currency: string): number {
  try {
    return (
      new Intl.NumberFormat(LOCALE, { style: "currency", currency: currency.toUpperCase() }).resolvedOptions()
        .maximumFractionDigits ?? 2
    );
  } catch {
    return 2;
  }
}

/** "$1,250" or "$1,250.50": decimals only when there are some. Unknown codes print as "1,250 XYZ". */
export function formatMoney(minor: number, currency: string): string {
  const code = currency.toUpperCase();
  const digits = digitsOf(code);
  const major = minor / 10 ** digits;
  const whole = Number.isInteger(major);
  try {
    return new Intl.NumberFormat(LOCALE, {
      style: "currency",
      currency: code,
      currencyDisplay: "narrowSymbol",
      minimumFractionDigits: whole ? 0 : digits,
      maximumFractionDigits: digits,
    }).format(major);
  } catch {
    return `${major.toLocaleString(LOCALE)} ${code}`;
  }
}

/** "+$29" or "-$29": a sign, never an en dash. */
export function formatMoneyChange(minor: number, currency: string): string {
  return `${minor > 0 ? "+" : "-"}${formatMoney(Math.abs(minor), currency)}`;
}

const PER: Record<PlanView["interval"], string> = {
  day: "a day",
  week: "a week",
  month: "a month",
  year: "a year",
};

/** "Pro, $29 a month", or "$29 a month" when the product name is unknown. */
export function formatPlan(plan: PlanView): string {
  const price = `${formatMoney(plan.amount, plan.currency)} ${PER[plan.interval]}`;
  return plan.name ? `${plan.name}, ${price}` : price;
}

/** "$29" for the short form a list row has room for, per month or not. */
export function formatPlanShort(plan: PlanView): string {
  const suffix = plan.interval === "month" ? "" : plan.interval === "year" ? "/yr" : `/${plan.interval}`;
  return `${formatMoney(plan.amount, plan.currency)}${suffix}`;
}
