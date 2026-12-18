export function formatUsd(cents: number): string {
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  return `${sign}$${(abs / 100).toFixed(2)}`;
}

export function parseAmountToCents(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) {
    const cents = Math.round(value * 100);
    if (Math.abs(value * 100 - cents) > 1e-6) {
      throw new Error("Сумма должна быть с точностью до цента");
    }
    return cents;
  }
  if (typeof value === "string" && value.trim() !== "") {
    const normalized = value.trim().replace(",", ".");
    if (!/^\d+(\.\d{1,2})?$/.test(normalized)) {
      throw new Error("Некорректная сумма");
    }
    return Math.round(Number(normalized) * 100);
  }
  throw new Error("Укажите сумму");
}

export const MIN_TOPUP_CENTS = 100;
export const MAX_TOPUP_CENTS = 500_000;
