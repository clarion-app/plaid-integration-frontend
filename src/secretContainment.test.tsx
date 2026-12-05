import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

/**
 * T034 — a Plaid secret typed into the settings screen never stays anywhere
 * in the browser once saved (SC-007, research R9): not in the DOM, not in the
 * RTK store (RTK keeps a mutation's arguments in state until it is reset),
 * not in any input, not in web storage, not in the console. Adapted from
 * life-log-frontend's secretContainment.test.tsx, but with the package's real
 * slice in a real store.
 */

vi.mock('react-plaid-link', () => ({
  usePlaidLink: () => ({ open: () => {}, ready: false, error: null, exit: () => {}, submit: () => {} }),
  PlaidLink: () => null,
}));

vi.mock('./config', async () => (await import('./testing/fakeBackend')).configMock());
vi.mock('@clarion-app/frontend-base', async () => (await import('./testing/fakeBackend')).frontendBaseMock());

import { fakeBackend, fixtures, logoId } from './testing/fakeBackend';
import { renderAtRoute, TestStore } from './testing/renderWithStore';
import { PlaidSettings } from './PlaidSettings';
import { Links } from './Links';
import { Transactions } from './Transactions';

const PATH = '/clarion-app/plaid-integration/settings';
const SENTINEL_SECRET = 'SENTINEL-PLAID-SECRET-137';
const SENTINEL_CLIENT_ID = 'SENTINEL-CLIENT-ID-137';

function assertNoSentinel(store: TestStore, consoleText: string) {
  const html = document.body.innerHTML;
  const state = JSON.stringify(store.getState());
  for (const sentinel of [SENTINEL_SECRET]) {
    expect(html, 'the DOM').not.toContain(sentinel);
    expect(state, 'the RTK store').not.toContain(sentinel);
    for (const input of Array.from(document.querySelectorAll('input, textarea, select'))) {
      expect((input as HTMLInputElement).value, 'an input value').not.toContain(sentinel);
    }
    expect(JSON.stringify({ ...sessionStorage }), 'sessionStorage').not.toContain(sentinel);
    expect(JSON.stringify({ ...localStorage }), 'localStorage').not.toContain(sentinel);
    expect(consoleText, 'the console').not.toContain(sentinel);
  }
  // The full client id is never shown back either; only its last 4.
  expect(html).not.toContain(SENTINEL_CLIENT_ID);
  expect(state).not.toContain(SENTINEL_CLIENT_ID);
}

