import { describe, it, expect, vi, beforeEach } from 'vitest';
import { waitFor } from '@testing-library/react';

/**
 * T036 — live link status (contracts/api.md §Broadcast; research R9),
 * following life-log-frontend's connectionRealtime.ts: the handler
 * registered for PlaidItemStatusChanged updates the cached GET /items entry
 * by id, keeping its accounts (the payload is the Item resource without
 * accounts), and falls back to invalidating the Items tag for an id it does
 * not hold.
 */

vi.mock('./config', async () => (await import('./testing/fakeBackend')).configMock());
vi.mock('@clarion-app/frontend-base', async () => (await import('./testing/fakeBackend')).frontendBaseMock());

import { fakeBackend, fixtures, logoId, registeredChannelHandlers } from './testing/fakeBackend';
import { createTestStore } from './testing/renderWithStore';
import { plaidIntegrationApi } from './plaidIntegrationApi';
import { PLAID_ACCOUNT_EVENT, PLAID_RECURRING_EVENT } from './plaidRealtime';
import { PLAID_LIABILITIES_EVENT } from './plaidRealtime';
import { PLAID_INVESTMENTS_EVENT } from './plaidRealtime';

const EVENT = '.ClarionApp\\PlaidIntegration\\Events\\PlaidItemStatusChanged';

function handlerFor(event: string) {
  return registeredChannelHandlers.find((h) => h.event === event);
}

/** The cached GET /items list, whether or not the slice unwraps `data`. */
function cachedItems(store: ReturnType<typeof createTestStore>): Array<Record<string, any>> {
  const entry = (plaidIntegrationApi.endpoints as any).getItems.select(undefined)(store.getState());
  const data = entry?.data;
  return Array.isArray(data) ? data : (data?.data ?? []);
}

async function storeWithCachedItems(items: unknown[]) {
  fakeBackend.on('GET', '/items', { status: 200, data: { data: items } });
  const store = createTestStore();
  // Keep the subscription, as a mounted Links screen would.
  await store.dispatch((plaidIntegrationApi.endpoints as any).getItems.initiate(undefined));
  return store;
}

