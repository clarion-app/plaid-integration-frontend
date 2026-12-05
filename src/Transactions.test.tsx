import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useLocation } from 'react-router-dom';

/**
 * T036 — the Transactions screen, unfiltered (contracts/api.md
 * §GET /transactions; FR-014, FR-017; research R4, R7). Money arrives as
 * decimal strings with a per-row currency and a derived direction.
 */

vi.mock('./config', async () => (await import('./testing/fakeBackend')).configMock());
vi.mock('@clarion-app/frontend-base', async () => (await import('./testing/fakeBackend')).frontendBaseMock());

import { fakeBackend, fixtures, logoId } from './testing/fakeBackend';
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

  it('marks rows of a removed link whose data was kept with a "Disconnected" badge (FR-026)', async () => {
    fakeBackend.on('GET', '/transactions', {
      status: 200,
      data: fixtures.page([
        fixtures.transaction(),
        fixtures.transaction({ id: 'tx-uuid-9', name: 'Fixture Kept Row', account_id: 'acc-uuid-9', account_name: 'Old Checking', account_disconnected: true }),
      ]),
    });

    renderAtRoute(<Transactions />, PATH);

    expect((await rowFor('Fixture Kept Row')).textContent).toMatch(/Disconnected/);
    expect((await rowFor('Fixture Coffee Shop')).textContent).not.toMatch(/Disconnected/i);
  });

  it('shows an empty state when there are no transactions', async () => {
    fakeBackend.on('GET', '/transactions', { status: 200, data: fixtures.page([]) });

    renderAtRoute(<Transactions />, PATH);

    expect(await screen.findByText(/no transactions/i)).toBeInTheDocument();
    await waitFor(() => expect(fakeBackend.calls('GET', '/transactions')).toHaveLength(1));
  });
});

/**
 * T060 — filters, search and paging on the Transactions screen, through the
 * real slice (contracts/api.md §GET /transactions; FR-015, FR-016, FR-019).
 * The accounts offered come from GET /items. The filters live in the URL's
 * query string, so a reload keeps them.
 */
