import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useLocation, useNavigationType } from 'react-router-dom';

/**
 * Spec 143 T033: the Recurring screen (contracts/frontend.md §Recurring.tsx;
 * FR-001..FR-007, SC-010), through the package's real slice and components
 * against the fake backend.
 *
 * Shapes the screen must have (the tests find things by these, because the
 * contract fixes the words but not the markup):
 *  - each stream is one element with data-testid="recurring-row", clickable
 *    anywhere in it; the two sections are data-testid="recurring-section-in" and
 *    "recurring-section-out" (each with its heading "Money in" / "Money out"
 *    and its empty sentence);
 *  - each link status is one data-testid="recurring-link-status";
 *  - the stream detail is data-testid="recurring-detail", with a "Back" button,
 *    one data-testid="recurring-detail-transaction" per transaction, and, when
 *    the stream is gone, a link named "Back to recurring payments";
 *  - the filters are labelled "Link", "Account" and "Show ended".
 */

vi.mock('./config', async () => (await import('./testing/fakeBackend')).configMock());
vi.mock('@clarion-app/frontend-base', async () => (await import('./testing/fakeBackend')).frontendBaseMock());

import { fakeBackend, fixtures, logoId, registeredChannelHandlers } from './testing/fakeBackend';
import { renderAtRoute } from './testing/renderWithStore';
import { plaidIntegrationApi } from './plaidIntegrationApi';
import { Recurring } from './Recurring';
import { RemoveLinkDialog } from './components/RemoveLinkDialog';
import { PLAID_RECURRING_EVENT } from './plaidRealtime';

const PATH = '/clarion-app/plaid-integration/recurring';

/** The rendered text with runs of whitespace collapsed to one space. */
const flat = (element: Element | null): string => (element?.textContent ?? '').replace(/\s+/g, ' ').trim();

function LocationProbe() {
  const location = useLocation();
  const navigationType = useNavigationType();
  return (
    <>
      <output data-testid="location">{`${location.pathname}${location.search}`}</output>
      <output data-testid="navigation-type">{navigationType}</output>
    </>
  );
}

const screenAt = (entry: string = PATH) =>
  renderAtRoute(
    <>
      <Recurring />
      <LocationProbe />
    </>,
    PATH,
    entry,
  );

const search = () => new URLSearchParams((screen.getByTestId('location').textContent ?? '').split('?')[1] ?? '');
const listCalls = () => fakeBackend.calls('GET', '/recurring');
const lastParams = () => listCalls()[listCalls().length - 1]?.params ?? {};

/** The row (data-testid="recurring-row") whose text includes `name`. */
async function rowFor(name: string): Promise<HTMLElement> {
  return waitFor(() => {
    const row = screen.queryAllByTestId('recurring-row').find((r) => (r.textContent ?? '').includes(name));
    if (!row) throw new Error(`no recurring row shows "${name}"`);
    return row;
  });
}

const salary = fixtures.recurringStream({
  id: 'stream-in-1', direction: 'in', description: 'ACME PAYROLL', merchant_name: 'Acme Payroll', frequency: 'biweekly',
  average_amount: '2500.5000', last_amount: '2510.0000', first_date: '2026-01-02', last_date: '2026-11-27', predicted_next_date: '2026-12-11',
  category_primary: 'INCOME', category_detailed: 'INCOME_WAGES',
});
const rent = fixtures.recurringStream({
  id: 'stream-out-1', description: 'BIG LANDLORD', merchant_name: 'Big Landlord', average_amount: '1200.0000', last_amount: '1200.0000',
  first_date: '2025-10-03', last_date: '2026-11-03', predicted_next_date: '2026-12-03',
});
const streaming = fixtures.recurringStream();

