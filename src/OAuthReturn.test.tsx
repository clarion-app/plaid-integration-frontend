import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, screen, waitFor } from '@testing-library/react';

/**
 * T068 — the OAuth return route resumes Link for a new link, a repair or an
 * account update (research R9; FR-020, FR-034, SC-007). LinkButton stores
 * the link context ({link_token, mode, item_id?}) in sessionStorage before
 * open(); an OAuth institution then sends the browser to
 * /clarion-app/plaid-integration/oauth-return, which re-opens Link with
 * receivedRedirectUri and finishes the same way the Links screen would.
 * Plaid Link is replaced by a mock of react-plaid-link's usePlaidLink.
 */

const plaidLink = vi.hoisted(() => ({
  config: null as null | Record<string, any>,
  opened: [] as Array<string | null>,
}));

vi.mock('react-plaid-link', () => ({
  usePlaidLink: (config: Record<string, any>) => {
    plaidLink.config = config;
    return {
      open: () => {
        plaidLink.opened.push((config?.token as string | null) ?? null);
      },
      ready: Boolean(config?.token),
      error: null,
      exit: () => {},
      submit: () => {},
    };
  },
  PlaidLink: () => null,
}));

vi.mock('./config', async () => (await import('./testing/fakeBackend')).configMock());
vi.mock('@clarion-app/frontend-base', async () => (await import('./testing/fakeBackend')).frontendBaseMock());

import { fakeBackend, fixtures } from './testing/fakeBackend';
import { renderAtRoute } from './testing/renderWithStore';
import { OAuthReturn } from './OAuthReturn';
import { LINK_CONTEXT_KEY } from './components/LinkButton';

const PATH = '/clarion-app/plaid-integration/oauth-return';
const RETURN_URL = `${PATH}?oauth_state_id=fixture-state-1`;
const TOKEN = 'link-sandbox-fixture-oauth';
const ITEM_ID = 'item-uuid-1';

const successMetadata = {
  institution: { institution_id: 'ins_fixture_1', name: 'First Platypus Bank' },
  accounts: [
    { id: 'acc-1', name: 'Checking', mask: '0000', type: 'depository', subtype: 'checking', verification_status: null },
  ],
  link_session_id: 'link-session-fixture-1',
  transfer_status: null,
};

let setItem: ReturnType<typeof vi.spyOn>;

function storeContext(context: Record<string, unknown>) {
  sessionStorage.setItem(LINK_CONTEXT_KEY, JSON.stringify(context));
}

async function resume() {
  // The browser arrives at the OAuth return address.
  window.history.pushState({}, '', RETURN_URL);
  renderAtRoute(<OAuthReturn />, PATH, RETURN_URL);
  await waitFor(() => expect(plaidLink.opened).toContain(TOKEN));
  expect(plaidLink.config?.token).toBe(TOKEN);
  expect(plaidLink.config?.receivedRedirectUri, 'Link resumes with the full return address').toBe(window.location.href);
  expect(window.location.href).toContain('oauth_state_id=fixture-state-1');
}

async function succeed() {
  await act(async () => {
    plaidLink.config!.onSuccess('public-sandbox-fixture-oauth', successMetadata);
  });
}

function expectNoAccessTokenStored() {
  for (const call of setItem.mock.calls) {
    expect(`${call[0]}=${call[1]}`, 'no access token is ever written to storage').not.toMatch(/access-|access_token/i);
  }
  for (const store of [sessionStorage, localStorage]) {
    for (let i = 0; i < store.length; i++) {
      expect(store.getItem(store.key(i)!) ?? '').not.toMatch(/access-|access_token/i);
    }
  }
}

