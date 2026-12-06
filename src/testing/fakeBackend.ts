/**
 * Test support (excluded from the build by tsconfig): a scripted stand-in for
 * the package's HTTP backend, installed by mocking `@clarion-app/frontend-base`
 * with `frontendBaseMock()`.
 *
 * The package's real RTK Query slice and real components run unchanged; only
 * the transport under `createBaseQuery` is replaced. Each test scripts
 * replies by "METHOD /path" and reads back the requests the slice made.
 *
 *   vi.mock('@clarion-app/frontend-base', async () =>
 *     (await import('./testing/fakeBackend')).frontendBaseMock());
 *
 * This module must not import the slice (it is loaded by the mock factory
 * the slice itself depends on).
 */

export interface FakeRequest {
  method: string;
  /** Path relative to the package's route prefix, e.g. "/items". */
  path: string;
  /** Query parameters, from the URL's query string and from `params`. */
  params: Record<string, string>;
  body: unknown;
}

export interface FakeReply {
  status: number;
  data?: unknown;
}

type Handler = FakeReply | ((request: FakeRequest) => FakeReply);

export interface UserChannelHandler {
  event: string;
  handler: (payload: unknown, dispatch: (action: unknown) => unknown) => void;
}

class FakeBackend {
  requests: FakeRequest[] = [];
  private routes = new Map<string, Handler>();

  constructor() {
    this.applyDefaults();
  }

  reset(): void {
    this.requests = [];
    this.routes.clear();
    this.applyDefaults();
  }

  /** What an unscripted screen gets: nothing recurring yet (spec 143 contracts/frontend.md §Fake backend). */
  private applyDefaults(): void {
    this.routes.set('GET /recurring', { status: 200, data: { data: [], links: [] } });
  }

  /** Script the reply to METHOD path (replaces any earlier one). */
  on(method: string, path: string, handler: Handler): this {
    this.routes.set(`${method.toUpperCase()} ${path}`, handler);
    return this;
  }

  /**
   * Script POST /items/{id}/bank-fetch: a 202 with the Item, or the 409 body
   * the test chooses (spec 142 FC §API slice).
   */
  onBankFetch(itemId: string, reply: FakeReply | ((request: FakeRequest) => FakeReply)): this {
    return this.on('POST', `/items/${itemId}/bank-fetch`, reply);
  }

  /**
   * Script POST /accounts/{id}/realtime-balance: a 202 with the Account, or
   * the 409 body the test chooses (spec 142 FC §API slice).
   */
  onRealtimeBalance(accountId: string, reply: FakeReply | ((request: FakeRequest) => FakeReply)): this {
    return this.on('POST', `/accounts/${accountId}/realtime-balance`, reply);
  }

  calls(method: string, path: string): FakeRequest[] {
    return this.requests.filter((r) => r.method === method.toUpperCase() && r.path === path);
  }

  handle(args: unknown): { data: unknown } | { error: { status: number; data: unknown } } {
    const a = (typeof args === 'string' ? { url: args } : (args ?? {})) as {
      url?: string;
      method?: string;
      body?: unknown;
      params?: Record<string, unknown>;
    };
    const [rawPath, query] = String(a.url ?? '').split('?');
    const path = rawPath.startsWith('/') ? rawPath : `/${rawPath}`;
    const params: Record<string, string> = {};
    new URLSearchParams(query ?? '').forEach((value, key) => {
      params[key] = value;
    });
    for (const [key, value] of Object.entries(a.params ?? {})) {
      if (value !== undefined && value !== null && value !== '') params[key] = String(value);
    }
    const request: FakeRequest = {
      method: (a.method ?? 'GET').toUpperCase(),
      path,
      params,
      body: a.body,
    };
    this.requests.push(request);

    const handler = this.routes.get(`${request.method} ${request.path}`);
    if (!handler) {
      return { error: { status: 404, data: { message: `unscripted ${request.method} ${request.path}` } } };
    }
    const reply = typeof handler === 'function' ? handler(request) : handler;
    if (reply.status >= 400) {
      return { error: { status: reply.status, data: reply.data ?? null } };
    }
    return { data: reply.data ?? null };
  }
}