describe('plaidRealtime', () => {
  beforeEach(() => {
    fakeBackend.reset();
  });

  it('registers a handler for PlaidItemStatusChanged on the user channel', () => {
    expect(handlerFor(EVENT)).toBeDefined();
  });

  it('updates the cached item by id and keeps its accounts', async () => {
    const handler = handlerFor(EVENT);
    expect(handler, 'a handler is registered').toBeDefined();
    const item = fixtures.item({ status: 'active', syncing: false });
    const store = await storeWithCachedItems([item]);
    expect(cachedItems(store)).toHaveLength(1);

    // A download starting: the status fields change in place, nothing else
    // is stale yet.
    const { accounts: _omitted, ...payload } = fixtures.item({ status: 'active', syncing: true, last_attempt_at: '2026-12-04T11:00:00Z' });
    handler!.handler(payload, store.dispatch);

    const [cached] = cachedItems(store);
    expect(cached.syncing).toBe(true);
    expect(cached.last_attempt_at).toBe('2026-12-04T11:00:00Z');
    expect(cached.accounts, 'the accounts the payload does not carry are kept').toHaveLength(1);
    expect(fakeBackend.calls('GET', '/items'), 'no refetch when a download starts').toHaveLength(1);
  });

  /**
   * T081 regression (reconciliation defect D2). The payload carries no
   * accounts, so merging it alone left an open Links screen without the
   * accounts and balances a finished download wrote (the first download
   * creates them: US1 AS2, FR-013, SC-001), and an open Transactions screen
   * without its new rows.
   */
  it('refetches the links and the transactions when a download ends', async () => {
    const handler = handlerFor(EVENT);
    const store = await storeWithCachedItems([fixtures.item({ status: 'syncing_history', syncing: true, accounts: [] })]);
    fakeBackend.on('GET', '/transactions', { status: 200, data: { data: [], meta: { page: 1, per_page: 50, total: 0 } } });
    await store.dispatch((plaidIntegrationApi.endpoints as any).getTransactions.initiate(undefined));
    fakeBackend.on('GET', '/items', { status: 200, data: { data: [fixtures.item({ status: 'active', syncing: false })] } });

    const { accounts: _omitted, ...payload } = fixtures.item({ status: 'active', syncing: false, last_success_at: '2026-12-04T11:00:00Z' });
    handler!.handler(payload, store.dispatch);

    expect(cachedItems(store)[0].status, 'the status is shown at once').toBe('active');
    await waitFor(() => expect(fakeBackend.calls('GET', '/items')).toHaveLength(2));
    await waitFor(() => expect(fakeBackend.calls('GET', '/transactions')).toHaveLength(2));
    await waitFor(() => expect(cachedItems(store)[0].accounts, 'the accounts the download wrote appear').toHaveLength(1));
  });

  /**
   * T081 regression (D2). A finished removal: with "delete them" the link is
   * gone and must leave the screen (it stayed, labelled disconnected); with
   * "keep" its accounts and rows become disconnected (FR-026).
   */
  it('refetches the links and the transactions when a link becomes disconnected', async () => {
    const handler = handlerFor(EVENT);
    const store = await storeWithCachedItems([fixtures.item({ status: 'removing', syncing: false })]);
    fakeBackend.on('GET', '/items', { status: 200, data: { data: [] } });

    const { accounts: _omitted, ...payload } = fixtures.item({ status: 'disconnected', syncing: false });
    handler!.handler(payload, store.dispatch);

    await waitFor(() => expect(fakeBackend.calls('GET', '/items')).toHaveLength(2));
    await waitFor(() => expect(cachedItems(store), 'a deleted link leaves the list').toHaveLength(0));
  });

  it('falls back to invalidating Items for an id it does not hold', async () => {
    const handler = handlerFor(EVENT);
    expect(handler, 'a handler is registered').toBeDefined();
    const store = await storeWithCachedItems([fixtures.item()]);

    const { accounts: _omitted, ...payload } = fixtures.item({ id: 'item-uuid-linked-in-another-tab' });
    handler!.handler(payload, store.dispatch);

    await waitFor(() => expect(fakeBackend.calls('GET', '/items')).toHaveLength(2));
  });

  it('replaces the cached item\'s connection health with the broadcast one', async () => {
    const handler = handlerFor(EVENT);
    expect(handler, 'a handler is registered').toBeDefined();
    const awaiting = { ...fixtures.item().connection_health, consent_expires_at: '2026-12-08T00:00:00Z', consent_state: 'awaiting_check', checked_at: '2026-12-05T09:00:00Z' };
    const store = await storeWithCachedItems([fixtures.item({ connection_health: awaiting })]);
    expect(cachedItems(store)[0].connection_health.consent_state).toBe('awaiting_check');

    const changed = { ...awaiting, consent_expires_at: '2027-03-05T00:00:00Z', consent_state: 'ok', checked_at: '2026-12-05T09:02:00Z', problem: null };
    const { accounts: _omitted, ...payload } = fixtures.item({ connection_health: changed });
    handler!.handler(payload, store.dispatch);

    const [cached] = cachedItems(store);
    expect(cached.connection_health).toEqual(changed);
    expect(cached.accounts, 'the accounts the payload does not carry are kept').toHaveLength(1);
    expect(fakeBackend.calls('GET', '/items'), 'no refetch for a health change').toHaveLength(1);
  });

  it('replaces the cached item\'s institution with the broadcast one, including its logo_id', async () => {
    const handler = handlerFor(EVENT);
    expect(handler, 'a handler is registered').toBeDefined();
    const store = await storeWithCachedItems([fixtures.item({ institution: fixtures.institution({ logo_id: null }) })]);
    expect(cachedItems(store)[0].institution.logo_id).toBeNull();

    const served = logoId(51);
    const { accounts: _omitted, ...payload } = fixtures.item({ institution: fixtures.institution({ logo_id: served }) });
    handler!.handler(payload, store.dispatch);

    const [cached] = cachedItems(store);
    expect(cached.institution.logo_id, 'the logo the check just kept').toBe(served);
    expect(cached.accounts, 'the accounts the payload does not carry are kept').toHaveLength(1);
    expect(fakeBackend.calls('GET', '/items'), 'no refetch for a logo').toHaveLength(1);
  });

  it('merges bank_fetch from a PlaidItemStatusChanged payload into the cached item (spec 142)', async () => {
    const handler = handlerFor(EVENT);
    const store = await storeWithCachedItems([fixtures.item()]);
    expect(cachedItems(store)[0].bank_fetch.state).toBe('idle');

    const inProgress = fixtures.bankFetch({ offered: false, reason: 'in_progress', state: 'in_progress', requested_at: '2026-12-05T10:00:00Z', in_progress_until: '2026-12-05T10:20:00Z' });
    const { accounts: _omitted, ...payload } = fixtures.item({ bank_fetch: inProgress });
    handler!.handler(payload, store.dispatch);

    const [cached] = cachedItems(store);
    expect(cached.bank_fetch).toEqual(inProgress);
    expect(cached.accounts, 'the accounts the payload does not carry are kept').toHaveLength(1);
    expect(fakeBackend.calls('GET', '/items'), 'no refetch for a fetch state change').toHaveLength(1);
  });
});

