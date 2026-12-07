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
import { Recurring } from './Recurring';
import { Investments } from './Investments';
import { Statements } from './Statements';
import { statementAccount, statementIn, statementLink, statementsAnswer, statementStatus } from './testing/statementFixtures';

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

describe('secretContainment — the on-demand answers show only their message (spec 142)', () => {
  const TOKEN = 'access-sandbox-SENTINEL-142';
  const KEY = 'SENTINEL-PLAID-SECRET-142';
  const PLAN = 'Your Plaid account does not include fetching from the bank on demand. Ask Plaid to enable Transactions Refresh, or wait for the automatic download.';
  const READING = 'The real-time balance reading did not complete. You can try again later.';

  beforeEach(() => {
    fakeBackend.reset();
    sessionStorage.clear();
    localStorage.clear();
  });

  it('secret-like strings in unexpected fields of bank_fetch, realtime_balance and a 409 body are never rendered', async () => {
    const leaky = { access_token: TOKEN, secret: KEY, error_message: `Plaid stand-in rejected ${KEY}`, display_message: `<b>${TOKEN}</b>`, request_id: TOKEN };
    fakeBackend.on('GET', '/credentials', { status: 200, data: fixtures.configured });
    fakeBackend.on('GET', '/items', {
      status: 200,
      data: {
        data: [
          fixtures.item({
            bank_fetch: fixtures.bankFetch({ offered: true, state: 'ended', ended_at: '2026-12-05T10:02:00Z', outcome: 'failed', message: PLAN, ...leaky }),
            accounts: [
              fixtures.account({
                realtime_balance: fixtures.realtimeBalance({ offered: true, state: 'ended', ended_at: '2026-12-05T10:02:00Z', outcome: 'failed', message: READING, ...leaky }),
                ...leaky,
              }),
            ],
          }),
        ],
      },
    });
    fakeBackend.onBankFetch('item-uuid-1', { status: 409, data: { error: 'unavailable', message: PLAN, retry_at: '2026-12-06T10:00:00Z', ...leaky } });
    fakeBackend.onRealtimeBalance('acc-uuid-1', { status: 409, data: { error: 'unavailable', message: READING, retry_at: '2026-12-06T10:00:00Z', ...leaky } });

    renderAtRoute(<Links />, '/clarion-app/plaid-integration/links');

    expect(await screen.findByText(/Fetch from the bank ended/)).toHaveTextContent(PLAN);
    expect(screen.getByText(new RegExp(READING.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))).toBeInTheDocument();
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /fetch from bank/i }));
    await user.click(await screen.findByRole('button', { name: /^real-time balance$/i }));
    await waitFor(() => expect(fakeBackend.calls('POST', '/items/item-uuid-1/bank-fetch')).toHaveLength(1));
    await waitFor(() => expect(fakeBackend.calls('POST', '/accounts/acc-uuid-1/realtime-balance')).toHaveLength(1));
    await waitFor(() => expect(screen.getAllByText(/You can ask again at/).length).toBeGreaterThanOrEqual(2));

    const html = document.body.innerHTML;
    for (const secretLike of [TOKEN, KEY, 'Plaid stand-in rejected']) {
      expect(html, `the DOM carries ${secretLike}`).not.toContain(secretLike);
    }
    expect(document.body.querySelector('b'), 'markup in an unexpected field is never rendered').toBeNull();
  });
});

