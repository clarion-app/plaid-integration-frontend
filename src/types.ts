/** API shapes (contracts/api.md). Money is always a decimal string. */

export type CredentialsType =
  | { configured: false }
  | {
      configured: true;
      environment: 'sandbox' | 'production';
      client_id_last4: string | null;
      has_secret: boolean;
      secret_updated_at: string | null;
      redirect_uri: string | null;
    };

export interface SaveCredentialsPayload {
  environment: string;
  client_id: string;
  /** '' keeps the stored secret. */
  secret: string;
  redirect_uri: string | null;
}

export interface LinkTokenType {
  link_token: string;
  expiration: string | null;
}

export interface CreateLinkTokenPayload {
  item_id?: string | null;
  mode?: UpdateMode;
  /** Required by the server when mode is 'consent'. */
  product?: ConsentProduct;
}

/** Which update-mode flow Link ran for an existing link (contracts/api.md). */
export type UpdateMode = 'repair' | 'accounts' | 'consent';

/** A product the consent step can add to an existing link. */
export type ConsentProduct = 'liabilities' | 'investments' | 'statements';

/** The products the browser knows how to ask for; a stored context naming any other is refused. */
export const CONSENT_PRODUCTS: readonly ConsentProduct[] = ['liabilities', 'investments', 'statements'];

/** POST /items/{id}/repaired: body {mode} (and {product} for mode 'consent'). */
export interface MarkRepairedPayload {
  id: string;
  mode: UpdateMode;
  product?: ConsentProduct;
}

export type ConsentOutcome = 'granted' | 'not_granted' | 'unconfirmed' | 'already_consented' | 'nothing_to_confirm' | 'confirming';

/** The answer of POST /items/{id}/repaired; `consent` is present for mode 'consent' only. */
export interface MarkRepairedResult {
  data: ItemType;
  consent?: { product: ConsentProduct; outcome: ConsentOutcome; message: string | null };
}

export interface CreateItemPayload {
  public_token: string;
  institution: { id: string | null; name: string };
  accounts: Array<{ id: string; mask: string | null; type: string | null; subtype: string | null }>;
}

export type ItemStatus = 'active' | 'syncing_history' | 'failed' | 'needs_attention' | 'removing' | 'disconnected';

/** What the screen says about one link's liability detail (contracts/api.md §LiabilityStatus). */
export interface LiabilityStatus {
  state:
    | 'removed'
    | 'other_node'
    | 'paused'
    | 'not_applicable'
    | 'waiting'
    | 'unavailable'
    | 'not_consented'
    | 'checking'
    | 'failed'
    | 'current';
  reason: 'plan' | 'institution' | null;
  message: string | null;
  received_at: string | null;
  checked_at: string | null;
  next_check_at: string | null;
  consent_offered: boolean;
}

export interface LiabilityApr {
  type: string;
  percentage: string | null;
  balance_subject_to_apr: string | null;
  interest_charge_amount: string | null;
}

/** The stored liability detail of one card, student loan or mortgage; null means "not known". */
export interface Liability {
  kind: 'credit' | 'student' | 'mortgage';
  received_at: string;
  is_overdue: boolean | null;
  last_payment_amount: string | null;
  last_payment_date: string | null;
  last_statement_balance: string | null;
  last_statement_issue_date: string | null;
  minimum_payment_amount: string | null;
  next_payment_due_date: string | null;
  aprs: LiabilityApr[];
  interest_rate_percentage: string | null;
  interest_rate_type: string | null;
  origination_principal_amount: string | null;
  origination_date: string | null;
  outstanding_interest_amount: string | null;
  expected_payoff_date: string | null;
  loan_name: string | null;
  loan_status_type: string | null;
  loan_status_end_date: string | null;
  repayment_plan_type: string | null;
  repayment_plan_description: string | null;
  maturity_date: string | null;
  next_monthly_payment: string | null;
  past_due_amount: string | null;
  current_late_fee: string | null;
  escrow_balance: string | null;
  loan_type_description: string | null;
  loan_term: string | null;
}