describe('Transactions (filters, search and paging)', () => {
  const items = [
    fixtures.item({
      accounts: [
        fixtures.account(),
        fixtures.account({ id: 'acc-uuid-2', name: 'Travel Card', mask: '4444', type: 'credit', subtype: 'credit card' }),
      ],
    }),
  ];

  /** Renders the current location so a test can read the URL. */
  function LocationProbe() {
    const location = useLocation();
    return <output data-testid="location">{`${location.pathname}${location.search}`}</output>;
  }

  const screenAt = (entry: string = PATH) => renderAtRoute(<><Transactions /><LocationProbe /></>, PATH, entry);
  const transactionCalls = () => fakeBackend.calls('GET', '/transactions');
  const lastParams = () => transactionCalls()[transactionCalls().length - 1]?.params ?? {};
  const currentSearch = () => new URLSearchParams((screen.getByTestId('location').textContent ?? '').split('?')[1] ?? '');

  beforeEach(() => {
    fakeBackend.reset();
    fakeBackend.on('GET', '/items', { status: 200, data: { data: items } });
    fakeBackend.on('GET', '/transactions', { status: 200, data: fixtures.page(rows) });
  });

  it('the account select, dates, amounts and search set the query arguments', async () => {
    screenAt();
    await rowFor('Fixture Coffee Shop');

    const account = await screen.findByLabelText(/^account$/i);
    await waitFor(() => expect(Array.from((account as HTMLSelectElement).options).map((o) => o.value)).toContain('acc-uuid-2'));
    const user = userEvent.setup();
    await user.selectOptions(account, 'acc-uuid-2');
    await waitFor(() => expect(lastParams()).toEqual(expect.objectContaining({ account_id: 'acc-uuid-2' })));

    fireEvent.change(screen.getByLabelText(/^from$/i), { target: { value: '2026-11-01' } });
    fireEvent.change(screen.getByLabelText(/^to$/i), { target: { value: '2026-11-30' } });
    await user.type(screen.getByLabelText(/^min amount$/i), '20');
    await user.type(screen.getByLabelText(/^max amount$/i), '50');
    await user.type(screen.getByLabelText(/^search$/i), 'coffee');

    await waitFor(
      () =>
        expect(lastParams()).toEqual(
          expect.objectContaining({
            account_id: 'acc-uuid-2',
            from: '2026-11-01',
            to: '2026-11-30',
            min_amount: '20',
            max_amount: '50',
            q: 'coffee',
          }),
        ),
      { timeout: 3000 },
    );
  });

  it('search is debounced: no request for each partial word', async () => {
    screenAt();
    await rowFor('Fixture Coffee Shop');

    await userEvent.setup().type(await screen.findByLabelText(/^search$/i), 'coffee');
    await waitFor(() => expect(lastParams().q).toBe('coffee'), { timeout: 3000 });

    const searched = transactionCalls().map((c) => c.params.q).filter((q) => q !== undefined);
    expect(searched).toEqual(['coffee']);
  });

  it('shows "No transactions match" when the filters return nothing', async () => {
    fakeBackend.on('GET', '/transactions', (request) => ({
      status: 200,
      data: fixtures.page(request.params.q ? [] : rows),
    }));

    screenAt();
    await rowFor('Fixture Coffee Shop');
    expect(screen.queryByText(/no transactions match/i)).not.toBeInTheDocument();

    await userEvent.setup().type(await screen.findByLabelText(/^search$/i), 'zzz');

    expect(await screen.findByText(/no transactions match/i, undefined, { timeout: 3000 })).toBeInTheDocument();
    expect(screen.queryAllByRole('row').filter((r) => (r.textContent ?? '').includes('Fixture Coffee Shop'))).toHaveLength(0);
  });

  it('shows pagination controls and requests the next page', async () => {
    fakeBackend.on('GET', '/transactions', (request) => ({
      status: 200,
      data: fixtures.page(rows, { page: Number(request.params.page ?? 1), per_page: 50, total: 120 }),
    }));

    screenAt();
    await rowFor('Fixture Coffee Shop');

    expect(await screen.findByText(/page 1 of 3/i)).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: /next/i }));
    await waitFor(() => expect(lastParams().page).toBe('2'));
    expect(await screen.findByText(/page 2 of 3/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /previous/i })).toBeEnabled();
  });

  it('changing a filter goes back to the first page', async () => {
    fakeBackend.on('GET', '/transactions', (request) => ({
      status: 200,
      data: fixtures.page(rows, { page: Number(request.params.page ?? 1), per_page: 50, total: 120 }),
    }));

    screenAt();
    await rowFor('Fixture Coffee Shop');
    await userEvent.setup().click(await screen.findByRole('button', { name: /next/i }));
    await waitFor(() => expect(lastParams().page).toBe('2'));

    const account = await screen.findByLabelText(/^account$/i);
    await waitFor(() => expect(Array.from((account as HTMLSelectElement).options).map((o) => o.value)).toContain('acc-uuid-2'));
    await userEvent.setup().selectOptions(account, 'acc-uuid-2');

    await waitFor(() => expect(lastParams().account_id).toBe('acc-uuid-2'));
    expect(lastParams().page ?? '1').toBe('1');
  });

  it('reads the filters from the URL query string, so a reload keeps them', async () => {
    const entry = `${PATH}?account_id=acc-uuid-2&from=2026-11-01&to=2026-11-30&min_amount=20&max_amount=50&q=coffee`;
    screenAt(entry);

    await waitFor(() => expect(transactionCalls().length).toBeGreaterThan(0));
    expect(transactionCalls()[0].params).toEqual(
      expect.objectContaining({
        account_id: 'acc-uuid-2',
        from: '2026-11-01',
        to: '2026-11-30',
        min_amount: '20',
        max_amount: '50',
        q: 'coffee',
      }),
    );
    expect(((await screen.findByLabelText(/^search$/i)) as HTMLInputElement).value).toBe('coffee');
    expect((screen.getByLabelText(/^from$/i) as HTMLInputElement).value).toBe('2026-11-01');
    await waitFor(() => expect((screen.getByLabelText(/^account$/i) as HTMLSelectElement).value).toBe('acc-uuid-2'));
  });

  it('writes the filters to the URL, and a reload at that URL restores them', async () => {
    const first = screenAt();
    await rowFor('Fixture Coffee Shop');

    fireEvent.change(await screen.findByLabelText(/^from$/i), { target: { value: '2026-10-01' } });
    await userEvent.setup().type(screen.getByLabelText(/^search$/i), 'refund');

    await waitFor(() => {
      expect(currentSearch().get('from')).toBe('2026-10-01');
      expect(currentSearch().get('q')).toBe('refund');
    }, { timeout: 3000 });
    const url = screen.getByTestId('location').textContent ?? '';

    // Reload: a fresh store and router entered at the same URL.
    first.unmount();
    fakeBackend.reset();
    fakeBackend.on('GET', '/items', { status: 200, data: { data: items } });
    fakeBackend.on('GET', '/transactions', { status: 200, data: fixtures.page(rows) });
    await act(async () => {
      screenAt(url);
    });

    await waitFor(() => expect(transactionCalls().length).toBeGreaterThan(0));
    expect(transactionCalls()[0].params).toEqual(expect.objectContaining({ from: '2026-10-01', q: 'refund' }));
    expect(((await screen.findByLabelText(/^search$/i)) as HTMLInputElement).value).toBe('refund');
  });
});

