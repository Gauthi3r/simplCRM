import { describe, expect, it } from "vitest";

import { formatMoney, formatMoneyChange, formatPlan, formatPlanShort } from "./money";

describe("money", () => {
  it("reads minor units in the currency's own decimals", () => {
    expect(formatMoney(2900, "usd")).toBe("$29");
    expect(formatMoney(2950, "usd")).toBe("$29.50");
    expect(formatMoney(123456, "eur")).toBe("€1,234.56");
    expect(formatMoney(1500, "jpy")).toBe("¥1,500");
  });

  it("signs a change with a hyphen-minus, never a dash", () => {
    expect(formatMoneyChange(2900, "usd")).toBe("+$29");
    expect(formatMoneyChange(-2900, "usd")).toBe("-$29");
  });

  it("describes a plan", () => {
    expect(formatPlan({ amount: 2900, currency: "usd", interval: "month", name: "Pro" })).toBe("Pro, $29 a month");
    expect(formatPlan({ amount: 29000, currency: "usd", interval: "year", name: null })).toBe("$290 a year");
    expect(formatPlanShort({ amount: 29000, currency: "usd", interval: "year", name: null })).toBe("$290/yr");
  });

  it("survives a currency code Intl does not know", () => {
    expect(formatMoney(100, "zzz")).toMatch(/ZZZ/);
  });
});
