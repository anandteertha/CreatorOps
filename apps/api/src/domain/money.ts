import type { Currency } from '@creatorops/contracts';
import { CURRENCIES, MAX_MINOR_UNITS } from '@creatorops/contracts';

const NUMBER = String.raw`(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?`;
const CODE = CURRENCIES.join('|');

const RANGE_RE = new RegExp(
  String.raw`\b(${CODE})\s+${NUMBER}\s*(?:-|–|—|\bto\b)\s*${NUMBER}\b`,
  'gi',
);
const CODE_FIRST_RE = new RegExp(String.raw`\b(${CODE})\s+${NUMBER}\b`, 'gi');
const CODE_LAST_RE = new RegExp(String.raw`\b${NUMBER}\s+(${CODE})\b`, 'gi');
const DOLLAR_RE = /\$\s*\d[\d,]*(?:\.\d{1,2})?\s*[kK]?/g;

export type MoneyHit = {
  start: number;
  end: number;
  currency: Currency;
  minMinor: number | null;
  maxMinor: number | null;
  perItem: boolean;
  approximate: boolean;
  upTo: boolean;
  atLeast: boolean;
  raw: string;
};

export type MoneyScan = {
  hits: MoneyHit[];
  conflict: boolean;
  ambiguousDollar: boolean;
  dollarRaws: string[];
};

export function toMinorUnits(whole: string, fraction?: string): number | null {
  if (!/^\d{1,3}(?:,\d{3})+$|^\d+$/.test(whole)) return null;
  const major = Number(whole.replace(/,/g, ''));
  if (!Number.isSafeInteger(major)) return null;
  const frac = fraction ?? '';
  if (frac.length > 2) return null;
  const fracNumber = frac.length === 0 ? 0 : Number(frac.padEnd(2, '0'));
  if (!Number.isSafeInteger(fracNumber)) return null;
  const minor = major * 100 + fracNumber;
  if (!Number.isSafeInteger(minor) || minor < 0 || minor > MAX_MINOR_UNITS) return null;
  return minor;
}

function windowHas(text: string, start: number, pattern: RegExp, before = 24): boolean {
  const slice = text.slice(Math.max(0, start - before), start);
  pattern.lastIndex = 0;
  return pattern.test(slice);
}

function buildHit(
  text: string,
  start: number,
  end: number,
  currency: Currency,
  firstMinor: number,
  secondMinor: number | null,
): MoneyHit {
  const after = text.slice(end, end + 24);
  const perItem = /\bper\b/i.test(after) || windowHas(text, start, /\bper\b/i, 8);
  const approximate = windowHas(
    text,
    start,
    /\b(approximately|approx\.?|around|about|roughly)\b|~/i,
    32,
  );
  const upTo = windowHas(text, start, /\bup to\b/i, 24);
  const atLeast = windowHas(text, start, /\bat least\b/i, 24);
  let minMinor: number | null = secondMinor == null ? firstMinor : Math.min(firstMinor, secondMinor);
  let maxMinor: number | null = secondMinor == null ? firstMinor : Math.max(firstMinor, secondMinor);
  if (upTo && secondMinor == null) {
    minMinor = null;
    maxMinor = firstMinor;
  } else if (atLeast && secondMinor == null) {
    minMinor = firstMinor;
    maxMinor = null;
  }
  if (approximate || perItem) {
    minMinor = null;
    maxMinor = null;
  }
  return {
    start,
    end,
    currency,
    minMinor,
    maxMinor,
    perItem,
    approximate,
    upTo: upTo && !perItem && !approximate,
    atLeast: atLeast && !perItem && !approximate && !upTo,
    raw: text.slice(start, end),
  };
}

export function scanMoney(text: string): MoneyScan {
  const occupied: Array<{ start: number; end: number }> = [];
  const hits: MoneyHit[] = [];

  for (const match of text.matchAll(RANGE_RE)) {
    const currency = match[1]?.toUpperCase() as Currency;
    const min = toMinorUnits(match[2] ?? '', match[3]);
    const max = toMinorUnits(match[4] ?? '', match[5]);
    if (min == null || max == null || match.index == null) continue;
    const start = match.index;
    const end = start + match[0].length;
    occupied.push({ start, end });
    hits.push(buildHit(text, start, end, currency, min, max));
  }

  const singles = [...text.matchAll(CODE_FIRST_RE), ...text.matchAll(CODE_LAST_RE)];
  singles.sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
  for (const match of singles) {
    if (match.index == null) continue;
    const start = match.index;
    const end = start + match[0].length;
    if (occupied.some((span) => start < span.end && end > span.start)) continue;
    const codeFirst = CURRENCIES.includes((match[1] ?? '').toUpperCase() as Currency);
    const currency = (codeFirst ? match[1] : match[3])?.toUpperCase() as Currency;
    const whole = codeFirst ? match[2] : match[1];
    const fraction = codeFirst ? match[3] : match[2];
    if (!currency || !whole) continue;
    const minor = toMinorUnits(whole, fraction);
    if (minor == null) continue;
    occupied.push({ start, end });
    hits.push(buildHit(text, start, end, currency, minor, null));
  }

  const comparable = hits
    .filter((hit) => !hit.perItem && !hit.approximate)
    .map((hit) => `${hit.currency}:${hit.minMinor ?? ''}:${hit.maxMinor ?? ''}`);
  const distinct = new Set(comparable);
  const perKeys = new Set(
    hits.filter((hit) => hit.perItem).map((hit) => `${hit.currency}:per`),
  );
  const conflict =
    distinct.size > 1 || (distinct.size === 1 && perKeys.size > 0) || perKeys.size > 1;

  const dollarRaws = [...text.matchAll(DOLLAR_RE)].map((match) => match[0]);
  const hasCode = new RegExp(String.raw`\b(${CODE})\b`, 'i').test(text);
  return {
    hits,
    conflict,
    ambiguousDollar: dollarRaws.length > 0 && !hasCode,
    dollarRaws,
  };
}

export function quoteSupportsAmount(
  quote: string,
  minor: number,
  role: 'min' | 'max',
): boolean {
  const scan = scanMoney(quote);
  if (scan.conflict || scan.hits.length !== 1) return false;
  const hit = scan.hits[0];
  if (!hit || hit.perItem || hit.approximate) return false;
  if (hit.upTo) return role === 'max' && hit.maxMinor === minor && hit.minMinor == null;
  if (hit.atLeast) return role === 'min' && hit.minMinor === minor && hit.maxMinor == null;
  if (hit.minMinor !== hit.maxMinor) {
    return role === 'min' ? hit.minMinor === minor : hit.maxMinor === minor;
  }
  return hit.minMinor === minor && hit.maxMinor === minor;
}

export function quoteSupportsCurrency(quote: string, currency: Currency, emailText: string): boolean {
  if (quote.includes(currency)) return true;
  if (!quote.includes('$')) return false;
  const found = new Set(
    [...emailText.matchAll(new RegExp(String.raw`\b(${CODE})\b`, 'g'))].map((match) => match[1]),
  );
  return found.size === 1 && found.has(currency);
}