describe('Transactions (payment channel filter)', () => {
  const items = [fixtures.item({ accounts: [fixtures.account(), fixtures.account({ id: 'acc-uuid-2', name: 'Travel Card', mask: '4444' })] })];

  function LocationProbe() {
    const location = useLocation();
    return <output data-testid="location">{`${location.pathname}${location.search}`}</output>;
  }

  const screenAt = (entry: string = PATH) => renderAtRoute(<><Transactions /><LocationProbe /></>, PATH, entry);
  const transactionCalls = () => fakeBackend.calls('GET', '/transactions');
  const lastParams = () => transactionCalls()[transactionCalls().length - 1]?.params ?? {};
  const currentSearch = () => new URLSearchParams((screen.getByTestId('location').textContent ?? '').split('?')[1] ?? '');

  beforeEach(() => {
    fakeBackend.reset();
    fakeBackend.on('GET', '/items', { status: 200, data: { data: items } });
    fakeBackend.on('GET', '/transactions', { status: 200, data: fixtures.page(rows) });
  });

  it('choosing a channel writes it to the URL and sends it with the other filters', async () => {
    screenAt(`${PATH}?from=2026-11-01&q=coffee`);
    await rowFor('Fixture Coffee Shop');

    await userEvent.setup().selectOptions(await screen.findByLabelText(/^payment channel$/i), 'in_store');

    await waitFor(() => expect(lastParams()).toEqual(expect.objectContaining({ payment_channel: 'in_store', from: '2026-11-01', q: 'coffee' })));
    expect(currentSearch().get('payment_channel')).toBe('in_store');
    expect(currentSearch().get('from')).toBe('2026-11-01');
  });

  it('reads the channel from the URL, so a reload keeps it', async () => {
    screenAt(`${PATH}?payment_channel=online&account_id=acc-uuid-2`);

    await waitFor(() => expect(transactionCalls().length).toBeGreaterThan(0));
    expect(transactionCalls()[0].params).toEqual(expect.objectContaining({ payment_channel: 'online', account_id: 'acc-uuid-2' }));
    expect((await screen.findByLabelText(/^payment channel$/i) as HTMLSelectElement).value).toBe('online');
  });

  it('choosing All removes the channel from the URL and from the request', async () => {
    screenAt(`${PATH}?payment_channel=other`);
    await rowFor('Fixture Coffee Shop');
    const select = (await screen.findByLabelText(/^payment channel$/i)) as HTMLSelectElement;

    await userEvent.setup().selectOptions(select, select.options[0]);

    await waitFor(() => expect(lastParams().payment_channel).toBeUndefined());
    expect(currentSearch().has('payment_channel')).toBe(false);
  });

  it('changing the channel goes back to the first page', async () => {
    fakeBackend.on('GET', '/transactions', (request) => ({
      status: 200,
      data: fixtures.page(rows, { page: Number(request.params.page ?? 1), per_page: 50, total: 120 }),
    }));

    screenAt();
    await rowFor('Fixture Coffee Shop');
    await userEvent.setup().click(await screen.findByRole('button', { name: /next/i }));
    await waitFor(() => expect(lastParams().page).toBe('2'));

    await userEvent.setup().selectOptions(await screen.findByLabelText(/^payment channel$/i), 'online');

    await waitFor(() => expect(lastParams().payment_channel).toBe('online'));
    expect(lastParams().page ?? '1').toBe('1');
  });

  it('shows "No transactions match these filters." when the channel matches nothing', async () => {
    fakeBackend.on('GET', '/transactions', (request) => ({
      status: 200,
      data: fixtures.page(request.params.payment_channel ? [] : rows),
    }));

    screenAt();
    await rowFor('Fixture Coffee Shop');
    expect(screen.queryByText(/no transactions match/i)).not.toBeInTheDocument();

    await userEvent.setup().selectOptions(await screen.findByLabelText(/^payment channel$/i), 'other');

    expect(await screen.findByText('No transactions match these filters.')).toBeInTheDocument();
    expect(screen.queryAllByRole('row').filter((r) => (r.textContent ?? '').includes('Fixture Coffee Shop'))).toHaveLength(0);
  });
});