describe('Recurring: sections and rows', () => {
  beforeEach(() => fakeBackend.reset());

  it('lists "Money in" first and "Money out" second, each stream in its own section', async () => {
    fakeBackend.on('GET', '/recurring', { status: 200, data: fixtures.recurringList([rent, salary, streaming]) });

    screenAt();

    await rowFor('ACME PAYROLL');
    const sectionIn = screen.getByTestId('recurring-section-in');
    const sectionOut = screen.getByTestId('recurring-section-out');
    expect(within(sectionIn).getByRole('heading', { name: 'Money in' })).toBeInTheDocument();
    expect(within(sectionOut).getByRole('heading', { name: 'Money out' })).toBeInTheDocument();
    expect(sectionIn.compareDocumentPosition(sectionOut) & Node.DOCUMENT_POSITION_FOLLOWING, 'Money in comes before Money out').toBeTruthy();
    expect(within(sectionIn).getAllByTestId('recurring-row').map((r) => flat(r))).toEqual([expect.stringContaining('ACME PAYROLL')]);
    expect(within(sectionOut).getAllByTestId('recurring-row')).toHaveLength(2);
    expect(within(sectionOut).queryByText('ACME PAYROLL')).not.toBeInTheDocument();
    expect(listCalls()).toHaveLength(1);
  });

  it('shows every value of a row: logo, title, merchant, frequency, average, last, dates, next date, link and account', async () => {
    const stream = fixtures.recurringStream({ logo_id: logoId(21) });
    fakeBackend.on('GET', '/recurring', { status: 200, data: fixtures.recurringList([stream]) });

    screenAt();

    const row = await rowFor('Fixture Streaming');
    const text = flat(row);
    expect(row.querySelector('img[data-testid="plaid-logo"]')?.getAttribute('src')).toMatch(/\/logos\/8c0f4a2e-1b3d-4c5e-9a7f-000000000021$/);
    expect(text).toContain('Fixture Streams Inc');
    expect(text).toContain('Every month');
    expect(text).toContain('Average $15.49');
    expect(text).toContain('Last $15.99');
    expect(text).toContain('2026-01-05');
    expect(text).toContain('2026-11-05');
    expect(text).toContain('Next expected 2026-12-05');
    expect(text).toContain('First Platypus Bank');
    expect(text).toContain('Checking ••1234');
    expect(text).not.toMatch(/Ended|null|undefined|NaN/);
  });

  it('shows the placeholder, not an image, when the stream has no logo', async () => {
    fakeBackend.on('GET', '/recurring', { status: 200, data: fixtures.recurringList([streaming]) });

    screenAt();

    const row = await rowFor('Fixture Streaming');
    expect(row.querySelector('img')).toBeNull();
    expect(row.querySelector('[data-testid="plaid-logo-placeholder"]')).not.toBeNull();
  });

  it('uses the merchant as the title when the description is empty', async () => {
    fakeBackend.on('GET', '/recurring', {
      status: 200,
      data: fixtures.recurringList([fixtures.recurringStream({ description: '', merchant_name: 'Merchant Only Inc' })]),
    });

    screenAt();

    const row = await rowFor('Merchant Only Inc');
    expect(flat(row)).not.toMatch(/null|undefined/);
  });

  it.each([
    ['weekly', 'Every week'],
    ['biweekly', 'Every two weeks'],
    ['semi_monthly', 'Twice a month'],
    ['monthly', 'Every month'],
    ['annually', 'Every year'],
    ['unknown', 'Frequency not known'],
  ])('says %s in words: "%s"', async (frequency, words) => {
    fakeBackend.on('GET', '/recurring', {
      status: 200,
      data: fixtures.recurringList([fixtures.recurringStream({ description: `Cadence ${frequency}`, frequency })]),
    });

    screenAt();

    expect(flat(await rowFor(`Cadence ${frequency}`))).toContain(words);
  });

  it('shows each amount in its own currency and never adds anything up', async () => {
    const usd = fixtures.recurringStream({ id: 's-usd', description: 'USD STREAM', average_amount: '15.4900', last_amount: '15.9900' });
    const cad = fixtures.recurringStream({
      id: 's-cad', description: 'CAD STREAM', average_amount: '20.0000', average_currency: 'CAD', last_amount: '22.5000', last_currency: 'CAD',
    });
    const eurIn = fixtures.recurringStream({
      id: 's-eur', direction: 'in', description: 'EUR INCOME', average_amount: '100.0000', average_currency: 'EUR', last_amount: '100.0000', last_currency: 'EUR',
    });
    fakeBackend.on('GET', '/recurring', { status: 200, data: fixtures.recurringList([eurIn, usd, cad]) });

    screenAt();

    const cadText = flat(await rowFor('CAD STREAM'));
    expect(cadText).toMatch(/Average (CA\$|CAD)\s?20\.00/);
    expect(cadText).toMatch(/Last (CA\$|CAD)\s?22\.50/);
    expect(cadText).not.toMatch(/US\$|USD|\$15/);
    expect(flat(await rowFor('USD STREAM'))).toContain('Average $15.49');
    expect(flat(await rowFor('EUR INCOME'))).toContain('€100.00');

    const page = flat(document.body);
    for (const sum of ['35.49', '37.49', '135.49', '115.49', '120.00', '135.00', '157.50', '38.49']) {
      expect(page, `a figure that adds amounts (${sum})`).not.toContain(sum);
    }
    expect(page).not.toMatch(/\b(total|subtotal|sum|combined|overall)\b/i);
    expect(screen.queryAllByTestId('recurring-row')).toHaveLength(3);
  });

  it('shows "not known" for a missing amount and "(currency not known)" beside a number with no currency', async () => {
    fakeBackend.on('GET', '/recurring', {
      status: 200,
      data: fixtures.recurringList([
        fixtures.recurringStream({ id: 's-na', description: 'NO AMOUNT', average_amount: null, average_currency: null, last_amount: null, last_currency: null }),
        fixtures.recurringStream({ id: 's-nc', description: 'NO CURRENCY', average_amount: '12.5000', average_currency: null, last_amount: '13.0000', last_currency: null }),
      ]),
    });

    screenAt();

    const none = flat(await rowFor('NO AMOUNT'));
    expect(none).toContain('Average not known');
    expect(none).toContain('Last not known');
    expect(none).not.toMatch(/\$|NaN|null|undefined/);
    const noCurrency = flat(await rowFor('NO CURRENCY'));
    expect(noCurrency).toMatch(/Average 12\.50 \(currency not known\)/);
    expect(noCurrency).toMatch(/Last 13\.00 \(currency not known\)/);
    expect(noCurrency).not.toMatch(/\$|undefined|NaN/);
  });

  it('shows an unofficial 16-character code after the number, never a symbol and never merged', async () => {
    fakeBackend.on('GET', '/recurring', {
      status: 200,
      data: fixtures.recurringList([
        fixtures.recurringStream({
          description: 'COIN STREAM', average_amount: '12.5000', average_currency: 'UNOFFICIALCOIN16', average_currency_is_official: false,
          last_amount: '12.5000', last_currency: 'UNOFFICIALCOIN16', last_currency_is_official: false,
        }),
        fixtures.recurringStream({ id: 's-usd', description: 'DOLLAR STREAM' }),
      ]),
    });

    screenAt();

    const coin = flat(await rowFor('COIN STREAM'));
    expect(coin).toContain('Average 12.50 UNOFFICIALCOIN16');
    expect(coin).toContain('Last 12.50 UNOFFICIALCOIN16');
    expect(coin).not.toMatch(/\$|€/);
    expect(flat(await rowFor('DOLLAR STREAM'))).not.toContain('UNOFFICIALCOIN16');
  });

  it('marks an ended stream "Ended" with when it ended, and shows no next date for it', async () => {
    fakeBackend.on('GET', '/recurring', {
      status: 200,
      data: fixtures.recurringList([
        fixtures.recurringStream({ id: 's-end', description: 'ENDED STREAM', state: 'ended', ended_at: '2026-12-03T10:00:00Z', end_reason: 'inactive', predicted_next_date: null }),
        // Defence: even if the server sent a date, an ended stream shows none.
        fixtures.recurringStream({ id: 's-end2', description: 'ENDED WITH DATE', state: 'ended', ended_at: '2026-12-03T10:00:00Z', end_reason: 'inactive', predicted_next_date: '2026-12-09' }),
        fixtures.recurringStream({ id: 's-live', description: 'LIVE STREAM' }),
        fixtures.recurringStream({ id: 's-nodate', description: 'LIVE NO DATE', predicted_next_date: null }),
      ]),
    });

    screenAt();

    const ended = flat(await rowFor('ENDED STREAM'));
    expect(ended).toContain('Ended');
    expect(ended).toMatch(/\bended\s+\S/);
    expect(ended).not.toContain('Next expected');
    expect(ended).not.toContain('no longer reported by Plaid');
    const endedWithDate = flat(await rowFor('ENDED WITH DATE'));
    expect(endedWithDate).not.toContain('Next expected');
    expect(endedWithDate).not.toContain('2026-12-09');
    const live = flat(await rowFor('LIVE STREAM'));
    expect(live).not.toContain('Ended');
    expect(live).toContain('Next expected 2026-12-05');
    expect(flat(await rowFor('LIVE NO DATE'))).not.toContain('Next expected');
  });

  it('adds "no longer reported by Plaid" for a stream that vanished', async () => {
    fakeBackend.on('GET', '/recurring', {
      status: 200,
      data: fixtures.recurringList([
        fixtures.recurringStream({ description: 'VANISHED STREAM', state: 'ended', ended_at: '2026-12-04T10:00:00Z', end_reason: 'vanished', predicted_next_date: null }),
      ]),
    });

    screenAt();

    const text = flat(await rowFor('VANISHED STREAM'));
    expect(text).toContain('Ended');
    expect(text).toContain('no longer reported by Plaid');
  });

  it('says so in a section that has no streams', async () => {
    fakeBackend.on('GET', '/recurring', { status: 200, data: fixtures.recurringList([streaming]) });

    screenAt();

    await rowFor('Fixture Streaming');
    expect(within(screen.getByTestId('recurring-section-in')).getByText('No recurring money in.')).toBeInTheDocument();
    expect(screen.queryByText('No recurring money out.')).not.toBeInTheDocument();
  });

  it('says so in both sections when there are no streams at all', async () => {
    screenAt();

    expect(await screen.findByText('No recurring money in.')).toBeInTheDocument();
    expect(screen.getByText('No recurring money out.')).toBeInTheDocument();
    expect(screen.queryAllByTestId('recurring-row')).toHaveLength(0);
  });
});