export interface AccountType {
  id: string;
  name: string;
  official_name: string | null;
  mask: string | null;
  type: string;
  subtype: string | null;
  currency_code: string | null;
  current_balance: string | null;
  available_balance: string | null;
  balance_updated_at: string | null;
  /** Credit accounts with a limit only; otherwise null. */
  credit_limit: string | null;
  /** Integer percent as the server computed it (uncapped); null without a limit or balance. */
  credit_utilization: number | null;
  closed: boolean;
  disconnected: boolean;
  /** `realtime` iff `balance_realtime_at` is set: the shown balance is a real-time reading (spec 142). */
  balance_source: 'cached' | 'realtime';
  balance_realtime_at: string | null;
  realtime_balance: RealtimeBalanceType;
  /** Card, student loan and mortgage accounts with stored detail only; otherwise null. */
  liability: Liability | null;
}

/** Reasons beyond the stored ones that a link can show needs attention; `consent_expired` is derived from the consent date. */
export type AttentionReason = 'keys_changed' | 'transactions_unavailable' | 'consent_expired';

export type ConsentState = 'ok' | 'expiring_soon' | 'expired' | 'awaiting_check';
export type InstitutionHealth = 'healthy' | 'degraded' | 'down';

export interface ConnectionHealthType {
  consent_expires_at: string | null;
  consent_state: ConsentState | null;
  consent_warning: boolean;
  bank_last_success_at: string | null;
  bank_last_failure_at: string | null;
  bank_latest_failed: boolean | null;
  stale: boolean | null;
  checked_at: string | null;
  problem: string | null;
}

export interface InstitutionType {
  name: string | null;
  website: string | null;
  oauth: boolean | null;
  health: InstitutionHealth | null;
  health_checked_at: string | null;
  problem_reported: boolean;
  /** A logo stored on this node (a UUID), or null; never an address. */
  logo_id: string | null;
}

/** "Fetch from bank" and real-time balance share these shapes (contracts/api.md §Resource additions). */
export type OnDemandState = 'idle' | 'in_progress' | 'ended';
export type OnDemandRefusal =
  | 'not_syncable'
  | 'other_node'
  | 'history_downloading'
  | 'unavailable'
  | 'in_progress'
  | 'too_soon'
  | 'account_unavailable'
  | 'account_not_ready';

export interface BankFetchType {
  offered: boolean;
  reason: OnDemandRefusal | null;
  state: OnDemandState;
  requested_at: string | null;
  in_progress_until: string | null;
  ended_at: string | null;
  outcome: 'found' | 'nothing_new' | 'no_result' | 'stopped' | 'unavailable' | 'failed' | 'link_error' | null;
  message: string | null;
  retry_at: string | null;
}

export interface RealtimeBalanceType {
  offered: boolean;
  reason: OnDemandRefusal | null;
  state: OnDemandState;
  requested_at: string | null;
  in_progress_until: string | null;
  ended_at: string | null;
  outcome: 'ok' | 'expired' | 'stopped' | 'account_missing' | 'unavailable' | 'failed' | 'link_error' | null;
  message: string | null;
  retry_at: string | null;
}

/** The PlaidAccountChanged payload: an Account plus its link's id. */
export type AccountChangedType = AccountType & { item_id: string };

/** The 409 body of an on-demand action. */
export interface OnDemandRefusalBody {
  error: OnDemandRefusal;
  message: string | null;
  retry_at?: string | null;
}

export interface ItemType {
  id: string;
  institution_name: string;
  status: ItemStatus;
  syncing: boolean;
  attention_reason: string | null;
  message: string | null;
  no_transactions_reported: boolean;
  revoke_unconfirmed: boolean;
  last_success_at: string | null;
  last_attempt_at: string | null;
  connection_health: ConnectionHealthType;
  institution: InstitutionType | null;
  bank_fetch: BankFetchType;
  /** The products the link has consented to, sorted. */
  consented_products: string[];
  consented_products_at: string | null;
  liabilities: LiabilityStatus;
  /** Absent on an item from a peer or an older node: every read is `item.investments?.…`. */
  investments?: InvestmentStatus;
  /** Absent on an item from a peer or an older node: every read is `item.statements?.…`. */
  statements?: StatementStatus;
  accounts: AccountType[];
}

/** DELETE /items/{id}?keep_data=…: whether the downloaded transactions are kept. */
export interface RemoveItemPayload {
  id: string;
  keepData: boolean;
}

/** POST /items/{id}/refresh (202). */
export type RefreshResultType = { queued: true } | { queued: false; reason: 'already_syncing' };

/** The broadcast payload: the Item resource without accounts. */
export type ItemStatusType = Omit<ItemType, 'accounts'>;

