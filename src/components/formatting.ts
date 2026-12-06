/** Display helpers that never print "null"/"undefined". */

export function formatTimestamp(iso: string | null | undefined): string {
  if (!iso) return 'Never';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString();
}

export function text(value: string | null | undefined): string {
  return value ?? '';
}

/** "FOOD_AND_DRINK" → "Food and drink". */
export function humanizeCategory(value: string | null | undefined): string {
  if (!value) return '';
  const words = value.toLowerCase().split('_').join(' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** "in_store" → "In store", "VERY_HIGH" → "Very high" (channel, counterparty type, confidence). */
export function humanize(value: string | null | undefined): string {
  return humanizeCategory(value);
}

/** A UTC instant shown in the browser's time zone; null in, or an unreadable value, gives null out. */
export function formatDateTime(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleString();
}

const BARE_HOST = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i;

/**
 * The address a website value may link to: a bare host becomes https://host/,
 * an http(s) address that parses is kept, and anything else gives null (the
 * value is then shown as plain text).
 */
export function safeWebsiteHref(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (BARE_HOST.test(trimmed)) return `https://${trimmed}/`;
  if (!/^https?:\/\//i.test(trimmed)) return null;
  try {
    const url = new URL(trimmed);
    return url.protocol === 'http:' || url.protocol === 'https:' ? trimmed : null;
  } catch {
    return null;
  }
}

const DECIMAL_STRING = /^([+-]?)(\d+)(?:\.(\d+))?$/;

/**
 * A decimal string as people read it: thousands grouped, trailing zeros past
 * the second decimal dropped, at least two decimals kept, the sign kept.
 * Works on the digits of the string and never converts it to a number, so a
 * value a double cannot hold comes out digit for digit. A value that is not a
 * plain decimal string is returned as it was given.
 */
export function formatDecimal(value: string): string {
  const match = DECIMAL_STRING.exec(value.trim());
  if (!match) return value;

  const [, sign, rawInteger, rawFraction = ''] = match;
  const integer = rawInteger.replace(/^0+(?=\d)/, '');
  const grouped = integer.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const fraction = rawFraction.replace(/0+$/, '').padEnd(2, '0');

  return `${sign === '-' ? '\u2212' : ''}${grouped}.${fraction}`;
}

/** A `Y-m-d` date as the browser shows a date, with no time-zone shift; anything else is returned as given. */
export function formatDate(value: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return value;
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3])).toLocaleDateString();
}
