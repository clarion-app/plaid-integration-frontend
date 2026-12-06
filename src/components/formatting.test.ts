import { describe, it, expect } from 'vitest';
import { formatDecimal } from './formatting';

/**
 * formatDecimal works on the decimal string the API sends and never goes
 * through a float: a value a double cannot hold must come out digit for digit.
 */
describe('formatDecimal', () => {
  it('keeps a tiny quantity exactly, with no exponent and no rounding', () => {
    expect(formatDecimal('0.0000000092')).toBe('0.0000000092');
  });

  it('trims trailing zeros but keeps two decimals, and keeps the sign', () => {
    const out = formatDecimal('-12.5000000000');
    expect(out.replace('−', '-')).toBe('-12.50');
  });

  it('groups the thousands of a value no float can hold, digit for digit', () => {
    expect(formatDecimal('12345678901234567890.1234567890')).toBe('12,345,678,901,234,567,890.123456789');
  });

  it('shows a whole number with two decimals and a plain small value as given', () => {
    expect(formatDecimal('10.0000000000')).toBe('10.00');
    expect(formatDecimal('0.0004120000')).toBe('0.000412');
    expect(formatDecimal('1000.5000000000')).toBe('1,000.50');
  });

  it('is not the float answer', () => {
    expect(formatDecimal('9007199254740993')).toBe('9,007,199,254,740,993.00');
  });
});