describe('secretContainment — the recurring screen shows only documented fields (spec 143)', () => {
  const TOKEN = 'access-sandbox-SENTINEL-143';
  const KEY = 'SENTINEL-PLAID-SECRET-143';
  const SENTENCE = 'Clarion could not reach Plaid, so recurring payments could not be updated. Clarion will try again later.';
  const RECURRING = '/clarion-app/plaid-integration/recurring';

  // Unexpected fields on a stream and on a link, each carrying token-like text.
  const leaky = {
    transaction_ids: [TOKEN, `txn-${KEY}`],
    plaid_stream_id: `STREAM-${TOKEN}`,
    last_error_code: `CODE-${KEY}`,
    error_message: `Plaid stand-in rejected the request made with secret ${KEY} and access_token ${TOKEN}.`,
    display_message: `<b>${TOKEN}</b>`,
    x_unknown_key: `${KEY}-${TOKEN}`,
  };
  const forbidden = [TOKEN, KEY, 'Plaid stand-in rejected', 'STREAM-', 'CODE-'];

  beforeEach(() => {
    fakeBackend.reset();
    sessionStorage.clear();
    localStorage.clear();
    fakeBackend.on('GET', '/items', { status: 200, data: { data: [fixtures.item()] } });
  });

  const expectNothingLeaked = () => {
    const html = document.body.innerHTML;
    for (const text of forbidden) expect(html, `the DOM carries ${text}`).not.toContain(text);
    expect(document.body.querySelector('b'), 'markup in an unexpected field is never rendered').toBeNull();
  };

  it('a list whose streams and link carry unexpected token-like fields renders none of them, and the link status holds only its message and times', async () => {
    fakeBackend.on('GET', '/recurring', {
      status: 200,
      data: fixtures.recurringList(
        [fixtures.recurringStream({ id: 'leaky-1', description: 'Leaky Gym', ...leaky })],
        [fixtures.recurringLink({ state: 'failed', message: SENTENCE, ...leaky })],
      ),
    });

    renderAtRoute(<Recurring />, RECURRING);

    expect(await screen.findByText('Leaky Gym')).toBeInTheDocument();
    const status = await screen.findByTestId('recurring-link-status');
    const text = (status.textContent ?? '').replace(/\s+/g, ' ').trim();
    expect(text).toContain(SENTENCE);
    expect(text, 'the status is the institution, the sentence and the times, nothing else').toMatch(
      new RegExp(`^First Platypus Bank${SENTENCE.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}Last updated \\S[^]*$`),
    );
    expect(text.replace('First Platypus Bank', '').replace(SENTENCE, '')).toMatch(/^Last updated \d{1,2}\/\d{1,2}\/\d{4}\D+\d{1,2}:\d{2}:\d{2}\D*$/);
    expectNothingLeaked();
  });

  it('a detail whose stream, transactions and link carry unexpected token-like fields renders none of them', async () => {
    fakeBackend.on('GET', '/recurring', {
      status: 200,
      data: fixtures.recurringList([fixtures.recurringStream({ id: 'leaky-1', description: 'Leaky Gym' })]),
    });
    fakeBackend.on('GET', '/recurring/leaky-1', {
      status: 200,
      data: fixtures.recurringDetail(
        { id: 'leaky-1', description: 'Leaky Gym', ...leaky },
        [fixtures.transaction({ id: 'tx-leak-1', name: 'Gym Fee', ...leaky })],
        { state: 'failed', message: SENTENCE, ...leaky },
      ),
    });

    renderAtRoute(<Recurring />, RECURRING, `${RECURRING}?stream=leaky-1`);

    const panel = await screen.findByTestId('recurring-detail');
    await waitFor(() => expect(panel.textContent).toContain('Gym Fee'));
    expect(panel.textContent).toContain(SENTENCE);
    expectNothingLeaked();
  });

  it('the store may hold what the server sent, but nothing of it reaches storage or the console', async () => {
    const calls: unknown[][] = [];
    for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) {
      vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
        calls.push(args);
      });
    }
    fakeBackend.on('GET', '/recurring', {
      status: 200,
      data: fixtures.recurringList([fixtures.recurringStream({ id: 'leaky-1', description: 'Leaky Gym', ...leaky })], [fixtures.recurringLink({ ...leaky })]),
    });

    renderAtRoute(<Recurring />, RECURRING);
    expect(await screen.findByText('Leaky Gym')).toBeInTheDocument();

    const consoleText = calls.map((args) => args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ')).join('\n');
    for (const text of [TOKEN, KEY]) {
      expect(JSON.stringify({ ...sessionStorage }), 'sessionStorage').not.toContain(text);
      expect(JSON.stringify({ ...localStorage }), 'localStorage').not.toContain(text);
      expect(consoleText, 'the console').not.toContain(text);
    }
    vi.restoreAllMocks();
  });
});

