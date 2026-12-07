import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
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
  /** The options of the latest usePlaidLink call made with each token (a screen may hold several Link hooks). */
  configs: new Map<string, Record<string, any>>(),
  /** The token each open() call was made with. */
  opened: [] as Array<string | null>,
  /** sessionStorage's link context at the moment each open() was called. */
  contextAtOpen: [] as Array<string | null>,
}));

vi.mock('react-plaid-link', () => ({
  usePlaidLink: (config: Record<string, any>) => {
    plaidLink.config = config;
    if (typeof config?.token === 'string') plaidLink.configs.set(config.token, config);
    return {
      open: () => {
        plaidLink.opened.push((config?.token as string | null) ?? null);
        plaidLink.contextAtOpen.push(sessionStorage.getItem('clarion-app.plaid-integration.link'));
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

import { fakeBackend, fixtures, logoId, registeredChannelHandlers } from './testing/fakeBackend';
import { renderAtRoute } from './testing/renderWithStore';
import { Links } from './Links';
import { LINK_CONTEXT_KEY, readLinkContext } from './components/LinkButton';
import { PLAID_LIABILITIES_EVENT } from './plaidRealtime';
import { statementStatus } from './testing/statementFixtures';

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
    plaidLink.configs.clear();
    plaidLink.opened = [];
    plaidLink.contextAtOpen = [];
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

  describe('links that need attention, repair and update accounts (T068, FR-020 to FR-022, FR-031, FR-034)', () => {
    const ITEM_ID = 'item-uuid-1';
    const REPAIRED = `/items/${ITEM_ID}/repaired`;
    const REPAIR_TOKEN = 'link-sandbox-fixture-repair';
    const ACCOUNTS_TOKEN = 'link-sandbox-fixture-accounts';
    const LINK_CONTEXT = 'clarion-app.plaid-integration.link';
    const LOGIN_MESSAGE = 'Your institution needs you to sign in again to keep downloading.';
    const KEYS_MESSAGE = 'This link was made with different Plaid keys. Restore the original keys or remove the link.';
    const UNAVAILABLE_MESSAGE = 'This institution does not provide transaction history through Plaid.';

    const needsLogin = { status: 'needs_attention', attention_reason: 'ITEM_LOGIN_REQUIRED', message: LOGIN_MESSAGE };
    const keysChanged = { status: 'needs_attention', attention_reason: 'keys_changed', message: KEYS_MESSAGE };
    const unavailable = { status: 'needs_attention', attention_reason: 'transactions_unavailable', message: UNAVAILABLE_MESSAGE };

    function card() {
      return within(screen.getByTestId(`item-${ITEM_ID}`));
    }

    /** Every value written to web storage during the test. */
    function storageWrites(): string[] {
      return [...setItem.mock.calls.map((call) => `${call[0]}=${call[1]}`)];
    }

    let setItem: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
      setItem = vi.spyOn(Storage.prototype, 'setItem');
      return () => setItem.mockRestore();
    });

    function expectNoAccessTokenStored() {
      for (const write of storageWrites()) {
        expect(write, 'no access token is ever written to storage').not.toMatch(/access-/i);
        expect(write).not.toMatch(/access_token/i);
      }
      for (const store of [sessionStorage, localStorage]) {
        for (let i = 0; i < store.length; i++) {
          expect(store.getItem(store.key(i)!) ?? '').not.toMatch(/access-|access_token/i);
        }
      }
    }

    it('a needs_attention link shows its message and "Repair", which opens update-mode Link and posts /repaired', async () => {
      withKeys([fixtures.item(needsLogin)]);
      fakeBackend.on('POST', '/link-token', { status: 200, data: { link_token: REPAIR_TOKEN, expiration: '2026-12-04T14:00:00Z' } });
      fakeBackend.on('POST', REPAIRED, { status: 200, data: { data: fixtures.item() } });

      renderAtRoute(<Links />, PATH);

      expect(await screen.findByText(LOGIN_MESSAGE)).toBeInTheDocument();
      expect(card().queryByRole('button', { name: /refresh now/i })).not.toBeInTheDocument();
      expect(card().queryByRole('button', { name: /update accounts/i }), 'accounts can be changed only on a working link').not.toBeInTheDocument();

      await userEvent.setup().click(card().getByRole('button', { name: /^repair$/i }));
      await waitFor(() => expect(plaidLink.opened).toContain(REPAIR_TOKEN));

      expect(fakeBackend.calls('POST', '/link-token')).toHaveLength(1);
      expect(fakeBackend.calls('POST', '/link-token')[0].body).toEqual({ item_id: ITEM_ID, mode: 'repair' });

      // The context the OAuth return route resumes from was stored before Link opened.
      const atOpen = plaidLink.contextAtOpen[plaidLink.opened.indexOf(REPAIR_TOKEN)];
      expect(atOpen, 'LinkButton stores the link context before open()').not.toBeNull();
      expect(JSON.parse(atOpen!)).toEqual(expect.objectContaining({ link_token: REPAIR_TOKEN, mode: 'repair', item_id: ITEM_ID }));

      await act(async () => {
        plaidLink.configs.get(REPAIR_TOKEN)!.onSuccess('public-sandbox-fixture-repair', successMetadata);
      });

      await waitFor(() => expect(fakeBackend.calls('POST', REPAIRED)).toHaveLength(1));
      expect(fakeBackend.calls('POST', REPAIRED)[0].body).toEqual({ mode: 'repair' });
      expect(fakeBackend.calls('POST', '/items'), 'a repair never creates a new link').toHaveLength(0);
      expect(sessionStorage.getItem(LINK_CONTEXT), 'the context is cleared once Link has finished').toBeNull();
      expectNoAccessTokenStored();
    });

    it('a keys_changed link points to the settings instead of offering Repair', async () => {
      withKeys([fixtures.item(keysChanged)]);

      renderAtRoute(<Links />, PATH);

      expect(await screen.findByText(KEYS_MESSAGE)).toBeInTheDocument();
      const settings = card().getByRole('link', { name: /settings/i });
      expect(settings).toHaveAttribute('href', '/clarion-app/plaid-integration/settings');
      expect(card().queryByRole('button', { name: /^repair$/i })).not.toBeInTheDocument();
      expect(card().queryByRole('button', { name: /refresh now/i })).not.toBeInTheDocument();
      expect(card().queryByRole('button', { name: /update accounts/i })).not.toBeInTheDocument();
    });

    it('a transactions_unavailable link shows its message and offers nothing but removal', async () => {
      withKeys([fixtures.item(unavailable)]);

      renderAtRoute(<Links />, PATH);

      expect(await screen.findByText(UNAVAILABLE_MESSAGE)).toBeInTheDocument();
      expect(card().queryByRole('button', { name: /^repair$/i })).not.toBeInTheDocument();
      expect(card().queryByRole('button', { name: /refresh now/i })).not.toBeInTheDocument();
      expect(card().queryByRole('button', { name: /update accounts/i })).not.toBeInTheDocument();
      for (const button of card().queryAllByRole('button')) {
        expect(button.textContent ?? '', 'the only action is Remove').toMatch(/remove/i);
      }
    });

    it('no_transactions_reported explains the empty history', async () => {
      withKeys([fixtures.item({ no_transactions_reported: true })]);

      renderAtRoute(<Links />, PATH);

      expect(await screen.findByText(/No transactions were reported for these accounts/i)).toBeInTheDocument();
    });

    it('a link with transactions does not say none were reported', async () => {
      withKeys([fixtures.item({ no_transactions_reported: false })]);

      renderAtRoute(<Links />, PATH);

      expect(await screen.findByText('First Platypus Bank')).toBeInTheDocument();
      expect(screen.queryByText(/No transactions were reported/i)).not.toBeInTheDocument();
    });

    it('an active link has "Update accounts", which opens account selection and posts /repaired; closed accounts are labelled', async () => {
      withKeys([
        fixtures.item({
          accounts: [
            fixtures.account(),
            fixtures.account({ id: 'acc-uuid-2', name: 'Old Savings', mask: '1111', subtype: 'savings', closed: true }),
          ],
        }),
      ]);
      fakeBackend.on('POST', '/link-token', { status: 200, data: { link_token: ACCOUNTS_TOKEN, expiration: '2026-12-04T14:00:00Z' } });
      fakeBackend.on('POST', REPAIRED, { status: 200, data: { data: fixtures.item() } });

      renderAtRoute(<Links />, PATH);

      expect(await screen.findByText('Old Savings')).toBeInTheDocument();
      expect(screen.getAllByText(/Closed or no longer shared/i), 'only the closed account is labelled').toHaveLength(1);
      const closedRow = screen.getByText('Old Savings').closest('li')!;
      expect(within(closedRow).getByText(/Closed or no longer shared/i)).toBeInTheDocument();
      expect(card().queryByRole('button', { name: /^repair$/i })).not.toBeInTheDocument();

      await userEvent.setup().click(card().getByRole('button', { name: /update accounts/i }));
      await waitFor(() => expect(plaidLink.opened).toContain(ACCOUNTS_TOKEN));
      expect(fakeBackend.calls('POST', '/link-token')[0].body).toEqual({ item_id: ITEM_ID, mode: 'accounts' });
      const atOpen = plaidLink.contextAtOpen[plaidLink.opened.indexOf(ACCOUNTS_TOKEN)];
      expect(JSON.parse(atOpen ?? '{}')).toEqual(expect.objectContaining({ link_token: ACCOUNTS_TOKEN, mode: 'accounts', item_id: ITEM_ID }));

      await act(async () => {
        plaidLink.configs.get(ACCOUNTS_TOKEN)!.onSuccess('public-sandbox-fixture-accounts', successMetadata);
      });

      await waitFor(() => expect(fakeBackend.calls('POST', REPAIRED)).toHaveLength(1));
      expect(fakeBackend.calls('POST', REPAIRED)[0].body).toEqual({ mode: 'accounts' });
      expect(fakeBackend.calls('POST', '/items')).toHaveLength(0);
      expect(sessionStorage.getItem(LINK_CONTEXT)).toBeNull();
      expectNoAccessTokenStored();
    });

    it('a failed link shows its last success time and its message', async () => {
      withKeys([
        fixtures.item({
          status: 'failed',
          message: 'Your institution is not responding right now. Clarion will try again shortly.',
          last_success_at: '2026-12-02T07:15:00Z',
        }),
      ]);

      renderAtRoute(<Links />, PATH);

      expect(await screen.findByText(/Your institution is not responding right now/)).toBeInTheDocument();
      expect(card().getByText(/^Clarion last downloaded from Plaid:/).textContent).toContain(new Date('2026-12-02T07:15:00Z').toLocaleString());
    });

    const everyState: Array<[string, Record<string, unknown>]> = [
      ['active', {}],
      ['syncing_history', { status: 'syncing_history' }],
      ['failed', { status: 'failed', message: 'Plaid had a temporary problem. Clarion will try again shortly.' }],
      ['needs_attention (sign in)', needsLogin],
      ['needs_attention (keys_changed)', keysChanged],
      ['needs_attention (transactions_unavailable)', unavailable],
    ];

    it.each(everyState)('a %s link keeps its accounts and balances listed', async (_name, state) => {
      withKeys([fixtures.item(state)]);

      renderAtRoute(<Links />, PATH);

      expect(await screen.findByText('First Platypus Bank')).toBeInTheDocument();
      expect(card().getByText('Checking')).toBeInTheDocument();
      expect(card().getByText(/\$1,234\.56/)).toBeInTheDocument();
      cleanup();
    });

    it.each([
      ['active', true, {}],
      ['syncing_history', false, { status: 'syncing_history' }],
      ['needs_attention (sign in)', false, needsLogin],
      ['needs_attention (keys_changed)', false, keysChanged],
      ['needs_attention (transactions_unavailable)', false, unavailable],
    ] as Array<[string, boolean, Record<string, unknown>]>)('"Update accounts" on a %s link: offered %s', async (_name, offered, state) => {
      withKeys([fixtures.item(state)]);

      renderAtRoute(<Links />, PATH);

      expect(await screen.findByText('First Platypus Bank')).toBeInTheDocument();
      if (offered) {
        expect(card().getByRole('button', { name: /update accounts/i })).toBeInTheDocument();
      } else {
        expect(card().queryByRole('button', { name: /update accounts/i })).not.toBeInTheDocument();
      }
    });
  });
  describe('removing links (T076, FR-024 to FR-026)', () => {
    const ITEM_ID = 'item-uuid-1';
    const DISCONNECTED = 'Disconnected — no longer updated';
    const UNCONFIRMED = /Clarion could not confirm with Plaid that access was revoked\. Remove this link from your Plaid dashboard/;

    function card() {
      return within(screen.getByTestId(`item-${ITEM_ID}`));
    }

    const disconnectedItem = (overrides: Record<string, unknown> = {}) =>
      fixtures.item({
        status: 'disconnected',
        accounts: [
          fixtures.account({ disconnected: true }),
          fixtures.account({ id: 'acc-uuid-2', name: 'Savings', mask: '1111', subtype: 'savings', disconnected: true }),
        ],
        ...overrides,
      });

    it('a disconnected link and each of its accounts are labelled "Disconnected — no longer updated"', async () => {
      withKeys([disconnectedItem()]);

      renderAtRoute(<Links />, PATH);

      expect(await screen.findByText('First Platypus Bank')).toBeInTheDocument();
      expect(card().getAllByText(DISCONNECTED).length).toBeGreaterThan(0);
      for (const name of ['Checking', 'Savings']) {
        const row = card().getByText(name).closest('li');
        expect(row, `${name} is listed`).not.toBeNull();
        expect(row!.textContent, `${name} is marked disconnected`).toContain(DISCONNECTED);
      }
      expect(card().queryByRole('button', { name: /refresh now/i })).not.toBeInTheDocument();
    });

    it('an account of a connected link is not labelled disconnected', async () => {
      withKeys([fixtures.item()]);

      renderAtRoute(<Links />, PATH);

      expect(await screen.findByText('First Platypus Bank')).toBeInTheDocument();
      expect(card().queryByText(/no longer updated/i)).not.toBeInTheDocument();
    });

    it('a link being removed shows "Removing…" and offers no action', async () => {
      withKeys([fixtures.item({ status: 'removing' })]);

      renderAtRoute(<Links />, PATH);

      expect(await screen.findByText('First Platypus Bank')).toBeInTheDocument();
      expect(card().getByText(/Removing…/)).toBeInTheDocument();
      expect(card().queryAllByRole('button')).toHaveLength(0);
    });

    it('a kept link whose revoke Plaid never confirmed tells the user to remove it in their Plaid dashboard', async () => {
      withKeys([disconnectedItem({ revoke_unconfirmed: true })]);

      renderAtRoute(<Links />, PATH);

      expect(await screen.findByText('First Platypus Bank')).toBeInTheDocument();
      expect(card().getByText(UNCONFIRMED)).toBeInTheDocument();
    });

    it('a confirmed revoke shows no Plaid dashboard notice', async () => {
      withKeys([disconnectedItem({ revoke_unconfirmed: false })]);

      renderAtRoute(<Links />, PATH);

      expect(await screen.findByText('First Platypus Bank')).toBeInTheDocument();
      expect(card().queryByText(UNCONFIRMED)).not.toBeInTheDocument();
    });

    it.each([
      ['active', {}],
      ['failed', { status: 'failed', message: 'Plaid had a temporary problem. Clarion will try again shortly.' }],
      ['needs_attention (sign in)', { status: 'needs_attention', attention_reason: 'ITEM_LOGIN_REQUIRED', message: 'Sign in again.' }],
      ['needs_attention (keys_changed)', { status: 'needs_attention', attention_reason: 'keys_changed', message: 'Keys changed.' }],
      ['needs_attention (transactions_unavailable)', { status: 'needs_attention', attention_reason: 'transactions_unavailable', message: 'No history.' }],
      ['disconnected (kept data can still be deleted)', { status: 'disconnected' }],
    ] as Array<[string, Record<string, unknown>]>)('a %s link offers Remove', async (_name, state) => {
      withKeys([fixtures.item(state)]);

      renderAtRoute(<Links />, PATH);

      expect(await screen.findByText('First Platypus Bank')).toBeInTheDocument();
      expect(card().getByRole('button', { name: /remove/i })).toBeInTheDocument();
      cleanup();
    });

    it('Remove opens the dialog, and the chosen removal is sent and the list fetched again', async () => {
      const user = userEvent.setup();
      withKeys([fixtures.item()]);
      fakeBackend.on('DELETE', `/items/${ITEM_ID}`, { status: 202, data: { data: fixtures.item({ status: 'removing' }) } });

      renderAtRoute(<Links />, PATH);
      expect(await screen.findByText('First Platypus Bank')).toBeInTheDocument();
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      const itemsFetches = fakeBackend.calls('GET', '/items').length;

      await user.click(card().getByRole('button', { name: /remove/i }));
      const dialog = within(await screen.findByRole('dialog'));
      expect(fakeBackend.calls('DELETE', `/items/${ITEM_ID}`)).toHaveLength(0);
      await user.click(dialog.getByRole('radio', { name: /delete them/i }));
      await user.click(dialog.getByRole('button', { name: /^remove$/i }));

      await waitFor(() => expect(fakeBackend.calls('DELETE', `/items/${ITEM_ID}`)).toHaveLength(1));
      expect(fakeBackend.calls('DELETE', `/items/${ITEM_ID}`)[0].params.keep_data).toBe('false');
      await waitFor(() => expect(fakeBackend.calls('GET', '/items').length).toBeGreaterThan(itemsFetches));
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    });
  });

  describe('credit limit and utilisation', () => {
    const card = (overrides: Record<string, unknown> = {}) =>
      fixtures.account({
        id: 'acc-uuid-card',
        name: 'Platypus Card',
        mask: '4444',
        type: 'credit',
        subtype: 'credit card',
        current_balance: '6000.0000',
        available_balance: null,
        credit_limit: '5000.0000',
        credit_utilization: 120,
        ...overrides,
      });

    /** The list row of an account, by its name. */
    const rowOf = (name: string) => {
      const row = screen.getByText(name).closest('li');
      expect(row, `${name} is listed`).not.toBeNull();
      return within(row as HTMLElement);
    };

    it('shows the formatted limit and the utilisation exactly as sent, even above 100%', async () => {
      withKeys([fixtures.item({ accounts: [card()] })]);

      renderAtRoute(<Links />, PATH);

      expect(await screen.findByText('Platypus Card')).toBeInTheDocument();
      const row = rowOf('Platypus Card');
      expect(row.getByText(/Limit:/)).toHaveTextContent('Limit: $5,000.00');
      expect(row.getByText(/Utilisation:/)).toHaveTextContent('Utilisation: 120%');
    });

    it('shows a utilisation of zero as 0%', async () => {
      withKeys([fixtures.item({ accounts: [card({ credit_utilization: 0, current_balance: '-25.0000' })] })]);

      renderAtRoute(<Links />, PATH);

      expect(await screen.findByText('Platypus Card')).toBeInTheDocument();
      expect(rowOf('Platypus Card').getByText(/Utilisation:/)).toHaveTextContent('Utilisation: 0%');
    });

    it('a limit without a utilisation shows the limit only', async () => {
      withKeys([fixtures.item({ accounts: [card({ current_balance: null, credit_utilization: null })] })]);

      renderAtRoute(<Links />, PATH);

      expect(await screen.findByText('Platypus Card')).toBeInTheDocument();
      const row = rowOf('Platypus Card');
      expect(row.getByText(/Limit:/)).toHaveTextContent('Limit: $5,000.00');
      expect(row.queryByText(/Utilisation/)).not.toBeInTheDocument();
    });

    it('a deposit account and a credit account without a limit show neither', async () => {
      withKeys([
        fixtures.item({
          accounts: [
            fixtures.account(),
            card({ id: 'acc-uuid-nolimit', name: 'Unlimited Card', credit_limit: null, credit_utilization: null }),
          ],
        }),
      ]);

      renderAtRoute(<Links />, PATH);

      expect(await screen.findByText('Unlimited Card')).toBeInTheDocument();
      for (const name of ['Checking', 'Unlimited Card']) {
        const row = rowOf(name);
        expect(row.queryByText(/Limit/)).not.toBeInTheDocument();
        expect(row.queryByText(/Utilisation/)).not.toBeInTheDocument();
      }
      expect(document.body.textContent ?? '').not.toMatch(/null|undefined|NaN/);
    });
  });

  describe('connection health: consent expiry (FR-004, FR-007 to FR-011)', () => {
    const ITEM_ID = 'item-uuid-1';
    const REPAIRED = `/items/${ITEM_ID}/repaired`;
    const REPAIR_TOKEN = 'link-sandbox-fixture-renew';
    const EXPIRES = '2026-12-10T12:00:00Z';
    const EXPIRY_DATE = new Date(EXPIRES).toLocaleDateString();
    const EXPIRED_MESSAGE = "Your permission to share this institution's data has expired. Use Repair to renew it.";
    const LOGIN_MESSAGE = 'Your institution needs you to sign in again. Use Repair to reconnect this link.';

    const health = (overrides: Record<string, unknown>) => ({
      consent_expires_at: EXPIRES,
      consent_state: 'ok',
      consent_warning: false,
      bank_last_success_at: null,
      bank_last_failure_at: null,
      bank_latest_failed: null,
      stale: null,
      checked_at: '2026-12-05T09:00:00Z',
      problem: null,
      ...overrides,
    });

    const expiring = (extra: Record<string, unknown> = {}) =>
      fixtures.item({ connection_health: health({ consent_state: 'expiring_soon', consent_warning: true }), ...extra });

    function card() {
      return within(screen.getByTestId(`item-${ITEM_ID}`));
    }

    const WARNING = /expires on .*Use Repair to renew it before downloads stop/;

    it.each(['active', 'failed', 'syncing_history'])(
      'an expiring %s link shows the warning with the local date and a Repair button',
      async (status) => {
        withKeys([expiring({ status })]);

        renderAtRoute(<Links />, PATH);

        const warning = await screen.findByText(WARNING);
        expect(warning).toHaveTextContent(`Access to First Platypus Bank expires on ${EXPIRY_DATE}. Use Repair to renew it before downloads stop.`);
        expect(card().getByRole('button', { name: /^repair$/i })).toBeInTheDocument();
        if (status !== 'syncing_history') {
          expect(card().getByRole('button', { name: /update accounts/i }), 'Repair replaces nothing').toBeInTheDocument();
        }
      },
    );

    it('the Repair on an expiring active link opens update-mode Link in repair mode', async () => {
      withKeys([expiring()]);
      fakeBackend.on('POST', '/link-token', { status: 200, data: { link_token: REPAIR_TOKEN, expiration: '2026-12-04T14:00:00Z' } });

      renderAtRoute(<Links />, PATH);
      await userEvent.setup().click(await screen.findByRole('button', { name: /^repair$/i }));
      await waitFor(() => expect(plaidLink.opened).toContain(REPAIR_TOKEN));

      expect(fakeBackend.calls('POST', '/link-token')[0].body).toEqual({ item_id: ITEM_ID, mode: 'repair' });
    });

    it('an expired overlay shows its message, the expiry as information, and a single Repair', async () => {
      withKeys([
        fixtures.item({
          status: 'needs_attention',
          attention_reason: 'consent_expired',
          message: EXPIRED_MESSAGE,
          connection_health: health({ consent_state: 'expired' }),
        }),
      ]);

      renderAtRoute(<Links />, PATH);

      expect(await screen.findByText(EXPIRED_MESSAGE)).toBeInTheDocument();
      expect(card().getAllByRole('button', { name: /^repair$/i })).toHaveLength(1);
      expect(card().getByText(`Access expired on ${EXPIRY_DATE}.`)).toBeInTheDocument();
      expect(card().queryByText(WARNING)).not.toBeInTheDocument();
      expect(card().queryByRole('button', { name: /update accounts/i })).not.toBeInTheDocument();
    });

    it('a needs_attention link that is also expiring has a single Repair and the date as information only', async () => {
      withKeys([
        fixtures.item({
          status: 'needs_attention',
          attention_reason: 'ITEM_LOGIN_REQUIRED',
          message: LOGIN_MESSAGE,
          connection_health: health({ consent_state: 'expiring_soon', consent_warning: false }),
        }),
      ]);

      renderAtRoute(<Links />, PATH);

      expect(await screen.findByText(LOGIN_MESSAGE)).toBeInTheDocument();
      expect(card().getAllByRole('button', { name: /^repair$/i })).toHaveLength(1);
      expect(card().getByText(`Access expires on ${EXPIRY_DATE}.`)).toBeInTheDocument();
      expect(card().queryByText(WARNING)).not.toBeInTheDocument();
    });

    it('a consent that is fine shows the expiry as information, no warning and no Repair', async () => {
      withKeys([fixtures.item({ connection_health: health({ consent_state: 'ok' }) })]);

      renderAtRoute(<Links />, PATH);

      expect(await screen.findByText(`Access expires on ${EXPIRY_DATE}.`)).toBeInTheDocument();
      expect(card().queryByText(WARNING)).not.toBeInTheDocument();
      expect(card().queryByRole('button', { name: /^repair$/i })).not.toBeInTheDocument();
    });

    it('awaiting_check says only that the new date is not yet confirmed, with no time promise', async () => {
      withKeys([fixtures.item({ connection_health: health({ consent_state: 'awaiting_check' }) })]);

      renderAtRoute(<Links />, PATH);

      const text = await screen.findByText('Repaired. Clarion has not yet confirmed the new expiry date with Plaid.');
      expect(text).toBeInTheDocument();
      expect(card().queryByText(/shortly/i)).not.toBeInTheDocument();
      expect(card().queryByText(WARNING)).not.toBeInTheDocument();
      expect(card().queryByRole('button', { name: /^repair$/i })).not.toBeInTheDocument();
    });

    it('a muted line shows the health problem exactly as sent, as text', async () => {
      const problem = 'Clarion could not reach Plaid to check this connection. It will check again later.';
      withKeys([fixtures.item({ connection_health: health({ consent_state: 'ok', problem: `${problem} <b>x</b>` }) })]);

      renderAtRoute(<Links />, PATH);

      expect(await screen.findByText(`${problem} <b>x</b>`)).toBeInTheDocument();
      expect(card().queryByText('x', { selector: 'b' })).not.toBeInTheDocument();
    });

    it.each(['removing', 'disconnected'])('a %s link shows no expiry, no warning and no Repair', async (status) => {
      withKeys([
        fixtures.item({
          status,
          connection_health: health({ consent_state: null, consent_warning: false, checked_at: null }),
        }),
      ]);

      renderAtRoute(<Links />, PATH);

      await screen.findByTestId(`item-${ITEM_ID}`);
      expect(card().queryByText(WARNING)).not.toBeInTheDocument();
      expect(card().queryByText(/Access (expires|expired)/)).not.toBeInTheDocument();
      expect(card().queryByRole('button', { name: /^repair$/i })).not.toBeInTheDocument();
    });

    it('null health fields render nothing for them and never print null', async () => {
      withKeys([fixtures.item()]);

      renderAtRoute(<Links />, PATH);

      await screen.findByTestId(`item-${ITEM_ID}`);
      expect(card().queryByText(/Access (expires|expired)/)).not.toBeInTheDocument();
      expect(card().queryByText(/Repaired\./)).not.toBeInTheDocument();
      expect(card().queryByText(WARNING)).not.toBeInTheDocument();
      expect(card().queryByRole('button', { name: /^repair$/i })).not.toBeInTheDocument();
      expect(document.body.textContent ?? '').not.toMatch(/null|undefined|NaN/);
    });

    describe('the notice after a completed repair (F16)', () => {
      async function repairAndFinish(item: Record<string, unknown>) {
        withKeys([item]);
        fakeBackend.on('POST', '/link-token', { status: 200, data: { link_token: REPAIR_TOKEN, expiration: '2026-12-04T14:00:00Z' } });
        fakeBackend.on('POST', REPAIRED, { status: 200, data: { data: fixtures.item() } });

        renderAtRoute(<Links />, PATH);
        await userEvent.setup().click(await screen.findByRole('button', { name: /^repair$/i }));
        await waitFor(() => expect(plaidLink.opened).toContain(REPAIR_TOKEN));
        await act(async () => {
          plaidLink.configs.get(REPAIR_TOKEN)!.onSuccess('public-sandbox-fixture-renew', successMetadata);
        });
        await waitFor(() => expect(fakeBackend.calls('POST', REPAIRED)).toHaveLength(1));
      }

      it('says Clarion will confirm the new expiry date for an active link', async () => {
        await repairAndFinish(expiring());

        expect(await screen.findByText('Repaired. Clarion will confirm the new expiry date with Plaid.')).toBeInTheDocument();
        expect(screen.queryByText('Repaired. Downloading resumes now.')).not.toBeInTheDocument();
      });

      it('says the same for a link showing the consent_expired overlay', async () => {
        await repairAndFinish(
          fixtures.item({
            status: 'needs_attention',
            attention_reason: 'consent_expired',
            message: EXPIRED_MESSAGE,
            connection_health: health({ consent_state: 'expired' }),
          }),
        );

        expect(await screen.findByText('Repaired. Clarion will confirm the new expiry date with Plaid.')).toBeInTheDocument();
      });

      it('still says downloading resumes for a link that needed a new sign-in', async () => {
        await repairAndFinish(
          fixtures.item({ status: 'needs_attention', attention_reason: 'ITEM_LOGIN_REQUIRED', message: LOGIN_MESSAGE }),
        );

        expect(await screen.findByText('Repaired. Downloading resumes now.')).toBeInTheDocument();
        expect(screen.queryByText(/confirm the new expiry date/)).not.toBeInTheDocument();
      });
    });
  });

  describe('connection health: Plaid and the bank (FR-012 to FR-015, FR-021)', () => {
    const ITEM_ID = 'item-uuid-1';
    const BANK_SUCCESS = '2026-12-01T08:30:00Z';
    const BANK_FAILURE = '2026-12-03T22:15:00Z';
    const CHECKED = '2026-12-05T09:00:00Z';
    const STALE_TITLE = 'Plaid has not updated from your bank recently; balances and transactions may be out of date.';

    const health = (overrides: Record<string, unknown>) => ({
      consent_expires_at: null,
      consent_state: null,
      consent_warning: false,
      bank_last_success_at: null,
      bank_last_failure_at: null,
      bank_latest_failed: null,
      stale: null,
      checked_at: null,
      problem: null,
      ...overrides,
    });

    const seed = (overrides: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
      withKeys([fixtures.item({ connection_health: health(overrides), ...extra })]);

    function card() {
      return within(screen.getByTestId(`item-${ITEM_ID}`));
    }

    it('the header time is labelled as Clarion\'s own download, and "Last updated:" is gone', async () => {
      seed({});

      renderAtRoute(<Links />, PATH);

      await screen.findByTestId(`item-${ITEM_ID}`);
      expect(card().getByText(/^Clarion last downloaded from Plaid:/)).toHaveTextContent(
        `Clarion last downloaded from Plaid: ${new Date('2026-12-04T10:00:00Z').toLocaleString()}`,
      );
      expect(card().queryByText(/Last updated:/)).not.toBeInTheDocument();
    });

    it('shows Plaid\'s last bank update with its own time, distinct from the download time', async () => {
      seed({ bank_last_success_at: BANK_SUCCESS });

      renderAtRoute(<Links />, PATH);

      const line = await screen.findByText(/^Plaid last updated from your bank:/);
      expect(line).toHaveTextContent(`Plaid last updated from your bank: ${new Date(BANK_SUCCESS).toLocaleString()}`);
      expect(line).not.toHaveTextContent(new Date('2026-12-04T10:00:00Z').toLocaleString());
    });

    it.each([
      ['no check yet', null],
      ['a check that ran', CHECKED],
    ])('reads "Not known yet", never "Never", when the bank update is null with %s', async (_name, checkedAt) => {
      seed({ bank_last_success_at: null, checked_at: checkedAt });

      renderAtRoute(<Links />, PATH);

      const line = await screen.findByText(/^Plaid last updated from your bank:/);
      expect(line).toHaveTextContent('Plaid last updated from your bank: Not known yet');
      expect(line).not.toHaveTextContent(/never/i);
    });

    it('shows when Clarion last checked the connection with Plaid, and no such line when it has not', async () => {
      seed({ checked_at: CHECKED });
      renderAtRoute(<Links />, PATH);

      const line = await screen.findByText(/^Clarion last checked this connection with Plaid:/);
      expect(line).toHaveTextContent(`Clarion last checked this connection with Plaid: ${new Date(CHECKED).toLocaleString()}`);

      cleanup();
      fakeBackend.reset();
      seed({ checked_at: null });
      renderAtRoute(<Links />, PATH);

      await screen.findByTestId(`item-${ITEM_ID}`);
      expect(card().queryByText(/Clarion last checked this connection with Plaid/)).not.toBeInTheDocument();
    });

    it('shows the failure line with the failure time when Plaid\'s latest update failed', async () => {
      seed({ bank_last_success_at: BANK_SUCCESS, bank_last_failure_at: BANK_FAILURE, bank_latest_failed: true });

      renderAtRoute(<Links />, PATH);

      expect(await screen.findByText(/^Plaid's latest update from your bank failed on/)).toHaveTextContent(
        `Plaid's latest update from your bank failed on ${new Date(BANK_FAILURE).toLocaleString()}.`,
      );
    });

    it.each([false, null])('shows no failure line when bank_latest_failed is %s', async (value) => {
      seed({ bank_last_success_at: BANK_SUCCESS, bank_last_failure_at: BANK_FAILURE, bank_latest_failed: value });

      renderAtRoute(<Links />, PATH);

      await screen.findByTestId(`item-${ITEM_ID}`);
      expect(card().queryByText(/latest update from your bank failed/)).not.toBeInTheDocument();
    });

    it('shows the Stale tag with its title when stale is true, and the status tag is unchanged', async () => {
      seed({ bank_last_success_at: BANK_SUCCESS, stale: true });

      renderAtRoute(<Links />, PATH);

      const tag = await screen.findByText('Stale');
      expect(tag).toHaveAttribute('title', STALE_TITLE);
      expect(tag).toHaveClass('tag', 'is-warning', 'is-light');
      expect(card().getByText('Active')).toBeInTheDocument();
    });

    it.each([false, null])('shows no Stale tag when stale is %s', async (value) => {
      seed({ bank_last_success_at: BANK_SUCCESS, stale: value });

      renderAtRoute(<Links />, PATH);

      await screen.findByTestId(`item-${ITEM_ID}`);
      expect(card().queryByText('Stale')).not.toBeInTheDocument();
    });

    it.each(['failed', 'needs_attention', 'syncing_history'])('stale does not change the %s status tag', async (status) => {
      seed({ stale: true }, { status });

      renderAtRoute(<Links />, PATH);

      expect(await screen.findByText('Stale')).toBeInTheDocument();
      const labels: Record<string, string> = { failed: 'Failed', needs_attention: 'Needs attention', syncing_history: 'Downloading history' };
      expect(card().getAllByText(new RegExp(`^${labels[status]}`)).length).toBeGreaterThan(0);
    });

    it('never prints null, undefined or NaN for the bank fields', async () => {
      seed({});

      renderAtRoute(<Links />, PATH);

      await screen.findByTestId(`item-${ITEM_ID}`);
      expect(document.body.textContent ?? '').not.toMatch(/null|undefined|NaN/);
    });
  });

  describe('institution details and outage reports', () => {
    const ITEM_ID = 'item-uuid-1';
    const CHECKED = '2026-12-05T09:00:00Z';
    const CHECKED_TEXT = new Date(CHECKED).toLocaleString();
    const PROBLEM_TAG = 'Plaid reports problems at this institution';
    const OUTAGE =
      'Plaid reports that Platypus Bank Inc is having problems right now. Clarion could not reach Plaid. It will try again shortly.';

    const institution = (overrides: Record<string, unknown> = {}) => ({
      name: 'Platypus Bank Inc',
      website: 'https://www.platypus.example',
      oauth: false,
      health: 'healthy',
      health_checked_at: CHECKED,
      problem_reported: false,
      ...overrides,
    });

    const seed = (overrides: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) =>
      withKeys([fixtures.item({ institution: institution(overrides), ...extra })]);

    function card() {
      return within(screen.getByTestId(`item-${ITEM_ID}`));
    }

    it('renders the website as a link that opens in a new tab without an opener', async () => {
      seed();

      renderAtRoute(<Links />, PATH);

      await screen.findByTestId(`item-${ITEM_ID}`);
      const anchor = screen.getByTestId(`item-${ITEM_ID}`).querySelector('a[href="https://www.platypus.example"]');
      expect(anchor).not.toBeNull();
      expect(anchor).toHaveAttribute('target', '_blank');
      const rel = (anchor as HTMLElement).getAttribute('rel') ?? '';
      expect(rel.split(/\s+/)).toEqual(expect.arrayContaining(['noopener', 'noreferrer']));
    });

    it.each(['javascript:alert(1)', 'data:text/html,<b>x</b>', 'ftp://files.example'])(
      'does not render the website %s as a link',
      async (website) => {
        seed({ website });

        renderAtRoute(<Links />, PATH);

        await screen.findByTestId(`item-${ITEM_ID}`);
        const root = screen.getByTestId(`item-${ITEM_ID}`);
        expect(root.querySelector('a[href^="javascript"], a[href^="data"], a[href^="ftp"]')).toBeNull();
        expect(root.querySelector('[href*="alert"]')).toBeNull();
      },
    );

    it('renders no website link when the website is null', async () => {
      seed({ website: null });

      renderAtRoute(<Links />, PATH);

      await screen.findByTestId(`item-${ITEM_ID}`);
      expect(screen.getByTestId(`item-${ITEM_ID}`).querySelector('a[target="_blank"]')).toBeNull();
    });

    it("says where the user signs in when oauth is true, by the institution's name", async () => {
      seed({ oauth: true });

      renderAtRoute(<Links />, PATH);

      expect(await screen.findByText("Signs in on Platypus Bank Inc's own website")).toBeInTheDocument();
    });

    it("falls back to the link's institution name when the institution has none", async () => {
      seed({ oauth: true, name: null });

      renderAtRoute(<Links />, PATH);

      expect(await screen.findByText("Signs in on First Platypus Bank's own website")).toBeInTheDocument();
    });

    it.each([false, null])('says nothing about signing in when oauth is %s', async (oauth) => {
      seed({ oauth });

      renderAtRoute(<Links />, PATH);

      await screen.findByTestId(`item-${ITEM_ID}`);
      expect(card().queryByText(/Signs in on/)).not.toBeInTheDocument();
    });

    it('shows a healthy report with its age and no problem tag', async () => {
      seed();

      renderAtRoute(<Links />, PATH);

      const line = await screen.findByText(/^Plaid's report on this institution:/);
      expect(line).toHaveTextContent(`Plaid's report on this institution: Healthy (checked ${CHECKED_TEXT})`);
      expect(card().queryByText(PROBLEM_TAG)).not.toBeInTheDocument();
    });

    it.each(['degraded', 'down'])('shows "Having problems" with its age for a %s report', async (health) => {
      seed({ health, problem_reported: true });

      renderAtRoute(<Links />, PATH);

      const line = await screen.findByText(/^Plaid's report on this institution:/);
      expect(line).toHaveTextContent(`Plaid's report on this institution: Having problems (checked ${CHECKED_TEXT})`);
      expect(card().getByText(PROBLEM_TAG)).toBeInTheDocument();
    });

    it('shows the problem tag only for problem_reported, never for a degraded health alone, and leaves the status tag', async () => {
      seed({ health: 'degraded', problem_reported: false });

      renderAtRoute(<Links />, PATH);

      const line = await screen.findByText(/^Plaid's report on this institution:/);
      expect(line).toHaveTextContent(`Having problems (checked ${CHECKED_TEXT})`);
      expect(card().queryByText(PROBLEM_TAG)).not.toBeInTheDocument();
      expect(card().getByText('Active')).toBeInTheDocument();
    });

    it('an outage report does not change the status tag of an active link', async () => {
      seed({ health: 'down', problem_reported: true });

      renderAtRoute(<Links />, PATH);

      expect(await screen.findByText(PROBLEM_TAG)).toBeInTheDocument();
      expect(card().getByText('Active')).toBeInTheDocument();
      expect(card().queryByText(/Needs attention|Failed/)).not.toBeInTheDocument();
    });

    it('shows no report line when the health is not known', async () => {
      seed({ health: null, health_checked_at: null });

      renderAtRoute(<Links />, PATH);

      await screen.findByTestId(`item-${ITEM_ID}`);
      expect(card().queryByText(/Plaid's report on this institution/)).not.toBeInTheDocument();
      expect(document.body.textContent ?? '').not.toMatch(/null|undefined|NaN/);
    });

    it('shows nothing about an institution when there is none', async () => {
      withKeys([fixtures.item()]);

      renderAtRoute(<Links />, PATH);

      await screen.findByTestId(`item-${ITEM_ID}`);
      expect(card().queryByText(/Plaid's report on this institution/)).not.toBeInTheDocument();
      expect(card().queryByText(/Signs in on/)).not.toBeInTheDocument();
      expect(card().queryByText(PROBLEM_TAG)).not.toBeInTheDocument();
    });

    it('renders an outage message exactly as sent', async () => {
      seed({ health: 'degraded', problem_reported: true }, { status: 'failed', message: OUTAGE });

      renderAtRoute(<Links />, PATH);

      expect(await screen.findByText(OUTAGE)).toBeInTheDocument();
      expect(card().getByText(PROBLEM_TAG)).toBeInTheDocument();
    });
  });
});

describe('Links institution logo (spec 141, FC §Placement)', () => {
  const ITEM_ID = 'item-uuid-1';
  const NODE_LOGOS = 'http://localhost:8000/api/clarion-app/plaid-integration/logos/';

  beforeEach(() => {
    fakeBackend.reset();
    plaidLink.config = null;
    plaidLink.configs.clear();
    plaidLink.opened = [];
    plaidLink.contextAtOpen = [];
  });

  const card = () => screen.getByTestId(`item-${ITEM_ID}`);
  const before = (a: Element, b: Element) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

  it('shows the stored institution logo at 40 px before the link\'s name, from this node only', async () => {
    withKeys([fixtures.item({ institution: fixtures.institution({ logo_id: logoId(31) }) })]);

    renderAtRoute(<Links />, PATH);

    const heading = await within(await screen.findByTestId(`item-${ITEM_ID}`)).findByRole('heading', { level: 2 });
    const logo = card().querySelector('img[data-testid="plaid-logo"]');
    expect(logo, 'the institution logo is drawn').not.toBeNull();
    expect(logo!.getAttribute('src')).toBe(NODE_LOGOS + logoId(31));
    expect(logo!.getAttribute('width')).toBe('40');
    expect(logo!.getAttribute('height')).toBe('40');
    expect(before(logo!, heading), 'before the h2').toBe(true);
    expect(heading).toHaveTextContent('First Platypus Bank');
  });

  it('shows the placeholder at 40 px before the name for a link with no institution row or no logo', async () => {
    withKeys([
      fixtures.item({ institution: null }),
      fixtures.item({ id: 'item-uuid-2', institution_name: 'Second Platypus Bank', institution: fixtures.institution({ logo_id: null }) }),
    ]);

    renderAtRoute(<Links />, PATH);

    for (const id of ['item-uuid-1', 'item-uuid-2']) {
      const element = await screen.findByTestId(`item-${id}`);
      const placeholder = element.querySelector('svg[data-testid="plaid-logo-placeholder"]');
      expect(placeholder, `${id} has the placeholder`).not.toBeNull();
      expect(placeholder!.getAttribute('width')).toBe('40');
      expect(before(placeholder!, element.querySelector('h2')!), 'before the h2').toBe(true);
      expect(element.querySelector('img'), `${id} has no image`).toBeNull();
    }
  });

  it('a link needing attention still shows its status, message and Repair beside the logo', async () => {
    const MESSAGE = 'Your institution needs you to sign in again to keep downloading.';
    withKeys([fixtures.item({
      status: 'needs_attention', attention_reason: 'ITEM_LOGIN_REQUIRED', message: MESSAGE,
      institution: fixtures.institution({ logo_id: logoId(32) }),
    })]);

    renderAtRoute(<Links />, PATH);

    expect(await screen.findByText(MESSAGE)).toBeInTheDocument();
    const inside = within(card());
    expect(card().querySelector('img[data-testid="plaid-logo"]'), 'premise: the logo is drawn').not.toBeNull();
    expect(inside.getByText('Needs attention')).toBeInTheDocument();
    expect(inside.getByRole('button', { name: /^repair$/i })).toBeInTheDocument();
  });

  it('a link whose access is expiring still shows its warning and Repair beside the logo', async () => {
    withKeys([fixtures.item({
      connection_health: {
        ...fixtures.item().connection_health,
        consent_expires_at: '2026-12-10T12:00:00Z', consent_state: 'expiring_soon', consent_warning: true, checked_at: '2026-12-05T09:00:00Z',
      },
      institution: fixtures.institution({ logo_id: logoId(33) }),
    })]);

    renderAtRoute(<Links />, PATH);

    expect(await screen.findByText(/Access to First Platypus Bank expires on .*Use Repair to renew it before downloads stop/)).toBeInTheDocument();
    expect(card().querySelector('img[data-testid="plaid-logo"]'), 'premise: the logo is drawn').not.toBeNull();
    expect(within(card()).getByRole('button', { name: /^repair$/i })).toBeInTheDocument();
  });
});

describe('Links fetch from the bank (spec 142, FC §Links, FR-005, FR-006)', () => {
  const ITEM = 'item-uuid-1';
  const FETCH = `/items/${ITEM}/bank-fetch`;

  beforeEach(() => {
    fakeBackend.reset();
    vi.useRealTimers();
    sessionStorage.clear();
  });

  function listWith(bankFetch: Record<string, unknown>, itemOverrides: Record<string, unknown> = {}) {
    withKeys([fixtures.item({ bank_fetch: fixtures.bankFetch(bankFetch), ...itemOverrides })]);
  }

  it('offers "Fetch from bank" with the billing title, after Refresh now', async () => {
    listWith({});

    renderAtRoute(<Links />, PATH);

    const button = await screen.findByRole('button', { name: /fetch from bank/i });
    expect(button).toHaveAttribute('title', 'Plaid bills this per request');
    const refresh = screen.getByRole('button', { name: /refresh now/i });
    expect(refresh.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING, 'after RefreshControl').toBeTruthy();
  });

  it.each(['removing', 'disconnected'])('is hidden for a %s link', async (status) => {
    listWith({ offered: false, reason: 'not_syncable' }, { status });

    renderAtRoute(<Links />, PATH);
    await screen.findByText('First Platypus Bank');

    expect(screen.queryByRole('button', { name: /fetch from bank/i })).not.toBeInTheDocument();
    expect(screen.queryByText(/fetching from the bank/i)).not.toBeInTheDocument();
  });

  it('shows "Fetching from the bank…" for an in-progress fetch and never "Downloading…"', async () => {
    listWith({ offered: false, reason: 'in_progress', state: 'in_progress', requested_at: '2026-12-05T10:00:00Z', in_progress_until: '2099-01-01T00:00:00Z' });

    renderAtRoute(<Links />, PATH);

    expect(await screen.findByText('Fetching from the bank…')).toBeInTheDocument();
    expect(screen.queryByText(/Downloading…/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /fetch from bank/i })).not.toBeInTheDocument();
  });

  it('a syncing link with an idle fetch still shows "Downloading…" and no fetch tag', async () => {
    listWith({}, { syncing: true });

    renderAtRoute(<Links />, PATH);

    expect(await screen.findByText(/Downloading…/)).toBeInTheDocument();
    expect(screen.queryByText('Fetching from the bank…')).not.toBeInTheDocument();
  });

  it.each(['other_node', 'history_downloading', 'too_soon'])('a refusal of kind %s shows its message and when to ask again', async (reason) => {
    listWith({ offered: false, reason, message: `Sentence for ${reason}.`, retry_at: reason === 'too_soon' ? '2026-12-05T10:30:00Z' : null });

    renderAtRoute(<Links />, PATH);

    expect(await screen.findByText(new RegExp(`Sentence for ${reason}\\.`))).toBeInTheDocument();
    if (reason === 'too_soon') {
      expect(screen.getByText(/You can ask again at/)).toBeInTheDocument();
    } else {
      expect(screen.queryByText(/You can ask again at/)).not.toBeInTheDocument();
    }
    expect(screen.queryByRole('button', { name: /fetch from bank/i })).not.toBeInTheDocument();
  });

  it('not_syncable shows nothing extra', async () => {
    listWith({ offered: false, reason: 'not_syncable', message: 'The link own status sentence.' }, { status: 'needs_attention', attention_reason: 'ITEM_LOGIN_REQUIRED' });

    renderAtRoute(<Links />, PATH);
    await screen.findByText('First Platypus Bank');

    expect(screen.queryByText('The link own status sentence.')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /fetch from bank/i })).not.toBeInTheDocument();
  });

  it.each([
    ['found', null, 'new transactions found'],
    ['nothing_new', null, 'the bank had nothing new'],
    ['no_result', null, 'no confirmed result'],
    ['failed', 'The fetch from the bank did not complete. You can try again later.', 'The fetch from the bank did not complete. You can try again later.'],
  ])('an ended fetch (%s) reads "Fetch from the bank ended …:" then its outcome', async (outcome, message, expected) => {
    listWith({ offered: true, state: 'ended', ended_at: '2026-12-05T10:16:00Z', outcome, message });

    renderAtRoute(<Links />, PATH);

    const line = await screen.findByText(/Fetch from the bank ended/);
    expect(line.parentElement?.textContent ?? line.textContent).toContain(expected);
    expect(line.textContent).toMatch(/Fetch from the bank ended .+:/);
  });

  // Reconciliation (spec 142 T094): `stopped` carries no message of its own (the
  // link stopped being downloadable mid-fetch). Once the link is usable again
  // its ended line must still say how the fetch ended, and inside the minimum
  // interval the "made recently" sentence belongs to the refusal, not the outcome.
  it('an ended fetch (stopped) on a usable link says it stopped, with no blank outcome', async () => {
    listWith({ offered: true, state: 'ended', ended_at: '2026-12-05T10:16:00Z', outcome: 'stopped', message: null });

    renderAtRoute(<Links />, PATH);

    const line = await screen.findByText(/Fetch from the bank ended/);
    expect(line.textContent).toMatch(/Fetch from the bank ended .+: stopped before a result$/);
  });

  it('an ended fetch (stopped) inside the minimum interval keeps the outcome and the refusal apart', async () => {
    listWith({
      offered: false, reason: 'too_soon', state: 'ended', ended_at: '2026-12-05T10:16:00Z', outcome: 'stopped',
      message: 'A fetch from the bank was made recently.', retry_at: '2026-12-05T10:30:00Z',
    });

    renderAtRoute(<Links />, PATH);

    const line = await screen.findByText(/Fetch from the bank ended/);
    expect(line.textContent).toMatch(/: stopped before a result$/);
    expect(line.textContent).not.toContain('made recently');
    expect(screen.getByText(/A fetch from the bank was made recently\./).textContent).toMatch(/You can ask again at/);
  });

  it('posts the fetch, writes the returned Item into the list and shows only the 409 message and time on a refusal', async () => {
    listWith({});
    fakeBackend.onBankFetch(ITEM, {
      status: 409,
      data: { error: 'too_soon', message: 'A fetch from the bank was made recently.', retry_at: '2026-12-05T10:30:00Z' },
    });

    renderAtRoute(<Links />, PATH);
    await userEvent.setup().click(await screen.findByRole('button', { name: /fetch from bank/i }));

    await waitFor(() => expect(fakeBackend.calls('POST', FETCH)).toHaveLength(1));
    expect(await screen.findByText(/A fetch from the bank was made recently\./)).toBeInTheDocument();
    expect(screen.getByText(/You can ask again at/)).toBeInTheDocument();
    expect(screen.queryByText(/did not complete|Plaid did not accept/)).not.toBeInTheDocument();
  });

  describe('the in-progress timer', () => {
    const SOON = '2026-12-05T10:01:00Z';

    function inProgress(until = SOON) {
      listWith({ offered: false, reason: 'in_progress', state: 'in_progress', requested_at: '2026-12-05T10:00:00Z', in_progress_until: until });
    }

    beforeEach(() => {
      vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['setTimeout', 'clearTimeout', 'Date'] });
      vi.setSystemTime(new Date('2026-12-05T10:00:00Z'));
    });

    it('refetches Items once, one second after in_progress_until', async () => {
      inProgress();
      renderAtRoute(<Links />, PATH);
      await screen.findByText('Fetching from the bank…');
      expect(fakeBackend.calls('GET', '/items')).toHaveLength(1);

      // The clock advances with real time (shouldAdvanceTime), so the 900 ms
      // margin is taken from the clock's own reading, not from the instant
      // the test set: contracts/frontend.md §Timer says "that instant plus 1 s".
      const fireAt = Date.parse(SOON) + 1000;
      await act(async () => { vi.advanceTimersByTime(fireAt - Date.now() - 100); });
      expect(fakeBackend.calls('GET', '/items'), 'not before the instant plus one second').toHaveLength(1);

      await act(async () => { vi.advanceTimersByTime(200); });
      await waitFor(() => expect(fakeBackend.calls('GET', '/items')).toHaveLength(2));

      await act(async () => { vi.advanceTimersByTime(120_000); });
      expect(fakeBackend.calls('GET', '/items'), 'one refetch, not a loop').toHaveLength(2);
    });

    it('clears the timer on unmount', async () => {
      inProgress();
      const { unmount } = renderAtRoute(<Links />, PATH);
      await screen.findByText('Fetching from the bank…');

      unmount();
      await act(async () => { vi.advanceTimersByTime(120_000); });

      expect(fakeBackend.calls('GET', '/items')).toHaveLength(1);
    });

    it('clears the timer when the state changes', async () => {
      inProgress();
      const { store } = renderAtRoute(<Links />, PATH);
      await screen.findByText('Fetching from the bank…');

      // The live update says the fetch ended before the bound passed.
      fakeBackend.on('GET', '/items', { status: 200, data: { data: [fixtures.item({ bank_fetch: fixtures.bankFetch({ state: 'ended', ended_at: '2026-12-05T10:00:30Z', outcome: 'found' }) })] } });
      await act(async () => {
        store.dispatch((await import('./plaidIntegrationApi')).plaidIntegrationApi.util.invalidateTags(['Items']));
      });
      await screen.findByText(/Fetch from the bank ended/);
      const before = fakeBackend.calls('GET', '/items').length;

      await act(async () => { vi.advanceTimersByTime(120_000); });

      expect(fakeBackend.calls('GET', '/items'), 'the old timer no longer fires').toHaveLength(before);
    });
  });
});

describe('Links real-time balance (spec 142, FC §Links AccountRow, FR-010, FR-011)', () => {
  const ACCOUNT = 'acc-uuid-1';
  const READ = `/accounts/${ACCOUNT}/realtime-balance`;
  const UPDATED = '2026-12-04T10:00:00Z';
  const READ_AT = '2026-12-05T10:00:30Z';

  beforeEach(() => {
    fakeBackend.reset();
    vi.useRealTimers();
    sessionStorage.clear();
  });

  function listWith(realtime: Record<string, unknown> = {}, accountOverrides: Record<string, unknown> = {}, itemOverrides: Record<string, unknown> = {}) {
    withKeys([
      fixtures.item({
        accounts: [fixtures.account({ realtime_balance: fixtures.realtimeBalance(realtime), ...accountOverrides })],
        ...itemOverrides,
      }),
    ]);
  }

  async function row() {
    return (await screen.findByText('Checking')).closest('li') as HTMLElement;
  }

  it('labels a cached balance "Cached · Plaid last updated {time}" and shows no real-time tag', async () => {
    listWith();

    renderAtRoute(<Links />, PATH);
    const li = await row();

    expect(within(li).getByText(/Cached · Plaid last updated/)).toHaveTextContent(new Date(UPDATED).toLocaleString());
    expect(within(li).queryByText('Real-time')).not.toBeInTheDocument();
  });

  it('labels a real-time balance with the tag "Real-time" and "read {time}"', async () => {
    listWith({}, { balance_source: 'realtime', balance_realtime_at: READ_AT, balance_updated_at: READ_AT, current_balance: '400.5000' });

    renderAtRoute(<Links />, PATH);
    const li = await row();

    expect(within(li).getByText('Real-time')).toHaveClass('tag');
    expect(within(li).getByText(/^read /)).toHaveTextContent(new Date(READ_AT).toLocaleString());
    expect(within(li).queryByText(/Cached · Plaid last updated/)).not.toBeInTheDocument();
    expect(li).toHaveTextContent('$400.50');
  });

  it('shows a missing balance as "not known" and never prints null', async () => {
    listWith({}, { current_balance: null, available_balance: null, balance_updated_at: null });

    renderAtRoute(<Links />, PATH);
    const li = await row();

    expect(li).toHaveTextContent('Current: —');
    expect(li).toHaveTextContent('Available: —');
    expect(li.textContent).not.toMatch(/null|undefined|Invalid Date/);
    expect(within(li).getByText(/Cached · Plaid last updated/)).toBeInTheDocument();
  });

  it('offers "Real-time balance" when the account is offered', async () => {
    listWith();

    renderAtRoute(<Links />, PATH);

    const button = await screen.findByRole('button', { name: /^real-time balance$/i });
    expect(within((await row())).getByRole('button', { name: /^real-time balance$/i })).toBe(button);
  });

  it('shows "Reading from the bank…" and no button while in progress, distinct from the fetch and from Downloading', async () => {
    listWith({ offered: false, reason: 'in_progress', state: 'in_progress', requested_at: '2026-12-05T10:00:00Z', in_progress_until: '2099-01-01T00:00:00Z' });

    renderAtRoute(<Links />, PATH);

    const li = await row();
    expect(within(li).getByText('Reading from the bank…')).toBeInTheDocument();
    expect(within(li).queryByRole('button', { name: /real-time balance/i })).not.toBeInTheDocument();
    expect(screen.queryByText('Fetching from the bank…')).not.toBeInTheDocument();
    expect(screen.queryByText(/Downloading…/)).not.toBeInTheDocument();
  });

  it.each([
    ['failed', 'The real-time balance reading did not complete. You can try again later.'],
    ['expired', 'The real-time balance did not complete. You can ask again.'],
    ['account_missing', 'This account is no longer shared by the link, so its balance could not be read.'],
    ['unavailable', 'This institution does not support real-time balance. The cached balance is shown.'],
  ])('an ended reading (%s) shows its message', async (outcome, message) => {
    listWith({ offered: true, state: 'ended', ended_at: '2026-12-05T10:02:00Z', outcome, message });

    renderAtRoute(<Links />, PATH);
    const li = await row();

    expect(within(li).getByText(new RegExp(message.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))).toBeInTheDocument();
  });

  it.each([
    ['other_node', 'Real-time balance is available on the node where this link was made.', null],
    ['account_not_ready', "This account's details are still downloading. Try again in a moment.", null],
    ['too_soon', 'A real-time balance was read recently.', '2026-12-05T10:05:00Z'],
  ])('a reading that is not offered (%s) shows its reason sentence and no button', async (reason, message, retryAt) => {
    listWith({ offered: false, reason, message, retry_at: retryAt });

    renderAtRoute(<Links />, PATH);
    const li = await row();

    expect(within(li).getByText(new RegExp(message.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))).toBeInTheDocument();
    if (retryAt) {
      expect(within(li).getByText(/You can ask again at/)).toHaveTextContent(new Date(retryAt).toLocaleString());
    } else {
      expect(within(li).queryByText(/You can ask again at/)).not.toBeInTheDocument();
    }
    expect(within(li).queryByRole('button', { name: /real-time balance/i })).not.toBeInTheDocument();
  });

  it('a 409 from the post shows its message and time and nothing else', async () => {
    listWith();
    fakeBackend.onRealtimeBalance(ACCOUNT, {
      status: 409,
      data: { error: 'too_soon', message: 'A real-time balance was read recently.', retry_at: '2026-12-05T10:05:00Z' },
    });

    renderAtRoute(<Links />, PATH);
    await userEvent.setup().click(await screen.findByRole('button', { name: /^real-time balance$/i }));

    await waitFor(() => expect(fakeBackend.calls('POST', READ)).toHaveLength(1));
    const li = await row();
    expect(await within(li).findByText(/A real-time balance was read recently\./)).toBeInTheDocument();
    expect(within(li).getByText(/You can ask again at/)).toBeInTheDocument();
    expect(li.textContent).not.toMatch(/did not complete/);
  });

  it('a 202 writes the in-progress account into the list without a refetch', async () => {
    listWith();
    fakeBackend.onRealtimeBalance(ACCOUNT, {
      status: 202,
      data: {
        data: fixtures.account({
          realtime_balance: fixtures.realtimeBalance({
            offered: false, reason: 'in_progress', state: 'in_progress', requested_at: '2026-12-05T10:00:00Z', in_progress_until: '2099-01-01T00:00:00Z',
          }),
        }),
      },
    });

    renderAtRoute(<Links />, PATH);
    await userEvent.setup().click(await screen.findByRole('button', { name: /^real-time balance$/i }));

    expect(await screen.findByText('Reading from the bank…')).toBeInTheDocument();
    expect(fakeBackend.calls('GET', '/items'), 'the mutation wrote the Account into the cache').toHaveLength(1);
  });

  describe('the in-progress timer', () => {
    const SOON = '2026-12-05T10:01:00Z';

    function inProgress(until = SOON) {
      listWith({ offered: false, reason: 'in_progress', state: 'in_progress', requested_at: '2026-12-05T10:00:00Z', in_progress_until: until });
    }

    beforeEach(() => {
      vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['setTimeout', 'clearTimeout', 'Date'] });
      vi.setSystemTime(new Date('2026-12-05T10:00:00Z'));
    });

    it('refetches Items once, one second after in_progress_until', async () => {
      inProgress();
      renderAtRoute(<Links />, PATH);
      await screen.findByText('Reading from the bank…');
      expect(fakeBackend.calls('GET', '/items')).toHaveLength(1);

      // The clock advances with real time (shouldAdvanceTime): the margin is
      // taken from the clock's own reading, not from the instant the test set.
      const fireAt = Date.parse(SOON) + 1000;
      await act(async () => { vi.advanceTimersByTime(fireAt - Date.now() - 100); });
      expect(fakeBackend.calls('GET', '/items'), 'not before the instant plus one second').toHaveLength(1);

      await act(async () => { vi.advanceTimersByTime(200); });
      await waitFor(() => expect(fakeBackend.calls('GET', '/items')).toHaveLength(2));

      await act(async () => { vi.advanceTimersByTime(120_000); });
      expect(fakeBackend.calls('GET', '/items'), 'one refetch, not a loop').toHaveLength(2);
    });

    it('clears the timer on unmount', async () => {
      inProgress();
      const { unmount } = renderAtRoute(<Links />, PATH);
      await screen.findByText('Reading from the bank…');

      unmount();
      await act(async () => { vi.advanceTimersByTime(120_000); });

      expect(fakeBackend.calls('GET', '/items')).toHaveLength(1);
    });
  });
});

describe('Links not available and failed answers (spec 142 US3, FC §Links, FR-019 to FR-024)', () => {
  const ITEM = 'item-uuid-1';
  const ACCOUNT = 'acc-uuid-1';
  const FETCH = `/items/${ITEM}/bank-fetch`;
  const READ = `/accounts/${ACCOUNT}/realtime-balance`;
  const RETRY_AT = '2026-12-06T10:00:00Z';
  const ENDED_AT = '2026-12-05T10:02:00Z';
  const PLAN_FETCH = 'Your Plaid account does not include fetching from the bank on demand. Ask Plaid to enable Transactions Refresh, or wait for the automatic download.';
  const PLAN_READING = 'Your Plaid account does not include real-time balance. Ask Plaid to enable it, or use the cached balance.';
  const LOGIN_MESSAGE = 'Your institution needs you to sign in again to keep downloading.';
  const re = (text: string) => new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const when = (iso: string) => new Date(iso).toLocaleString();

  beforeEach(() => {
    fakeBackend.reset();
    vi.useRealTimers();
    sessionStorage.clear();
  });

  function listFetch(bankFetch: Record<string, unknown>, itemOverrides: Record<string, unknown> = {}) {
    withKeys([fixtures.item({ bank_fetch: fixtures.bankFetch(bankFetch), ...itemOverrides })]);
  }

  function listReading(realtime: Record<string, unknown>, itemOverrides: Record<string, unknown> = {}) {
    withKeys([fixtures.item({ accounts: [fixtures.account({ realtime_balance: fixtures.realtimeBalance(realtime) })], ...itemOverrides })]);
  }

  async function row() {
    return (await screen.findByText('Checking')).closest('li') as HTMLElement;
  }

  describe('a fetch that is not offered because Plaid said it is not available', () => {
    it('shows the memo\'s sentence and "You can ask again at {retry_at}" and offers no button', async () => {
      listFetch({ offered: false, reason: 'unavailable', message: PLAN_FETCH, retry_at: RETRY_AT });

      renderAtRoute(<Links />, PATH);

      expect(await screen.findByText(re(PLAN_FETCH))).toBeInTheDocument();
      expect(screen.getByText(/You can ask again at/)).toHaveTextContent(when(RETRY_AT));
      expect(screen.queryByRole('button', { name: /fetch from bank/i })).not.toBeInTheDocument();
    });

    it('right after the answer (ended, unavailable), shows the sentence and the time to ask again, with the ended line', async () => {
      listFetch({ offered: false, reason: 'unavailable', state: 'ended', ended_at: ENDED_AT, outcome: 'unavailable', message: PLAN_FETCH, retry_at: RETRY_AT });

      renderAtRoute(<Links />, PATH);

      const ended = await screen.findByText(/Fetch from the bank ended/);
      expect(ended).toHaveTextContent(`Fetch from the bank ended ${when(ENDED_AT)}: ${PLAN_FETCH}`);
      expect(screen.getByText(/You can ask again at/)).toHaveTextContent(when(RETRY_AT));
      expect(screen.queryByRole('button', { name: /fetch from bank/i })).not.toBeInTheDocument();
    });
  });

  describe('a reading that is not offered because Plaid said it is not available', () => {
    it('shows the memo\'s sentence and "You can ask again at {retry_at}" and offers no button', async () => {
      listReading({ offered: false, reason: 'unavailable', message: PLAN_READING, retry_at: RETRY_AT });

      renderAtRoute(<Links />, PATH);
      const li = await row();

      expect(within(li).getByText(re(PLAN_READING))).toBeInTheDocument();
      expect(within(li).getByText(/You can ask again at/)).toHaveTextContent(when(RETRY_AT));
      expect(within(li).queryByRole('button', { name: /real-time balance/i })).not.toBeInTheDocument();
    });

    it('right after the answer (ended, unavailable), still shows the time to ask again beside the sentence', async () => {
      listReading({ offered: false, reason: 'unavailable', state: 'ended', ended_at: ENDED_AT, outcome: 'unavailable', message: PLAN_READING, retry_at: RETRY_AT });

      renderAtRoute(<Links />, PATH);
      const li = await row();

      expect(within(li).getByText(re(PLAN_READING))).toBeInTheDocument();
      expect(within(li).getByText(/You can ask again at/), 'the time is not lost because the ended line repeats the sentence').toHaveTextContent(when(RETRY_AT));
      expect(within(li).queryByRole('button', { name: /real-time balance/i })).not.toBeInTheDocument();
    });
  });

  describe('a 409 unavailable from the mutation', () => {
    it('for the fetch shows its sentence and time and nothing else', async () => {
      listFetch({});
      fakeBackend.onBankFetch(ITEM, { status: 409, data: { error: 'unavailable', message: PLAN_FETCH, retry_at: RETRY_AT } });

      renderAtRoute(<Links />, PATH);
      await userEvent.setup().click(await screen.findByRole('button', { name: /fetch from bank/i }));

      await waitFor(() => expect(fakeBackend.calls('POST', FETCH)).toHaveLength(1));
      expect(await screen.findByText(re(PLAN_FETCH))).toBeInTheDocument();
      expect(screen.getByText(/You can ask again at/)).toHaveTextContent(when(RETRY_AT));
      expect(screen.queryByText(/Fetch from the bank ended|could not be started|did not complete/)).not.toBeInTheDocument();
    });

    it('for the reading shows its sentence and time and nothing else', async () => {
      listReading({});
      fakeBackend.onRealtimeBalance(ACCOUNT, { status: 409, data: { error: 'unavailable', message: PLAN_READING, retry_at: RETRY_AT } });

      renderAtRoute(<Links />, PATH);
      await userEvent.setup().click(await screen.findByRole('button', { name: /^real-time balance$/i }));

      await waitFor(() => expect(fakeBackend.calls('POST', READ)).toHaveLength(1));
      const li = await row();
      expect(await within(li).findByText(re(PLAN_READING))).toBeInTheDocument();
      expect(within(li).getByText(/You can ask again at/)).toHaveTextContent(when(RETRY_AT));
      expect(li.textContent).not.toMatch(/ended|could not be requested|did not complete/);
    });
  });

  describe('ended outcomes show the server\'s message', () => {
    it.each([
      ['unavailable', PLAN_FETCH],
      ['failed', 'Plaid did not accept your Plaid keys, so the fetch from the bank did not complete. Check your keys in Plaid settings.'],
      ['link_error', LOGIN_MESSAGE],
    ])('a fetch ended %s reads "Fetch from the bank ended {time}:" then its message', async (outcome, message) => {
      listFetch({ offered: true, state: 'ended', ended_at: ENDED_AT, outcome, message });

      renderAtRoute(<Links />, PATH);

      const line = await screen.findByText(/Fetch from the bank ended/);
      expect(line).toHaveTextContent(`Fetch from the bank ended ${when(ENDED_AT)}: ${message}`);
    });

    it.each([
      ['unavailable', PLAN_READING],
      ['failed', 'Plaid did not accept your Plaid keys, so the real-time balance reading did not complete. Check your keys in Plaid settings.'],
      ['link_error', LOGIN_MESSAGE],
      ['account_missing', 'This account is no longer shared by the link, so its balance could not be read.'],
    ])('a reading ended %s shows its message and the time it ended', async (outcome, message) => {
      listReading({ offered: true, state: 'ended', ended_at: ENDED_AT, outcome, message });

      renderAtRoute(<Links />, PATH);
      const li = await row();

      const line = within(li).getByText(re(message));
      expect(line).toHaveTextContent(when(ENDED_AT));
    });
  });

  describe('a link error', () => {
    it('leaves the link showing its own status, warning and Repair, and offers neither on-demand action', async () => {
      listFetch(
        { offered: false, reason: 'not_syncable', state: 'ended', ended_at: ENDED_AT, outcome: 'link_error', message: LOGIN_MESSAGE },
        { status: 'needs_attention', attention_reason: 'ITEM_LOGIN_REQUIRED', message: LOGIN_MESSAGE },
      );

      renderAtRoute(<Links />, PATH);

      const card = within(await screen.findByTestId(`item-${ITEM}`));
      expect(card.getByText('Needs attention')).toHaveClass('tag');
      expect(card.getAllByText(re(LOGIN_MESSAGE)).length, 'the link\'s message is shown').toBeGreaterThanOrEqual(1);
      expect(card.getByRole('button', { name: /^repair$/i })).toBeInTheDocument();
      expect(card.queryByRole('button', { name: /fetch from bank/i })).not.toBeInTheDocument();
      expect(card.queryByRole('button', { name: /real-time balance/i })).not.toBeInTheDocument();
      expect(card.queryByRole('button', { name: /refresh now/i })).not.toBeInTheDocument();
    });
  });
});

describe('Links liability detail (spec 144)', () => {
  const LIAB_ITEM = 'item-uuid-liab';
  const CARD_NAME = 'Platypus Card';

  beforeEach(() => {
    fakeBackend.reset();
    vi.useRealTimers();
    sessionStorage.clear();
  });

  const card = (overrides: Record<string, unknown> = {}) =>
    fixtures.account({
      id: 'acc-uuid-card',
      name: CARD_NAME,
      mask: '4444',
      type: 'credit',
      subtype: 'credit card',
      current_balance: '1542.3300',
      available_balance: null,
      credit_limit: '5000.0000',
      credit_utilization: 31,
      liability: fixtures.creditLiability(),
      ...overrides,
    });

  const checking = () => fixtures.account({ id: 'acc-uuid-checking', name: 'Platypus Checking', liability: null });

  const linkWith = (liabilities: Record<string, unknown> = {}, overrides: Record<string, unknown> = {}) =>
    fixtures.item({
      id: LIAB_ITEM,
      consented_products: ['liabilities', 'transactions'],
      consented_products_at: '2026-12-06T09:00:00Z',
      liabilities: fixtures.liabilityStatus(liabilities),
      accounts: [card(), checking()],
      ...overrides,
    });

  const accountRow = (name: string) => {
    const row = screen.getByText(name).closest('li');
    expect(row, `${name} is listed`).not.toBeNull();
    return within(row as HTMLElement);
  };

  const itemCard = async () => within(await screen.findByTestId(`item-${LIAB_ITEM}`));

  /** A sentence as a pattern, so it is found whether it stands alone or is followed by the date line. */
  const sentence = (text: string) => new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));

  describe('the detail beside each account', () => {
    it('shows a card\'s detail in its own row beside the limit', async () => {
      withKeys([linkWith()]);

      renderAtRoute(<Links />, PATH);

      expect(await screen.findByText(CARD_NAME)).toBeInTheDocument();
      const row = accountRow(CARD_NAME);
      expect(row.getByText(/Limit:/)).toHaveTextContent('Limit: $5,000.00');
      expect(row.getByText(/^Statement balance:/)).toHaveTextContent('$1,542.33');
      expect(row.getByText(/^Purchase: 15\.24 %/)).toBeInTheDocument();
      expect(row.getByText(/^Last updated/)).toBeInTheDocument();
    });

    it('shows no liability section for a checking account (US1.7)', async () => {
      withKeys([linkWith()]);

      renderAtRoute(<Links />, PATH);

      expect(await screen.findByText('Platypus Checking')).toBeInTheDocument();
      const row = accountRow('Platypus Checking');
      expect(row.queryByText(/Statement balance/)).not.toBeInTheDocument();
      expect(row.queryByText(/Overdue/)).not.toBeInTheDocument();
      expect(row.queryByText(/Last updated/)).not.toBeInTheDocument();
      expect(row.queryByText(/Not known/)).not.toBeInTheDocument();
    });

    it('shows a link whose accounts have no liability key at all (a link from before the feature) without a section or an error', async () => {
      const bare = fixtures.account({ id: 'acc-uuid-bare', name: 'Bare Account' }) as Record<string, unknown>;
      delete bare.liability;
      const item = fixtures.item({ id: LIAB_ITEM, accounts: [bare] }) as Record<string, unknown>;
      delete item.liabilities;
      withKeys([item]);

      renderAtRoute(<Links />, PATH);

      expect(await screen.findByText('Bare Account')).toBeInTheDocument();
      expect(accountRow('Bare Account').queryByText(/Statement balance|Last updated/)).not.toBeInTheDocument();
    });

    it.each([
      ['a failed link', { status: 'failed' }],
      ['a link that needs attention', { status: 'needs_attention', attention_reason: 'ITEM_LOGIN_REQUIRED', message: 'Sign in again at your bank.' }],
      ['a link removed with its data kept', { status: 'disconnected' }],
    ])('still shows the stored detail of %s (FR-006)', async (_name, overrides) => {
      withKeys([linkWith({ state: 'failed', message: 'Plaid could not update liability details.', next_check_at: null }, overrides)]);

      renderAtRoute(<Links />, PATH);

      expect(await screen.findByText(CARD_NAME)).toBeInTheDocument();
      const row = accountRow(CARD_NAME);
      expect(row.getByText(/^Statement balance:/)).toHaveTextContent('$1,542.33');
      expect(row.getByText(/^Last updated/)).toHaveTextContent(`Last updated ${new Date('2026-12-06T09:00:00Z').toLocaleString()}`);
    });
  });

  describe('the sentence for each state of the link', () => {
    it.each([
      ['removed', 'Liability details are no longer updated because the link was removed.'],
      ['other_node', 'Liability details are checked, and can be added, on the node where this link was made.'],
      ['paused', 'Liability details are not updated while this link cannot download. They will be checked again after it is repaired.'],
      ['waiting', "Liability details will appear after this link's transactions have downloaded."],
      ['not_consented', "Add liability details to see what you owe and when on this link's cards and loans."],
      ['checking', 'Clarion is asking Plaid for liability details.'],
      ['unavailable', 'Your Plaid account does not include liability details.'],
      ['failed', 'Plaid could not update liability details. Clarion will try again later.'],
    ])('shows the server\'s sentence for state %s once, as sent', async (state, message) => {
      withKeys([linkWith({ state, message, received_at: null, checked_at: null, next_check_at: null })]);

      renderAtRoute(<Links />, PATH);

      const item = await itemCard();
      expect(item.getAllByText(sentence(message))).toHaveLength(1);
    });

    it.each([
      ['not_applicable', 'A sentence that must not be shown for a link without a card or loan.'],
      ['current', null],
    ])('shows no sentence for state %s', async (state, message) => {
      withKeys([linkWith({ state, message, next_check_at: null })]);

      renderAtRoute(<Links />, PATH);

      const item = await itemCard();
      expect(item.queryByText(/must not be shown/)).not.toBeInTheDocument();
      expect(item.queryByText(/Liability details/)).not.toBeInTheDocument();
      expect(item.queryByText(/will check again/)).not.toBeInTheDocument();
      expect(item.queryByText(/Last updated never/i)).not.toBeInTheDocument();
    });

    it('adds "Clarion will check again on {date}" to an unavailable link only when the server gives a date', async () => {
      const next = '2026-12-07T09:00:00Z';
      withKeys([linkWith({ state: 'unavailable', reason: 'plan', message: 'Your Plaid account does not include liability details.', next_check_at: next })]);

      renderAtRoute(<Links />, PATH);

      const item = await itemCard();
      expect(item.getByText(/Clarion will check again on/)).toHaveTextContent(`Clarion will check again on ${new Date(next).toLocaleDateString()}`);
    });

    it('offers no date for an unavailable link whose institution has none to promise', async () => {
      withKeys([linkWith({ state: 'unavailable', reason: 'institution', message: 'This institution does not offer liability details.', next_check_at: null })]);

      renderAtRoute(<Links />, PATH);

      const item = await itemCard();
      expect(item.getByText(sentence('This institution does not offer liability details.'))).toBeInTheDocument();
      expect(item.queryByText(/will check again/)).not.toBeInTheDocument();
    });

    it('adds "Last updated {time}" to a failed link that has received detail before', async () => {
      const received = '2026-12-04T10:00:00Z';
      withKeys([linkWith(
        { state: 'failed', message: 'Plaid could not update liability details.', received_at: received, next_check_at: null },
        { accounts: [checking()] },
      )]);

      renderAtRoute(<Links />, PATH);

      const item = await itemCard();
      expect(item.getByText(sentence('Plaid could not update liability details.'))).toBeInTheDocument();
      expect(item.getByText(/Last updated/)).toHaveTextContent(`Last updated ${new Date(received).toLocaleString()}`);
    });

    it('says "Last updated never" for a failed link that has never received detail', async () => {
      withKeys([linkWith(
        { state: 'failed', message: 'Plaid could not update liability details.', received_at: null, checked_at: null, next_check_at: null },
        { accounts: [checking()] },
      )]);

      renderAtRoute(<Links />, PATH);

      const item = await itemCard();
      expect(item.getByText(/Last updated never/i)).toBeInTheDocument();
    });
  });
});

describe('Links consent step', () => {
  const ITEM_ID = 'item-uuid-consent';
  const CONSENT_TOKEN = 'link-sandbox-fixture-consent';
  const GRANTED = 'Liability details added. They will appear within a few minutes.';

  const offering = (overrides: Record<string, unknown> = {}) =>
    fixtures.item({
      id: ITEM_ID,
      institution_name: 'Consent Platypus Bank',
      liabilities: fixtures.liabilityStatus({
        state: 'not_consented',
        message: "Add liability details to see what you owe and when on this link's cards and loans.",
        received_at: null,
        checked_at: null,
        consent_offered: true,
      }),
      accounts: [fixtures.account({ id: 'acc-uuid-card', name: 'Platypus Card', type: 'credit', subtype: 'credit card' })],
      ...overrides,
    });

  beforeEach(() => {
    fakeBackend.reset();
    plaidLink.config = null;
    plaidLink.configs.clear();
    plaidLink.opened = [];
    plaidLink.contextAtOpen = [];
    sessionStorage.clear();
  });

  it('the screen shows "Add liability details" on a link that is offered it, and not on one that is not', async () => {
    withKeys([offering(), fixtures.item({ id: 'item-uuid-plain', institution_name: 'Plain Bank' })]);

    renderAtRoute(<Links />, PATH);

    const offered = within(await screen.findByTestId(`item-${ITEM_ID}`));
    expect(offered.getByRole('button', { name: /add liability details/i })).toBeInTheDocument();
    const plain = within(screen.getByTestId('item-item-uuid-plain'));
    expect(plain.queryByRole('button', { name: /add liability details/i })).not.toBeInTheDocument();
  });

  it('the action starts consent-mode Link for the link, stores a consent context, and finishes with /repaired', async () => {
    withKeys([offering()]);
    fakeBackend.on('POST', '/link-token', { status: 200, data: { link_token: CONSENT_TOKEN, expiration: '2026-12-06T14:00:00Z' } });
    fakeBackend.on('POST', `/items/${ITEM_ID}/repaired`, {
      status: 200,
      data: { data: offering(), consent: { product: 'liabilities', outcome: 'granted', message: GRANTED } },
    });

    renderAtRoute(<Links />, PATH);
    const card = within(await screen.findByTestId(`item-${ITEM_ID}`));
    await userEvent.setup().click(card.getByRole('button', { name: /add liability details/i }));
    await waitFor(() => expect(plaidLink.opened).toContain(CONSENT_TOKEN));

    expect(fakeBackend.calls('POST', '/link-token')[0].body).toEqual({ item_id: ITEM_ID, mode: 'consent', product: 'liabilities' });
    const atOpen = plaidLink.contextAtOpen[plaidLink.opened.indexOf(CONSENT_TOKEN)];
    expect(JSON.parse(atOpen ?? '{}')).toEqual({ link_token: CONSENT_TOKEN, mode: 'consent', item_id: ITEM_ID, product: 'liabilities' });

    await act(async () => {
      plaidLink.configs.get(CONSENT_TOKEN)!.onSuccess('public-sandbox-ignored', successMetadata);
    });

    await waitFor(() => expect(fakeBackend.calls('POST', `/items/${ITEM_ID}/repaired`)).toHaveLength(1));
    expect(fakeBackend.calls('POST', `/items/${ITEM_ID}/repaired`)[0].body).toEqual({ mode: 'consent', product: 'liabilities' });
    expect(await screen.findByText(GRANTED)).toBeInTheDocument();
    expect(sessionStorage.getItem(LINK_CONTEXT_KEY)).toBeNull();
  });

  it('a link needing repair keeps Repair as its only action and offers no consent step', async () => {
    withKeys([
      fixtures.item({
        id: ITEM_ID,
        status: 'needs_attention',
        attention_reason: 'ITEM_LOGIN_REQUIRED',
        message: 'Your institution needs you to sign in again to keep downloading.',
        liabilities: fixtures.liabilityStatus({ state: 'paused', consent_offered: false }),
      }),
    ]);

    renderAtRoute(<Links />, PATH);

    const card = within(await screen.findByTestId(`item-${ITEM_ID}`));
    expect(card.getByRole('button', { name: /^repair$/i })).toBeInTheDocument();
    expect(card.queryByRole('button', { name: /add liability details/i })).not.toBeInTheDocument();
  });

  describe('the stored link context', () => {
    const store = (value: unknown) => sessionStorage.setItem(LINK_CONTEXT_KEY, JSON.stringify(value));

    it('reads a consent context with an item id and a known product back unchanged', () => {
      store({ link_token: CONSENT_TOKEN, mode: 'consent', item_id: ITEM_ID, product: 'liabilities' });

      expect(readLinkContext()).toEqual({ link_token: CONSENT_TOKEN, mode: 'consent', item_id: ITEM_ID, product: 'liabilities' });
    });

    it.each([
      ['no item id', { link_token: CONSENT_TOKEN, mode: 'consent', product: 'liabilities' }],
      ['an empty item id', { link_token: CONSENT_TOKEN, mode: 'consent', item_id: '', product: 'liabilities' }],
      ['no product', { link_token: CONSENT_TOKEN, mode: 'consent', item_id: ITEM_ID }],
      ['an unknown product', { link_token: CONSENT_TOKEN, mode: 'consent', item_id: ITEM_ID, product: 'assets' }],
      ['a product that is not a string', { link_token: CONSENT_TOKEN, mode: 'consent', item_id: ITEM_ID, product: ['liabilities'] }],
      ['a tampered mode', { link_token: CONSENT_TOKEN, mode: 'consent;drop', item_id: ITEM_ID, product: 'liabilities' }],
    ])('refuses a consent context with %s', (_name, context) => {
      store(context);

      expect(readLinkContext()).toBeNull();
    });

    it('still reads repair and accounts contexts, and a new link context, as before', () => {
      store({ link_token: CONSENT_TOKEN, mode: 'repair', item_id: ITEM_ID });
      expect(readLinkContext()).toEqual({ link_token: CONSENT_TOKEN, mode: 'repair', item_id: ITEM_ID });

      store({ link_token: CONSENT_TOKEN, mode: 'accounts', item_id: ITEM_ID });
      expect(readLinkContext()).toEqual({ link_token: CONSENT_TOKEN, mode: 'accounts', item_id: ITEM_ID });

      store({ link_token: CONSENT_TOKEN, mode: 'link' });
      expect(readLinkContext()).toEqual({ link_token: CONSENT_TOKEN, mode: 'link' });
    });
  });
});

describe('Links liability detail pushed live (spec 144 US4.5)', () => {
  const LIVE_ITEM = 'item-uuid-live';

  beforeEach(() => {
    fakeBackend.reset();
    vi.useRealTimers();
    sessionStorage.clear();
  });

  const liveLink = (statementBalance: string) =>
    fixtures.item({
      id: LIVE_ITEM,
      consented_products: ['liabilities', 'transactions'],
      consented_products_at: '2026-12-06T09:00:00Z',
      liabilities: fixtures.liabilityStatus(),
      accounts: [
        fixtures.account({
          id: 'acc-uuid-live-card',
          name: 'Live Card',
          type: 'credit',
          subtype: 'credit card',
          liability: fixtures.creditLiability({ last_statement_balance: statementBalance }),
        }),
      ],
    });

  it('shows the new statement balance without a reload when the event arrives', async () => {
    let statement = '1542.3300';
    fakeBackend.on('GET', '/credentials', { status: 200, data: fixtures.configured });
    fakeBackend.on('GET', '/items', () => ({ status: 200, data: { data: [liveLink(statement)] } }));
    const { store } = renderAtRoute(<Links />, PATH);

    const row = (await screen.findByText('Live Card')).closest('li') as HTMLElement;
    await waitFor(() => expect(within(row).getByText(/^Statement balance:/)).toHaveTextContent('$1,542.33'));
    const handler = registeredChannelHandlers.find((h) => h.event === PLAID_LIABILITIES_EVENT);
    expect(handler, 'a handler is registered for the event').toBeDefined();

    // The server's next check stores a new statement; the push names only the link.
    statement = '1600.5000';
    await act(async () => {
      handler!.handler({ item_id: LIVE_ITEM }, store.dispatch);
    });

    await waitFor(() => expect(within(row).getByText(/^Statement balance:/)).toHaveTextContent('$1,600.50'));
    expect(within(row).queryByText(/\$1,542\.33/)).not.toBeInTheDocument();
  });
});

describe('Links investments sentence', () => {
  const INV_ITEM = 'item-uuid-inv';

  beforeEach(() => {
    fakeBackend.reset();
    sessionStorage.clear();
  });

  const linkWith = (investments: Record<string, unknown>, overrides: Record<string, unknown> = {}) =>
    fixtures.item({
      id: INV_ITEM,
      institution_name: 'Investing Platypus Bank',
      investments: fixtures.investmentStatus(investments),
      ...overrides,
    });

  const itemCard = async () => within(await screen.findByTestId(`item-${INV_ITEM}`));

  it('shows the server\'s investments sentence exactly, under the liabilities sentence', async () => {
    const message = 'Investment details will appear in a few minutes.';
    withKeys([
      linkWith(
        { state: 'waiting', message },
        {
          liabilities: fixtures.liabilityStatus({ state: 'waiting', message: "Liability details will appear after this link's transactions have downloaded.", received_at: null, checked_at: null }),
        },
      ),
    ]);

    renderAtRoute(<Links />, PATH);

    const item = await itemCard();
    const liability = item.getByText("Liability details will appear after this link's transactions have downloaded.");
    const investment = item.getByText(message);
    expect(item.getAllByText(message)).toHaveLength(1);
    expect(liability.compareDocumentPosition(investment) & Node.DOCUMENT_POSITION_FOLLOWING, 'the investments sentence comes after the liabilities one').toBeTruthy();
  });

  it('adds "Clarion will check again on {date}" to an unavailable investments link that has a date', async () => {
    withKeys([linkWith({ state: 'unavailable', reason: 'plan', message: 'Your Plaid account does not include investment details. Ask Plaid to enable it.', next_check_at: '2026-12-13T09:00:00Z' })]);

    renderAtRoute(<Links />, PATH);

    const item = await itemCard();
    expect(item.getByText(/Your Plaid account does not include investment details\./)).toBeInTheDocument();
    expect(item.getByText(/Clarion will check again on/)).toHaveTextContent(new Date('2026-12-13T09:00:00Z').toLocaleDateString());
  });

  it('shows nothing for a not_applicable link, whatever message it carries', async () => {
    withKeys([linkWith({ state: 'not_applicable', message: 'An investments sentence that must not be shown.', holdings_received_at: null })]);

    renderAtRoute(<Links />, PATH);

    const item = await itemCard();
    expect(item.queryByText(/must not be shown/)).not.toBeInTheDocument();
    expect(item.queryByText(/nvestment details/)).not.toBeInTheDocument();
  });

  it('renders an item with no investments key at all (a peer or older node) without throwing, and shows no investments sentence', async () => {
    const bare = linkWith({});
    delete (bare as Record<string, unknown>).investments;
    expect('investments' in bare, 'premise: the key is absent').toBe(false);
    withKeys([bare]);

    renderAtRoute(<Links />, PATH);

    const item = await itemCard();
    expect(item.getByText('Investing Platypus Bank')).toBeInTheDocument();
    expect(item.queryByText(/nvestment details/)).not.toBeInTheDocument();
  });

  it('shows the gap sentence on a current link', async () => {
    const message = 'Some investment transactions may be missing; Clarion will re-read them next month.';
    withKeys([linkWith({ state: 'current', message })]);

    renderAtRoute(<Links />, PATH);

    expect(await (await itemCard()).findByText(message)).toBeInTheDocument();
  });
});

describe('Links statements sentence', () => {
  const STMT_ITEM = 'item-uuid-stmt';

  beforeEach(() => {
    fakeBackend.reset();
    sessionStorage.clear();
  });

  const linkWith = (statements: Record<string, unknown>, overrides: Record<string, unknown> = {}) =>
    fixtures.item({
      id: STMT_ITEM,
      institution_name: 'Statement Platypus Bank',
      statements: statementStatus(statements),
      ...overrides,
    });

  const itemCard = async () => within(await screen.findByTestId(`item-${STMT_ITEM}`));

  it('shows the server\'s statements sentence exactly, under the investments sentence', async () => {
    const message = 'Statements will appear in a few minutes.';
    withKeys([
      linkWith(
        { state: 'waiting', message, checked_at: null },
        { investments: fixtures.investmentStatus({ state: 'waiting', message: 'Investment details will appear in a few minutes.' }) },
      ),
    ]);

    renderAtRoute(<Links />, PATH);

    const item = await itemCard();
    const investment = item.getByText('Investment details will appear in a few minutes.');
    const statement = item.getByText(message);
    expect(item.getAllByText(message)).toHaveLength(1);
    expect(investment.compareDocumentPosition(statement) & Node.DOCUMENT_POSITION_FOLLOWING, 'the statements sentence comes after the investments one').toBeTruthy();
  });

  it('adds "Last updated {checked_at}" to a checked link and "Next check {next_check_at}" when the server gives a date', async () => {
    withKeys([linkWith({
      state: 'not_ready',
      message: "Plaid is still collecting this link's statements. Clarion will check again later.",
      checked_at: '2026-12-05T09:00:00Z',
      next_check_at: '2026-12-07T09:00:00Z',
    })]);

    renderAtRoute(<Links />, PATH);

    const item = await itemCard();
    expect(item.getByText(/Plaid is still collecting this link's statements\./)).toBeInTheDocument();
    expect(item.getByText(/^Last updated /)).toHaveTextContent(new Date('2026-12-05T09:00:00Z').toLocaleString());
    expect(item.getByText(/^Next check /)).toHaveTextContent(new Date('2026-12-07T09:00:00Z').toLocaleDateString());
  });

  it('says "Last updated never" for a failed link with no successful check, never from the time a document was stored', async () => {
    withKeys([linkWith({
      state: 'failed',
      message: 'Statements could not be updated. Clarion will try again later.',
      checked_at: null,
      last_stored_at: '2026-12-04T09:00:00Z',
    })]);

    renderAtRoute(<Links />, PATH);

    const item = await itemCard();
    expect(item.getByText('Statements could not be updated. Clarion will try again later.')).toBeInTheDocument();
    expect(item.getByText(/^Last updated never$/)).toBeInTheDocument();
    expect((await screen.findByTestId(`item-${STMT_ITEM}`)).textContent).not.toContain(new Date('2026-12-04T09:00:00Z').toLocaleString());
  });

  it('shows nothing about statements for a not_applicable link, whatever message it carries', async () => {
    withKeys([linkWith({ state: 'not_applicable', message: 'A statements sentence that must not be shown.', checked_at: null })]);

    renderAtRoute(<Links />, PATH);

    const item = await itemCard();
    expect(item.queryByText(/must not be shown/)).not.toBeInTheDocument();
    expect(item.queryByText(/Last updated/)).not.toBeInTheDocument();
  });

  it('renders an item with no statements key at all (a peer or older node) without throwing, and shows no statements sentence', async () => {
    const bare = linkWith({});
    delete (bare as Record<string, unknown>).statements;
    expect('statements' in bare, 'premise: the key is absent').toBe(false);
    withKeys([bare]);

    renderAtRoute(<Links />, PATH);

    const item = await itemCard();
    expect(item.getByText('Statement Platypus Bank')).toBeInTheDocument();
    expect(item.queryByText(/Last updated/)).not.toBeInTheDocument();
    expect(item.queryByText(/Next check/)).not.toBeInTheDocument();
  });
});

describe('Links statements sentence: every state (spec 146 US5)', () => {
  const STMT_ITEM = 'item-uuid-stmt-all';

  beforeEach(() => {
    fakeBackend.reset();
    sessionStorage.clear();
  });

  const STATES: Array<[string, string]> = [
    ['unavailable', 'Your Plaid account does not include statements. Ask Plaid to enable it.'],
    ['storage_full', 'Statements could not be stored because the space set aside for them is full.'],
    ['failed', 'Clarion could not reach Plaid, so statements could not be updated. Clarion will try again later.'],
    ['removed', 'This link was removed, so its statements are no longer updated.'],
    ['paused', 'Sign in to the bank again to update statements.'],
  ];

  it.each(STATES)('a %s link shows the server\'s sentence exactly once, with "Last updated never" when never checked', async (state, message) => {
    withKeys([fixtures.item({
      id: STMT_ITEM,
      institution_name: 'Statement Platypus Bank',
      statements: statementStatus({ state, message, checked_at: null, next_check_at: null }),
    })]);

    renderAtRoute(<Links />, PATH);

    const item = within(await screen.findByTestId(`item-${STMT_ITEM}`));
    expect(await item.findByText(message)).toBeInTheDocument();
    expect(item.getAllByText(message)).toHaveLength(1);
    expect(item.queryByText(/^Next check/)).not.toBeInTheDocument();
    if (state === 'failed') expect(item.getByText(/^Last updated never$/)).toBeInTheDocument();
  });
});

describe('Links investments consent step', () => {
  const ITEM_ID = 'item-uuid-invest';
  const TOKEN = 'link-sandbox-fixture-invest';
  const GRANTED = 'Investment details added. They will appear within a few minutes.';

  const investmentsOffered = () =>
    fixtures.investmentStatus({
      state: 'not_consented',
      message: "Add investment details to see the holdings and activity of this link's investment accounts.",
      holdings_received_at: null,
      transactions_received_at: null,
      checked_at: null,
      consent_offered: true,
    });

  const liabilitiesOffered = () =>
    fixtures.liabilityStatus({
      state: 'not_consented',
      message: "Add liability details to see what you owe and when on this link's cards and loans.",
      received_at: null,
      checked_at: null,
      consent_offered: true,
    });

  const link = (overrides: Record<string, unknown> = {}) =>
    fixtures.item({
      id: ITEM_ID,
      institution_name: 'Investing Platypus Bank',
      liabilities: fixtures.liabilityStatus({ state: 'not_applicable', consent_offered: false }),
      investments: investmentsOffered(),
      accounts: [fixtures.account({ id: 'acc-uuid-brokerage', name: 'Platypus Brokerage', type: 'investment', subtype: 'brokerage' })],
      ...overrides,
    });

  beforeEach(() => {
    fakeBackend.reset();
    plaidLink.config = null;
    plaidLink.configs.clear();
    plaidLink.opened = [];
    plaidLink.contextAtOpen = [];
    sessionStorage.clear();
  });

  it('shows "Add investment details" on a link that is offered it and on no other', async () => {
    withKeys([link(), fixtures.item({ id: 'item-uuid-plain', institution_name: 'Plain Bank' })]);

    renderAtRoute(<Links />, PATH);

    const offered = within(await screen.findByTestId(`item-${ITEM_ID}`));
    expect(offered.getByRole('button', { name: /add investment details/i })).toBeInTheDocument();
    expect(offered.queryByRole('button', { name: /add liability details/i })).not.toBeInTheDocument();
    const plain = within(screen.getByTestId('item-item-uuid-plain'));
    expect(plain.queryByRole('button', { name: /add investment details/i })).not.toBeInTheDocument();
  });

  it('a link offering both shows both actions, one of each', async () => {
    withKeys([link({ liabilities: liabilitiesOffered() })]);

    renderAtRoute(<Links />, PATH);

    const card = within(await screen.findByTestId(`item-${ITEM_ID}`));
    expect(card.getAllByRole('button', { name: /add investment details/i })).toHaveLength(1);
    expect(card.getAllByRole('button', { name: /add liability details/i })).toHaveLength(1);
  });

  it('the action starts consent-mode Link for investments, stores a consent context, finishes with /repaired and refetches the links', async () => {
    withKeys([link()]);
    fakeBackend.on('POST', '/link-token', { status: 200, data: { link_token: TOKEN, expiration: '2026-12-06T14:00:00Z' } });
    fakeBackend.onConsentCompletion(ITEM_ID, 'granted', GRANTED, {}, 'investments');

    renderAtRoute(<Links />, PATH);
    const card = within(await screen.findByTestId(`item-${ITEM_ID}`));
    await userEvent.setup().click(card.getByRole('button', { name: /add investment details/i }));
    await waitFor(() => expect(plaidLink.opened).toContain(TOKEN));

    expect(fakeBackend.calls('POST', '/link-token')[0].body).toEqual({ item_id: ITEM_ID, mode: 'consent', product: 'investments' });
    const atOpen = plaidLink.contextAtOpen[plaidLink.opened.indexOf(TOKEN)];
    expect(JSON.parse(atOpen ?? '{}')).toEqual({ link_token: TOKEN, mode: 'consent', item_id: ITEM_ID, product: 'investments' });
    const listed = fakeBackend.calls('GET', '/items').length;

    await act(async () => {
      plaidLink.configs.get(TOKEN)!.onSuccess('public-sandbox-ignored', successMetadata);
    });

    await waitFor(() => expect(fakeBackend.calls('POST', `/items/${ITEM_ID}/repaired`)).toHaveLength(1));
    expect(fakeBackend.calls('POST', `/items/${ITEM_ID}/repaired`)[0].body).toEqual({ mode: 'consent', product: 'investments' });
    expect(await screen.findByText(GRANTED)).toBeInTheDocument();
    await waitFor(() => expect(fakeBackend.calls('GET', '/items').length).toBeGreaterThan(listed));
    expect(sessionStorage.getItem(LINK_CONTEXT_KEY)).toBeNull();
  });

  describe('the stored link context', () => {
    const store = (value: unknown) => sessionStorage.setItem(LINK_CONTEXT_KEY, JSON.stringify(value));

    it('reads an investments consent context back unchanged', () => {
      store({ link_token: TOKEN, mode: 'consent', item_id: ITEM_ID, product: 'investments' });

      expect(readLinkContext()).toEqual({ link_token: TOKEN, mode: 'consent', item_id: ITEM_ID, product: 'investments' });
    });

    it.each([
      ['an unknown product', { link_token: TOKEN, mode: 'consent', item_id: ITEM_ID, product: 'assets' }],
      ['a capitalised product', { link_token: TOKEN, mode: 'consent', item_id: ITEM_ID, product: 'Investments' }],
    ])('still refuses a consent context with %s', (_name, context) => {
      store(context);

      expect(readLinkContext()).toBeNull();
    });
  });
});

describe('Links statements consent step', () => {
  const ITEM_ID = 'item-uuid-stmt-consent';
  const TOKEN = 'link-sandbox-fixture-stmt-consent';
  const GRANTED = 'Statements added. They will appear within a few minutes.';

  const statementsOffered = () =>
    statementStatus({
      state: 'not_consented',
      message: "Add statements to keep this link's bank statements on this node.",
      checked_at: null,
      consent_offered: true,
    });

  const investmentsOffered = () =>
    fixtures.investmentStatus({
      state: 'not_consented',
      message: "Add investment details to see the holdings and activity of this link's investment accounts.",
      holdings_received_at: null,
      transactions_received_at: null,
      checked_at: null,
      consent_offered: true,
    });

  const link = (overrides: Record<string, unknown> = {}) =>
    fixtures.item({
      id: ITEM_ID,
      institution_name: 'Statement Offer Bank',
      liabilities: fixtures.liabilityStatus({ state: 'not_applicable', consent_offered: false }),
      investments: fixtures.investmentStatus({ state: 'not_applicable', consent_offered: false }),
      statements: statementsOffered(),
      ...overrides,
    });

  beforeEach(() => {
    fakeBackend.reset();
    plaidLink.config = null;
    plaidLink.configs.clear();
    plaidLink.opened = [];
    plaidLink.contextAtOpen = [];
    sessionStorage.clear();
  });

  it('shows "Add statements" on a link that is offered it and on no other', async () => {
    withKeys([link(), fixtures.item({ id: 'item-uuid-plain-stmt', institution_name: 'Plain Statement Bank' })]);

    renderAtRoute(<Links />, PATH);

    const offered = within(await screen.findByTestId(`item-${ITEM_ID}`));
    expect(offered.getByRole('button', { name: /add statements/i })).toBeInTheDocument();
    expect(offered.queryByRole('button', { name: /add investment details/i })).not.toBeInTheDocument();
    expect(offered.queryByRole('button', { name: /add liability details/i })).not.toBeInTheDocument();
    const plain = within(screen.getByTestId('item-item-uuid-plain-stmt'));
    expect(plain.queryByRole('button', { name: /add statements/i })).not.toBeInTheDocument();
  });

  it('a link that is not offered statements shows no action even when its statements block carries a sentence', async () => {
    withKeys([link({ statements: statementStatus({ state: 'waiting', message: 'Statements will appear in a few minutes.', consent_offered: false }) })]);

    renderAtRoute(<Links />, PATH);

    const card = within(await screen.findByTestId(`item-${ITEM_ID}`));
    expect(card.getByText('Statements will appear in a few minutes.')).toBeInTheDocument();
    expect(card.queryByRole('button', { name: /add statements/i })).not.toBeInTheDocument();
  });

  it('a link offering two products shows both actions, one of each', async () => {
    withKeys([link({ investments: investmentsOffered() })]);

    renderAtRoute(<Links />, PATH);

    const card = within(await screen.findByTestId(`item-${ITEM_ID}`));
    expect(card.getAllByRole('button', { name: /add statements/i })).toHaveLength(1);
    expect(card.getAllByRole('button', { name: /add investment details/i })).toHaveLength(1);
  });

  it('the action sits under the statements sentence, after the investments action', async () => {
    withKeys([link({ investments: investmentsOffered() })]);

    renderAtRoute(<Links />, PATH);

    const card = within(await screen.findByTestId(`item-${ITEM_ID}`));
    const sentence = card.getByText("Add statements to keep this link's bank statements on this node.");
    const action = card.getByRole('button', { name: /add statements/i });
    const investing = card.getByRole('button', { name: /add investment details/i });
    expect(sentence.compareDocumentPosition(action) & Node.DOCUMENT_POSITION_FOLLOWING, 'the action follows the sentence').toBeTruthy();
    expect(investing.compareDocumentPosition(action) & Node.DOCUMENT_POSITION_FOLLOWING, 'and the investments action').toBeTruthy();
  });

  it('the action starts consent-mode Link for statements, stores a consent context, finishes with /repaired and refetches the links', async () => {
    withKeys([link()]);
    fakeBackend.on('POST', '/link-token', { status: 200, data: { link_token: TOKEN, expiration: '2026-12-06T14:00:00Z' } });
    fakeBackend.onConsentCompletion(ITEM_ID, 'granted', GRANTED, {}, 'statements');

    renderAtRoute(<Links />, PATH);
    const card = within(await screen.findByTestId(`item-${ITEM_ID}`));
    await userEvent.setup().click(card.getByRole('button', { name: /add statements/i }));
    await waitFor(() => expect(plaidLink.opened).toContain(TOKEN));

    expect(fakeBackend.calls('POST', '/link-token')[0].body).toEqual({ item_id: ITEM_ID, mode: 'consent', product: 'statements' });
    const atOpen = plaidLink.contextAtOpen[plaidLink.opened.indexOf(TOKEN)];
    expect(JSON.parse(atOpen ?? '{}')).toEqual({ link_token: TOKEN, mode: 'consent', item_id: ITEM_ID, product: 'statements' });
    const listed = fakeBackend.calls('GET', '/items').length;

    await act(async () => {
      plaidLink.configs.get(TOKEN)!.onSuccess('public-sandbox-ignored', successMetadata);
    });

    await waitFor(() => expect(fakeBackend.calls('POST', `/items/${ITEM_ID}/repaired`)).toHaveLength(1));
    expect(fakeBackend.calls('POST', `/items/${ITEM_ID}/repaired`)[0].body).toEqual({ mode: 'consent', product: 'statements' });
    expect(await screen.findByText(GRANTED)).toBeInTheDocument();
    await waitFor(() => expect(fakeBackend.calls('GET', '/items').length).toBeGreaterThan(listed));
    expect(sessionStorage.getItem(LINK_CONTEXT_KEY)).toBeNull();
  });

  describe('the stored link context', () => {
    const store = (value: unknown) => sessionStorage.setItem(LINK_CONTEXT_KEY, JSON.stringify(value));

    it('reads a statements consent context back unchanged', () => {
      store({ link_token: TOKEN, mode: 'consent', item_id: ITEM_ID, product: 'statements' });

      expect(readLinkContext()).toEqual({ link_token: TOKEN, mode: 'consent', item_id: ITEM_ID, product: 'statements' });
    });

    it('still refuses a capitalised statements product', () => {
      store({ link_token: TOKEN, mode: 'consent', item_id: ITEM_ID, product: 'Statements' });

      expect(readLinkContext()).toBeNull();
    });
  });
});

describe('Links token refusals for a country that cannot be used', () => {
  const FALLBACK = 'Plaid could not be reached. Please try again in a few minutes.';

  beforeEach(() => {
    fakeBackend.reset();
    plaidLink.config = null;
    plaidLink.configs.clear();
    plaidLink.opened = [];
    plaidLink.contextAtOpen = [];
    sessionStorage.clear();
  });

  async function clickLink() {
    await userEvent.setup().click(await screen.findByRole('button', { name: /link an institution/i }));
  }

  it.each([
    ['countries_unsupported'],
    ['country_not_enabled'],
    ['country_or_product_unavailable'],
  ] as const)('a new link refused with 409 %s shows its sentence and opens no Link', async (kind) => {
    const { linkTokenSentences } = await import('./testing/fakeBackend');
    withKeys();
    fakeBackend.onLinkTokenRefusal(kind);

    renderAtRoute(<Links />, PATH);
    await clickLink();

    expect(await screen.findByText(linkTokenSentences[kind])).toBeInTheDocument();
    expect(screen.queryByText(FALLBACK)).not.toBeInTheDocument();
    expect(fakeBackend.calls('POST', '/link-token')).toHaveLength(1);
    expect(plaidLink.opened).toEqual([]);
  });

  it('a 502 with a message shows that message', async () => {
    withKeys();
    fakeBackend.on('POST', '/link-token', { status: 502, data: { error: 'plaid_unavailable', message: 'The server says: try later.' } });

    renderAtRoute(<Links />, PATH);
    await clickLink();

    expect(await screen.findByText('The server says: try later.')).toBeInTheDocument();
    expect(screen.queryByText(FALLBACK)).not.toBeInTheDocument();
    expect(plaidLink.opened).toEqual([]);
  });

  it('an error without a message shows the existing fallback sentence', async () => {
    withKeys();
    fakeBackend.on('POST', '/link-token', { status: 502, data: { error: 'plaid_unavailable' } });

    renderAtRoute(<Links />, PATH);
    await clickLink();

    expect(await screen.findByText(FALLBACK)).toBeInTheDocument();
    expect(plaidLink.opened).toEqual([]);
  });

  it('renders a message containing markup as text and creates no element from it', async () => {
    withKeys();
    fakeBackend.on('POST', '/link-token', { status: 409, data: { error: 'country_not_enabled', message: 'Enable <b>x</b> first.' } });

    const { container } = renderAtRoute(<Links />, PATH);
    await clickLink();

    expect(await screen.findByText('Enable <b>x</b> first.')).toBeInTheDocument();
    expect(container.querySelector('b')).toBeNull();
    expect(plaidLink.opened).toEqual([]);
  });

  it('a repair refused with 409 country_not_enabled shows the sentence', async () => {
    const { linkTokenSentences } = await import('./testing/fakeBackend');
    const needsLogin = { status: 'needs_attention', attention_reason: 'ITEM_LOGIN_REQUIRED', message: 'Sign in again.' };
    withKeys([fixtures.item(needsLogin)]);
    fakeBackend.onLinkTokenRefusal('country_not_enabled');

    renderAtRoute(<Links />, PATH);
    await userEvent.setup().click(await screen.findByRole('button', { name: /^repair$/i }));

    expect(await screen.findByText(linkTokenSentences.country_not_enabled)).toBeInTheDocument();
    expect(plaidLink.opened).toEqual([]);
  });
});
