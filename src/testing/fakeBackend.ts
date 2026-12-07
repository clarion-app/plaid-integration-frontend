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
    this.routes.set('GET /investments', { status: 200, data: { data: [], links: [] } });
    this.routes.set('GET /statements', { status: 200, data: { links: [], accounts: [] } });
    this.routes.set('GET /investments/transactions', {
      status: 200,
      data: { data: [], meta: { page: 1, per_page: 50, total: 0 } },
    });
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

  /** Script POST /link-token for the consent step: a token, or the 409/502 body the test chooses. */
  onConsentStart(reply: FakeReply | ((request: FakeRequest) => FakeReply)): this {
    return this.on('POST', '/link-token', reply);
  }

  /**
   * Script POST /items/{id}/repaired for the consent step: 200 {data, consent}
   * with the outcome and message the test chooses (spec 144 contracts/api.md).
   */
  onConsentCompletion(
    itemId: string,
    outcome: string,
    message: string | null,
    item: Record<string, unknown> = {},
    product: string = 'liabilities',
  ): this {
    return this.on('POST', `/items/${itemId}/repaired`, {
      status: 200,
      data: { data: { ...fixtures.item({ id: itemId }), ...item }, consent: { product, outcome, message } },
    });
  }

  /**
   * Script POST /link-token to refuse with one of the backend's three country
   * sentences (409), copied verbatim from the backend's ErrorCatalog constants.
   */
  onLinkTokenRefusal(kind: keyof typeof linkTokenSentences): this {
    return this.on('POST', '/link-token', {
      status: 409,
      data: { error: kind, message: linkTokenSentences[kind] },
    });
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

/** The 409 sentences of POST /link-token for a country that cannot be used (backend ErrorCatalog, verbatim). */
export const linkTokenSentences = {
  countries_unsupported:
    "This installation's Plaid country setting includes a country Plaid does not support. The administrator needs to correct it before new institutions can be linked.",
  country_not_enabled:
    'Your Plaid account is not enabled for one of the countries this installation offers. Enable the country in the Plaid dashboard, or ask the administrator to remove it from the country setting.',
  country_or_product_unavailable:
    "One of this installation's countries or products could not be used with your Plaid account. Check what is enabled in the Plaid dashboard, or ask the administrator to review the country setting.",
} as const;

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
    liability: null,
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
    consented_products: ['transactions'],
    consented_products_at: null,
    liabilities: fixtures.liabilityStatus({
      state: 'not_applicable', received_at: null, checked_at: null,
    }),
    investments: fixtures.investmentStatus({
      state: 'not_applicable', holdings_received_at: null, transactions_received_at: null, checked_at: null,
    }),
    statements: {
      state: 'not_applicable', reason: null, message: null, checked_at: null, last_stored_at: null,
      next_check_at: null, downloading: false, consent_offered: false,
    },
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
  /** A RecurringStream: an active monthly money-out stream in USD unless overridden. */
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
  /** A link with a card that is offered the consent step. */
  consentOfferingItem: (overrides: Record<string, unknown> = {}) =>
    fixtures.item({
      liabilities: fixtures.liabilityStatus({
        state: 'not_consented',
        message: "Add liability details to see what you owe and when on this link's cards and loans.",
        received_at: null,
        checked_at: null,
        consent_offered: true,
      }),
      accounts: [fixtures.account({ type: 'credit', subtype: 'credit card' })],
      ...overrides,
    }),
  /** An Item's `investments` status: current, holdings last received 2026-12-06 09:00 UTC, unless overridden. */
  investmentStatus: (overrides: Record<string, unknown> = {}) => ({
    state: 'current',
    reason: null,
    failed_part: null,
    message: null,
    holdings_received_at: '2026-12-06T09:00:00Z',
    transactions_received_at: '2026-12-06T09:00:00Z',
    checked_at: '2026-12-06T09:00:00Z',
    next_check_at: null,
    consent_offered: false,
    ...overrides,
  }),
  /** A Security of the owner's: a fund unless overridden. */
  security: (overrides: Record<string, unknown> = {}) => ({
    id: 'sec-uuid-1',
    name: 'Fixture Index Fund',
    ticker_symbol: 'FIXF',
    type: 'mutual fund',
    currency_code: 'USD',
    currency_is_official: true,
    ...overrides,
  }),
  /** A Holding: 10 units of the fixture fund in USD unless overridden. */
  holding: (overrides: Record<string, unknown> = {}) => ({
    security: fixtures.security(),
    quantity: '10.0000000000',
    price: '100.0000000000',
    price_as_of: '2026-12-05',
    value: '1000.000000',
    cost_basis: '800.000000',
    currency_code: 'USD',
    currency_is_official: true,
    ...overrides,
  }),
  /** An InvestmentAccount: a brokerage with one holding, holdings received 2026-12-06 09:00 UTC, unless overridden. */
  investmentAccount: (overrides: Record<string, unknown> = {}) => ({
    id: 'inv-acc-uuid-1',
    item_id: 'item-uuid-1',
    name: 'Fixture Brokerage',
    mask: '8801',
    type: 'investment',
    subtype: 'brokerage',
    current_balance: '25000.5000',
    available_balance: null,
    currency_code: 'USD',
    currency_is_official: true,
    holdings_received_at: '2026-12-06T09:00:00Z',
    transactions_received_at: '2026-12-06T09:00:00Z',
    holdings_truncated: false,
    holdings: [fixtures.holding()],
    link_removed: false,
    ...overrides,
  }),
  /** An InvestmentLink: the Item's investments block plus item_id and institution_name. */
  investmentLink: (overrides: Record<string, unknown> = {}) => ({
    item_id: 'item-uuid-1',
    institution_name: 'First Platypus Bank',
    ...fixtures.investmentStatus(),
    ...overrides,
  }),
  /** An InvestmentTransaction: a purchase of the fixture fund on 2026-12-05 unless overridden. */
  investmentTransaction: (overrides: Record<string, unknown> = {}) => ({
    id: 'inv-tx-uuid-1',
    account_id: 'inv-acc-uuid-1',
    item_id: 'item-uuid-1',
    date: '2026-12-05',
    type: 'buy',
    subtype: 'buy',
    security: fixtures.security(),
    description: 'BUY Fixture Index Fund',
    quantity: '2.5000000000',
    price: '101.0000000000',
    amount: '252.500000',
    fees: '0.500000',
    currency_code: 'USD',
    currency_is_official: true,
    ...overrides,
  }),
  /** `count` transactions of one account, newest first, one a day counting back from 2026-12-05; ids inv-tx-1 .. inv-tx-{count}. */
  investmentTransactions: (count: number, overrides: Record<string, unknown> = {}) =>
    Array.from({ length: count }, (_, i) => {
      const day = new Date(Date.UTC(2026, 11, 5 - i));
      return fixtures.investmentTransaction({
        id: `inv-tx-${i + 1}`,
        date: day.toISOString().slice(0, 10),
        description: `Order ${i + 1}`,
        ...overrides,
      });
    }),
  /** The reply of GET /investments/transactions over `all` (newest first): honours from, to, page and per_page (default 50). */
  investmentTransactionsReply: (all: Array<{ date: string }>, request: { params: Record<string, string> }): FakeReply => {
    const { from, to } = request.params;
    const matching = all.filter((row) => (!from || row.date >= from) && (!to || row.date <= to));
    const page = Math.max(1, Number(request.params.page ?? 1));
    const perPage = Number(request.params.per_page ?? 50);
    return {
      status: 200,
      data: { data: matching.slice((page - 1) * perPage, page * perPage), meta: { page, per_page: perPage, total: matching.length } },
    };
  },
  /** The body of GET /investments. */
  investmentsAnswer: (data: unknown[], links: unknown[] = [fixtures.investmentLink()]) => ({ data, links }),
  /**
   * A brokerage with the awkward holdings: the same security in two lots, a
   * cash holding with no cost basis and no price date, a holding with no
   * security, a cryptocurrency in an unofficial currency, and one in euros.
   */
  awkwardBrokerage: (overrides: Record<string, unknown> = {}) =>
    fixtures.investmentAccount({
      holdings: [
        fixtures.holding({ quantity: '10.0000000000', price: '100.0000000000', value: '1000.000000', cost_basis: '800.000000' }),
        fixtures.holding({ quantity: '2.5000000000', price: '101.0000000000', value: '252.500000', cost_basis: '200.000000' }),
        fixtures.holding({
          security: fixtures.security({ id: 'sec-cash', name: 'US Dollar', ticker_symbol: 'CUR:USD', type: 'cash' }),
          quantity: '300.0000000000', price: '1.0000000000', price_as_of: null, value: '300.000000', cost_basis: null,
        }),
        fixtures.holding({ security: null, quantity: '7.0000000000', price: null, price_as_of: null, value: '70.000000', cost_basis: null }),
        fixtures.holding({
          security: fixtures.security({ id: 'sec-btc', name: 'Bitcoin', ticker_symbol: 'BTC', type: 'cryptocurrency', currency_code: 'BTC', currency_is_official: false }),
          quantity: '0.0004120000', price: '90000.0000000000', value: '37.080000', cost_basis: null,
          currency_code: 'BTC', currency_is_official: false,
        }),
        fixtures.holding({
          security: fixtures.security({ id: 'sec-eur', name: 'Euro Bond', ticker_symbol: 'EUBD', type: 'fixed income', currency_code: 'EUR' }),
          quantity: '4.0000000000', price: '50.0000000000', value: '200.000000', cost_basis: '190.000000', currency_code: 'EUR',
        }),
      ],
      ...overrides,
    }),
  /** An Item's `liabilities` status: current, with detail last received 2026-12-06 09:00 UTC, unless overridden. */
  liabilityStatus: (overrides: Record<string, unknown> = {}) => ({
    state: 'current',
    reason: null,
    message: null,
    received_at: '2026-12-06T09:00:00Z',
    checked_at: '2026-12-06T09:00:00Z',
    next_check_at: null,
    consent_offered: false,
    ...overrides,
  }),
  /** One entry of a card's `aprs`. */
  liabilityApr: (overrides: Record<string, unknown> = {}) => ({
    type: 'purchase_apr',
    percentage: '15.240000',
    balance_subject_to_apr: null,
    interest_charge_amount: null,
    ...overrides,
  }),
  /** The Account's `liability` of a credit card: three APRs (a purchase APR and two `special`), every loan key null. */
  creditLiability: (overrides: Record<string, unknown> = {}) => ({
    kind: 'credit',
    received_at: '2026-12-06T09:00:00Z',
    is_overdue: false,
    last_payment_amount: '120.0000',
    last_payment_date: '2026-11-20',
    last_statement_balance: '1542.3300',
    last_statement_issue_date: '2026-11-28',
    minimum_payment_amount: '35.0000',
    next_payment_due_date: '2026-12-23',
    aprs: [
      fixtures.liabilityApr({ percentage: '15.240000', balance_subject_to_apr: '1200.0000', interest_charge_amount: '15.2100' }),
      fixtures.liabilityApr({ type: 'special', percentage: '0.000000', balance_subject_to_apr: '300.5000', interest_charge_amount: '0.0000' }),
      fixtures.liabilityApr({ type: 'special', percentage: '9.990000', balance_subject_to_apr: '80.0000', interest_charge_amount: '0.6600' }),
    ],
    interest_rate_percentage: null,
    interest_rate_type: null,
    origination_principal_amount: null,
    origination_date: null,
    outstanding_interest_amount: null,
    expected_payoff_date: null,
    loan_name: null,
    loan_status_type: null,
    loan_status_end_date: null,
    repayment_plan_type: null,
    repayment_plan_description: null,
    maturity_date: null,
    next_monthly_payment: null,
    past_due_amount: null,
    current_late_fee: null,
    escrow_balance: null,
    loan_type_description: null,
    loan_term: null,
    ...overrides,
  }),
  /** The Account's `liability` of a student loan. */
  studentLiability: (overrides: Record<string, unknown> = {}) => ({
    ...fixtures.creditLiability({
      kind: 'student',
      aprs: [],
      last_payment_amount: '250.0000',
      last_payment_date: '2026-11-15',
      last_statement_balance: '18250.4000',
      last_statement_issue_date: '2026-11-01',
      minimum_payment_amount: '250.0000',
      next_payment_due_date: '2026-12-15',
      interest_rate_percentage: '5.250000',
      origination_principal_amount: '20000.0000',
      origination_date: '2024-09-01',
      outstanding_interest_amount: '310.7500',
      expected_payoff_date: '2034-06-30',
      loan_name: 'Fixture Direct Loan',
      loan_status_type: 'repayment',
      loan_status_end_date: '2034-06-30',
      repayment_plan_type: 'standard',
      repayment_plan_description: 'Standard repayment',
    }),
    ...overrides,
  }),
  /** The Account's `liability` of a mortgage. */
  mortgageLiability: (overrides: Record<string, unknown> = {}) => ({
    ...fixtures.creditLiability({
      kind: 'mortgage',
      aprs: [],
      is_overdue: null,
      last_payment_amount: '1850.0000',
      last_payment_date: '2026-12-01',
      last_statement_balance: null,
      last_statement_issue_date: null,
      minimum_payment_amount: null,
      next_payment_due_date: '2027-01-01',
      interest_rate_percentage: '3.875000',
      interest_rate_type: 'fixed',
      origination_principal_amount: '350000.0000',
      origination_date: '2021-01-01',
      maturity_date: '2051-01-01',
      next_monthly_payment: '1850.0000',
      past_due_amount: '0.0000',
      current_late_fee: '0.0000',
      escrow_balance: '2450.1000',
      loan_type_description: 'conventional',
      loan_term: '30 year',
    }),
    ...overrides,
  }),
  page: (data: unknown[], overrides: Record<string, unknown> = {}) => ({
    data,
    meta: { page: 1, per_page: 50, total: data.length, ...overrides },
  }),
};
