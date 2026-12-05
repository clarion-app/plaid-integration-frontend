import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';

/**
 * T036 — the Transactions screen, unfiltered (contracts/api.md
 * §GET /transactions; FR-014, FR-017; research R4, R7). Money arrives as
 * decimal strings with a per-row currency and a derived direction.
 */

vi.mock('./config', async () => (await import('./testing/fakeBackend')).configMock());
vi.mock('@clarion-app/frontend-base', async () => (await import('./testing/fakeBackend')).frontendBaseMock());

import { fakeBackend, fixtures } from './testing/fakeBackend';
import { renderAtRoute } from './testing/renderWithStore';
import { Transactions } from './Transactions';

const PATH = '/clarion-app/plaid-integration/transactions';
const MINUS = '−';

/** The row (role "row") whose text includes `name`. */
async function rowFor(name: string): Promise<HTMLElement> {
  return waitFor(() => {
    const row = screen.queryAllByRole('row').find((r) => (r.textContent ?? '').includes(name));
    if (!row) throw new Error(`no row (role "row") shows "${name}"`);
    return row;
  });
}

const rows = [
  fixtures.transaction(),
  fixtures.transaction({
    id: 'tx-uuid-2', name: 'Fixture Refund', merchant_name: 'Fixture Store', amount: '-10.0000', direction: 'in',
    date: '2026-11-30', category_primary: 'TRANSFER_IN', category_detailed: 'TRANSFER_IN_DEPOSIT',
  }),
  fixtures.transaction({
    id: 'tx-uuid-3', name: 'Fixture Maple Cafe', merchant_name: 'Maple Cafe', amount: '5.0000', direction: 'out',
    currency_code: 'CAD', account_id: 'acc-uuid-2', account_name: 'Travel Card', date: '2026-11-29', pending: true,
  }),
  fixtures.transaction({
    id: 'tx-uuid-4', name: 'Fixture Bare', merchant_name: null, amount: '1.0000', direction: 'out',
    category_primary: null, category_detailed: null, date: '2026-11-28',
  }),
];

describe('Transactions (unfiltered)', () => {
  beforeEach(() => {
    fakeBackend.reset();
  });

  it('shows date, description, merchant, account, category and amount per row', async () => {
    fakeBackend.on('GET', '/transactions', { status: 200, data: fixtures.page(rows) });

    renderAtRoute(<Transactions />, PATH);

    const coffee = await rowFor('Fixture Coffee Shop');
    expect(coffee.textContent).toContain('2026-12-01');
    expect(coffee.textContent).toContain('Fixture Roasters');
    expect(coffee.textContent).toContain('Checking');
    expect(coffee.textContent).toMatch(/FOOD_AND_DRINK|food and drink/i);
    expect(fakeBackend.calls('GET', '/transactions')).toHaveLength(1);
  });

  it('renders direction distinctly: money out with a minus, money in with a plus', async () => {
    fakeBackend.on('GET', '/transactions', { status: 200, data: fixtures.page(rows) });

    renderAtRoute(<Transactions />, PATH);

    expect((await rowFor('Fixture Coffee Shop')).textContent).toContain(`${MINUS}$42.15`);
    expect((await rowFor('Fixture Refund')).textContent).toContain('+$10.00');
  });

  it('shows the pending badge only on pending rows', async () => {
    fakeBackend.on('GET', '/transactions', { status: 200, data: fixtures.page(rows) });

    renderAtRoute(<Transactions />, PATH);

    expect((await rowFor('Fixture Maple Cafe')).textContent).toMatch(/pending/i);
    expect((await rowFor('Fixture Coffee Shop')).textContent).not.toMatch(/pending/i);
  });

  it('shows the currency per row and never adds amounts across currencies', async () => {
    fakeBackend.on('GET', '/transactions', { status: 200, data: fixtures.page(rows) });

    renderAtRoute(<Transactions />, PATH);

    const cad = await rowFor('Fixture Maple Cafe');
    expect(cad.textContent).toContain('5.00');
    expect(cad.textContent).toMatch(/CA\$|CAD/);
    expect(cad.textContent).not.toMatch(/US\$|USD/);
    expect(cad.textContent).toContain('Travel Card');

    // No figure that mixes the CAD row with the USD rows.
    const text = document.body.textContent ?? '';
    for (const mixed of ['47.15', '37.15', '57.15', '48.15', '38.15', '58.15']) {
      expect(text).not.toContain(mixed);
    }
  });

  it('a row with no merchant and no category renders blank cells, not "null" or "undefined"', async () => {
    fakeBackend.on('GET', '/transactions', { status: 200, data: fixtures.page(rows) });

    renderAtRoute(<Transactions />, PATH);

    const bare = await rowFor('Fixture Bare');
    expect(bare.textContent).not.toMatch(/null|undefined|NaN/);
    expect(document.body.textContent).not.toMatch(/null|undefined|NaN/);
  });

  it('shows an empty state when there are no transactions', async () => {
    fakeBackend.on('GET', '/transactions', { status: 200, data: fixtures.page([]) });

    renderAtRoute(<Transactions />, PATH);

    expect(await screen.findByText(/no transactions/i)).toBeInTheDocument();
    await waitFor(() => expect(fakeBackend.calls('GET', '/transactions')).toHaveLength(1));
  });
});