describe('plaidRealtime: PlaidAccountChanged (spec 142, FC §Realtime)', () => {
  beforeEach(() => {
    fakeBackend.reset();
  });

  const two = () => [
    fixtures.account({ id: 'acc-uuid-1', name: 'Checking' }),
    fixtures.account({ id: 'acc-uuid-2', name: 'Card', type: 'credit', subtype: 'credit card', current_balance: '250.0000', credit_limit: '1000.0000', credit_utilization: 25 }),
  ];

  const READ = '2026-12-05T10:00:30Z';

  const changed = (overrides: Record<string, unknown> = {}) => ({
    ...fixtures.account({
      id: 'acc-uuid-2', name: 'Card', type: 'credit', subtype: 'credit card',
      current_balance: '400.5000', available_balance: '599.5000', credit_limit: '1000.0000', credit_utilization: 40,
      balance_source: 'realtime', balance_realtime_at: READ, balance_updated_at: READ,
      realtime_balance: fixtures.realtimeBalance({ offered: false, reason: 'too_soon', state: 'ended', outcome: 'ok', ended_at: READ, retry_at: '2026-12-05T10:05:00Z' }),
    }),
    item_id: 'item-uuid-1',
    ...overrides,
  });

  it('registers a handler for PlaidAccountChanged on the user channel', () => {
    expect(PLAID_ACCOUNT_EVENT).toBe('.ClarionApp\\PlaidIntegration\\Events\\PlaidAccountChanged');
    expect(handlerFor(PLAID_ACCOUNT_EVENT)).toBeDefined();
  });

  it('updates one account in place (balance, label fields, realtime_balance) and leaves the others and the item alone', async () => {
    const handler = handlerFor(PLAID_ACCOUNT_EVENT);
    expect(handler, 'a handler is registered').toBeDefined();
    const item = fixtures.item({ accounts: two(), status: 'active', syncing: true, bank_fetch: fixtures.bankFetch({ state: 'ended', outcome: 'found' }) });
    const store = await storeWithCachedItems([item]);
    const before = cachedItems(store)[0];

    handler!.handler(changed(), store.dispatch);

    const [cached] = cachedItems(store);
    const [first, card] = cached.accounts;
    expect(card.current_balance).toBe('400.5000');
    expect(card.available_balance).toBe('599.5000');
    expect(card.balance_source).toBe('realtime');
    expect(card.balance_realtime_at).toBe(READ);
    expect(card.balance_updated_at).toBe(READ);
    expect(card.credit_utilization).toBe(40);
    expect(card.realtime_balance.state).toBe('ended');
    expect(card.realtime_balance.outcome).toBe('ok');
    expect(first, 'the other account is untouched').toEqual(before.accounts[0]);
    const { accounts: _a, ...itemFields } = cached;
    const { accounts: _b, ...beforeFields } = before;
    expect(itemFields, "the item's own fields are untouched").toEqual(beforeFields);
    expect(cached.accounts).toHaveLength(2);
    expect(fakeBackend.calls('GET', '/items'), 'no refetch').toHaveLength(1);
  });

  it('shows the in-progress state from the queued push, then the ended one', async () => {
    const handler = handlerFor(PLAID_ACCOUNT_EVENT);
    expect(handler, 'a handler is registered').toBeDefined();
    const store = await storeWithCachedItems([fixtures.item({ accounts: two() })]);

    handler!.handler(
      changed({
        current_balance: '250.0000', balance_source: 'cached', balance_realtime_at: null,
        realtime_balance: fixtures.realtimeBalance({ offered: false, reason: 'in_progress', state: 'in_progress', requested_at: '2026-12-05T10:00:00Z', in_progress_until: '2026-12-05T10:02:00Z' }),
      }),
      store.dispatch,
    );

    expect(cachedItems(store)[0].accounts[1].realtime_balance.state).toBe('in_progress');
    expect(cachedItems(store)[0].accounts[1].balance_source).toBe('cached');
  });

  it('invalidates Items for an item it does not hold', async () => {
    const handler = handlerFor(PLAID_ACCOUNT_EVENT);
    expect(handler, 'a handler is registered').toBeDefined();
    const store = await storeWithCachedItems([fixtures.item({ accounts: two() })]);

    handler!.handler(changed({ item_id: 'item-uuid-linked-in-another-tab' }), store.dispatch);

    await waitFor(() => expect(fakeBackend.calls('GET', '/items')).toHaveLength(2));
  });

  it('invalidates Items for an account the cached item does not hold', async () => {
    const handler = handlerFor(PLAID_ACCOUNT_EVENT);
    expect(handler, 'a handler is registered').toBeDefined();
    const store = await storeWithCachedItems([fixtures.item({ accounts: two() })]);

    handler!.handler(changed({ id: 'acc-uuid-new-in-another-tab' }), store.dispatch);

    await waitFor(() => expect(fakeBackend.calls('GET', '/items')).toHaveLength(2));
    expect(cachedItems(store)[0].accounts, 'nothing was replaced meanwhile').toHaveLength(2);
  });

  it('ignores a payload without an id or item_id', async () => {
    const handler = handlerFor(PLAID_ACCOUNT_EVENT);
    expect(handler, 'a handler is registered').toBeDefined();
    const store = await storeWithCachedItems([fixtures.item({ accounts: two() })]);
    const before = cachedItems(store);

    handler!.handler({}, store.dispatch);
    handler!.handler(null, store.dispatch);

    expect(cachedItems(store)).toEqual(before);
    expect(fakeBackend.calls('GET', '/items')).toHaveLength(1);
  });
});

