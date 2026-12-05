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
import './plaidRealtime';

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
