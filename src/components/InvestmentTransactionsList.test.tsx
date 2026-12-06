import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

/**
 * The list of one investment account's transactions on its own, through the
 * package's real slice against the fake backend: every column, "Not known" for
 * each null and never a zero, an empty security for a transaction without one,
 * each money value in its own currency, Previous and Next from the answer's
 * `meta` with no row twice, the date range, and the empty-range sentence. The
 * component takes the account's id as `accountId`. The tests find things by
 * roles, labels and the sentences of the contract; the markup is not fixed.
 */

vi.mock('./../config', async () => (await import('./../testing/fakeBackend')).configMock());
vi.mock('@clarion-app/frontend-base', async () => (await import('./../testing/fakeBackend')).frontendBaseMock());

import { fakeBackend, fixtures } from '../testing/fakeBackend';
import { renderAtRoute } from '../testing/renderWithStore';
import { InvestmentTransactionsList } from './InvestmentTransactionsList';

const PATH = '/clarion-app/plaid-integration/investments';
const ACCOUNT = 'inv-acc-uuid-1';

const flat = (element: Element | null | undefined): string => (element?.textContent ?? '').replace(/\s+/g, ' ').trim();
const calls = () => fakeBackend.calls('GET', '/investments/transactions');
const lastParams = () => calls()[calls().length - 1]?.params ?? {};

const renderList = () => renderAtRoute(<InvestmentTransactionsList accountId={ACCOUNT} />, PATH);

/** The column headers of the transactions table, and its body rows. */
async function table(): Promise<{ headers: string[]; rows: HTMLElement[] }> {
  const found = await screen.findAllByRole('columnheader');
  const headers = found.map((h) => flat(h));
  const rows = screen.getAllByRole('row').slice(1) as HTMLElement[];
  return { headers, rows };
}

/** The text of the cell of `row` under the header matching `name`. */
function cell(headers: string[], row: HTMLElement, name: RegExp): string {
  const index = headers.findIndex((h) => name.test(h));
  if (index < 0) throw new Error(`no column named ${name}; columns are ${JSON.stringify(headers)}`);
  const cells = within(row).getAllByRole('cell');
  return flat(cells[index]);
}

function serve(all: Array<{ date: string }>): void {
  fakeBackend.on('GET', '/investments/transactions', (request) => fixtures.investmentTransactionsReply(all, request));
}

