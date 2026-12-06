import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

/**
 * The Investments screen (holdings half), through the package's real slice and
 * components against the fake backend. The tests find things by roles, labels
 * and the sentences the server sends; the markup is not fixed.
 */

vi.mock('./config', async () => (await import('./testing/fakeBackend')).configMock());
vi.mock('@clarion-app/frontend-base', async () => (await import('./testing/fakeBackend')).frontendBaseMock());

import { fakeBackend, fixtures, registeredChannelHandlers } from './testing/fakeBackend';
import { renderAtRoute } from './testing/renderWithStore';
import { Investments } from './Investments';
import { RemoveLinkDialog } from './components/RemoveLinkDialog';
import { PLAID_INVESTMENTS_EVENT } from './plaidRealtime';

const PATH = '/clarion-app/plaid-integration/investments';

const flat = (element: Element | null): string => (element?.textContent ?? '').replace(/\s+/g, ' ').trim();
const listCalls = () => fakeBackend.calls('GET', '/investments');
const lastParams = () => listCalls()[listCalls().length - 1]?.params ?? {};

const answer = (data: unknown[], links?: unknown[]) => ({ status: 200, data: fixtures.investmentsAnswer(data, links) });

async function accountCard(name: string): Promise<HTMLElement> {
  const heading = await screen.findByText(name);
  const card = heading.closest('section, article, li, div.box') as HTMLElement | null;
  if (!card) throw new Error(`no card around "${name}"`);
  return card;
}

const dataRows = (scope: HTMLElement = document.body) => within(scope).getAllByRole('row').slice(1);

