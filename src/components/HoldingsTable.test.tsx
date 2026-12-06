import React from 'react';
import { describe, it, expect } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

import { fixtures } from '../testing/fakeBackend';
import { HoldingsTable } from './HoldingsTable';
import type { HoldingType } from '../types';

/**
 * The holdings table on its own: one row per holding, each value through the
 * holding's own currency, every null as "Not known" and never as zero, and no
 * total anywhere.
 */

const RECEIVED = '2026-12-06T09:00:00Z';

const holdings = () => fixtures.awkwardBrokerage().holdings as HoldingType[];

const renderTable = (list: HoldingType[], receivedAt: string | null = RECEIVED) =>
  render(
    <MemoryRouter>
      <HoldingsTable holdings={list} receivedAt={receivedAt} />
    </MemoryRouter>,
  );

const bodyRows = () => screen.getAllByRole('row').slice(1);
const rowText = (row: HTMLElement) => (row.textContent ?? '').replace(/\s+/g, ' ');

describe('HoldingsTable', () => {
  it('draws one row per holding, the two lots of one security as two rows', () => {
    renderTable(holdings());

    expect(bodyRows()).toHaveLength(6);
    expect(bodyRows().filter((r) => rowText(r).includes('Fixture Index Fund'))).toHaveLength(2);
  });

  it('shows every value of a holding: name, ticker, type, quantity, price, date, value, cost basis', () => {
    renderTable([fixtures.holding()]);

    const text = rowText(bodyRows()[0]);
    for (const part of ['Fixture Index Fund', 'FIXF', 'mutual fund', '10.00', '100.00', '$1,000.00', '$800.00']) {
      expect(text, part).toContain(part);
    }
    expect(text).toMatch(/2026|12\/5\/2026|Dec/);
  });

  it('shows each money value in the holding\'s own currency, an unofficial code as given', () => {
    renderTable(holdings());

    const euro = bodyRows().find((r) => rowText(r).includes('Euro Bond'));
    const crypto = bodyRows().find((r) => rowText(r).includes('Bitcoin'));
    const dollars = bodyRows().find((r) => rowText(r).includes('Fixture Index Fund'));
    expect(euro && rowText(euro)).toContain('€200.00');
    expect(euro && rowText(euro)).not.toContain('$');
    expect(crypto && rowText(crypto)).toContain('BTC');
    expect(crypto && rowText(crypto)).toContain('0.000412');
    expect(dollars && rowText(dollars)).toContain('$1,000.00');
  });

  it('shows "Not known" for a missing cost basis, price and price date, and no zero in their place', () => {
    renderTable([fixtures.holding({ security: null, quantity: '7.0000000000', price: null, price_as_of: null, value: '70.000000', cost_basis: null })]);

    const text = rowText(bodyRows()[0]);
    expect((text.match(/Not known/g) ?? []).length).toBeGreaterThanOrEqual(3);
    expect(text).not.toMatch(/\$0(\.00)?(?![\d,])/);
    expect(text).not.toMatch(/(^|\s)0(\.00)?(\s|$)/);
    expect(text).toContain('Unknown security');
  });

  it('names an unnamed security by its ticker, and a security with neither "Unknown security"', () => {
    renderTable([
      fixtures.holding({ security: fixtures.security({ name: null, ticker_symbol: 'ONLYTICK' }) }),
      fixtures.holding({ security: fixtures.security({ name: null, ticker_symbol: null }) }),
    ]);

    expect(rowText(bodyRows()[0])).toContain('ONLYTICK');
    expect(rowText(bodyRows()[1])).toContain('Unknown security');
  });

  it('adds nothing up: no total row, no total word, no sum of the values', () => {
    renderTable(holdings());

    expect(screen.queryByText(/total/i)).not.toBeInTheDocument();
    expect(bodyRows()).toHaveLength(6);
    // 1000 + 252.5 + 300 + 70 + 200 in dollars and euros together would be 1,822.50.
    expect(document.body.textContent).not.toContain('1,822.50');
    expect(document.body.textContent).not.toContain('1,822.5');
  });

  it('says "No holdings" for an empty set that was received, and "Holdings not received yet" for one that was not', () => {
    const { unmount } = renderTable([], RECEIVED);
    expect(screen.getByText('No holdings')).toBeInTheDocument();
    expect(screen.queryByText('Holdings not received yet')).not.toBeInTheDocument();
    unmount();

    renderTable([], null);
    expect(screen.getByText('Holdings not received yet')).toBeInTheDocument();
    expect(screen.queryByText('No holdings')).not.toBeInTheDocument();
  });

  it('gives the table headers for the columns', () => {
    renderTable(holdings());
    const header = within(screen.getAllByRole('row')[0]);
    for (const name of [/security/i, /ticker/i, /quantity/i, /price/i, /value/i, /cost basis/i, /currency/i]) {
      expect(header.getAllByText(name).length, String(name)).toBeGreaterThan(0);
    }
  });
});
