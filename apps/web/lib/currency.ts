// apps/web/lib/currency.ts
export type SupportedCurrency = "USD" | "EUR";

const DEFAULT_USD_TO_EUR = 0.92;

function usdToEurRate(): number {
  const raw = (process.env.NEXT_PUBLIC_USD_TO_EUR ?? "").trim();
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : DEFAULT_USD_TO_EUR;
}

// Commercial display region only. Never use location hints for tax or authorization.
const EUROPE = new Set(
  "AD AL AT AX BA BE BG BY CH CY CZ DE DK EE ES FI FO FR GB GG GI GR HR HU IE IM IS IT JE LI LT LU LV MC MD ME MK MT NL NO PL PT RO RS RU SE SI SJ SK SM UA VA XK".split(" ")
);

export function currencyForCountry(country: string): SupportedCurrency {
  return EUROPE.has(country.trim().toUpperCase()) ? "EUR" : "USD";
}

export function isEuropeClient(): boolean {
  if (typeof document === "undefined") return false;
  const country = document.documentElement.dataset.priceCountry;
  if (country) return currencyForCountry(country) === "EUR";
  try {
    const region = new Intl.Locale(navigator.language).region;
    return !!region && currencyForCountry(region) === "EUR";
  } catch {
    return false;
  }
}

export function detectCurrency(): SupportedCurrency {
  return isEuropeClient() ? "EUR" : "USD";
}

export function convertUsd(
  amountUsd: number,
  currency: SupportedCurrency
): number {
  if (!Number.isFinite(amountUsd)) return 0;
  if (currency === "EUR") return amountUsd * usdToEurRate();
  return amountUsd;
}

export function normalizeCurrency(
  value: string | null | undefined
): SupportedCurrency {
  return String(value ?? "").trim().toUpperCase() === "EUR" ? "EUR" : "USD";
}

export function formatMoney(
  amount: number,
  currency: SupportedCurrency
): string {
  const safeAmount = Number.isFinite(amount) ? amount : 0;

  return new Intl.NumberFormat(undefined, {
    style: "currency",
    currency,
    minimumFractionDigits: safeAmount % 1 === 0 ? 0 : 2,
    maximumFractionDigits: safeAmount % 1 === 0 ? 0 : 2,
  }).format(safeAmount);
}

export function formatMinorUnits(
  amountCents: number | null | undefined,
  currency: SupportedCurrency
): string {
  const cents = Number.isFinite(amountCents ?? NaN) ? Number(amountCents) : 0;
  return formatMoney(cents / 100, currency);
}