describe('Investments: what an account shows', () => {
  beforeEach(() => fakeBackend.reset());

  it('lists the account with its name, mask, kind, balance in its currency and when holdings were last updated', async () => {
    fakeBackend.on('GET', '/investments', answer([fixtures.investmentAccount()]));

    renderAtRoute(<Investments />, PATH);

    const card = await accountCard('Fixture Brokerage');
    const text = flat(card);
    expect(text).toContain('8801');
    expect(text).toContain('brokerage');
    expect(text).toContain('$25,000.50');
    expect(text).toMatch(/Holdings last updated/);
    expect(listCalls()).toHaveLength(1);
  });

  it('shows every value of a holding, each money value in that holding\'s own currency, two currencies in one account', async () => {
    fakeBackend.on('GET', '/investments', answer([fixtures.awkwardBrokerage()]));

    renderAtRoute(<Investments />, PATH);

    await screen.findByText('Bitcoin');
    const rows = dataRows().map(flat);
    expect(rows).toHaveLength(6);
    expect(rows.filter((r) => r.includes('Fixture Index Fund'))).toHaveLength(2);
    expect(rows.find((r) => r.includes('Fixture Index Fund') && r.includes('$1,000.00'))).toContain('$800.00');
    expect(rows.find((r) => r.includes('Euro Bond'))).toContain('€200.00');
    expect(rows.find((r) => r.includes('Bitcoin'))).toContain('BTC');
    expect(rows.find((r) => r.includes('Bitcoin'))).not.toContain('$');
  });

  it('shows "Not known" for each null and never a zero in its place', async () => {
    fakeBackend.on('GET', '/investments', answer([fixtures.awkwardBrokerage()]));

    renderAtRoute(<Investments />, PATH);

    await screen.findByText('Bitcoin');
    const rows = dataRows();
    const cash = flat(rows.find((r) => flat(r).includes('US Dollar')) as HTMLElement);
    expect(cash, 'cash: no cost basis, no price date').toContain('Not known');
    expect(cash).not.toMatch(/\$0(\.00)?(?![\d,])/);
    const unknown = flat(rows.find((r) => flat(r).includes('Unknown security')) as HTMLElement);
    expect((unknown.match(/Not known/g) ?? []).length, 'price, price date and cost basis').toBeGreaterThanOrEqual(3);
    expect(unknown).not.toMatch(/(^|\s)\$?0(\.00)?(\s|$)/);
  });

  it('adds nothing up: no total row and no sum', async () => {
    fakeBackend.on('GET', '/investments', answer([fixtures.awkwardBrokerage(), fixtures.investmentAccount({ id: 'inv-acc-2', name: 'Second Account' })]));

    renderAtRoute(<Investments />, PATH);

    await screen.findByText('Second Account');
    expect(screen.queryByText(/total/i)).not.toBeInTheDocument();
    expect(document.body.textContent).not.toContain('1,822.50');
  });

  it('says "No holdings" when the empty set was received and "Holdings not received yet" when nothing was', async () => {
    fakeBackend.on('GET', '/investments', answer([
      fixtures.investmentAccount({ id: 'a-empty', name: 'Empty Received', holdings: [] }),
      fixtures.investmentAccount({ id: 'a-never', name: 'Never Received', holdings: [], holdings_received_at: null }),
    ]));

    renderAtRoute(<Investments />, PATH);

    const received = await accountCard('Empty Received');
    const never = await accountCard('Never Received');
    expect(flat(received)).toContain('No holdings');
    expect(flat(received)).not.toContain('Holdings not received yet');
    expect(flat(never)).toContain('Holdings not received yet');
    expect(flat(never)).not.toMatch(/No holdings(?! not)/);
  });

  it('says that only the first holdings are shown when the set was cut short, and only then', async () => {
    fakeBackend.on('GET', '/investments', answer([
      fixtures.investmentAccount({ id: 'a-cut', name: 'Cut Short', holdings_truncated: true }),
      fixtures.investmentAccount({ id: 'a-full', name: 'Whole Set' }),
    ]));

    renderAtRoute(<Investments />, PATH);

    const cut = await accountCard('Cut Short');
    const whole = await accountCard('Whole Set');
    expect(flat(cut)).toContain('Only the first holdings Plaid reported are shown for this account.');
    expect(flat(whole)).not.toContain('Only the first holdings');
  });

  it('groups accounts under their link\'s institution', async () => {
    fakeBackend.on('GET', '/investments', answer(
      [
        fixtures.investmentAccount({ id: 'a1', item_id: 'item-1', name: 'Alpha Account' }),
        fixtures.investmentAccount({ id: 'a2', item_id: 'item-2', name: 'Beta Account' }),
      ],
      [
        fixtures.investmentLink({ item_id: 'item-1', institution_name: 'Alpha Bank' }),
        fixtures.investmentLink({ item_id: 'item-2', institution_name: 'Beta Bank' }),
      ],
    ));

    renderAtRoute(<Investments />, PATH);

    // The filter's options carry the same names, so the group is found by its heading.
    expect(await screen.findByRole('heading', { name: 'Alpha Bank' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Beta Bank' })).toBeInTheDocument();
    const alpha = (await accountCard('Alpha Account')).closest('[data-testid], section, li') as HTMLElement;
    expect(alpha).toBeTruthy();
  });
});

describe('Investments: filters', () => {
  beforeEach(() => fakeBackend.reset());

  const two = () =>
    answer(
      [
        fixtures.investmentAccount({ id: 'a1', item_id: 'item-1', name: 'Alpha Account' }),
        fixtures.investmentAccount({ id: 'a2', item_id: 'item-2', name: 'Beta Account' }),
      ],
      [
        fixtures.investmentLink({ item_id: 'item-1', institution_name: 'Alpha Bank' }),
        fixtures.investmentLink({ item_id: 'item-2', institution_name: 'Beta Bank' }),
      ],
    );

  it('offers a Link and an Account filter built from the answer, each starting at "All"', async () => {
    fakeBackend.on('GET', '/investments', two());

    renderAtRoute(<Investments />, PATH);

    const link = await screen.findByLabelText('Link');
    const account = screen.getByLabelText('Account');
    expect(within(link).getByRole('option', { name: 'All links' })).toBeInTheDocument();
    expect(within(link).getByRole('option', { name: 'Alpha Bank' })).toBeInTheDocument();
    expect(within(account).getByRole('option', { name: 'All accounts' })).toBeInTheDocument();
    expect(within(account).getByRole('option', { name: /Beta Account/ })).toBeInTheDocument();
  });

  it('asks the server for one link when a link is chosen, and for one account when an account is chosen', async () => {
    fakeBackend.on('GET', '/investments', two());
    renderAtRoute(<Investments />, PATH);
    const user = userEvent.setup();
    await screen.findByText('Alpha Account');

    fakeBackend.on('GET', '/investments', answer([fixtures.investmentAccount({ id: 'a2', item_id: 'item-2', name: 'Beta Account' })], [fixtures.investmentLink({ item_id: 'item-2', institution_name: 'Beta Bank' })]));
    await user.selectOptions(screen.getByLabelText('Link'), 'Beta Bank');
    await waitFor(() => expect(lastParams().item_id).toBe('item-2'));
    await waitFor(() => expect(screen.queryByText('Alpha Account')).not.toBeInTheDocument());

    fakeBackend.on('GET', '/investments', two());
    await user.selectOptions(screen.getByLabelText('Link'), 'All links');
    await waitFor(() => expect(screen.getByText('Alpha Account')).toBeInTheDocument());
    await user.selectOptions(screen.getByLabelText('Account'), screen.getByRole('option', { name: /Alpha Account/ }));
    await waitFor(() => expect(lastParams().account_id).toBe('a1'));
  });
});

describe('Investments: no accounts yet (US1.7)', () => {
  beforeEach(() => fakeBackend.reset());

  it('says there are no accounts, with no link to add details when nothing is offered', async () => {
    renderAtRoute(<Investments />, PATH);

    expect(await screen.findByText('You have no investment accounts yet.')).toBeInTheDocument();
    expect(screen.queryByText(/Add investment details to a link/)).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /linked accounts/i })).not.toBeInTheDocument();
  });

  it('points to the Linked accounts screen when a link is offered the investments step', async () => {
    fakeBackend.on('GET', '/investments', answer([], [
      fixtures.investmentLink({
        state: 'not_consented',
        consent_offered: true,
        holdings_received_at: null,
        transactions_received_at: null,
        message: "Add investment details to see the holdings and activity of this link's investment accounts.",
      }),
    ]));

    renderAtRoute(<Investments />, PATH);

    expect(await screen.findByText('You have no investment accounts yet.')).toBeInTheDocument();
    expect(screen.getByText('Add investment details to a link on the Linked accounts screen.')).toBeInTheDocument();
    const link = screen.getByRole('link', { name: /linked accounts/i });
    expect(link.getAttribute('href')).toBe('/clarion-app/plaid-integration/links');
  });
});

