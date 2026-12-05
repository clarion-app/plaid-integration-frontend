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
