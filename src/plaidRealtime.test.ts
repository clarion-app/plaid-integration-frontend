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

import { fakeBackend, fixtures, registeredChannelHandlers } from './testing/fakeBackend';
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
    const item = fixtures.item({ status: 'syncing_history', syncing: true });
    const store = await storeWithCachedItems([item]);
    expect(cachedItems(store)).toHaveLength(1);

    const { accounts: _omitted, ...payload } = fixtures.item({ status: 'active', syncing: false, last_success_at: '2026-12-04T11:00:00Z' });
    handler!.handler(payload, store.dispatch);

    const [cached] = cachedItems(store);
    expect(cached.status).toBe('active');
    expect(cached.syncing).toBe(false);
    expect(cached.last_success_at).toBe('2026-12-04T11:00:00Z');
    expect(cached.accounts, 'the accounts the payload does not carry are kept').toHaveLength(1);
    expect(fakeBackend.calls('GET', '/items'), 'no refetch for a known id').toHaveLength(1);
  });

  it('falls back to invalidating Items for an id it does not hold', async () => {
    const handler = handlerFor(EVENT);
    expect(handler, 'a handler is registered').toBeDefined();
    const store = await storeWithCachedItems([fixtures.item()]);

    const { accounts: _omitted, ...payload } = fixtures.item({ id: 'item-uuid-linked-in-another-tab' });
    handler!.handler(payload, store.dispatch);

    await waitFor(() => expect(fakeBackend.calls('GET', '/items')).toHaveLength(2));
  });
});
