import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

/**
 * T035 — the Linked accounts screen (contracts/api.md §Linking, §Links;
 * FR-001 to FR-006, FR-003; research R9). Plaid Link itself is replaced by a
 * mock of react-plaid-link's usePlaidLink that records the options the
 * component passes and when it calls open(); the test then plays Link's
 * callbacks.
 */

const plaidLink = vi.hoisted(() => ({
  /** The options of the latest usePlaidLink call. */
  config: null as null | Record<string, any>,
  /** The token each open() call was made with. */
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
import { Links } from './Links';

const PATH = '/clarion-app/plaid-integration/links';
const LINK_TOKEN = 'link-sandbox-fixture-0001';

const successMetadata = {
  institution: { institution_id: 'ins_fixture_1', name: 'First Platypus Bank' },
  accounts: [
    { id: 'acc-1', name: 'Checking', mask: '0000', type: 'depository', subtype: 'checking', verification_status: null },
  ],
  link_session_id: 'link-session-fixture-1',
  transfer_status: null,
};

function withKeys(items: unknown[] = []) {
  fakeBackend.on('GET', '/credentials', { status: 200, data: fixtures.configured });
  fakeBackend.on('GET', '/items', { status: 200, data: { data: items } });
  fakeBackend.on('POST', '/link-token', { status: 200, data: { link_token: LINK_TOKEN, expiration: '2026-12-04T14:00:00Z' } });
}

async function openLink() {
  const user = userEvent.setup();
  await user.click(await screen.findByRole('button', { name: /link an institution/i }));
  await waitFor(() => expect(plaidLink.opened).toContain(LINK_TOKEN));
}

describe('Links', () => {
  beforeEach(() => {
    fakeBackend.reset();
    plaidLink.config = null;
    plaidLink.opened = [];
    sessionStorage.clear();
  });

  it('without keys it links to the settings and offers no Link button (FR-006)', async () => {
    fakeBackend.on('GET', '/credentials', { status: 200, data: fixtures.unconfigured });
    fakeBackend.on('GET', '/items', { status: 200, data: { data: [] } });

    renderAtRoute(<Links />, PATH);

    const settings = await screen.findByRole('link', { name: /settings/i });
    expect(settings).toHaveAttribute('href', '/clarion-app/plaid-integration/settings');
    expect(screen.queryByRole('button', { name: /link an institution/i })).not.toBeInTheDocument();
    expect(fakeBackend.calls('POST', '/link-token')).toHaveLength(0);
  });

  it('"Link an institution" fetches a link token and opens Plaid Link with it', async () => {
    withKeys();

    renderAtRoute(<Links />, PATH);
    await openLink();

    expect(fakeBackend.calls('POST', '/link-token')).toHaveLength(1);
    const body = (fakeBackend.calls('POST', '/link-token')[0].body ?? {}) as Record<string, unknown>;
    expect(body.item_id ?? null, 'a new link has no item_id').toBeNull();
    expect(plaidLink.config?.token).toBe(LINK_TOKEN);
  });

  it("Link's onSuccess posts the public token, institution and accounts to POST /items", async () => {
    withKeys();
    fakeBackend.on('POST', '/items', { status: 201, data: { data: fixtures.item({ status: 'syncing_history', accounts: [] }) } });

    renderAtRoute(<Links />, PATH);
    await openLink();
    await act(async () => {
      plaidLink.config!.onSuccess('public-sandbox-fixture-0001', successMetadata);
    });

    await waitFor(() => expect(fakeBackend.calls('POST', '/items')).toHaveLength(1));
    expect(fakeBackend.calls('POST', '/items')[0].body).toEqual({
      public_token: 'public-sandbox-fixture-0001',
      institution: { id: 'ins_fixture_1', name: 'First Platypus Bank' },
      accounts: [{ id: 'acc-1', mask: '0000', type: 'depository', subtype: 'checking' }],
    });
  });

  it('a 409 already_linked says the institution is already linked', async () => {
    withKeys([fixtures.item()]);
    fakeBackend.on('POST', '/items', { status: 409, data: { error: 'already_linked', item_id: 'item-uuid-1' } });

    renderAtRoute(<Links />, PATH);
    await openLink();
    await act(async () => {
      plaidLink.config!.onSuccess('public-sandbox-fixture-0001', successMetadata);
    });

    expect(await screen.findByText(/This institution is already linked/i)).toBeInTheDocument();
  });

  it('cancelling Link says linking did not complete and posts nothing', async () => {
    withKeys();

    renderAtRoute(<Links />, PATH);
    await openLink();
    await act(async () => {
      plaidLink.config!.onExit(null, {
        institution: null,
        status: 'choose_device',
        link_session_id: 'link-session-fixture-1',
        request_id: 'req-fixture-1',
      });
    });

    expect(await screen.findByText(/Linking did not complete/i)).toBeInTheDocument();
    expect(fakeBackend.calls('POST', '/items')).toHaveLength(0);
  });

  it('lists each link with its status, accounts, masked numbers, balances and last updated time', async () => {
    withKeys([
      fixtures.item({
        accounts: [
          fixtures.account(),
          fixtures.account({ id: 'acc-uuid-2', name: 'Platypus Card', mask: '4444', type: 'credit', subtype: 'credit card', current_balance: '25.5000', available_balance: null }),
        ],
      }),
    ]);

    renderAtRoute(<Links />, PATH);

    expect(await screen.findByText('First Platypus Bank')).toBeInTheDocument();
    const text = document.body.textContent ?? '';
    expect(text).toMatch(/active/i);
    expect(text).toContain('Checking');
    expect(text).toContain('0000');
    expect(text).toContain('$1,234.56');
    expect(text).toContain('Platypus Card');
    expect(text).toContain('4444');
    expect(text).toContain('$25.50');
    expect(text).toMatch(/last updated/i);
    expect(text).not.toMatch(/null|undefined|NaN/);
  });
  describe('keeping links current (T051, FR-012, FR-013)', () => {
    const REFRESH = '/items/item-uuid-1/refresh';

    /** GET /items reports syncing once a refresh has been accepted. */
    function withRefreshableItem(reply: { status: number; data: unknown }, base: Record<string, unknown> = {}) {
      withKeys();
      let refreshed = false;
      fakeBackend.on('GET', '/items', () => ({
        status: 200,
        data: { data: [fixtures.item({ ...base, syncing: refreshed })] },
      }));
      fakeBackend.on('POST', REFRESH, () => {
        refreshed = (reply.data as { queued?: boolean })?.queued === true;
        return reply;
      });
    }

    it('"Refresh now" posts the refresh and shows "Downloading…" while the link is syncing', async () => {
      withRefreshableItem({ status: 202, data: { queued: true } });

      renderAtRoute(<Links />, PATH);
      expect(await screen.findByText('First Platypus Bank')).toBeInTheDocument();
      expect(screen.queryByText(/Downloading…/)).not.toBeInTheDocument();

      await userEvent.setup().click(await screen.findByRole('button', { name: /refresh now/i }));

      await waitFor(() => expect(fakeBackend.calls('POST', REFRESH)).toHaveLength(1));
      expect(await screen.findByText(/Downloading…/)).toBeInTheDocument();
      expect(fakeBackend.calls('GET', '/items').length, 'the list is fetched again after the refresh').toBeGreaterThan(1);
    });

    it('a link that is already syncing shows "Downloading…"', async () => {
      withKeys([fixtures.item({ syncing: true })]);

      renderAtRoute(<Links />, PATH);

      expect(await screen.findByText(/Downloading…/)).toBeInTheDocument();
    });

    it('already_syncing shows "Already downloading"', async () => {
      withRefreshableItem({ status: 202, data: { queued: false, reason: 'already_syncing' } });

      renderAtRoute(<Links />, PATH);
      await userEvent.setup().click(await screen.findByRole('button', { name: /refresh now/i }));

      await waitFor(() => expect(fakeBackend.calls('POST', REFRESH)).toHaveLength(1));
      expect(await screen.findByText(/Already downloading/i)).toBeInTheDocument();
    });

    it('renders the last-updated time and a failed link\'s message', async () => {
      withKeys([
        fixtures.item({
          status: 'failed',
          message: 'Clarion could not download from Plaid. It will try again later.',
          last_success_at: '2026-12-03T08:30:00Z',
        }),
      ]);

      renderAtRoute(<Links />, PATH);

      expect(await screen.findByText(/Clarion could not download from Plaid\. It will try again later\./)).toBeInTheDocument();
      const text = document.body.textContent ?? '';
      expect(text).toMatch(/last updated/i);
      expect(text).toContain('2026');
      expect(text).not.toMatch(/last updated:?\s*never/i);
      expect(text).not.toMatch(/null|undefined|NaN|Invalid Date/);
    });
  });
});