describe('Recurring: filters', () => {
  const items = [
    fixtures.item({ id: 'item-uuid-1', institution_name: 'First Platypus Bank', accounts: [fixtures.account({ id: 'acc-uuid-1', name: 'Checking' }), fixtures.account({ id: 'acc-uuid-2', name: 'Savings', mask: '2222' })] }),
    fixtures.item({ id: 'item-uuid-2', institution_name: 'Second Heron Bank', accounts: [fixtures.account({ id: 'acc-uuid-3', name: 'Heron Card', mask: '3333' })] }),
  ];

  beforeEach(() => {
    fakeBackend.reset();
    fakeBackend.on('GET', '/items', { status: 200, data: { data: items } });
    fakeBackend.on('GET', '/recurring', { status: 200, data: fixtures.recurringList([streaming]) });
  });

  it('shows ended streams by default: "Show ended" is checked and the first request carries no filter', async () => {
    screenAt();

    await rowFor('Fixture Streaming');
    expect(screen.getByLabelText(/show ended/i)).toBeChecked();
    expect(listCalls()[0].params).toEqual({});
  });

  it('the link select writes item_id to the URL with replace and narrows the request', async () => {
    screenAt();
    await rowFor('Fixture Streaming');
    const link = await screen.findByLabelText(/^link$/i);
    await waitFor(() => expect(Array.from((link as HTMLSelectElement).options).map((o) => o.value)).toContain('item-uuid-2'));

    await userEvent.setup().selectOptions(link, 'item-uuid-2');

    await waitFor(() => expect(lastParams()).toEqual(expect.objectContaining({ item_id: 'item-uuid-2' })));
    expect(search().get('item_id')).toBe('item-uuid-2');
    expect(screen.getByTestId('navigation-type').textContent).toBe('REPLACE');
  });

  it('the account select offers only the chosen link\'s accounts and writes account_id', async () => {
    screenAt();
    await rowFor('Fixture Streaming');
    const link = await screen.findByLabelText(/^link$/i);
    const account = await screen.findByLabelText(/^account$/i);
    await waitFor(() => expect(Array.from((account as HTMLSelectElement).options).map((o) => o.value)).toEqual(expect.arrayContaining(['acc-uuid-1', 'acc-uuid-2', 'acc-uuid-3'])));
    const user = userEvent.setup();

    await user.selectOptions(link, 'item-uuid-2');
    await waitFor(() => expect(Array.from((account as HTMLSelectElement).options).map((o) => o.value).filter(Boolean)).toEqual(['acc-uuid-3']));
    await user.selectOptions(account, 'acc-uuid-3');

    await waitFor(() => expect(lastParams()).toEqual(expect.objectContaining({ item_id: 'item-uuid-2', account_id: 'acc-uuid-3' })));
    expect(search().get('account_id')).toBe('acc-uuid-3');
    expect(screen.getByTestId('navigation-type').textContent).toBe('REPLACE');
  });

  it('unchecking "Show ended" writes ended=hide and asks with include_ended=false; checking it again removes both', async () => {
    screenAt();
    await rowFor('Fixture Streaming');
    const user = userEvent.setup();

    await user.click(await screen.findByLabelText(/show ended/i));

    await waitFor(() => expect(lastParams().include_ended).toBe('false'));
    expect(search().get('ended')).toBe('hide');
    expect(screen.getByLabelText(/show ended/i)).not.toBeChecked();
    expect(screen.getByTestId('navigation-type').textContent).toBe('REPLACE');

    await user.click(screen.getByLabelText(/show ended/i));

    await waitFor(() => expect(lastParams().include_ended).toBeUndefined());
    expect(search().has('ended')).toBe(false);
    expect(screen.getByLabelText(/show ended/i)).toBeChecked();
  });

  it('reads the filters from the URL, so a reload keeps them', async () => {
    screenAt(`${PATH}?item_id=item-uuid-2&account_id=acc-uuid-3&ended=hide`);

    await waitFor(() => expect(listCalls().length).toBeGreaterThan(0));
    expect(listCalls()[0].params).toEqual({ item_id: 'item-uuid-2', account_id: 'acc-uuid-3', include_ended: 'false' });
    await waitFor(() => expect((screen.getByLabelText(/^link$/i) as HTMLSelectElement).value).toBe('item-uuid-2'));
    await waitFor(() => expect((screen.getByLabelText(/^account$/i) as HTMLSelectElement).value).toBe('acc-uuid-3'));
    expect(screen.getByLabelText(/show ended/i)).not.toBeChecked();
  });
});