describe('plaidRealtime: PlaidRecurringStreamsChanged (spec 143 T051, FC §Realtime)', () => {
  beforeEach(() => {
    fakeBackend.reset();
  });

  /** A mounted Recurring screen: the list query is subscribed. */
  async function storeWithSubscribedList() {
    fakeBackend.on('GET', '/recurring', { status: 200, data: { data: [], links: [] } });
    const store = createTestStore();
    await store.dispatch((plaidIntegrationApi.endpoints as any).getRecurringStreams.initiate(undefined));
    return store;
  }

  it('is named by the event class and registers a handler on the user channel', () => {
    expect(PLAID_RECURRING_EVENT).toBe('.ClarionApp\\PlaidIntegration\\Events\\PlaidRecurringStreamsChanged');
    expect(handlerFor(PLAID_RECURRING_EVENT)).toBeDefined();
  });

  it('invalidates Recurring for a payload with a string item_id: a subscribed list refetches once', async () => {
    const handler = handlerFor(PLAID_RECURRING_EVENT);
    expect(handler, 'a handler is registered').toBeDefined();
    const store = await storeWithSubscribedList();
    expect(fakeBackend.calls('GET', '/recurring')).toHaveLength(1);

    handler!.handler({ item_id: 'item-uuid-1' }, store.dispatch);

    await waitFor(() => expect(fakeBackend.calls('GET', '/recurring')).toHaveLength(2));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(fakeBackend.calls('GET', '/recurring'), 'exactly one refetch').toHaveLength(2);
  });

  it('does nothing for a payload without a string item_id', async () => {
    const handler = handlerFor(PLAID_RECURRING_EVENT);
    expect(handler, 'a handler is registered').toBeDefined();
    const store = await storeWithSubscribedList();

    handler!.handler({}, store.dispatch);
    handler!.handler(null, store.dispatch);
    handler!.handler({ item_id: 42 }, store.dispatch);
    handler!.handler({ item_id: null }, store.dispatch);
    await new Promise((resolve) => setTimeout(resolve, 100));

    expect(fakeBackend.calls('GET', '/recurring'), 'no refetch').toHaveLength(1);
  });
});