describe('OAuthReturn', () => {
  beforeEach(() => {
    fakeBackend.reset();
    plaidLink.config = null;
    plaidLink.opened = [];
    sessionStorage.clear();
    localStorage.clear();
    setItem = vi.spyOn(Storage.prototype, 'setItem');
  });

  afterEach(() => {
    setItem.mockRestore();
    window.history.pushState({}, '', '/');
  });

  it('a new link resumes Link with receivedRedirectUri, posts /items and clears the stored context', async () => {
    storeContext({ link_token: TOKEN, mode: 'link' });
    fakeBackend.on('POST', '/items', { status: 201, data: { data: fixtures.item({ status: 'syncing_history' }) } });

    await resume();
    await succeed();

    await waitFor(() => expect(fakeBackend.calls('POST', '/items')).toHaveLength(1));
    expect(fakeBackend.calls('POST', '/items')[0].body).toEqual({
      public_token: 'public-sandbox-fixture-oauth',
      institution: { id: 'ins_fixture_1', name: 'First Platypus Bank' },
      accounts: [{ id: 'acc-1', mask: '0000', type: 'depository', subtype: 'checking' }],
    });
    expect(fakeBackend.calls('POST', `/items/${ITEM_ID}/repaired`)).toHaveLength(0);
    expect(sessionStorage.getItem(LINK_CONTEXT_KEY)).toBeNull();
    expectNoAccessTokenStored();
  });

  it('a repair resumes Link and posts /repaired for the stored link, not /items', async () => {
    storeContext({ link_token: TOKEN, mode: 'repair', item_id: ITEM_ID });
    fakeBackend.on('POST', `/items/${ITEM_ID}/repaired`, { status: 200, data: { data: fixtures.item() } });

    await resume();
    await succeed();

    await waitFor(() => expect(fakeBackend.calls('POST', `/items/${ITEM_ID}/repaired`)).toHaveLength(1));
    expect(fakeBackend.calls('POST', `/items/${ITEM_ID}/repaired`)[0].body).toEqual({ mode: 'repair' });
    expect(fakeBackend.calls('POST', '/items'), 'a repair never creates a new link').toHaveLength(0);
    expect(sessionStorage.getItem(LINK_CONTEXT_KEY)).toBeNull();
    expectNoAccessTokenStored();
  });

  it('an account update resumes Link and posts /repaired with mode accounts', async () => {
    storeContext({ link_token: TOKEN, mode: 'accounts', item_id: ITEM_ID });
    fakeBackend.on('POST', `/items/${ITEM_ID}/repaired`, { status: 200, data: { data: fixtures.item() } });

    await resume();
    await succeed();

    await waitFor(() => expect(fakeBackend.calls('POST', `/items/${ITEM_ID}/repaired`)).toHaveLength(1));
    expect(fakeBackend.calls('POST', `/items/${ITEM_ID}/repaired`)[0].body).toEqual({ mode: 'accounts' });
    expect(fakeBackend.calls('POST', '/items')).toHaveLength(0);
    expect(sessionStorage.getItem(LINK_CONTEXT_KEY)).toBeNull();
    expectNoAccessTokenStored();
  });

  it('cancelling Link on return clears the stored context and posts nothing', async () => {
    storeContext({ link_token: TOKEN, mode: 'repair', item_id: ITEM_ID });

    await resume();
    await act(async () => {
      plaidLink.config!.onExit(null, { institution: null, status: 'choose_device', link_session_id: 'link-session-fixture-1', request_id: 'req-fixture-1' });
    });

    expect(sessionStorage.getItem(LINK_CONTEXT_KEY)).toBeNull();
    expect(fakeBackend.requests.filter((r) => r.method === 'POST')).toHaveLength(0);
  });
  describe('a consent step', () => {
    const GRANTED = 'Liability details added. They will appear within a few minutes.';
    const NOT_GRANTED = 'Plaid did not report liability details as granted for this link. You can try again.';

    it('resumes Link and posts /repaired with mode consent and the product, not /items, then shows the answer message', async () => {
      storeContext({ link_token: TOKEN, mode: 'consent', item_id: ITEM_ID, product: 'liabilities' });
      fakeBackend.on('POST', `/items/${ITEM_ID}/repaired`, {
        status: 200,
        data: { data: fixtures.item(), consent: { product: 'liabilities', outcome: 'not_granted', message: NOT_GRANTED } },
      });

      await resume();
      await succeed();

      await waitFor(() => expect(fakeBackend.calls('POST', `/items/${ITEM_ID}/repaired`)).toHaveLength(1));
      expect(fakeBackend.calls('POST', `/items/${ITEM_ID}/repaired`)[0].body).toEqual({ mode: 'consent', product: 'liabilities' });
      expect(fakeBackend.calls('POST', '/items'), 'a consent step never creates a link').toHaveLength(0);
      expect(await screen.findByText(NOT_GRANTED)).toBeInTheDocument();
      expect(sessionStorage.getItem(LINK_CONTEXT_KEY)).toBeNull();
      expectNoAccessTokenStored();
    });

    it('says "Liability details added." when the outcome is granted and the message is null', async () => {
      storeContext({ link_token: TOKEN, mode: 'consent', item_id: ITEM_ID, product: 'liabilities' });
      fakeBackend.on('POST', `/items/${ITEM_ID}/repaired`, {
        status: 200,
        data: { data: fixtures.item(), consent: { product: 'liabilities', outcome: 'granted', message: null } },
      });

      await resume();
      await succeed();

      expect(await screen.findByText('Liability details added.')).toBeInTheDocument();
      expect(screen.queryByText(GRANTED)).not.toBeInTheDocument();
    });

    it('shows the server\'s message from a refused completion and nothing of its own', async () => {
      storeContext({ link_token: TOKEN, mode: 'consent', item_id: ITEM_ID, product: 'liabilities' });
      fakeBackend.on('POST', `/items/${ITEM_ID}/repaired`, {
        status: 409,
        data: { error: 'needs_repair', message: 'Repair this link first, then add liability details.' },
      });

      await resume();
      await succeed();

      expect(await screen.findByText('Repair this link first, then add liability details.')).toBeInTheDocument();
      expect(fakeBackend.calls('POST', '/items')).toHaveLength(0);
    });

    it.each([
      ['no item id', { link_token: TOKEN, mode: 'consent', product: 'liabilities' }],
      ['no product', { link_token: TOKEN, mode: 'consent', item_id: ITEM_ID }],
      ['an unknown product', { link_token: TOKEN, mode: 'consent', item_id: ITEM_ID, product: 'assets' }],
    ])('a consent context with %s starts nothing and posts nothing', async (_name, context) => {
      storeContext(context);

      window.history.pushState({}, '', RETURN_URL);
      renderAtRoute(<OAuthReturn />, PATH, RETURN_URL);

      expect(await screen.findByText(/Nothing to resume/i)).toBeInTheDocument();
      expect(plaidLink.opened).toEqual([]);
      expect(fakeBackend.requests.filter((r) => r.method === 'POST')).toHaveLength(0);
    });
  });
});