describe('InvestmentTransactionsList', () => {
  beforeEach(() => fakeBackend.reset());

  it('asks for the account\'s transactions only, and shows every column of a row', async () => {
    serve([fixtures.investmentTransaction()]);

    renderList();

    const { headers, rows } = await table();
    expect(calls()).toHaveLength(1);
    expect(calls()[0].params.account_id).toBe(ACCOUNT);
    expect(rows).toHaveLength(1);
    for (const column of [/date/i, /type/i, /security/i, /description/i, /quantity/i, /price/i, /amount/i, /fees/i, /currency/i]) {
      expect(headers.some((h) => column.test(h)), `a ${column} column`).toBe(true);
    }
    const row = rows[0];
    expect(cell(headers, row, /date/i)).toContain('2026-12-05');
    expect(cell(headers, row, /type/i)).toContain('buy');
    expect(cell(headers, row, /security/i)).toContain('Fixture Index Fund');
    expect(cell(headers, row, /security/i)).toContain('FIXF');
    expect(cell(headers, row, /description/i)).toContain('BUY Fixture Index Fund');
    expect(cell(headers, row, /quantity/i)).toContain('2.50');
    expect(cell(headers, row, /price/i)).toContain('101.00');
    expect(cell(headers, row, /amount/i)).toContain('$252.50');
    expect(cell(headers, row, /fees/i)).toContain('$0.50');
    expect(cell(headers, row, /currency/i)).toContain('USD');
  });

  it('shows "Not known" for each null and never a zero in its place', async () => {
    serve([fixtures.investmentTransaction({ type: null, subtype: null, description: null, quantity: null, price: null, amount: null, fees: null })]);

    renderList();

    const { headers, rows } = await table();
    const row = rows[0];
    for (const column of [/type/i, /description/i, /quantity/i, /price/i, /amount/i, /fees/i]) {
      expect(cell(headers, row, column), `${column}`).toContain('Not known');
    }
    expect(flat(row)).not.toMatch(/\$0(\.00)?(?![\d,])/);
    expect(flat(row)).not.toMatch(/(^|\s)0\.00(\s|$)/);
  });

  it('shows a known zero fee as a zero, not as "Not known"', async () => {
    serve([fixtures.investmentTransaction({ fees: '0.000000' })]);

    renderList();

    const { headers, rows } = await table();
    expect(cell(headers, rows[0], /fees/i)).toContain('$0.00');
    expect(cell(headers, rows[0], /fees/i)).not.toContain('Not known');
  });

  it('leaves the security empty for a transaction without one', async () => {
    serve([fixtures.investmentTransaction({ security: null, type: 'fee', subtype: 'management fee', description: 'Account fee' })]);

    renderList();

    const { headers, rows } = await table();
    expect(cell(headers, rows[0], /security/i)).toBe('');
    expect(cell(headers, rows[0], /description/i)).toContain('Account fee');
    expect(flat(rows[0])).not.toContain('Unknown security');
  });

  it('shows each money value in the transaction\'s own currency, an unofficial code as given', async () => {
    serve([
      fixtures.investmentTransaction({ id: 'tx-eur', date: '2026-12-05', currency_code: 'EUR', amount: '200.000000', fees: '1.000000' }),
      fixtures.investmentTransaction({
        id: 'tx-btc', date: '2026-12-04', currency_code: 'BTC', currency_is_official: false, amount: '37.080000', fees: '0.000000',
        security: fixtures.security({ id: 'sec-btc', name: 'Bitcoin', ticker_symbol: 'BTC', type: 'cryptocurrency', currency_code: 'BTC', currency_is_official: false }),
      }),
    ]);

    renderList();

    const { headers, rows } = await table();
    expect(rows).toHaveLength(2);
    expect(cell(headers, rows[0], /amount/i)).toContain('€200.00');
    expect(cell(headers, rows[0], /amount/i)).not.toContain('$');
    expect(flat(rows[1])).toContain('BTC');
    expect(flat(rows[1])).not.toContain('$');
  });

  it('lists the transactions in the order the server sent them, newest first', async () => {
    serve(fixtures.investmentTransactions(5));

    renderList();

    const { headers, rows } = await table();
    expect(rows.map((r) => cell(headers, r, /date/i).slice(0, 10))).toEqual(['2026-12-05', '2026-12-04', '2026-12-03', '2026-12-02', '2026-12-01']);
    expect(rows.map((r) => cell(headers, r, /description/i))).toEqual(['Order 1', 'Order 2', 'Order 3', 'Order 4', 'Order 5']);
  });

  it('pages with Previous and Next from the answer\'s meta and shows no row twice', async () => {
    serve(fixtures.investmentTransactions(60));
    const user = userEvent.setup();

    renderList();

    const first = await table();
    expect(first.rows).toHaveLength(50);
    expect(screen.getByRole('button', { name: /previous/i })).toBeDisabled();
    const seen = first.rows.map((r) => cell(first.headers, r, /description/i));

    await user.click(screen.getByRole('button', { name: /next/i }));
    await waitFor(() => expect(lastParams().page).toBe('2'));
    await waitFor(() => expect(screen.getAllByRole('row').slice(1)).toHaveLength(10));
    const second = await table();
    seen.push(...second.rows.map((r) => cell(second.headers, r, /description/i)));
    expect(seen).toHaveLength(60);
    expect(new Set(seen).size, 'no row twice across the two pages').toBe(60);
    expect(screen.getByRole('button', { name: /next/i })).toBeDisabled();
    expect(lastParams().account_id).toBe(ACCOUNT);

    await user.click(screen.getByRole('button', { name: /previous/i }));
    await waitFor(() => expect(lastParams().page).toBe('1'));
    await waitFor(() => expect(screen.getAllByRole('row').slice(1)).toHaveLength(50));
  });

  it('asks for a date range and starts again from the first page', async () => {
    serve(fixtures.investmentTransactions(60));
    const user = userEvent.setup();
    renderList();
    await table();
    await user.click(screen.getByRole('button', { name: /next/i }));
    await waitFor(() => expect(lastParams().page).toBe('2'));

    fireEvent.change(screen.getByLabelText(/^from$/i), { target: { value: '2026-11-20' } });
    fireEvent.change(screen.getByLabelText(/^to$/i), { target: { value: '2026-11-25' } });

    await waitFor(() => expect(lastParams().from).toBe('2026-11-20'));
    await waitFor(() => expect(lastParams().to).toBe('2026-11-25'));
    await waitFor(() => expect(lastParams().page ?? '1').toBe('1'));
    const { headers, rows } = await table();
    expect(rows).toHaveLength(6);
    expect(rows.map((r) => cell(headers, r, /date/i).slice(0, 10))).toEqual(['2026-11-25', '2026-11-24', '2026-11-23', '2026-11-22', '2026-11-21', '2026-11-20']);
  });

  it('says so when the range holds nothing', async () => {
    serve(fixtures.investmentTransactions(3));
    renderList();
    await table();

    fireEvent.change(screen.getByLabelText(/^from$/i), { target: { value: '2020-01-01' } });
    fireEvent.change(screen.getByLabelText(/^to$/i), { target: { value: '2020-01-31' } });

    expect(await screen.findByText('No investment transactions in this range.')).toBeInTheDocument();
  });

  it('says the same for an account with no transactions at all, and shows no rows', async () => {
    renderList();

    expect(await screen.findByText('No investment transactions in this range.')).toBeInTheDocument();
    expect(screen.queryAllByRole('row').filter((r) => within(r).queryAllByRole('cell').length > 0)).toHaveLength(0);
  });
});