describe('plaidRealtime: a download ends or a link is disconnected, Recurring too (spec 143 T062, FC §Realtime)', () => {
  beforeEach(() => {
    fakeBackend.reset();
  });

  /** Links cached as a Links screen holds them, and a stream's detail subscribed as the open Recurring detail holds it. */
  async function storeWithLinkAndOpenDetail(item: Record<string, any>) {
    fakeBackend.on('GET', '/recurring/stream-out-1', { status: 200, data: fixtures.recurringDetail({ id: 'stream-out-1' }, []) });
    fakeBackend.on('GET', '/recurring', { status: 200, data: { data: [], links: [] } });
    const store = await storeWithCachedItems([item]);
    await store.dispatch((plaidIntegrationApi.endpoints as any).getRecurringStream.initiate('stream-out-1'));
    await store.dispatch((plaidIntegrationApi.endpoints as any).getRecurringStreams.initiate(undefined));
    expect(fakeBackend.calls('GET', '/recurring/stream-out-1'), 'premise: the open detail was fetched once').toHaveLength(1);

    return store;
  }

  it('a download that ended also refetches the open stream detail and the list', async () => {
    const handler = handlerFor(EVENT);
    const store = await storeWithLinkAndOpenDetail(fixtures.item({ status: 'syncing_history', syncing: true }));

    const { accounts: _omitted, ...payload } = fixtures.item({ status: 'active', syncing: false, last_success_at: '2026-12-04T11:00:00Z' });
    handler!.handler(payload, store.dispatch);

    await waitFor(() => expect(fakeBackend.calls('GET', '/recurring/stream-out-1'), 'the detail refetches').toHaveLength(2));
    await waitFor(() => expect(fakeBackend.calls('GET', '/recurring'), 'the list refetches').toHaveLength(2));
    expect(fakeBackend.calls('GET', '/items'), 'the links refetch as before').toHaveLength(2);
  });

  it('a link that became disconnected also refetches the open stream detail', async () => {
    const handler = handlerFor(EVENT);
    const store = await storeWithLinkAndOpenDetail(fixtures.item({ status: 'removing', syncing: false }));

    const { accounts: _omitted, ...payload } = fixtures.item({ status: 'disconnected', syncing: false });
    handler!.handler(payload, store.dispatch);

    await waitFor(() => expect(fakeBackend.calls('GET', '/recurring/stream-out-1')).toHaveLength(2));
    expect(fakeBackend.calls('GET', '/items'), 'the links refetch as before').toHaveLength(2);
  });

  it('a download that merely started refetches neither the detail nor the list, and an id it does not hold only the links', async () => {
    const handler = handlerFor(EVENT);
    const store = await storeWithLinkAndOpenDetail(fixtures.item({ status: 'active', syncing: false }));

    const { accounts: _omitted, ...started } = fixtures.item({ status: 'active', syncing: true });
    handler!.handler(started, store.dispatch);
    const { accounts: _also, ...elsewhere } = fixtures.item({ id: 'item-uuid-linked-in-another-tab' });
    handler!.handler(elsewhere, store.dispatch);

    await waitFor(() => expect(fakeBackend.calls('GET', '/items')).toHaveLength(2));
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(fakeBackend.calls('GET', '/recurring/stream-out-1')).toHaveLength(1);
    expect(fakeBackend.calls('GET', '/recurring')).toHaveLength(1);
  });
});