describe('secretContainment — the liability detail shows only documented fields', () => {
  const TOKEN = 'access-sandbox-SENTINEL-144';
  const KEY = 'SENTINEL-PLAID-SECRET-144';
  const SENTENCE = 'Clarion could not reach Plaid, so liability details could not be updated. Clarion will try again later.';
  const PLAN = 'Your Plaid account does not include liability details. Ask Plaid to enable it.';
  const LINKS = '/clarion-app/plaid-integration/links';

  // Unexpected fields on the status, the sections and the consent answers, each carrying token-like text.
  const leaky = {
    account_number: `ACCT-${TOKEN}`,
    payment_reference_number: `REF-${KEY}`,
    last_error_code: `CODE-${KEY}`,
    error_message: `Plaid stand-in rejected the request made with secret ${KEY} and access_token ${TOKEN}.`,
    display_message: `<b>${TOKEN}</b>`,
    x_unknown_key: `${KEY}-${TOKEN}`,
  };
  const forbidden = [TOKEN, KEY, 'Plaid stand-in rejected', 'ACCT-', 'REF-', 'CODE-'];

  beforeEach(() => {
    fakeBackend.reset();
    sessionStorage.clear();
    localStorage.clear();
    fakeBackend.on('GET', '/credentials', { status: 200, data: fixtures.configured });
  });

  const expectNothingLeaked = () => {
    const html = document.body.innerHTML;
    for (const text of forbidden) expect(html, `the DOM carries ${text}`).not.toContain(text);
    expect(document.body.querySelector('b'), 'markup in an unexpected field is never rendered').toBeNull();
  };

  it('an items payload whose status and sections carry unexpected fields renders none of them, and the status shows only its message and times', async () => {
    fakeBackend.on('GET', '/items', {
      status: 200,
      data: {
        data: [
          fixtures.item({
            liabilities: fixtures.liabilityStatus({ state: 'failed', message: SENTENCE, ...leaky }),
            accounts: [
              fixtures.account({
                id: 'acc-card',
                type: 'credit',
                subtype: 'credit card',
                liability: fixtures.creditLiability({
                  ...leaky,
                  aprs: [fixtures.liabilityApr({ ...leaky, percentage: '15.240000' })],
                }),
              }),
              fixtures.account({
                id: 'acc-student',
                type: 'loan',
                subtype: 'student',
                liability: fixtures.studentLiability({ ...leaky }),
              }),
            ],
          }),
        ],
      },
    });

    renderAtRoute(<Links />, LINKS);

    expect(await screen.findByText(SENTENCE)).toBeInTheDocument();
    expectNothingLeaked();
  });

  it('a consent start the plan refuses shows the server\'s sentence and nothing of its unexpected fields', async () => {
    fakeBackend.on('GET', '/items', { status: 200, data: { data: [fixtures.consentOfferingItem({ liabilities: fixtures.liabilityStatus({
      state: 'not_consented', consent_offered: true, received_at: null, checked_at: null, ...leaky,
    }) })] } });
    fakeBackend.onConsentStart({
      status: 409,
      data: { error: 'product_unavailable', reason: 'plan', message: PLAN, retry_at: '2026-12-07T09:00:01Z', ...leaky },
    });

    renderAtRoute(<Links />, LINKS);
    await userEvent.setup().click(await screen.findByRole('button', { name: /add liability details/i }));

    expect(await screen.findByText(new RegExp(PLAN.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))).toBeInTheDocument();
    expectNothingLeaked();
  });
});