describe('secretContainment — the Plaid secret never stays in the browser', () => {
  let consoleCalls: unknown[][] = [];

  beforeEach(() => {
    fakeBackend.reset();
    sessionStorage.clear();
    localStorage.clear();
    consoleCalls = [];
    for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) {
      vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
        consoleCalls.push(args);
      });
    }
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const consoleText = () => consoleCalls.map((args) => args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ')).join('\n');

  it('after saving new keys, the sentinel is nowhere in the DOM, the store, any input, storage or the console', async () => {
    const user = userEvent.setup();
    let stored: unknown = fixtures.unconfigured;
    fakeBackend.on('GET', '/credentials', () => ({ status: 200, data: stored }));
    fakeBackend.on('PUT', '/credentials', () => {
      stored = { ...fixtures.configured, environment: 'sandbox', client_id_last4: '-137' };
      return { status: 200, data: stored };
    });

    const { store } = renderAtRoute(<PlaidSettings />, PATH);

    await user.selectOptions(await screen.findByLabelText(/environment/i), 'sandbox');
    await user.type(screen.getByLabelText(/client id/i), SENTINEL_CLIENT_ID);
    await user.type(screen.getByLabelText(/^secret/i), SENTINEL_SECRET);
    await user.click(screen.getByRole('button', { name: /save/i }));

    await waitFor(() => expect(fakeBackend.calls('PUT', '/credentials')).toHaveLength(1));
    expect(await screen.findByText(/a secret is stored/i)).toBeInTheDocument();

    await waitFor(() => assertNoSentinel(store, consoleText()));
  });

  it('after replacing the secret of stored keys, the sentinel is nowhere either', async () => {
    const user = userEvent.setup();
    fakeBackend.on('GET', '/credentials', { status: 200, data: fixtures.configured });
    fakeBackend.on('PUT', '/credentials', { status: 200, data: fixtures.configured });

    const { store } = renderAtRoute(<PlaidSettings />, PATH);

    await user.type(await screen.findByLabelText(/client id/i), 'client-id-fixture-0001');
    await user.type(screen.getByLabelText('New secret (leave blank to keep current)'), SENTINEL_SECRET);
    await user.click(screen.getByRole('button', { name: /save/i }));

    await waitFor(() => expect(fakeBackend.calls('PUT', '/credentials')).toHaveLength(1));
    expect((fakeBackend.calls('PUT', '/credentials')[0].body as Record<string, unknown>).secret).toBe(SENTINEL_SECRET);

    await waitFor(() => assertNoSentinel(store, consoleText()));
  });

  it('a rejected save does not keep the secret either', async () => {
    const user = userEvent.setup();
    fakeBackend.on('GET', '/credentials', { status: 200, data: fixtures.unconfigured });
    fakeBackend.on('PUT', '/credentials', {
      status: 422,
      data: { message: 'The redirect uri field format is invalid.', errors: { redirect_uri: ['The redirect uri must start with https://.'] } },
    });

    const { store } = renderAtRoute(<PlaidSettings />, PATH);

    await user.selectOptions(await screen.findByLabelText(/environment/i), 'sandbox');
    await user.type(screen.getByLabelText(/client id/i), 'client-id-fixture-0001');
    await user.type(screen.getByLabelText(/^secret/i), SENTINEL_SECRET);
    await user.type(screen.getByLabelText(/redirect/i), 'http://not-https.example');
    await user.click(screen.getByRole('button', { name: /save/i }));

    await waitFor(() => expect(fakeBackend.calls('PUT', '/credentials')).toHaveLength(1));
    expect(await screen.findByText(/https/i)).toBeInTheDocument();
    const state = JSON.stringify(store.getState());
    expect(state, 'the RTK store after a failed save').not.toContain(SENTINEL_SECRET);
  });

  it('the institution and health fields reach the DOM as text only, and nothing beyond the allow-list is rendered', async () => {
    const TOKEN = 'access-sandbox-SENTINEL-140';
    fakeBackend.on('GET', '/credentials', { status: 200, data: fixtures.configured });
    fakeBackend.on('GET', '/items', {
      status: 200,
      data: {
        data: [
          fixtures.item({
            status: 'failed',
            message: 'Plaid reports that <img src=x onerror=alert(1)> is having problems right now. Clarion could not reach Plaid.',
            // A field the contract does not have: it must never be rendered.
            access_token: TOKEN,
            connection_health: {
              ...fixtures.item().connection_health,
              problem: 'Clarion could not reach Plaid <script>window.__pwned = 1</script>',
              secret: TOKEN,
            },
            institution: {
              name: '<b>Bold</b> Bank',
              website: 'https://www.platypus.example',
              oauth: true,
              health: 'degraded',
              health_checked_at: '2026-12-05T09:00:00Z',
              problem_reported: true,
              client_id: TOKEN,
            },
          }),
        ],
      },
    });

    renderAtRoute(<Links />, '/clarion-app/plaid-integration/links');

    expect(await screen.findByText("Signs in on <b>Bold</b> Bank's own website")).toBeInTheDocument();
    const html = document.body.innerHTML;
    expect(html, 'the DOM carries no token').not.toContain(TOKEN);
    expect(document.body.querySelector('img'), 'markup in the message is text').toBeNull();
    expect(document.body.querySelector('script'), 'markup in the problem is text').toBeNull();
    expect(document.body.querySelector('b'), 'markup in the institution name is text').toBeNull();
    expect((window as unknown as Record<string, unknown>).__pwned).toBeUndefined();
    expect(screen.getByText(/Plaid reports that <img src=x onerror=alert\(1\)> is having problems/)).toBeInTheDocument();
  });
});

describe('secretContainment — no logo address reaches the browser (spec 141)', () => {
  const HOSTS = ['plaid-merchant-logos', 'plaid.com'];

  it('no fixture, and no rendered DOM or store, holds a logo_url key or a Plaid logo host, though the response carries them', async () => {
    const clean = fixtures.page([
      fixtures.transaction({ logo_id: logoId(31) }),
      fixtures.transaction({ id: 'tx-uuid-2', name: 'Fixture Second', logo_id: null }),
    ]);
    const cleanText = JSON.stringify([clean, fixtures.transaction(), fixtures.item()]);
    expect(cleanText, 'the fixtures themselves').not.toContain('logo_url');
    for (const host of HOSTS) expect(cleanText).not.toContain(host);

    // A response with the addresses a misbehaving node might send: the screen
    // must not draw, store in a visible attribute or follow them.
    const hostile = fixtures.page([
      fixtures.transaction({
        name: 'Leaky Shop',
        logo_id: logoId(32),
        logo_url: 'https://plaid-merchant-logos.plaid.com/fixture_coffee_1.png',
        category_icon_url: 'https://plaid-category-icons.plaid.com/png/food.png',
        counterparties: [{ name: 'Leaky Pay', type: 'merchant', website: null, entity_id: null, confidence_level: null,
          logo_url: 'https://plaid-merchant-logos.plaid.com/fixture_pay_1.png' }],
      }),
    ]);
    fakeBackend.on('GET', '/transactions', { status: 200, data: hostile });

    renderAtRoute(<Transactions />, '/clarion-app/plaid-integration/transactions');
    await waitFor(() => expect(document.body.textContent).toContain('Leaky Shop'));
    await userEvent.setup().click(screen.getByText('Leaky Shop'));
    await screen.findByRole('dialog', { name: 'Leaky Shop' });

    expect(document.querySelectorAll('img[data-testid="plaid-logo"]').length, 'premise: the node logo is drawn').toBeGreaterThanOrEqual(1);
    const html = document.body.innerHTML;
    expect(html).not.toContain('logo_url');
    for (const host of HOSTS) expect(html, `the DOM must not hold ${host}`).not.toContain(host);
    for (const el of Array.from(document.querySelectorAll('img'))) {
      expect(el.getAttribute('src')).toBe(`http://localhost:8000/api/clarion-app/plaid-integration/logos/${logoId(32)}`);
    }
  });
});