describe('plaidRealtime: PlaidLiabilitiesChanged (spec 144 US4.5, FC §Realtime)', () => {
  beforeEach(() => {
    fakeBackend.reset();
  });

  /** A mounted Links screen: the list query is subscribed. */
  async function storeWithSubscribedList() {
    fakeBackend.on('GET', '/items', { status: 200, data: { data: [fixtures.item()] } });
    const store = createTestStore();
    await store.dispatch((plaidIntegrationApi.endpoints as any).getItems.initiate(undefined));
    return store;
  }

  it('is named by the event class and registers a handler on the user channel', () => {
    expect(PLAID_LIABILITIES_EVENT).toBe('.ClarionApp\\PlaidIntegration\\Events\\PlaidLiabilitiesChanged');
    expect(handlerFor(PLAID_LIABILITIES_EVENT)).toBeDefined();
  });

  it('invalidates Items for a payload with a string item_id: a subscribed list refetches once', async () => {
    const handler = handlerFor(PLAID_LIABILITIES_EVENT);
    expect(handler, 'a handler is registered').toBeDefined();
    const store = await storeWithSubscribedList();
    expect(fakeBackend.calls('GET', '/items')).toHaveLength(1);

    handler!.handler({ item_id: 'item-uuid-1' }, store.dispatch);

    await waitFor(() => expect(fakeBackend.calls('GET', '/items')).toHaveLength(2));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(fakeBackend.calls('GET', '/items'), 'exactly one refetch').toHaveLength(2);
  });

  it('does nothing for a payload without a string item_id', async () => {
    const handler = handlerFor(PLAID_LIABILITIES_EVENT);
    expect(handler, 'a handler is registered').toBeDefined();
    const store = await storeWithSubscribedList();

    handler!.handler({}, store.dispatch);
    handler!.handler(null, store.dispatch);
    handler!.handler({ item_id: 42 }, store.dispatch);
    handler!.handler({ item_id: null }, store.dispatch);
    await new Promise((resolve) => setTimeout(resolve, 100));

    expect(fakeBackend.calls('GET', '/items'), 'no refetch').toHaveLength(1);
  });

  it('ignores unknown fields: they are not merged into the cache and the list is refetched once', async () => {
    const handler = handlerFor(PLAID_LIABILITIES_EVENT);
    expect(handler, 'a handler is registered').toBeDefined();
    const store = await storeWithSubscribedList();
    const before = JSON.parse(JSON.stringify(store.getState()[plaidIntegrationApi.reducerPath].queries));

    handler!.handler({ item_id: 'item-uuid-1', liabilities: { state: 'failed' }, statement_balance: '1.00', surprise: true }, store.dispatch);

    await waitFor(() => expect(fakeBackend.calls('GET', '/items')).toHaveLength(2));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(fakeBackend.calls('GET', '/items'), 'exactly one refetch').toHaveLength(2);
    const [cached] = cachedItems(store);
    expect(cached.liabilities.state, 'the pushed fields were not merged').not.toBe('failed');
    expect(JSON.stringify(cachedItems(store))).not.toContain('surprise');
    expect(before, 'premise: the cache held a list before').toBeTruthy();
  });
});