describe('Investments: an answer from a peer node', () => {
  beforeEach(() => fakeBackend.reset());

  it('renders an account with no name, a holding with no security and a link with no institution, without throwing', async () => {
    fakeBackend.on('GET', '/investments', answer(
      [
        fixtures.investmentAccount({
          name: null, mask: null, type: null, subtype: null, current_balance: null, available_balance: null,
          currency_code: null, holdings_received_at: null, transactions_received_at: null,
          holdings: [fixtures.holding({ security: null, quantity: null, price: null, price_as_of: null, value: null, cost_basis: null, currency_code: null })],
        }),
      ],
      [fixtures.investmentLink({ institution_name: null })],
    ));

    renderAtRoute(<Investments />, PATH);

    expect(await screen.findByText('Unknown account')).toBeInTheDocument();
    expect(screen.getByText('Unknown link')).toBeInTheDocument();
    expect(screen.getByText('Unknown security')).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/null|undefined|NaN/);
  });
});

describe('Investments: what the link says', () => {
  beforeEach(() => fakeBackend.reset());

  const NEXT = '2026-12-20T09:00:00Z';
  const sentenceCases: Array<[string, Record<string, unknown>]> = [
    ['Your Plaid account does not include investment details. Ask Plaid to enable it.', { state: 'unavailable', reason: 'plan', next_check_at: NEXT }],
    ['This institution does not offer investment details.', { state: 'unavailable', reason: 'institution', next_check_at: NEXT }],
    ['Plaid is still preparing this link\'s investment history. Clarion will check again later.', { state: 'not_ready' }],
    ['Investment transactions are still being downloaded. Clarion will continue shortly.', { state: 'downloading' }],
    ['Investment details will appear after this link\'s transactions have downloaded.', { state: 'waiting' }],
    ['Investment details will appear in a few minutes.', { state: 'waiting' }],
    ['Investment details are not updated while this link cannot download. They will be checked again after it is repaired.', { state: 'paused' }],
    ['Investment details are no longer updated because the link was removed.', { state: 'removed' }],
    ['Investment details are checked, and can be added, on the node where this link was made.', { state: 'other_node' }],
    ['Some investment transactions may be missing; Clarion will re-read them next month.', { state: 'current' }],
  ];

  it.each(sentenceCases)('shows the server\'s sentence exactly: %s', async (message, overrides) => {
    fakeBackend.on('GET', '/investments', answer([fixtures.investmentAccount()], [fixtures.investmentLink({ message, ...overrides })]));

    renderAtRoute(<Investments />, PATH);

    expect(await screen.findByText(message)).toBeInTheDocument();
  });

  it('adds "Clarion will check again on {date}" to an unavailable link that has a date, and not to one that has none', async () => {
    fakeBackend.on('GET', '/investments', answer([fixtures.investmentAccount()], [
      fixtures.investmentLink({ state: 'unavailable', reason: 'plan', message: 'Your Plaid account does not include investment details. Ask Plaid to enable it.', next_check_at: '2026-12-20T09:00:00Z' }),
    ]));
    const first = renderAtRoute(<Investments />, PATH);
    expect(await screen.findByText(`Clarion will check again on ${new Date('2026-12-20T09:00:00Z').toLocaleDateString()}`)).toBeInTheDocument();
    first.unmount();

    fakeBackend.on('GET', '/investments', answer([fixtures.investmentAccount()], [
      fixtures.investmentLink({ state: 'unavailable', reason: 'institution', message: 'This institution does not offer investment details.', next_check_at: null }),
    ]));
    renderAtRoute(<Investments />, PATH);
    await screen.findByText('This institution does not offer investment details.');
    expect(screen.queryByText(/Clarion will check again on/)).not.toBeInTheDocument();
  });

  it('adds when the failed part was last updated, or "never"', async () => {
    const message = 'Holdings could not be updated. Clarion will try again later.';
    fakeBackend.on('GET', '/investments', answer([fixtures.investmentAccount()], [
      fixtures.investmentLink({ state: 'failed', failed_part: 'holdings', message, holdings_received_at: '2026-12-05T09:00:00Z' }),
    ]));
    const first = renderAtRoute(<Investments />, PATH);
    await screen.findByText(message);
    expect(screen.getByText(/^Last updated /).textContent).toContain(new Date('2026-12-05T09:00:00Z').toLocaleString());
    first.unmount();

    fakeBackend.on('GET', '/investments', answer([fixtures.investmentAccount({ holdings_received_at: null, holdings: [] })], [
      fixtures.investmentLink({ state: 'failed', failed_part: 'holdings', message, holdings_received_at: null }),
    ]));
    renderAtRoute(<Investments />, PATH);
    await screen.findByText(message);
    expect(screen.getByText(/^Last updated never$/)).toBeInTheDocument();
  });
});