export const fakeBackend = new FakeBackend();

/** Handlers the code under test registered with registerUserChannelHandler. */
export const registeredChannelHandlers: UserChannelHandler[] = [];

/** The `@clarion-app/frontend-base` module as the tests see it. */
export function frontendBaseMock() {
  return {
    createBackendConfig: () => ({
      backend: { url: 'http://localhost:8000', token: 'test-token', user: { id: 'user-1', name: 'Test User', email: 'test@test.com' } },
      updateFrontend: () => {},
    }),
    createBaseQuery: () => async (args: unknown) => fakeBackend.handle(args),
    registerUserChannelHandler: (handler: UserChannelHandler) => {
      registeredChannelHandlers.push(handler);
    },
    useUserChannel: () => {},
  };
}

/** The `./config` module as the tests see it. */
export function configMock() {
  return {
    backend: { url: 'http://localhost:8000', token: 'test-token', user: { id: 'user-1', name: 'Test User', email: 'test@test.com' } },
    updateFrontend: () => {},
  };
}

/** A valid logo id (a version 4 UUID) for fixture number `n`, which is 1 to 99. */
export function logoId(n: number): string {
  return `8c0f4a2e-1b3d-4c5e-9a7f-${String(n).padStart(12, '0')}`;
}

/** API fixtures in the shapes contracts/api.md fixes. */
export const fixtures = {
  unconfigured: { configured: false },
  configured: {
    configured: true,
    environment: 'production',
    client_id_last4: 'a1b2',
    has_secret: true,
    secret_updated_at: '2026-12-04T10:00:00Z',
    redirect_uri: null,
  },
  account: (overrides: Record<string, unknown> = {}) => ({
    id: 'acc-uuid-1',
    name: 'Checking',
    official_name: null,
    mask: '0000',
    type: 'depository',
    subtype: 'checking',
    currency_code: 'USD',
    current_balance: '1234.5600',
    available_balance: '1200.0000',
    balance_updated_at: '2026-12-04T10:00:00Z',
    credit_limit: null,
    credit_utilization: null,
    closed: false,
    disconnected: false,
    balance_source: 'cached',
    balance_realtime_at: null,
    realtime_balance: fixtures.realtimeBalance(),
    ...overrides,
  }),
  /** The Account's realtime_balance object (contracts/api.md §Resource additions): idle and offered unless overridden. */
  realtimeBalance: (overrides: Record<string, unknown> = {}) => ({
    offered: true,
    reason: null,
    state: 'idle',
    requested_at: null,
    in_progress_until: null,
    ended_at: null,
    outcome: null,
    message: null,
    retry_at: null,
    ...overrides,
  }),
  /** The Item's bank_fetch object (contracts/api.md §Resource additions): idle and offered unless overridden. */
  bankFetch: (overrides: Record<string, unknown> = {}) => ({
    offered: true,
    reason: null,
    state: 'idle',
    requested_at: null,
    in_progress_until: null,
    ended_at: null,
    outcome: null,
    message: null,
    retry_at: null,
    ...overrides,
  }),
  item: (overrides: Record<string, unknown> = {}) => ({
    id: 'item-uuid-1',
    institution_name: 'First Platypus Bank',
    status: 'active',
    syncing: false,
    attention_reason: null,
    message: null,
    no_transactions_reported: false,
    revoke_unconfirmed: false,
    last_success_at: '2026-12-04T10:00:00Z',
    last_attempt_at: '2026-12-04T10:00:00Z',
    connection_health: {
      consent_expires_at: null,
      consent_state: null,
      consent_warning: false,
      bank_last_success_at: null,
      bank_last_failure_at: null,
      bank_latest_failed: null,
      stale: null,
      checked_at: null,
      problem: null,
    },
    institution: null,
    bank_fetch: fixtures.bankFetch(),
    accounts: [fixtures.account()],
    ...overrides,
  }),
  institution: (overrides: Record<string, unknown> = {}) => ({
    name: 'Platypus Bank Inc',
    website: 'https://www.platypus.example',
    oauth: false,
    health: 'healthy',
    health_checked_at: '2026-12-05T09:00:00Z',
    problem_reported: false,
    logo_id: null,
    ...overrides,
  }),
  transaction: (overrides: Record<string, unknown> = {}) => ({
    id: 'tx-uuid-1',
    account_id: 'acc-uuid-1',
    account_name: 'Checking',
    date: '2026-12-01',
    authorized_date: null,
    name: 'Fixture Coffee Shop',
    merchant_name: 'Fixture Roasters',
    amount: '42.1500',
    direction: 'out',
    currency_code: 'USD',
    category_primary: 'FOOD_AND_DRINK',
    category_detailed: 'FOOD_AND_DRINK_COFFEE',
    payment_channel: null,
    merchant_website: null,
    merchant_entity_id: null,
    category_confidence: null,
    transaction_datetime: null,
    authorized_datetime: null,
    check_number: null,
    account_owner: null,
    original_description: null,
    location: {
      address: null, city: null, region: null, postal_code: null,
      country: null, store_number: null, lat: null, lon: null,
    },
    payment_meta: {
      reference_number: null, ppd_id: null, payee: null, payer: null,
      by_order_of: null, payment_method: null, payment_processor: null, reason: null,
    },
    counterparties: [],
    pending: false,
    account_disconnected: false,
    logo_id: null,
    ...overrides,
  }),
  /** A RecurringStream (contracts/api.md): an active monthly money-out stream in USD unless overridden. */
  recurringStream: (overrides: Record<string, unknown> = {}) => ({
    id: 'stream-uuid-1',
    item_id: 'item-uuid-1',
    account_id: 'acc-uuid-1',
    account_name: 'Checking',
    account_mask: '1234',
    institution_name: 'First Platypus Bank',
    direction: 'out',
    description: 'Fixture Streaming',
    merchant_name: 'Fixture Streams Inc',
    frequency: 'monthly',
    category_primary: 'ENTERTAINMENT',
    category_detailed: 'ENTERTAINMENT_TV_AND_MOVIES',
    average_amount: '15.4900',
    average_currency: 'USD',
    average_currency_is_official: true,
    last_amount: '15.9900',
    last_currency: 'USD',
    last_currency_is_official: true,
    first_date: '2026-01-05',
    last_date: '2026-11-05',
    predicted_next_date: '2026-12-05',
    state: 'active',
    ended_at: null,
    end_reason: null,
    plaid_status: 'mature',
    logo_id: null,
    link_removed: false,
    ...overrides,
  }),
  /** A RecurringLink: current, with the time streams were last received, unless overridden. */
  recurringLink: (overrides: Record<string, unknown> = {}) => ({
    item_id: 'item-uuid-1',
    institution_name: 'First Platypus Bank',
    state: 'current',
    reason: null,
    message: null,
    received_at: '2026-12-05T09:00:00Z',
    next_check_at: null,
    ...overrides,
  }),
  /** The body of GET /recurring. */
  recurringList: (data: unknown[], links: unknown[] = [fixtures.recurringLink()]) => ({ data, links }),
  /** The body of GET /recurring/{id}: the stream plus its transactions (newest first, as the server sends them) and its link. */
  recurringDetail: (
    stream: Record<string, unknown> = {},
    transactions: unknown[] = [],
    link: Record<string, unknown> = {},
  ) => ({
    data: { ...fixtures.recurringStream(stream), transactions, link: fixtures.recurringLink(link) },
  }),
  page: (data: unknown[], overrides: Record<string, unknown> = {}) => ({
    data,
    meta: { page: 1, per_page: 50, total: data.length, ...overrides },
  }),
};