describe('plaidRealtime: PlaidInvestmentsChanged (spec 145 US5, FC §Realtime)', () => {
  beforeEach(() => {
    fakeBackend.reset();
  });

  /** A mounted Investments screen and a mounted Linked accounts screen: both queries are subscribed. */
  async function storeWithSubscribedScreens() {
    fakeBackend.on('GET', '/items', { status: 200, data: { data: [fixtures.item()] } });
    fakeBackend.on('GET', '/investments', { status: 200, data: fixtures.investmentsAnswer([fixtures.investmentAccount()]) });
    const store = createTestStore();
    await store.dispatch((plaidIntegrationApi.endpoints as any).getItems.initiate(undefined));
    await store.dispatch((plaidIntegrationApi.endpoints as any).getInvestments.initiate(undefined));
    return store;
  }

  it('is named by the event class and registers a handler on the user channel', () => {
    expect(PLAID_INVESTMENTS_EVENT).toBe('.ClarionApp\\PlaidIntegration\\Events\\PlaidInvestmentsChanged');
    expect(handlerFor(PLAID_INVESTMENTS_EVENT)).toBeDefined();
  });

  it('invalidates Investments and Items for a payload with a string item_id: each subscribed list refetches once', async () => {
    const handler = handlerFor(PLAID_INVESTMENTS_EVENT);
    expect(handler, 'a handler is registered').toBeDefined();
    const store = await storeWithSubscribedScreens();
    expect(fakeBackend.calls('GET', '/items')).toHaveLength(1);
    expect(fakeBackend.calls('GET', '/investments')).toHaveLength(1);

    handler!.handler({ item_id: 'item-uuid-1' }, store.dispatch);

    await waitFor(() => expect(fakeBackend.calls('GET', '/investments')).toHaveLength(2));
    await waitFor(() => expect(fakeBackend.calls('GET', '/items')).toHaveLength(2));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(fakeBackend.calls('GET', '/investments'), 'exactly one refetch of the screen').toHaveLength(2);
    expect(fakeBackend.calls('GET', '/items'), 'exactly one refetch of the links').toHaveLength(2);
  });

  it('ignores a malformed payload', async () => {
    const handler = handlerFor(PLAID_INVESTMENTS_EVENT);
    expect(handler, 'a handler is registered').toBeDefined();
    const store = await storeWithSubscribedScreens();

    handler!.handler({}, store.dispatch);
    handler!.handler(null, store.dispatch);
    handler!.handler({ item_id: 42 }, store.dispatch);
    handler!.handler({ item_id: null }, store.dispatch);
    await new Promise((resolve) => setTimeout(resolve, 100));

    expect(fakeBackend.calls('GET', '/investments'), 'no refetch of the screen').toHaveLength(1);
    expect(fakeBackend.calls('GET', '/items'), 'no refetch of the links').toHaveLength(1);
  });

  it('ignores unknown fields: they are not merged into the cache', async () => {
    const handler = handlerFor(PLAID_INVESTMENTS_EVENT);
    expect(handler, 'a handler is registered').toBeDefined();
    const store = await storeWithSubscribedScreens();

    handler!.handler({ item_id: 'item-uuid-1', holdings: [{ quantity: '1' }], surprise: true }, store.dispatch);

    await waitFor(() => expect(fakeBackend.calls('GET', '/investments')).toHaveLength(2));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(JSON.stringify(store.getState()[plaidIntegrationApi.reducerPath].queries)).not.toContain('surprise');
  });
});