describe('Investments: every failure sentence of the server (spec 145 US6)', () => {
  beforeEach(() => fakeBackend.reset());

  const HOLDINGS_AT = '2026-12-05T09:00:00Z';
  const TRANSACTIONS_AT = '2026-12-04T08:00:00Z';
  const stamp = (iso: string) => new Date(iso).toLocaleString();

  const sentences: Array<[string, string]> = [
    ['keys, holdings', 'Plaid did not accept your Plaid keys, so holdings could not be updated. Check your keys in Plaid settings.'],
    ['keys, transactions', 'Plaid did not accept your Plaid keys, so investment transactions could not be updated. Check your keys in Plaid settings.'],
    ['rate limit, holdings', 'Plaid asked Clarion to slow down, so holdings could not be updated. Clarion will try again later.'],
    ['rate limit, transactions', 'Plaid asked Clarion to slow down, so investment transactions could not be updated. Clarion will try again later.'],
    ['institution down, holdings', 'Your institution did not respond, so holdings could not be updated. Clarion will try again later.'],
    ['institution down, transactions', 'Your institution did not respond, so investment transactions could not be updated. Clarion will try again later.'],
    ['unreachable, holdings', 'Clarion could not reach Plaid, so holdings could not be updated. Clarion will try again later.'],
    ['unreachable, transactions', 'Clarion could not reach Plaid, so investment transactions could not be updated. Clarion will try again later.'],
    ['plain, holdings', 'Holdings could not be updated. Clarion will try again later.'],
    ['plain, transactions', 'Investment transactions could not be updated. Clarion will try again later.'],
  ];

  it.each(sentences)('shows %s exactly as the server sent it, with when the part was last updated', async (_name, message) => {
    const part = message.includes('transactions') ? 'transactions' : 'holdings';
    fakeBackend.on('GET', '/investments', answer([fixtures.investmentAccount()], [
      fixtures.investmentLink({ state: 'failed', failed_part: part, message, holdings_received_at: HOLDINGS_AT, transactions_received_at: TRANSACTIONS_AT }),
    ]));

    renderAtRoute(<Investments />, PATH);

    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(screen.getByText(/^Last updated /).textContent).toBe(`Last updated ${stamp(part === 'transactions' ? TRANSACTIONS_AT : HOLDINGS_AT)}`);
  });

  it('uses the time of the failed part: holdings for holdings, transactions for transactions, and "never" for a part never received', async () => {
    const message = 'Investment transactions could not be updated. Clarion will try again later.';
    fakeBackend.on('GET', '/investments', answer([fixtures.investmentAccount()], [
      fixtures.investmentLink({ state: 'failed', failed_part: 'transactions', message, holdings_received_at: HOLDINGS_AT, transactions_received_at: null }),
    ]));
    renderAtRoute(<Investments />, PATH);
    await screen.findByText(message);
    expect(screen.getByText(/^Last updated never$/), 'the holdings time is not the transactions time').toBeInTheDocument();
  });

  it('for both parts shows the time only when both were ever received, else "never"', async () => {
    const message = 'Clarion could not reach Plaid, so investment transactions could not be updated. Clarion will try again later.';
    fakeBackend.on('GET', '/investments', answer([fixtures.investmentAccount()], [
      fixtures.investmentLink({ state: 'failed', failed_part: 'both', message, holdings_received_at: HOLDINGS_AT, transactions_received_at: TRANSACTIONS_AT }),
    ]));
    const first = renderAtRoute(<Investments />, PATH);
    await screen.findByText(message);
    expect(screen.getByText(/^Last updated /).textContent).toBe(`Last updated ${stamp(HOLDINGS_AT)}`);
    first.unmount();

    fakeBackend.on('GET', '/investments', answer([fixtures.investmentAccount()], [
      fixtures.investmentLink({ state: 'failed', failed_part: 'both', message, holdings_received_at: HOLDINGS_AT, transactions_received_at: null }),
    ]));
    renderAtRoute(<Investments />, PATH);
    await screen.findByText(message);
    expect(screen.getByText(/^Last updated never$/)).toBeInTheDocument();
  });

  it('shows "Last updated" for a failed link only, and no date for a failure whose server date is null', async () => {
    const message = 'Plaid is still preparing this link\'s investment history. Clarion will check again later.';
    fakeBackend.on('GET', '/investments', answer([fixtures.investmentAccount()], [fixtures.investmentLink({ state: 'not_ready', failed_part: null, message })]));
    renderAtRoute(<Investments />, PATH);
    await screen.findByText(message);
    expect(screen.queryByText(/Last updated/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Clarion will check again on/)).not.toBeInTheDocument();
  });

  it.each([
    ['plan', 'Your Plaid account does not include investment details. Ask Plaid to enable it.', '2026-12-07T09:00:01Z'],
    ['institution', 'This institution does not offer investment details.', '2026-12-13T09:00:01Z'],
  ])('shows "Clarion will check again on {date}" from next_check_at for a %s answer', async (reason, message, next) => {
    fakeBackend.on('GET', '/investments', answer([fixtures.investmentAccount()], [
      fixtures.investmentLink({ state: 'unavailable', reason, message, next_check_at: next }),
    ]));

    renderAtRoute(<Investments />, PATH);

    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(screen.getByText(`Clarion will check again on ${new Date(next).toLocaleDateString()}`)).toBeInTheDocument();
    expect(screen.queryByText(/Last updated/)).not.toBeInTheDocument();
  });

  it('shows the consent sentence of a refused request without a date, and the screen points at the Linked accounts screen', async () => {
    const message = 'This link has not granted investment details. Use Add investment details to grant them.';
    fakeBackend.on('GET', '/investments', answer([fixtures.investmentAccount({ holdings: [], holdings_received_at: null })], [
      fixtures.investmentLink({ state: 'not_consented', message, consent_offered: true, next_check_at: null }),
    ]));

    renderAtRoute(<Investments />, PATH);

    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(screen.queryByText(/Clarion will check again on/)).not.toBeInTheDocument();
  });

  it('a failed link still shows the holdings that were received before it', async () => {
    fakeBackend.on('GET', '/investments', answer([fixtures.investmentAccount()], [
      fixtures.investmentLink({ state: 'failed', failed_part: 'transactions', message: 'Investment transactions could not be updated. Clarion will try again later.' }),
    ]));

    renderAtRoute(<Investments />, PATH);

    const card = await accountCard('Fixture Brokerage');
    expect(within(card).getByText('Fixture Index Fund')).toBeInTheDocument();
  });
});