/**
 * The payment-channel tag and the transaction detail opened from a row
 * (contracts/frontend.md §List, §Detail; FR-013, FR-014; acceptance 1.1, 1.7).
 * Opening the detail renders from the row already loaded: no request.
 */
describe('Transactions (channel tag and detail)', () => {
  const detailRows = [
    fixtures.transaction({
      id: 'tx-online', name: 'Fixture Online Order', payment_channel: 'online',
      original_description: 'ONLINE ORDER 7781', location: { ...fixtures.transaction().location, city: 'Seattle' },
    }),
    fixtures.transaction({ id: 'tx-store', name: 'Fixture Store Visit', payment_channel: 'in_store', date: '2026-11-30' }),
    fixtures.transaction({ id: 'tx-other', name: 'Fixture Other Thing', payment_channel: 'other', date: '2026-11-29' }),
    fixtures.transaction({ id: 'tx-plain', name: 'Fixture Plain Row', payment_channel: null, date: '2026-11-28' }),
  ];

  beforeEach(() => {
    fakeBackend.reset();
    fakeBackend.on('GET', '/transactions', { status: 200, data: fixtures.page(detailRows) });
  });

  it('tags a row with its channel and leaves a row without one untagged', async () => {
    renderAtRoute(<Transactions />, PATH);

    const tag = async (name: string, label: string) => within(await rowFor(name)).queryByText(label, { selector: 'span, small, em, strong, b' });

    expect(await tag('Fixture Online Order', 'Online')).not.toBeNull();
    expect(await tag('Fixture Store Visit', 'In store')).not.toBeNull();
    expect(await tag('Fixture Other Thing', 'Other')).not.toBeNull();
    const plain = await rowFor('Fixture Plain Row');
    for (const label of ['Online', 'In store', 'Other']) {
      expect(within(plain).queryByText(label, { selector: 'span, small, em, strong, b' })).toBeNull();
    }
    expect(plain.textContent).not.toMatch(/in_store/);
  });

  it('opens the detail of a clicked row, with no further request', async () => {
    renderAtRoute(<Transactions />, PATH);
    const row = await rowFor('Fixture Online Order');
    const before = fakeBackend.requests.length;

    await userEvent.setup().click(row);

    const dialog = await screen.findByRole('dialog', { name: 'Fixture Online Order' });
    expect(dialog.textContent).toContain('ONLINE ORDER 7781');
    expect(dialog.textContent).toContain('Seattle');
    expect(fakeBackend.requests.length).toBe(before);
  });

  it('opens the detail of that row only, and closes it again', async () => {
    renderAtRoute(<Transactions />, PATH);
    const user = userEvent.setup();

    await user.click(await rowFor('Fixture Store Visit'));
    const dialog = await screen.findByRole('dialog', { name: 'Fixture Store Visit' });
    expect(dialog.textContent).not.toContain('ONLINE ORDER 7781');

    await user.click(within(dialog).getByRole('button', { name: /close/i }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it.each([
    ['Enter', '{Enter}'],
    ['Space', ' '],
  ])('opens the detail when %s is pressed on the focused row', async (_label, key) => {
    renderAtRoute(<Transactions />, PATH);
    const row = await rowFor('Fixture Online Order');
    const target = (row.querySelector('button, [role="button"]') as HTMLElement | null) ?? row;
    expect(target.tabIndex, 'the row can take focus').toBeGreaterThanOrEqual(0);
    const before = fakeBackend.requests.length;
    const user = userEvent.setup();

    target.focus();
    expect(target).toHaveFocus();
    await user.keyboard(key);

    expect(await screen.findByRole('dialog', { name: 'Fixture Online Order' })).toBeInTheDocument();
    expect(fakeBackend.requests.length).toBe(before);
  });

  it('gives the activatable control an accessible name that names the transaction', async () => {
    renderAtRoute(<Transactions />, PATH);
    const row = await rowFor('Fixture Online Order');

    const control = row.querySelector('button, [role="button"]') as HTMLElement | null;
    expect(control, 'a button inside the row').not.toBeNull();
    expect(within(row).getByRole('button', { name: /Fixture Online Order/ })).toBeInTheDocument();
  });
});

describe('Transactions logos (spec 141)', () => {
  beforeEach(() => {
    fakeBackend.reset();
  });

  const withLogos = [
    fixtures.transaction({ logo_id: logoId(1) }),
    fixtures.transaction({
      id: 'tx-uuid-2', name: 'Fixture Maple Cafe', merchant_name: 'Maple Cafe', date: '2026-11-29', pending: true,
      account_disconnected: true, logo_id: null,
    }),
    fixtures.transaction({ id: 'tx-uuid-3', name: 'Fixture Bare', merchant_name: null, date: '2026-11-28', logo_id: logoId(3) }),
  ];

  const merchantCell = (row: HTMLElement) => within(row).getAllByRole('cell')[2];

  it('puts the stored logo, or the placeholder, first in the right row\'s Merchant cell at 24 px, before the merchant name', async () => {
    fakeBackend.on('GET', '/transactions', { status: 200, data: fixtures.page(withLogos) });

    renderAtRoute(<Transactions />, PATH);

    const coffee = merchantCell(await rowFor('Fixture Coffee Shop'));
    const logo = coffee.querySelector('img[data-testid="plaid-logo"]') as HTMLImageElement;
    expect(logo, 'a stored logo in the Merchant cell').not.toBeNull();
    expect(logo.getAttribute('src')).toBe(`http://localhost:8000/api/clarion-app/plaid-integration/logos/${logoId(1)}`);
    expect(logo.getAttribute('width')).toBe('24');
    expect(logo.getAttribute('height')).toBe('24');
    expect(coffee.firstElementChild, 'the logo is the first element').toBe(logo);
    expect(coffee.textContent).toContain('Fixture Roasters');

    const maple = merchantCell(await rowFor('Fixture Maple Cafe'));
    const placeholder = maple.querySelector('svg[data-testid="plaid-logo-placeholder"]');
    expect(placeholder, 'the placeholder for a row without a logo').not.toBeNull();
    expect(placeholder?.getAttribute('width')).toBe('24');
    expect(maple.firstElementChild).toBe(placeholder);
    expect(maple.querySelector('img')).toBeNull();

    const bare = merchantCell(await rowFor('Fixture Bare'));
    expect(bare.querySelector('img[data-testid="plaid-logo"]'), 'a row with no merchant name still shows its logo').not.toBeNull();

    expect(document.querySelectorAll('img[data-testid="plaid-logo"]')).toHaveLength(2);
  });

  it('leaves row order, text and the pending and disconnected tags as they were without logos', async () => {
    const textOfRows = () => screen.queryAllByRole('row').slice(1).map((r) => r.textContent);

    fakeBackend.on('GET', '/transactions', {
      status: 200,
      data: fixtures.page(withLogos.map((r) => ({ ...r, logo_id: null }))),
    });
    const first = renderAtRoute(<Transactions />, PATH);
    await rowFor('Fixture Maple Cafe');
    const baseline = textOfRows();
    first.unmount();

    fakeBackend.reset();
    fakeBackend.on('GET', '/transactions', { status: 200, data: fixtures.page(withLogos) });
    renderAtRoute(<Transactions />, PATH);
    const maple = await rowFor('Fixture Maple Cafe');

    expect(document.querySelectorAll('img[data-testid="plaid-logo"]'), 'premise: the logos are drawn').toHaveLength(2);
    expect(textOfRows()).toEqual(baseline);
    expect(maple.textContent).toContain('pending');
    expect(maple.textContent).toContain('Disconnected');
    expect(textOfRows().map((t) => (t ?? '').slice(0, 10))).toEqual(['2026-12-01', '2026-11-29', '2026-11-28']);
  });
});