describe('plaidRealtime: PlaidStatementsChanged and the link-level changes (spec 146 US4, FC §Realtime)', () => {
  const STATEMENTS_EVENT = '.ClarionApp\\PlaidIntegration\\Events\\PlaidStatementsChanged';

  beforeEach(() => {
    fakeBackend.reset();
  });

  /** A mounted Statements screen and a mounted Linked accounts screen: both queries are subscribed. */
  async function storeWithSubscribedScreens(items: unknown[] = [fixtures.item()]) {
    fakeBackend.on('GET', '/items', { status: 200, data: { data: items } });
    const store = createTestStore();
    await store.dispatch((plaidIntegrationApi.endpoints as any).getItems.initiate(undefined));
    await store.dispatch((plaidIntegrationApi.endpoints as any).listStatements.initiate(undefined));
    expect(fakeBackend.calls('GET', '/items'), 'premise: the links were fetched once').toHaveLength(1);
    expect(fakeBackend.calls('GET', '/statements'), 'premise: the statements were fetched once').toHaveLength(1);

    return store;
  }

  it('registers a handler for PlaidStatementsChanged on the user channel', () => {
    expect(handlerFor(STATEMENTS_EVENT), 'a handler is registered').toBeDefined();
  });

  it('invalidates Statements and Items for a payload with a string item_id: each subscribed screen refetches once', async () => {
    const handler = handlerFor(STATEMENTS_EVENT);
    expect(handler, 'a handler is registered').toBeDefined();
    const store = await storeWithSubscribedScreens();

    handler!.handler({ item_id: 'item-uuid-1' }, store.dispatch);

    await waitFor(() => expect(fakeBackend.calls('GET', '/statements')).toHaveLength(2));
    await waitFor(() => expect(fakeBackend.calls('GET', '/items')).toHaveLength(2));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(fakeBackend.calls('GET', '/statements'), 'exactly one refetch of the screen').toHaveLength(2);
    expect(fakeBackend.calls('GET', '/items'), 'exactly one refetch of the links').toHaveLength(2);
  });

  it('ignores a malformed payload', async () => {
    const handler = handlerFor(STATEMENTS_EVENT);
    expect(handler, 'a handler is registered').toBeDefined();
    const store = await storeWithSubscribedScreens();

    handler!.handler({}, store.dispatch);
    handler!.handler(null, store.dispatch);
    handler!.handler({ item_id: 42 }, store.dispatch);
    await new Promise((resolve) => setTimeout(resolve, 100));

    expect(fakeBackend.calls('GET', '/statements')).toHaveLength(1);
    expect(fakeBackend.calls('GET', '/items')).toHaveLength(1);
  });

  it('ignores unknown fields: they are not merged into the cache', async () => {
    const handler = handlerFor(STATEMENTS_EVENT);
    expect(handler, 'a handler is registered').toBeDefined();
    const store = await storeWithSubscribedScreens();

    handler!.handler({ item_id: 'item-uuid-1', statements: [{ id: 'x' }], surprise: true }, store.dispatch);

    await waitFor(() => expect(fakeBackend.calls('GET', '/statements')).toHaveLength(2));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(JSON.stringify(store.getState()[plaidIntegrationApi.reducerPath].queries)).not.toContain('surprise');
  });

  it('PlaidItemStatusChanged for a held link whose fields merely changed also refetches Statements, once', async () => {
    const handler = handlerFor(EVENT);
    const store = await storeWithSubscribedScreens([fixtures.item({ status: 'active', syncing: false })]);

    const { accounts: _omitted, ...payload } = fixtures.item({ status: 'active', syncing: false, last_success_at: '2026-12-04T11:00:00Z' });
    handler!.handler(payload, store.dispatch);

    await waitFor(() => expect(fakeBackend.calls('GET', '/statements'), 'the screen refetches').toHaveLength(2));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(fakeBackend.calls('GET', '/statements')).toHaveLength(2);
    expect(fakeBackend.calls('GET', '/items'), 'the links are updated in place, not refetched').toHaveLength(1);
  });

  it('PlaidItemStatusChanged for a link the cache does not hold refetches Statements and the links', async () => {
    const handler = handlerFor(EVENT);
    const store = await storeWithSubscribedScreens();

    const { accounts: _omitted, ...elsewhere } = fixtures.item({ id: 'item-uuid-linked-in-another-tab' });
    handler!.handler(elsewhere, store.dispatch);

    await waitFor(() => expect(fakeBackend.calls('GET', '/items')).toHaveLength(2));
    await waitFor(() => expect(fakeBackend.calls('GET', '/statements')).toHaveLength(2));
  });

  it('PlaidItemStatusChanged for a download that ended refetches Statements as well as the links and the transactions', async () => {
    const handler = handlerFor(EVENT);
    const store = await storeWithSubscribedScreens([fixtures.item({ status: 'syncing_history', syncing: true })]);

    const { accounts: _omitted, ...payload } = fixtures.item({ status: 'active', syncing: false });
    handler!.handler(payload, store.dispatch);

    await waitFor(() => expect(fakeBackend.calls('GET', '/items')).toHaveLength(2));
    await waitFor(() => expect(fakeBackend.calls('GET', '/statements')).toHaveLength(2));
  });

  it('PlaidItemStatusChanged for a link that became disconnected refetches Statements too', async () => {
    const handler = handlerFor(EVENT);
    const store = await storeWithSubscribedScreens([fixtures.item({ status: 'removing', syncing: false })]);

    const { accounts: _omitted, ...payload } = fixtures.item({ status: 'disconnected', syncing: false });
    handler!.handler(payload, store.dispatch);

    await waitFor(() => expect(fakeBackend.calls('GET', '/statements')).toHaveLength(2));
  });

  it('PlaidItemStatusChanged without an id invalidates nothing', async () => {
    const handler = handlerFor(EVENT);
    const store = await storeWithSubscribedScreens();

    handler!.handler({ status: 'active' }, store.dispatch);
    handler!.handler(null, store.dispatch);
    await new Promise((resolve) => setTimeout(resolve, 100));

    expect(fakeBackend.calls('GET', '/statements')).toHaveLength(1);
  });
});