describe('OAuthReturn investments consent step', () => {
  const GRANTED = 'Investment details added. They will appear within a few minutes.';
  const NOT_GRANTED = 'Plaid did not report investment details as granted for this link. You can try again.';

  beforeEach(() => {
    fakeBackend.reset();
    plaidLink.config = null;
    plaidLink.opened = [];
    sessionStorage.clear();
    localStorage.clear();
    setItem = vi.spyOn(Storage.prototype, 'setItem');
  });

  afterEach(() => {
    setItem.mockRestore();
    window.history.pushState({}, '', '/');
  });

  it('resumes Link for an investments context, posts /repaired with mode consent and product investments, and shows the answer message', async () => {
    storeContext({ link_token: TOKEN, mode: 'consent', item_id: ITEM_ID, product: 'investments' });
    fakeBackend.onConsentCompletion(ITEM_ID, 'granted', GRANTED, {}, 'investments');

    await resume();
    await succeed();

    await waitFor(() => expect(fakeBackend.calls('POST', `/items/${ITEM_ID}/repaired`)).toHaveLength(1));
    expect(fakeBackend.calls('POST', `/items/${ITEM_ID}/repaired`)[0].body).toEqual({ mode: 'consent', product: 'investments' });
    expect(fakeBackend.calls('POST', '/items'), 'a consent step never creates a link').toHaveLength(0);
    expect(await screen.findByText(GRANTED)).toBeInTheDocument();
    expect(sessionStorage.getItem(LINK_CONTEXT_KEY)).toBeNull();
    expectNoAccessTokenStored();
  });

  it('says "Investment details added." when the outcome is granted and the message is null', async () => {
    storeContext({ link_token: TOKEN, mode: 'consent', item_id: ITEM_ID, product: 'investments' });
    fakeBackend.onConsentCompletion(ITEM_ID, 'granted', null, {}, 'investments');

    await resume();
    await succeed();

    expect(await screen.findByText('Investment details added.')).toBeInTheDocument();
    expect(screen.queryByText('Liability details added.')).not.toBeInTheDocument();
  });

  it('shows a not-granted answer\'s sentence as the server sent it', async () => {
    storeContext({ link_token: TOKEN, mode: 'consent', item_id: ITEM_ID, product: 'investments' });
    fakeBackend.onConsentCompletion(ITEM_ID, 'not_granted', NOT_GRANTED, {}, 'investments');

    await resume();
    await succeed();

    expect(await screen.findByText(NOT_GRANTED)).toBeInTheDocument();
  });

  it('shows the server\'s message from a refused investments completion and nothing of its own', async () => {
    storeContext({ link_token: TOKEN, mode: 'consent', item_id: ITEM_ID, product: 'investments' });
    fakeBackend.on('POST', `/items/${ITEM_ID}/repaired`, {
      status: 409,
      data: { error: 'needs_repair', message: 'Repair this link first, then add investment details.' },
    });

    await resume();
    await succeed();

    expect(await screen.findByText('Repair this link first, then add investment details.')).toBeInTheDocument();
    expect(fakeBackend.calls('POST', '/items')).toHaveLength(0);
  });

  it.each([
    ['an unknown product', { link_token: TOKEN, mode: 'consent', item_id: ITEM_ID, product: 'assets' }],
    ['a capitalised product', { link_token: TOKEN, mode: 'consent', item_id: ITEM_ID, product: 'Investments' }],
  ])('a consent context with %s starts nothing and posts nothing', async (_name, context) => {
    storeContext(context);

    window.history.pushState({}, '', RETURN_URL);
    renderAtRoute(<OAuthReturn />, PATH, RETURN_URL);

    expect(await screen.findByText(/Nothing to resume/i)).toBeInTheDocument();
    expect(plaidLink.opened).toEqual([]);
    expect(fakeBackend.requests.filter((r) => r.method === 'POST')).toHaveLength(0);
  });
});