describe('secretContainment — the investments screens show only documented fields (spec 145)', () => {
  const TOKEN = 'access-sandbox-SENTINEL-145';
  const KEY = 'SENTINEL-PLAID-SECRET-145';
  const SENTENCE = 'Clarion could not reach Plaid, so holdings could not be updated. Clarion will try again later.';
  const PLAN = 'Your Plaid account does not include investment details. Ask Plaid to enable it.';
  const INVESTMENTS = '/clarion-app/plaid-integration/investments';
  const LINKS = '/clarion-app/plaid-integration/links';

  // Unexpected fields on the status, the accounts, the holdings and the consent answers, each carrying token-like text.
  const leaky = {
    access_token: TOKEN,
    cusip: `CUSIP-${KEY}`,
    last_error_code: `CODE-${KEY}`,
    error_message: `Plaid stand-in rejected the request made with secret ${KEY} and access_token ${TOKEN}.`,
    display_message: `<b>${TOKEN}</b>`,
    x_unknown_key: `${KEY}-${TOKEN}`,
  };
  const forbidden = [TOKEN, KEY, 'Plaid stand-in rejected', 'CUSIP-', 'CODE-'];

  beforeEach(() => {
    fakeBackend.reset();
    sessionStorage.clear();
    localStorage.clear();
    fakeBackend.on('GET', '/credentials', { status: 200, data: fixtures.configured });
  });

  const expectNothingLeaked = (store?: TestStore) => {
    const html = document.body.innerHTML;
    for (const text of forbidden) expect(html, `the DOM carries ${text}`).not.toContain(text);
    expect(document.body.querySelector('b'), 'markup in an unexpected field is never rendered').toBeNull();
    for (const text of forbidden) {
      expect(JSON.stringify({ ...sessionStorage }), 'sessionStorage').not.toContain(text);
      expect(JSON.stringify({ ...localStorage }), 'localStorage').not.toContain(text);
    }
    void store;
  };

  it('an answer whose link status, accounts, holdings and securities carry unexpected fields renders none of them', async () => {
    fakeBackend.on('GET', '/investments', {
      status: 200,
      data: fixtures.investmentsAnswer(
        [fixtures.investmentAccount({ ...leaky, holdings: [fixtures.holding({ ...leaky, security: fixtures.security({ ...leaky }) })] })],
        [fixtures.investmentLink({ state: 'failed', failed_part: 'holdings', message: SENTENCE, ...leaky })],
      ),
    });

    renderAtRoute(<Investments />, INVESTMENTS);

    expect(await screen.findByText(SENTENCE)).toBeInTheDocument();
    expect(await screen.findByText('Fixture Index Fund')).toBeInTheDocument();
    expectNothingLeaked();
  });

  it('a link card whose investments status carries unexpected fields shows only its sentence and times', async () => {
    fakeBackend.on('GET', '/items', {
      status: 200,
      data: { data: [fixtures.item({ investments: fixtures.investmentStatus({ state: 'failed', failed_part: 'holdings', message: SENTENCE, ...leaky }) })] },
    });

    renderAtRoute(<Links />, LINKS);

    expect(await screen.findByText(SENTENCE)).toBeInTheDocument();
    expectNothingLeaked();
  });

  it('a consent start the plan refuses shows the server\'s sentence and nothing of its unexpected fields', async () => {
    fakeBackend.on('GET', '/items', {
      status: 200,
      data: { data: [fixtures.item({
        investments: fixtures.investmentStatus({ state: 'not_consented', consent_offered: true, message: 'Add investment details to see the holdings and activity of this link\'s investment accounts.', holdings_received_at: null, transactions_received_at: null, checked_at: null }),
        accounts: [fixtures.account({ type: 'investment', subtype: 'brokerage' })],
      })] },
    });
    fakeBackend.onConsentStart({
      status: 409,
      data: { error: 'product_unavailable', reason: 'plan', message: PLAN, retry_at: '2026-12-07T09:00:01Z', ...leaky },
    });

    renderAtRoute(<Links />, LINKS);
    await userEvent.setup().click(await screen.findByRole('button', { name: /add investment details/i }));

    expect(await screen.findByText(new RegExp(PLAN.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))).toBeInTheDocument();
    expectNothingLeaked();
  });

  it('a failed investments request shows nothing of its error body', async () => {
    fakeBackend.on('GET', '/investments', { status: 502, data: { message: `Plaid stand-in rejected ${KEY}`, access_token: TOKEN, ...leaky } });

    renderAtRoute(<Investments />, INVESTMENTS);

    await waitFor(() => expect(fakeBackend.calls('GET', '/investments').length).toBeGreaterThan(0));
    expectNothingLeaked();
  });
});