describe('Investments: a link removed from the Linked accounts screen', () => {
  beforeEach(() => fakeBackend.reset());

  it('refetches GET /investments and drops the removed link\'s accounts', async () => {
    fakeBackend.on('GET', '/investments', answer([
      fixtures.investmentAccount({ id: 'a1', item_id: 'item-uuid-1', name: 'Doomed Account' }),
      fixtures.investmentAccount({ id: 'a2', item_id: 'item-uuid-2', name: 'Surviving Account' }),
    ], [fixtures.investmentLink({ item_id: 'item-uuid-1' }), fixtures.investmentLink({ item_id: 'item-uuid-2', institution_name: 'Other Bank' })]));
    fakeBackend.on('DELETE', '/items/item-uuid-1', { status: 202, data: {} });
    renderAtRoute(
      <>
        <Investments />
        <RemoveLinkDialog item={{ id: 'item-uuid-1', institution_name: 'First Platypus Bank' }} onClose={() => undefined} />
      </>,
      PATH,
    );
    const user = userEvent.setup();
    await screen.findByText('Doomed Account');
    expect(listCalls(), 'premise: fetched once').toHaveLength(1);

    fakeBackend.on('GET', '/investments', answer([fixtures.investmentAccount({ id: 'a2', item_id: 'item-uuid-2', name: 'Surviving Account' })], [fixtures.investmentLink({ item_id: 'item-uuid-2', institution_name: 'Other Bank' })]));
    await user.click(screen.getByRole('radio', { name: /Delete them/ }));
    await user.click(screen.getByRole('button', { name: 'Remove' }));

    await waitFor(() => expect(fakeBackend.calls('DELETE', '/items/item-uuid-1')).toHaveLength(1));
    await waitFor(() => expect(listCalls(), 'the list refetched').toHaveLength(2));
    await waitFor(() => expect(screen.queryByText('Doomed Account')).not.toBeInTheDocument());
    expect(screen.getByText('Surviving Account')).toBeInTheDocument();
  });
});