describe('Recurring: the status of each link', () => {
  beforeEach(() => fakeBackend.reset());

  it('shows the institution, the server\'s sentence and when it was last updated for every state', async () => {
    const link = (state: string, overrides: Record<string, unknown> = {}) =>
      fixtures.recurringLink({
        item_id: `item-${state}`, institution_name: `Bank ${state}`, state, message: `Server sentence for ${state}.`, received_at: '2026-12-05T09:00:00Z', ...overrides,
      });
    const links = [
      link('current', { message: null }),
      link('checking'),
      link('waiting', { received_at: null }),
      link('not_ready', { received_at: null }),
      link('unavailable', { reason: 'plan', next_check_at: '2026-12-06T09:00:01Z', received_at: null }),
      link('failed'),
      link('paused'),
      link('removed'),
      link('other_node'),
    ];
    fakeBackend.on('GET', '/recurring', { status: 200, data: fixtures.recurringList([], links) });

    screenAt();

    await waitFor(() => expect(screen.queryAllByTestId('recurring-link-status')).toHaveLength(9));
    const block = (state: string) => {
      const found = screen.getAllByTestId('recurring-link-status').find((b) => (b.textContent ?? '').includes(`Bank ${state}`));
      if (!found) throw new Error(`no status for ${state}`);
      return flat(found);
    };

    for (const state of ['checking', 'waiting', 'not_ready', 'unavailable', 'failed', 'paused', 'removed', 'other_node']) {
      expect(block(state), `${state}: the server's sentence`).toContain(`Server sentence for ${state}.`);
    }
    expect(block('current'), 'current: no sentence, only when it was updated').toMatch(/Bank current.*Last updated \S/);
    expect(block('current')).not.toContain('Server sentence');
    for (const state of ['checking', 'failed', 'paused', 'removed', 'other_node']) {
      expect(block(state), `${state}: when streams were last received`).toMatch(/Last updated \S/);
    }
    for (const state of ['waiting', 'not_ready', 'unavailable']) {
      expect(block(state), `${state}: never received`).not.toContain('Last updated');
    }
    expect(block('unavailable')).toMatch(/Clarion will check again \S/);
    for (const state of ['current', 'checking', 'waiting', 'not_ready', 'failed', 'paused', 'removed', 'other_node']) {
      expect(block(state), `${state}: only unavailable says when Clarion will check again`).not.toContain('Clarion will check again');
    }
    expect(block('checking')).toContain('Checking for recurring payments…');
    for (const state of ['current', 'waiting', 'not_ready', 'unavailable', 'failed', 'paused', 'removed', 'other_node']) {
      expect(block(state), `${state}: only checking says it is checking`).not.toContain('Checking for recurring payments');
    }
    expect(flat(document.body)).not.toMatch(/null|undefined|Invalid Date/);
  });

  it('shows no status for a link that has neither a sentence nor a time', async () => {
    fakeBackend.on('GET', '/recurring', {
      status: 200,
      data: fixtures.recurringList([], [fixtures.recurringLink({ institution_name: 'Quiet Bank', message: null, received_at: null })]),
    });

    screenAt();

    expect(await screen.findByText('No recurring money in.')).toBeInTheDocument();
    expect(screen.queryAllByTestId('recurring-link-status')).toHaveLength(0);
    expect(flat(document.body)).not.toContain('Quiet Bank');
  });
});