export type PaymentChannel = 'online' | 'in_store' | 'other';

export interface TransactionLocation {
  address: string | null;
  city: string | null;
  region: string | null;
  postal_code: string | null;
  country: string | null;
  store_number: string | null;
  lat: string | null;
  lon: string | null;
}

export interface PaymentMeta {
  reference_number: string | null;
  ppd_id: string | null;
  payee: string | null;
  payer: string | null;
  by_order_of: string | null;
  payment_method: string | null;
  payment_processor: string | null;
  reason: string | null;
}

export interface Counterparty {
  name: string;
  type: string | null;
  website: string | null;
  entity_id: string | null;
  confidence_level: string | null;
}

export interface TransactionType {
  id: string;
  account_id: string;
  account_name: string | null;
  date: string;
  authorized_date: string | null;
  name: string;
  merchant_name: string | null;
  amount: string;
  direction: 'in' | 'out';
  currency_code: string | null;
  category_primary: string | null;
  category_detailed: string | null;
  payment_channel: PaymentChannel | null;
  merchant_website: string | null;
  merchant_entity_id: string | null;
  category_confidence: string | null;
  /** ISO 8601 UTC, or null when Plaid supplied no time. */
  transaction_datetime: string | null;
  authorized_datetime: string | null;
  check_number: string | null;
  account_owner: string | null;
  original_description: string | null;
  location: TransactionLocation;
  payment_meta: PaymentMeta;
  counterparties: Counterparty[];
  pending: boolean;
  account_disconnected: boolean;
  /** A logo stored on this node (a UUID), or null; never an address. */
  logo_id: string | null;
}

export interface TransactionPageType {
  data: TransactionType[];
  meta: { page: number; per_page: number; total: number };
}

export interface TransactionQueryArgs {
  account_id?: string;
  /** YYYY-MM-DD, inclusive. */
  from?: string;
  /** YYYY-MM-DD, inclusive. */
  to?: string;
  /** Bounds on the absolute amount, as typed (decimal strings, never Numbers). */
  min_amount?: string;
  max_amount?: string;
  q?: string;
  payment_channel?: PaymentChannel;
  page?: number;
  per_page?: number;
}

export type RecurringFrequency = 'weekly' | 'biweekly' | 'semi_monthly' | 'monthly' | 'annually' | 'unknown';

export interface RecurringStreamType {
  id: string;
  item_id: string;
  account_id: string;
  account_name: string | null;
  account_mask: string | null;
  institution_name: string | null;
  direction: 'in' | 'out';
  description: string;
  merchant_name: string | null;
  frequency: RecurringFrequency;
  category_primary: string | null;
  category_detailed: string | null;
  /** A magnitude as a decimal string; null means not known. */
  average_amount: string | null;
  average_currency: string | null;
  average_currency_is_official: boolean;
  /** A magnitude as a decimal string; null means not known. */
  last_amount: string | null;
  last_currency: string | null;
  last_currency_is_official: boolean;
  first_date: string | null;
  last_date: string | null;
  /** Null when the stream has ended. */
  predicted_next_date: string | null;
  state: 'active' | 'ended';
  ended_at: string | null;
  end_reason: 'inactive' | 'vanished' | null;
  plaid_status: 'mature' | 'early_detection' | 'tombstoned' | 'unknown';
  /** A logo stored on this node (a UUID), or null; never an address. */
  logo_id: string | null;
  link_removed: boolean;
}

export type RecurringLinkState =
  | 'current'
  | 'checking'
  | 'waiting'
  | 'not_ready'
  | 'unavailable'
  | 'failed'
  | 'paused'
  | 'removed'
  | 'other_node';

export interface RecurringLinkType {
  item_id: string;
  institution_name: string | null;
  state: RecurringLinkState;
  reason: 'plan' | 'institution' | null;
  message: string | null;
  received_at: string | null;
  next_check_at: string | null;
}

export interface RecurringListType {
  data: RecurringStreamType[];
  links: RecurringLinkType[];
}

export interface RecurringStreamDetailType extends RecurringStreamType {
  transactions: TransactionType[];
  /** Null while the stream's link row has not reached this node (replication delivers them separately). */
  link: RecurringLinkType | null;
}

export interface RecurringQueryArgs {
  item_id?: string;
  account_id?: string;
  include_ended?: 'true' | 'false';
}