describe('OAuthReturn statements consent step', () => {
  const GRANTED = 'Statements added. They will appear within a few minutes.';
  const NOT_GRANTED = 'Plaid did not report statements as granted for this link. You can try again.';

  beforeEach(() => {
    fakeBackend.reset();
    plaidLink.config = null;
    plaidLink.opened = [];
    sessionStorage.clear();
    localStorage.clear();
    setItem = vi.spyOn(Storage.prototype, 'setItem');
  });

  afterEach(() => {
    setItem.mockRestore();
    window.history.pushState({}, '', '/');
  });

  it('resumes Link for a statements context, posts /repaired with mode consent and product statements, and shows the answer message', async () => {
    storeContext({ link_token: TOKEN, mode: 'consent', item_id: ITEM_ID, product: 'statements' });
    fakeBackend.onConsentCompletion(ITEM_ID, 'granted', GRANTED, {}, 'statements');

    await resume();
    await succeed();

    await waitFor(() => expect(fakeBackend.calls('POST', `/items/${ITEM_ID}/repaired`)).toHaveLength(1));
    expect(fakeBackend.calls('POST', `/items/${ITEM_ID}/repaired`)[0].body).toEqual({ mode: 'consent', product: 'statements' });
    expect(fakeBackend.calls('POST', '/items'), 'a consent step never creates a link').toHaveLength(0);
    expect(await screen.findByText(GRANTED)).toBeInTheDocument();
    expect(sessionStorage.getItem(LINK_CONTEXT_KEY)).toBeNull();
    expectNoAccessTokenStored();
  });

  it('says "Statements added." when the outcome is granted and the message is null', async () => {
    storeContext({ link_token: TOKEN, mode: 'consent', item_id: ITEM_ID, product: 'statements' });
    fakeBackend.onConsentCompletion(ITEM_ID, 'granted', null, {}, 'statements');

    await resume();
    await succeed();

    expect(await screen.findByText('Statements added.')).toBeInTheDocument();
    expect(screen.queryByText('Investment details added.')).not.toBeInTheDocument();
    expect(screen.queryByText('Liability details added.')).not.toBeInTheDocument();
  });

  it('shows a not-granted answer\'s sentence as the server sent it', async () => {
    storeContext({ link_token: TOKEN, mode: 'consent', item_id: ITEM_ID, product: 'statements' });
    fakeBackend.onConsentCompletion(ITEM_ID, 'not_granted', NOT_GRANTED, {}, 'statements');

    await resume();
    await succeed();

    expect(await screen.findByText(NOT_GRANTED)).toBeInTheDocument();
  });

  it('shows the server\'s message from a refused statements completion and nothing of its own', async () => {
    storeContext({ link_token: TOKEN, mode: 'consent', item_id: ITEM_ID, product: 'statements' });
    fakeBackend.on('POST', `/items/${ITEM_ID}/repaired`, {
      status: 409,
      data: { error: 'needs_repair', message: 'Repair this link first, then add statements.' },
    });

    await resume();
    await succeed();

    expect(await screen.findByText('Repair this link first, then add statements.')).toBeInTheDocument();
    expect(fakeBackend.calls('POST', '/items')).toHaveLength(0);
  });

  it('still refuses a capitalised product', async () => {
    storeContext({ link_token: TOKEN, mode: 'consent', item_id: ITEM_ID, product: 'Statements' });

    window.history.pushState({}, '', RETURN_URL);
    renderAtRoute(<OAuthReturn />, PATH, RETURN_URL);

    expect(await screen.findByText(/Nothing to resume/i)).toBeInTheDocument();
    expect(plaidLink.opened).toEqual([]);
    expect(fakeBackend.requests.filter((r) => r.method === 'POST')).toHaveLength(0);
  });
});