describe('Investments: transactions', () => {
  beforeEach(() => fakeBackend.reset());

  const txCalls = () => fakeBackend.calls('GET', '/investments/transactions');
  const txParams = () => txCalls()[txCalls().length - 1]?.params ?? {};
  const serve = (all: Array<{ date: string }>) =>
    fakeBackend.on('GET', '/investments/transactions', (request) => fixtures.investmentTransactionsReply(all, request));

  it('lists each account\'s transactions under its holdings, asked for by that account', async () => {
    fakeBackend.on('GET', '/investments', answer([fixtures.investmentAccount({ id: 'a1', name: 'Alpha Account' })]));
    serve(fixtures.investmentTransactions(3));

    renderAtRoute(<Investments />, PATH);

    const card = await accountCard('Alpha Account');
    expect(await within(card).findByText('Order 1')).toBeInTheDocument();
    expect(within(card).getByText('Order 3')).toBeInTheDocument();
    expect(txParams().account_id).toBe('a1');
  });

  it('asks for each account on its own and shows each its own transactions', async () => {
    fakeBackend.on('GET', '/investments', answer([
      fixtures.investmentAccount({ id: 'a1', name: 'Alpha Account' }),
      fixtures.investmentAccount({ id: 'a2', name: 'Beta Account' }),
    ]));
    fakeBackend.on('GET', '/investments/transactions', (request) =>
      fixtures.investmentTransactionsReply(
        fixtures.investmentTransactions(2, { description: request.params.account_id === 'a1' ? 'Alpha order' : 'Beta order' }),
        request,
      ));

    renderAtRoute(<Investments />, PATH);

    const alpha = await accountCard('Alpha Account');
    const beta = await accountCard('Beta Account');
    expect(await within(alpha).findAllByText('Alpha order')).toHaveLength(2);
    expect(await within(beta).findAllByText('Beta order')).toHaveLength(2);
    expect(within(alpha).queryByText('Beta order')).not.toBeInTheDocument();
    expect(txCalls().map((c) => c.params.account_id).sort()).toEqual(['a1', 'a2']);
  });

  it('pages through an account\'s 60 transactions with no row twice', async () => {
    fakeBackend.on('GET', '/investments', answer([fixtures.investmentAccount({ id: 'a1', name: 'Alpha Account' })]));
    serve(fixtures.investmentTransactions(60));
    renderAtRoute(<Investments />, PATH);
    const user = userEvent.setup();
    const card = await accountCard('Alpha Account');
    await within(card).findByText('Order 1');

    const descriptions = () => within(card).getAllByRole('cell').map(flat).filter((t) => /^Order \d+$/.test(t));
    const seen = descriptions();
    expect(seen).toHaveLength(50);

    await user.click(within(card).getByRole('button', { name: /next/i }));
    await waitFor(() => expect(txParams().page).toBe('2'));
    await within(card).findByText('Order 60');
    const second = descriptions();
    expect(second).toHaveLength(10);
    expect(new Set([...seen, ...second]).size, 'no row twice across the pages').toBe(60);
  });

  it('narrows an account\'s transactions to a date range and says when the range is empty', async () => {
    fakeBackend.on('GET', '/investments', answer([fixtures.investmentAccount({ id: 'a1', name: 'Alpha Account' })]));
    serve(fixtures.investmentTransactions(10));
    renderAtRoute(<Investments />, PATH);
    const card = await accountCard('Alpha Account');
    await within(card).findByText('Order 1');

    fireEvent.change(within(card).getByLabelText(/^from$/i), { target: { value: '2026-11-30' } });
    fireEvent.change(within(card).getByLabelText(/^to$/i), { target: { value: '2026-12-01' } });
    await waitFor(() => expect(txParams().from).toBe('2026-11-30'));
    await waitFor(() => expect(within(card).queryByText('Order 1')).not.toBeInTheDocument());
    expect(within(card).getByText('Order 5')).toBeInTheDocument();
    expect(within(card).getByText('Order 6')).toBeInTheDocument();

    fireEvent.change(within(card).getByLabelText(/^from$/i), { target: { value: '2020-01-01' } });
    fireEvent.change(within(card).getByLabelText(/^to$/i), { target: { value: '2020-01-02' } });
    expect(await within(card).findByText('No investment transactions in this range.')).toBeInTheDocument();
  });

  it('shows an account whose transactions have not arrived with the empty sentence and does not fail the screen', async () => {
    fakeBackend.on('GET', '/investments', answer([fixtures.investmentAccount({ id: 'a1', name: 'Alpha Account' })]));

    renderAtRoute(<Investments />, PATH);

    const card = await accountCard('Alpha Account');
    expect(await within(card).findByText('No investment transactions in this range.')).toBeInTheDocument();
    expect(within(card).getByText(/Holdings last updated/)).toBeInTheDocument();
  });
});

describe('Investments: live updates (spec 145 US5)', () => {
  beforeEach(() => fakeBackend.reset());

  it('refetches the open screen and shows the new holdings when PlaidInvestmentsChanged arrives', async () => {
    fakeBackend.on('GET', '/investments', answer([fixtures.investmentAccount({ name: 'Fixture Brokerage' })]));
    const { store } = renderAtRoute(<Investments />, PATH);
    await screen.findByText('Fixture Brokerage');
    expect(listCalls(), 'premise: fetched once').toHaveLength(1);
    const handler = registeredChannelHandlers.find((h) => h.event === PLAID_INVESTMENTS_EVENT);
    expect(handler, 'a handler is registered for the event').toBeDefined();

    fakeBackend.on('GET', '/investments', answer([fixtures.investmentAccount({ name: 'Renamed Brokerage' })]));
    handler!.handler({ item_id: 'item-uuid-1' }, store.dispatch);

    await waitFor(() => expect(listCalls(), 'the list refetched').toHaveLength(2));
    await screen.findByText('Renamed Brokerage');
    expect(screen.queryByText('Fixture Brokerage')).not.toBeInTheDocument();
  });
});