export interface RecurringChangedType {
  item_id: string;
}

/** What the screen says about one link's investments (the Item's `investments` block). */
export interface InvestmentStatus {
  state:
    | 'removed'
    | 'other_node'
    | 'paused'
    | 'not_applicable'
    | 'waiting'
    | 'unavailable'
    | 'not_consented'
    | 'checking'
    | 'not_ready'
    | 'failed'
    | 'downloading'
    | 'current';
  reason: 'plan' | 'institution' | null;
  failed_part: 'holdings' | 'transactions' | 'both' | null;
  message: string | null;
  holdings_received_at: string | null;
  transactions_received_at: string | null;
  checked_at: string | null;
  next_check_at: string | null;
  consent_offered: boolean;
}

export interface SecurityType {
  id: string;
  name: string | null;
  ticker_symbol: string | null;
  type: string | null;
  currency_code: string | null;
  currency_is_official: boolean;
}

/** One holding; every number is a decimal string and null means "not known". */
export interface HoldingType {
  security: SecurityType | null;
  quantity: string | null;
  price: string | null;
  price_as_of: string | null;
  value: string | null;
  cost_basis: string | null;
  currency_code: string | null;
  currency_is_official: boolean;
}

export interface InvestmentAccountType {
  id: string;
  item_id: string;
  name: string | null;
  mask: string | null;
  type: string | null;
  subtype: string | null;
  current_balance: string | null;
  available_balance: string | null;
  currency_code: string | null;
  currency_is_official: boolean;
  holdings_received_at: string | null;
  transactions_received_at: string | null;
  holdings_truncated: boolean;
  holdings: HoldingType[];
  link_removed: boolean;
}

export interface InvestmentLinkType extends InvestmentStatus {
  item_id: string;
  institution_name: string | null;
}

export interface InvestmentsAnswer {
  data: InvestmentAccountType[];
  links: InvestmentLinkType[];
}

export interface InvestmentQueryArgs {
  item_id?: string;
  account_id?: string;
}

export interface InvestmentTransactionQueryArgs {
  account_id: string;
  from?: string;
  to?: string;
  page?: number;
  per_page?: number;
}

export interface InvestmentTransactionType {
  id: string;
  account_id: string;
  item_id: string;
  date: string;
  type: string | null;
  subtype: string | null;
  security: SecurityType | null;
  description: string | null;
  quantity: string | null;
  price: string | null;
  amount: string | null;
  fees: string | null;
  currency_code: string | null;
  currency_is_official: boolean;
}

export interface InvestmentTransactionsAnswer {
  data: InvestmentTransactionType[];
  meta: { page: number; per_page: number; total: number };
}

export type StatementStatusState =
  | 'not_applicable'
  | 'removed'
  | 'other_node'
  | 'paused'
  | 'waiting'
  | 'unavailable'
  | 'not_consented'
  | 'checking'
  | 'not_ready'
  | 'failed'
  | 'storage_full'
  | 'current';

/** What the screen says about one link's statements (the Item's `statements` block). */
export interface StatementStatus {
  state: StatementStatusState;
  reason: 'plan' | 'institution' | 'consent' | null;
  message: string | null;
  checked_at: string | null;
  last_stored_at: string | null;
  next_check_at: string | null;
  downloading: boolean;
  consent_offered: boolean;
}

export interface StatementDocument {
  state: 'stored' | 'waiting' | 'retrying' | 'refused' | 'elsewhere' | 'removed';
  message: string | null;
  bytes: number | null;
  stored_at: string | null;
  openable: boolean;
}

export interface Statement {
  id: string;
  period: { year: number; month: number } | null;
  /** A date, "YYYY-MM-DD". */
  posted_on: string | null;
  document: StatementDocument;
}

/** Every field but the id and the statements can be null for an account a peer has not replicated yet. */
export interface StatementAccount {
  account_id: string;
  item_id: string | null;
  name: string | null;
  mask: string | null;
  type: string | null;
  subtype: string | null;
  statements: Statement[];
}

export interface StatementLink {
  item_id: string;
  institution_name: string | null;
  status: StatementStatus;
}

export interface StatementsAnswer {
  links: StatementLink[];
  accounts: StatementAccount[];
}

export interface StatementQueryArgs {
  item_id?: string;
  account_id?: string;
}
