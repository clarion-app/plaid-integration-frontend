/**
 * Formats a money value that arrives as a decimal string (contracts/api.md:
 * money is never a JSON number). The string is handed to Intl.NumberFormat
 * as is, which formats decimal strings exactly; it is never parsed into a
 * float and no arithmetic is done on it. Each value uses its own currency, so
 * nothing here can mix currencies.
 */

const LOCALE = 'en-US';
const MINUS = '−';

/** Strip a leading sign without touching the digits. */
function magnitude(value: string): { negative: boolean; digits: string } {
  const trimmed = value.trim();
  if (trimmed.startsWith('-')) return { negative: true, digits: trimmed.slice(1) };
  if (trimmed.startsWith('+')) return { negative: false, digits: trimmed.slice(1) };
  return { negative: false, digits: trimmed };
}

/** The magnitude of `value` in `currency`, e.g. "$1,234.56", "CA$5.00". */
export function formatMoney(value: string, currency: string | null): string {
  const { digits } = magnitude(value);
  // Intl.NumberFormat formats a numeric string exactly (no float conversion).
  const exact = digits as unknown as number;

  if (currency) {
    try {
      return new Intl.NumberFormat(LOCALE, { style: 'currency', currency }).format(exact);
    } catch {
      // A code Intl does not accept (an unofficial currency): number + code.
    }
  }

  const number = new Intl.NumberFormat(LOCALE, { minimumFractionDigits: 2, maximumFractionDigits: 4 }).format(exact);
  return currency ? `${number} ${currency}` : number;
}

export interface MoneyProps {
  value: string | null | undefined;
  currency: string | null | undefined;
  /**
   * 'out' renders "−$42.15", 'in' renders "+$10.00" (transactions, research
   * R4). Without it the stored sign is kept (balances).
   */
  direction?: 'in' | 'out';
  className?: string;
}

export function Money({ value, currency, direction, className }: MoneyProps) {
  if (value === null || value === undefined || value === '') {
    return <span className={className}>—</span>;
  }

  const formatted = formatMoney(value, currency ?? null);
  let sign = '';
  if (direction === 'out') sign = MINUS;
  else if (direction === 'in') sign = '+';
  else if (magnitude(value).negative) sign = MINUS;

  return (
    <span className={className} data-direction={direction}>
      {sign}
      {formatted}
    </span>
  );
}

export default Money;