describe('Recurring: a stream\'s detail', () => {
  const tx = (overrides: Record<string, unknown>) => fixtures.transaction(overrides);
  const detail = fixtures.recurringDetail(
    { id: 'stream-out-1', description: 'BIG LANDLORD', merchant_name: 'Big Landlord', average_amount: '1200.0000', last_amount: '1200.0000' },
    [
      tx({ id: 'tx-new', name: 'Rent November', date: '2026-11-03', amount: '1200.0000', direction: 'out', pending: false }),
      tx({ id: 'tx-mid', name: 'Rent Pending Piece', date: '2026-10-20', amount: '300.0000', direction: 'out', pending: true }),
      tx({ id: 'tx-old', name: 'Rent Refund', date: '2026-10-03', amount: '-50.0000', direction: 'in', pending: false }),
    ],
    { state: 'failed', message: 'The link sentence shown in the detail.' },
  );

  beforeEach(() => {
    fakeBackend.reset();
    fakeBackend.on('GET', '/items', { status: 200, data: { data: [fixtures.item()] } });
    fakeBackend.on('GET', '/recurring', { status: 200, data: fixtures.recurringList([rent, salary]) });
    fakeBackend.on('GET', '/recurring/stream-out-1', { status: 200, data: detail });
  });

  it('clicking a row pushes ?stream={id} and shows the detail with the stream\'s values, the link sentence and its transactions newest first', async () => {
    screenAt();
    await userEvent.setup().click(await rowFor('BIG LANDLORD'));

    const panel = await screen.findByTestId('recurring-detail');
    await waitFor(() => expect(flat(panel)).toContain('Rent November'));
    expect(search().get('stream')).toBe('stream-out-1');
    expect(screen.getByTestId('navigation-type').textContent, 'pushed, so Back closes it').toBe('PUSH');
    expect(fakeBackend.calls('GET', '/recurring/stream-out-1')).toHaveLength(1);

    const text = flat(panel);
    expect(text).toContain('BIG LANDLORD');
    expect(text).toContain('Average $1,200.00');
    expect(text).toContain('Every month');
    expect(text).toContain('The link sentence shown in the detail.');

    const rows = within(panel).getAllByTestId('recurring-detail-transaction').map((r) => flat(r));
    expect(rows).toHaveLength(3);
    expect(rows[0]).toContain('Rent November');
    expect(rows[0]).toContain('2026-11-03');
    expect(rows[0]).toContain('−$1,200.00');
    expect(rows[0]).toMatch(/Posted/);
    expect(rows[1]).toContain('Rent Pending Piece');
    expect(rows[1]).toMatch(/Pending/);
    expect(rows[2]).toContain('Rent Refund');
    expect(rows[2]).toContain('+$50.00');
  });

  it('opens at ?stream={id} from a link or a reload', async () => {
    screenAt(`${PATH}?stream=stream-out-1`);

    const panel = await screen.findByTestId('recurring-detail');
    await waitFor(() => expect(flat(panel)).toContain('Rent November'));
  });

  it('clicking a transaction opens the existing transaction detail with that row, without another request', async () => {
    screenAt();
    await userEvent.setup().click(await rowFor('BIG LANDLORD'));
    const panel = await screen.findByTestId('recurring-detail');
    await waitFor(() => expect(flat(panel)).toContain('Rent November'));
    const requests = fakeBackend.requests.length;

    await userEvent.setup().click(within(panel).getByText('Rent November'));

    const dialog = await screen.findByRole('dialog', { name: 'Rent November' });
    expect(dialog.textContent).toContain('Fixture Roasters');
    expect(fakeBackend.requests.length).toBe(requests);
  });

  it('Back closes the detail and leaves the list as it was', async () => {
    screenAt();
    await userEvent.setup().click(await rowFor('BIG LANDLORD'));
    await screen.findByTestId('recurring-detail');

    await userEvent.setup().click(screen.getByRole('button', { name: /^back$/i }));

    await waitFor(() => expect(screen.queryByTestId('recurring-detail')).not.toBeInTheDocument());
    expect(search().has('stream')).toBe(false);
    expect(screen.getAllByTestId('recurring-row')).toHaveLength(2);
  });

  it('shows the stream and its transactions when the server has no link for it yet (a peer whose link row has not arrived)', async () => {
    // Spec 143 reconciliation: GET /recurring/{id} answers `link: null` when the
    // stream's link row is not on this node (replication delivers streams and
    // links separately).
    fakeBackend.on('GET', '/recurring/stream-out-1', { status: 200, data: { data: { ...detail.data, link: null } } });

    screenAt(`${PATH}?stream=stream-out-1`);

    const panel = await screen.findByTestId('recurring-detail');
    await waitFor(() => expect(flat(panel)).toContain('Rent November'));
    expect(flat(panel)).toContain('BIG LANDLORD');
    expect(flat(panel)).not.toContain('The link sentence shown in the detail.');
    expect(within(panel).getAllByTestId('recurring-detail-transaction')).toHaveLength(3);
  });

  it('says the stream is no longer available, with a way back to the list, when the detail answers 404', async () => {
    fakeBackend.on('GET', '/recurring/gone-1', { status: 404, data: { message: 'Not found.' } });

    screenAt(`${PATH}?stream=gone-1`);

    expect(await screen.findByText('This recurring payment is no longer available.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /back to recurring payments/i })).toBeInTheDocument();
  });
});

describe('Recurring: offline and errors', () => {
  beforeEach(() => fakeBackend.reset());

  it('keeps showing the saved streams, and says so, when a refresh fails', async () => {
    fakeBackend.on('GET', '/recurring', { status: 200, data: fixtures.recurringList([streaming]) });
    const { store } = screenAt();
    await rowFor('Fixture Streaming');
    expect(screen.queryByText(/showing saved recurring payments/i)).not.toBeInTheDocument();

    fakeBackend.on('GET', '/recurring', { status: 500, data: { message: 'Server Error' } });
    await act(async () => {
      store.dispatch(plaidIntegrationApi.util.invalidateTags(['Recurring' as never]));
    });

    expect(await screen.findByText('Showing saved recurring payments; Clarion could not refresh them just now.')).toBeInTheDocument();
    expect(screen.getAllByTestId('recurring-row')).toHaveLength(1);
    expect(flat(await rowFor('Fixture Streaming'))).toContain('Average $15.49');
  });

  it('shows no raw error and no streams from nowhere when the first load fails', async () => {
    fakeBackend.on('GET', '/recurring', { status: 500, data: { message: 'SQLSTATE secret detail' } });

    screenAt();

    await waitFor(() => expect(listCalls().length).toBeGreaterThan(0));
    expect(screen.queryAllByTestId('recurring-row')).toHaveLength(0);
    expect(flat(document.body)).not.toContain('SQLSTATE');
  });
});

describe('Recurring: live updates (spec 143 T051, FR-008)', () => {
  beforeEach(() => fakeBackend.reset());

  it('shows a stream a later check found when the push arrives, without a reload', async () => {
    fakeBackend.on('GET', '/recurring', { status: 200, data: fixtures.recurringList([streaming]) });
    const { store } = screenAt();
    await rowFor('Fixture Streaming');
    expect(screen.queryByText('NEW GYM MEMBERSHIP')).not.toBeInTheDocument();
    expect(listCalls()).toHaveLength(1);

    const fresh = fixtures.recurringStream({ id: 'stream-out-new', description: 'NEW GYM MEMBERSHIP', merchant_name: 'New Gym' });
    fakeBackend.on('GET', '/recurring', { status: 200, data: fixtures.recurringList([streaming, fresh]) });
    const handler = registeredChannelHandlers.find((h) => h.event === PLAID_RECURRING_EVENT);
    expect(handler, 'a handler is registered for the recurring event').toBeDefined();
    await act(async () => {
      handler!.handler({ item_id: 'item-uuid-1' }, store.dispatch);
    });

    await rowFor('NEW GYM MEMBERSHIP');
    expect(screen.getAllByTestId('recurring-row')).toHaveLength(2);
    expect(listCalls(), 'one refetch, not a reload').toHaveLength(2);
  });
});

describe('Recurring: the open detail when a download ends (spec 143 T062, US3, FR-011)', () => {
  beforeEach(() => fakeBackend.reset());

  it('re-fetches the detail and shows the posted row in place of the pending one', async () => {
    const pending = fixtures.transaction({ id: 'tx-pending', name: 'Gym Pending Row', date: '2026-12-01', amount: '30.0000', direction: 'out', pending: true });
    const older = fixtures.transaction({ id: 'tx-older', name: 'Gym November', date: '2026-11-01', amount: '30.0000', direction: 'out', pending: false });
    const posted = fixtures.transaction({ id: 'tx-posted', name: 'Gym Posted Row', date: '2026-12-02', amount: '30.0000', direction: 'out', pending: false });

    fakeBackend.on('GET', '/items', { status: 200, data: { data: [fixtures.item({ id: 'item-uuid-1', status: 'active', syncing: true })] } });
    fakeBackend.on('GET', '/recurring', { status: 200, data: fixtures.recurringList([rent]) });
    fakeBackend.on('GET', '/recurring/stream-out-1', { status: 200, data: fixtures.recurringDetail({ id: 'stream-out-1', description: 'BIG LANDLORD' }, [pending, older]) });

    const { store } = screenAt(`${PATH}?stream=stream-out-1`);
    const panel = await screen.findByTestId('recurring-detail');
    await waitFor(() => expect(flat(panel)).toContain('Gym Pending Row'));
    await waitFor(() => expect(fakeBackend.calls('GET', '/items'), 'premise: the links are loaded, as the filters load them').toHaveLength(1));
    expect(fakeBackend.calls('GET', '/recurring/stream-out-1')).toHaveLength(1);

    // The download ends: the posted row replaces the pending one on the server.
    fakeBackend.on('GET', '/items', { status: 200, data: { data: [fixtures.item({ id: 'item-uuid-1', status: 'active', syncing: false })] } });
    fakeBackend.on('GET', '/recurring/stream-out-1', { status: 200, data: fixtures.recurringDetail({ id: 'stream-out-1', description: 'BIG LANDLORD' }, [posted, older]) });
    const handler = registeredChannelHandlers.find((h) => h.event === '.ClarionApp\\PlaidIntegration\\Events\\PlaidItemStatusChanged');
    expect(handler, 'a handler is registered for the item status event').toBeDefined();
    const { accounts: _omitted, ...payload } = fixtures.item({ id: 'item-uuid-1', status: 'active', syncing: false, last_success_at: '2026-12-02T10:00:00Z' });
    await act(async () => {
      handler!.handler(payload, store.dispatch);
    });

    await waitFor(() => expect(flat(screen.getByTestId('recurring-detail'))).toContain('Gym Posted Row'));
    const rows = within(screen.getByTestId('recurring-detail')).getAllByTestId('recurring-detail-transaction').map((r) => flat(r));
    expect(rows).toHaveLength(2);
    expect(rows[0]).toContain('Gym Posted Row');
    expect(rows[0]).toMatch(/Posted/);
    expect(flat(screen.getByTestId('recurring-detail'))).not.toContain('Gym Pending Row');
    expect(fakeBackend.calls('GET', '/recurring/stream-out-1'), 'one refetch').toHaveLength(2);
  });
});

describe('Recurring: removing a link (spec 143 T085, FC §Slice)', () => {
  beforeEach(() => fakeBackend.reset());

  it('refetches the mounted list after the Links screen\'s removal is accepted, so the removed link\'s streams leave without a reload', async () => {
    fakeBackend.on('GET', '/recurring', { status: 200, data: fixtures.recurringList([salary, rent]) });
    fakeBackend.on('DELETE', '/items/item-uuid-1', { status: 202, data: { data: fixtures.item({ id: 'item-uuid-1', status: 'removing' }) } });
    const user = userEvent.setup();
    renderAtRoute(
      <>
        <Recurring />
        <RemoveLinkDialog item={{ id: 'item-uuid-1', institution_name: 'First Platypus Bank' }} onClose={() => undefined} />
      </>,
      PATH,
      PATH,
    );
    await rowFor('BIG LANDLORD');
    expect(listCalls(), 'premise: the list was fetched once').toHaveLength(1);

    // The streams are gone once the removal (with its data) is done on the server.
    fakeBackend.on('GET', '/recurring', { status: 200, data: fixtures.recurringList([salary]) });
    await user.click(screen.getByRole('radio', { name: /Delete them/ }));
    await user.click(screen.getByRole('button', { name: 'Remove' }));

    await waitFor(() => expect(fakeBackend.calls('DELETE', '/items/item-uuid-1')).toHaveLength(1));
    expect(fakeBackend.calls('DELETE', '/items/item-uuid-1')[0].params.keep_data).toBe('false');
    await waitFor(() => expect(listCalls(), 'the list refetched').toHaveLength(2));
    await waitFor(() => expect(screen.queryByText('BIG LANDLORD')).not.toBeInTheDocument());
    expect(screen.getByText('ACME PAYROLL')).toBeInTheDocument();
  });
});