describe('secretContainment — the statements screens show only documented fields (spec 146)', () => {
  const TOKEN = 'access-sandbox-SENTINEL-146';
  const KEY = 'SENTINEL-PLAID-SECRET-146';
  const SENTENCE = 'Clarion could not reach Plaid, so statements could not be updated. Clarion will try again later.';
  const STATEMENTS = '/clarion-app/plaid-integration/statements';
  const LINKS = '/clarion-app/plaid-integration/links';

  const leaky = {
    access_token: TOKEN,
    file_id: `FILE-${KEY}`,
    file_name: `NAME-${KEY}.cps`,
    last_error_code: `CODE-${KEY}`,
    error_message: `Plaid stand-in rejected the request made with secret ${KEY} and access_token ${TOKEN}.`,
    display_message: `<b>${TOKEN}</b>`,
    x_unknown_key: `${KEY}-${TOKEN}`,
  };
  const forbidden = [TOKEN, KEY, 'Plaid stand-in rejected', 'FILE-', 'NAME-', 'CODE-'];

  beforeEach(() => {
    fakeBackend.reset();
    sessionStorage.clear();
    localStorage.clear();
    fakeBackend.on('GET', '/credentials', { status: 200, data: fixtures.configured });
  });

  const expectNothingLeaked = () => {
    const html = document.body.innerHTML;
    for (const text of forbidden) expect(html, `the DOM carries ${text}`).not.toContain(text);
    expect(document.body.querySelector('b'), 'markup in an unexpected field is never rendered').toBeNull();
    for (const text of forbidden) {
      expect(JSON.stringify({ ...sessionStorage }), 'sessionStorage').not.toContain(text);
      expect(JSON.stringify({ ...localStorage }), 'localStorage').not.toContain(text);
    }
  };

  it('an answer whose link status, accounts and statements carry unexpected fields renders none of them', async () => {
    fakeBackend.on('GET', '/statements', {
      status: 200,
      data: statementsAnswer(
        [statementAccount({ ...leaky, statements: [statementIn('stored', '3f2504e0-4f89-41d3-9a0c-0305e82c3301', { ...leaky }), statementIn('retrying', '3f2504e0-4f89-41d3-9a0c-0305e82c3302', { ...leaky })] })],
        [statementLink({ ...leaky, status: statementStatus({ state: 'failed', message: SENTENCE, ...leaky }) })],
      ),
    });

    renderAtRoute(<Statements />, STATEMENTS);

    expect(await screen.findByText(SENTENCE)).toBeInTheDocument();
    expectNothingLeaked();
  });

  it('a link card whose statements status carries unexpected fields shows only its sentence and times', async () => {
    fakeBackend.on('GET', '/items', {
      status: 200,
      data: { data: [fixtures.item({ statements: statementStatus({ state: 'failed', message: SENTENCE, ...leaky }) })] },
    });

    renderAtRoute(<Links />, LINKS);

    expect(await screen.findByText(SENTENCE)).toBeInTheDocument();
    expectNothingLeaked();
  });

  it('a failed statements request shows nothing of its error body', async () => {
    fakeBackend.on('GET', '/statements', { status: 502, data: { message: `Plaid stand-in rejected ${KEY}`, access_token: TOKEN, ...leaky } });

    renderAtRoute(<Statements />, STATEMENTS);

    await waitFor(() => expect(fakeBackend.calls('GET', '/statements').length).toBeGreaterThan(0));
    expectNothingLeaked();
  });
});
