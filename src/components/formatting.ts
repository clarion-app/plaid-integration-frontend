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
