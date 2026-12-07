import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { useDispatch } from 'react-redux';
import { Link } from 'react-router-dom';
import type { PlaidLinkOnExit, PlaidLinkOnSuccess } from 'react-plaid-link';
import {
  plaidIntegrationApi,
  useCreateItemMutation,
  useFetchFromBankMutation,
  useGetCredentialsQuery,
  useGetItemsQuery,
  useMarkRepairedMutation,
  useReadRealtimeBalanceMutation,
  useRefreshItemMutation,
} from './plaidIntegrationApi';
import { ConsentControl } from './components/ConsentControl';
import { LinkButton } from './components/LinkButton';
import { InvestmentSentence } from './components/InvestmentSentence';
import { LiabilityDetail } from './components/LiabilityDetail';
import { Logo } from './components/Logo';
import { Money } from './components/Money';
import { RemoveLinkDialog } from './components/RemoveLinkDialog';
import { StatementSentence } from './components/StatementSentence';
import { formatTimestamp, safeWebsiteHref } from './components/formatting';
import type { AccountType, BankFetchType, ItemStatus, ItemType, OnDemandRefusalBody, OnDemandState, RealtimeBalanceType, UpdateMode } from './types';

const SETTINGS_PATH = '/clarion-app/plaid-integration/settings';

/** A link removed with its data kept, and its accounts (FR-026). */
const DISCONNECTED_LABEL = 'Disconnected — no longer updated';

const STATUS_TAGS: Record<ItemStatus, string> = {
  active: 'is-success',
  syncing_history: 'is-info',
  failed: 'is-danger',
  needs_attention: 'is-warning',
  removing: 'is-light',
  disconnected: 'is-light',
};

const STATUS_LABELS: Record<ItemStatus, string> = {
  active: 'Active',
  syncing_history: 'Downloading history',
  failed: 'Failed',
  needs_attention: 'Needs attention',
  removing: 'Removing…',
  disconnected: DISCONNECTED_LABEL,
};

/** R5: shown for a removed link whose revoke Plaid never confirmed (FR-025). */
const REVOKE_UNCONFIRMED_NOTICE =
  "Clarion could not confirm with Plaid that access was revoked. Remove this link from your Plaid dashboard to stop Plaid's access and billing.";

function AccountRow({ account, status }: { account: AccountType; status: ItemStatus }) {
  return (
    <li className="is-flex is-flex-wrap-wrap is-align-items-baseline is-column-gap-4 py-2" style={{ borderTop: '1px solid var(--bulma-border-weak)' }}>
      <span className="has-text-weight-semibold">{account.name}</span>
      {account.mask && <span className="has-text-grey">••{account.mask}</span>}
      <span className="has-text-grey is-size-7">{account.subtype ?? account.type}</span>
      <span className="is-size-7">
        Current: <Money value={account.current_balance} currency={account.currency_code} />
      </span>
      <span className="is-size-7">
        Available: <Money value={account.available_balance} currency={account.currency_code} />
      </span>
      {account.credit_limit !== null && (
        <span className="is-size-7">
          Limit: <Money value={account.credit_limit} currency={account.currency_code} />
        </span>
      )}
      {account.credit_limit !== null && account.credit_utilization !== null && (
        <span className="is-size-7">Utilisation: {account.credit_utilization}%</span>
      )}
      {account.liability != null && <LiabilityDetail account={account} />}
      <BalanceSourceLabel account={account} />
      {account.closed && <span className="tag is-light">Closed or no longer shared</span>}
      {account.disconnected && <span className="tag is-light">{DISCONNECTED_LABEL}</span>}
      <RealtimeBalanceControl account={account} status={status} />
    </li>
  );
}

/** States a download cannot be requested in (contracts/api.md §POST /items/{id}/refresh). */
const UNREFRESHABLE: ItemStatus[] = ['needs_attention', 'removing', 'disconnected'];

function RefreshControl({ item }: { item: ItemType }) {
  const [refreshItem, { isLoading }] = useRefreshItemMutation();
  const [notice, setNotice] = useState<string | null>(null);

  if (UNREFRESHABLE.includes(item.status)) {
    return null;
  }

  const onRefresh = async () => {
    setNotice(null);
    try {
      const result = await refreshItem(item.id).unwrap();
      if (!result.queued) {
        setNotice('Already downloading.');
      }
    } catch {
      setNotice('The download could not be started. Please try again.');
    }
  };

  return (
    <div className="is-flex is-align-items-center is-gap-2">
      {item.syncing ? (
        <span role="status" className="tag is-info is-light is-medium">Downloading…</span>
      ) : (
        <button type="button" className={`button is-small is-link is-light${isLoading ? ' is-loading' : ''}`} onClick={onRefresh} disabled={isLoading}>
          Refresh now
        </button>
      )}
      {notice && <span className="is-size-7 has-text-grey">{notice}</span>}
    </div>
  );
}

/** Plaid's refusal sentences are shown for these reasons; not_syncable repeats the link's own status message. */
const SHOWN_REFUSALS: Array<BankFetchType['reason']> = ['other_node', 'history_downloading', 'unavailable', 'too_soon'];

const MAX_TIMER_MS = 2_147_483_647;

const FETCH_ENDED_OUTCOMES: Record<string, string> = {
  found: 'new transactions found',
  nothing_new: 'the bank had nothing new',
  no_result: 'no confirmed result',
  // The link stopped being downloadable mid-fetch; the server keeps no sentence for it.
  stopped: 'stopped before a result',
};

/**
 * A bounded "in progress" display (contracts/frontend.md §Timer): one refetch
 * of the links one second after the server's in_progress_until, so a lost
 * worker never leaves "in progress" showing. Cleared on unmount and whenever
 * the state or the bound changes.
 */
function useInProgressRefetch(state: OnDemandState, until: string | null) {
  const dispatch = useDispatch();

  useEffect(() => {
    if (state !== 'in_progress' || !until) return undefined;
    const at = Date.parse(until);
    if (Number.isNaN(at)) return undefined;

    // A timer longer than 2^31 - 1 ms would fire at once.
    const delay = Math.min(MAX_TIMER_MS, Math.max(0, at + 1000 - Date.now()));
    const timer = setTimeout(() => {
      dispatch(plaidIntegrationApi.util.invalidateTags(['Items']));
    }, delay);

    return () => clearTimeout(timer);
  }, [dispatch, state, until]);
}

function askAgain(retryAt: string | null | undefined): string | null {
  return retryAt ? `You can ask again at ${formatTimestamp(retryAt)}.` : null;
}

/**
 * "Fetch from bank": one billed Plaid call per request, then Clarion
 * downloads the result by itself. Everything shown comes from the server's
 * bank_fetch object; a 409 shows only its message and time.
 */
function BankFetchControl({ item }: { item: ItemType }) {
  const [fetchFromBank, { isLoading }] = useFetchFromBankMutation();
  const [refusal, setRefusal] = useState<OnDemandRefusalBody | null>(null);
  const [failed, setFailed] = useState(false);
  const fetchState = item.bank_fetch;
  useInProgressRefetch(fetchState?.state ?? 'idle', fetchState?.in_progress_until ?? null);

  if (!fetchState || item.status === 'removing' || item.status === 'disconnected') {
    return null;
  }

  const onFetch = async () => {
    setRefusal(null);
    setFailed(false);
    try {
      await fetchFromBank(item.id).unwrap();
    } catch (error) {
      const data = (error as { data?: Partial<OnDemandRefusalBody> } | undefined)?.data;
      if (data && typeof data.error === 'string') {
        setRefusal({ error: data.error, message: data.message ?? null, retry_at: data.retry_at ?? null });
      } else {
        setFailed(true);
      }
    }
  };

  const inProgress = fetchState.state === 'in_progress';
  const ended = fetchState.state === 'ended' && fetchState.outcome !== null;
  const endedText = ended
    ? (FETCH_ENDED_OUTCOMES[fetchState.outcome as string] ?? fetchState.message ?? '')
    : '';
  // A failed end keeps its own sentence even while "too soon" also applies.
  const refusalShown = !fetchState.offered && !inProgress && SHOWN_REFUSALS.includes(fetchState.reason);
  const refusalMessage = refusalShown && fetchState.message !== endedText ? fetchState.message : null;

  return (
    <div className="is-flex is-flex-wrap-wrap is-align-items-center is-gap-2">
      {inProgress && (
        <span role="status" className="tag is-primary is-light is-medium">Fetching from the bank…</span>
      )}
      {fetchState.offered && !inProgress && item.status !== 'needs_attention' && (
        <button
          type="button"
          className={`button is-small is-link is-light${isLoading ? ' is-loading' : ''}`}
          title="Plaid bills this per request"
          onClick={onFetch}
          disabled={isLoading}
        >
          Fetch from bank
        </button>
      )}
      {ended && !inProgress && (
        <span className="is-size-7 has-text-grey">
          Fetch from the bank ended {formatTimestamp(fetchState.ended_at)}: {endedText}
        </span>
      )}
      {refusalShown && (
        <span className="is-size-7 has-text-grey">
          {refusalMessage} {askAgain(fetchState.retry_at)}
        </span>
      )}
      {refusal && (
        <span className="is-size-7 has-text-grey">
          {refusal.message} {askAgain(refusal.retry_at)}
        </span>
      )}
      {failed && <span className="is-size-7 has-text-grey">The fetch from the bank could not be started. Please try again.</span>}
    </div>
  );
}

/** Where the shown balance comes from (FR-010): a real-time reading, or Plaid's cached one. */
function BalanceSourceLabel({ account }: { account: AccountType }) {
  if (account.balance_source === 'realtime') {
    return (
      <>
        <span className="tag is-primary is-light">Real-time</span>
        <span className="is-size-7 has-text-grey">read {formatTimestamp(account.balance_realtime_at)}</span>
      </>
    );
  }
  const updated = account.balance_updated_at ? formatTimestamp(account.balance_updated_at) : 'not known';
  return <span className="is-size-7 has-text-grey">Cached · Plaid last updated {updated}</span>;
}

/** Refusal reasons whose sentence is shown beside an account that cannot be read now. */
const SHOWN_BALANCE_REFUSALS: Array<RealtimeBalanceType['reason']> = [
  'other_node',
  'account_not_ready',
  'account_unavailable',
  'unavailable',
  'too_soon',
];

/**
 * "Real-time balance": one billed Plaid call per request, run in the
 * background; the result arrives as a PlaidAccountChanged push. Everything
 * shown comes from the server's realtime_balance object; a 409 shows only its
 * message and time.
 */
function RealtimeBalanceControl({ account, status }: { account: AccountType; status: ItemStatus }) {
  const [readBalance, { isLoading }] = useReadRealtimeBalanceMutation();
  const [refusal, setRefusal] = useState<OnDemandRefusalBody | null>(null);
  const [failed, setFailed] = useState(false);
  const reading = account.realtime_balance;
  useInProgressRefetch(reading?.state ?? 'idle', reading?.in_progress_until ?? null);

  // A link that needs attention or is ending cannot be read (the server refuses it as not_syncable).
  if (!reading || account.closed || account.disconnected || status === 'needs_attention' || status === 'removing' || status === 'disconnected') {
    return null;
  }

  const onRead = async () => {
    setRefusal(null);
    setFailed(false);
    try {
      await readBalance(account.id).unwrap();
    } catch (error) {
      const data = (error as { data?: Partial<OnDemandRefusalBody> } | undefined)?.data;
      if (data && typeof data.error === 'string') {
        setRefusal({ error: data.error, message: data.message ?? null, retry_at: data.retry_at ?? null });
      } else {
        setFailed(true);
      }
    }
  };

  const inProgress = reading.state === 'in_progress';
  const endedMessage = reading.state === 'ended' && reading.outcome !== null && reading.outcome !== 'ok' ? reading.message : null;
  const refusalShown = !reading.offered && !inProgress && SHOWN_BALANCE_REFUSALS.includes(reading.reason);
  const refusalMessage = refusalShown && reading.message !== endedMessage ? reading.message : null;
  // The ended line already carries the sentence; the time still has to be shown.
  const refusalTime = refusalShown && reading.reason === 'unavailable' ? askAgain(reading.retry_at) : null;

  return (
    <div className="is-flex is-flex-wrap-wrap is-align-items-center is-gap-2">
      {inProgress && <span role="status" className="tag is-primary is-light">Reading from the bank…</span>}
      {reading.offered && !inProgress && (
        <button
          type="button"
          className={`button is-small is-link is-light${isLoading ? ' is-loading' : ''}`}
          title="Plaid bills this per request"
          onClick={onRead}
          disabled={isLoading}
        >
          Real-time balance
        </button>
      )}
      {endedMessage && !inProgress && (
        <span className="is-size-7 has-text-grey">
          Real-time balance ended {formatTimestamp(reading.ended_at)}: {endedMessage}
        </span>
      )}
      {(refusalMessage || refusalTime) && (
        <span className="is-size-7 has-text-grey">
          {refusalMessage} {askAgain(reading.retry_at)}
        </span>
      )}
      {refusal && (
        <span className="is-size-7 has-text-grey">
          {refusal.message} {askAgain(refusal.retry_at)}
        </span>
      )}
      {failed && <span className="is-size-7 has-text-grey">The real-time balance could not be requested. Please try again.</span>}
    </div>
  );
}

const STALE_TITLE = 'Plaid has not updated from your bank recently; balances and transactions may be out of date.';

/** States in which the link's shared accounts may be changed (FR-034, R11). */
const ACCOUNTS_UPDATABLE: ItemStatus[] = ['active', 'failed'];

/** States in which an expiring consent may be renewed with Repair. */
const RENEWABLE: ItemStatus[] = ['active', 'failed', 'syncing_history'];

/**
 * What the owner is told about a link's connection health. Shows only what
 * the server reported: a null field renders nothing. Dates are the viewer's
 * local date.
 */
function HealthPanel({ item }: { item: ItemType }) {
  const health = item.connection_health;
  const expiry = health.consent_expires_at === null ? null : new Date(health.consent_expires_at).toLocaleDateString();

  let consent: ReactNode = null;
  if (health.consent_state === 'awaiting_check') {
    consent = <p className="is-size-7 mt-2">Repaired. Clarion has not yet confirmed the new expiry date with Plaid.</p>;
  } else if (expiry !== null && health.consent_state === 'expiring_soon' && health.consent_warning) {
    consent = (
      <div className="notification is-warning is-light py-2 px-3 mt-3 mb-0 is-size-7">
        Access to {item.institution_name} expires on {expiry}. Use Repair to renew it before downloads stop.
      </div>
    );
  } else if (expiry !== null && (health.consent_state === 'expiring_soon' || health.consent_state === 'ok')) {
    consent = <p className="is-size-7 has-text-grey mt-2">Access expires on {expiry}.</p>;
  } else if (expiry !== null && health.consent_state === 'expired') {
    consent = <p className="is-size-7 has-text-grey mt-2">Access expired on {expiry}.</p>;
  }

  const institution = item.institution;
  const institutionName = institution?.name ?? item.institution_name;
  const websiteHref = institution === null ? null : safeWebsiteHref(institution.website);

  return (
    <>
      {institution !== null && institution.website !== null && (
        <p className="is-size-7 has-text-grey mt-2">
          Website:{' '}
          {websiteHref === null ? (
            institution.website
          ) : (
            <a href={websiteHref} target="_blank" rel="noopener noreferrer">
              {institution.website}
            </a>
          )}
        </p>
      )}
      {institution !== null && institution.oauth === true && (
        <p className="is-size-7 has-text-grey mt-1">{`Signs in on ${institutionName}'s own website`}</p>
      )}
      {institution !== null && institution.health !== null && (
        <p className="is-size-7 has-text-grey mt-1">
          {`Plaid's report on this institution: ${institution.health === 'healthy' ? 'Healthy' : 'Having problems'}${
            institution.health_checked_at === null ? '' : ` (checked ${formatTimestamp(institution.health_checked_at)})`
          }`}
        </p>
      )}
      <p className="is-size-7 has-text-grey mt-2">
        Plaid last updated from your bank: {health.bank_last_success_at === null ? 'Not known yet' : formatTimestamp(health.bank_last_success_at)}
      </p>
      {health.checked_at !== null && (
        <p className="is-size-7 has-text-grey mt-1">
          Clarion last checked this connection with Plaid: {formatTimestamp(health.checked_at)}
        </p>
      )}
      {health.bank_latest_failed === true && health.bank_last_failure_at !== null && (
        <p className="is-size-7 has-text-grey mt-1">
          Plaid's latest update from your bank failed on {formatTimestamp(health.bank_last_failure_at)}.
        </p>
      )}
      {consent}
      {health.problem !== null && <p className="is-size-7 has-text-grey mt-2">{health.problem}</p>}
    </>
  );
}

/**
 * Repair (needs_attention, or an expiring consent) or Update accounts (active/failed): update-mode
 * Link through LinkButton, then POST /items/{id}/repaired with the mode.
 * keys_changed points to the settings instead; transactions_unavailable
 * offers nothing here (removal is the only way out).
 */
function UpdateModeControls({ item }: { item: ItemType }) {
  const [markRepaired] = useMarkRepairedMutation();
  const [notice, setNotice] = useState<string | null>(null);

  const finish = useCallback(
    async (mode: Exclude<UpdateMode, 'consent'>) => {
      setNotice(null);
      // Decided from the link as it was when repair began: the answer that
      // follows changes its status.
      const renewal = item.status !== 'needs_attention' || item.attention_reason === 'consent_expired';
      try {
        await markRepaired({ id: item.id, mode }).unwrap();
        if (mode === 'repair') {
          setNotice(renewal ? 'Repaired. Clarion will confirm the new expiry date with Plaid.' : 'Repaired. Downloading resumes now.');
        } else {
          setNotice('Accounts updated. Downloading now.');
        }
      } catch {
        setNotice('Clarion could not record the change. Please try again.');
      }
    },
    [item.id, item.status, item.attention_reason, markRepaired],
  );

  const onRepaired = useCallback<PlaidLinkOnSuccess>(() => {
    void finish('repair');
  }, [finish]);
  const onAccountsUpdated = useCallback<PlaidLinkOnSuccess>(() => {
    void finish('accounts');
  }, [finish]);
  const onExit = useCallback<PlaidLinkOnExit>(() => {
    setNotice('Plaid Link closed before finishing.');
  }, []);
  const onTokenError = useCallback((message: string | null) => {
    setNotice(message ?? 'Plaid could not be reached. Please try again in a few minutes.');
  }, []);

  let control: ReactNode = null;
  if (item.status === 'needs_attention') {
    if (item.attention_reason === 'keys_changed') {
      control = (
        <span className="is-size-7">
          Restore the original keys in <Link to={SETTINGS_PATH}>Plaid settings</Link>, or remove this link.
        </span>
      );
    } else if (item.attention_reason !== 'transactions_unavailable') {
      control = (
        <LinkButton
          label="Repair"
          mode="repair"
          itemId={item.id}
          className="button is-small is-warning"
          onSuccess={onRepaired}
          onExit={onExit}
          onTokenError={onTokenError}
        />
      );
    }
  } else if (ACCOUNTS_UPDATABLE.includes(item.status) || item.connection_health.consent_warning) {
    // Repair for an expiring consent replaces nothing: Update accounts stays.
    control = (
      <>
        {item.connection_health.consent_warning && RENEWABLE.includes(item.status) && (
          <LinkButton
            label="Repair"
            mode="repair"
            itemId={item.id}
            className="button is-small is-warning"
            onSuccess={onRepaired}
            onExit={onExit}
            onTokenError={onTokenError}
          />
        )}
        {ACCOUNTS_UPDATABLE.includes(item.status) && (
          <LinkButton
            label="Update accounts"
            mode="accounts"
            itemId={item.id}
            className="button is-small is-light"
            onSuccess={onAccountsUpdated}
            onExit={onExit}
            onTokenError={onTokenError}
          />
        )}
      </>
    );
  }

  if (control === null && notice === null) {
    return null;
  }

  return (
    <div className="is-flex is-align-items-center is-gap-2">
      {control}
      {notice && <span className="is-size-7 has-text-grey">{notice}</span>}
    </div>
  );
}

/**
 * Remove (FR-024): every link except one already being removed, including a
 * disconnected one (its kept data can still be deleted). Opens the dialog
 * that asks whether to keep the downloaded transactions.
 */
function RemoveControl({ item }: { item: ItemType }) {
  const [open, setOpen] = useState(false);

  if (item.status === 'removing') {
    return null;
  }

  return (
    <div style={open ? { flexBasis: '100%' } : undefined}>
      {open ? (
        <RemoveLinkDialog item={item} onClose={() => setOpen(false)} />
      ) : (
        <button type="button" className="button is-small is-danger is-outlined" onClick={() => setOpen(true)}>
          Remove link
        </button>
      )}
    </div>
  );
}

/**
 * The link's liability sentence, exactly as the server sent it (never Plaid
 * text). An unavailable link adds the date Clarion will check again when the
 * server gives one; a failed link adds when detail was last received.
 */
function LiabilitySentence({ item }: { item: ItemType }) {
  const status = item.liabilities;
  if (!status || status.state === 'not_applicable' || !status.message) return null;

  return (
    <div className="is-size-7 mt-2">
      <p>{status.message}</p>
      {status.state === 'unavailable' && status.next_check_at !== null && (
        <p className="has-text-grey">Clarion will check again on {new Date(status.next_check_at).toLocaleDateString()}</p>
      )}
      {status.state === 'failed' && (
        <p className="has-text-grey">Last updated {status.received_at ? formatTimestamp(status.received_at) : 'never'}</p>
      )}
    </div>
  );
}

function ItemCard({ item }: { item: ItemType }) {
  return (
    <li className="box" data-testid={`item-${item.id}`}>
      <div className="is-flex is-flex-wrap-wrap is-align-items-center is-column-gap-3">
        <Logo logoId={item.institution?.logo_id ?? null} size={40} />
        <h2 className="title is-5 mb-0">{item.institution_name}</h2>
        <span className={`tag ${STATUS_TAGS[item.status] ?? 'is-light'}`}>{STATUS_LABELS[item.status] ?? item.status}</span>
        {item.connection_health.stale === true && (
          <span className="tag is-warning is-light" title={STALE_TITLE}>
            Stale
          </span>
        )}
        {item.institution?.problem_reported === true && (
          <span className="tag is-warning is-light">Plaid reports problems at this institution</span>
        )}
        <span className="is-size-7 has-text-grey">Clarion last downloaded from Plaid: {formatTimestamp(item.last_success_at)}</span>
      </div>
      {item.message && <div className="notification is-danger is-light py-2 px-3 mt-3 mb-0 is-size-7">{item.message}</div>}
      {item.no_transactions_reported && (
        <p className="is-size-7 has-text-grey mt-2">No transactions were reported for these accounts.</p>
      )}
      <HealthPanel item={item} />
      <LiabilitySentence item={item} />
      <InvestmentSentence status={item.investments} />
      <StatementSentence status={item.statements} />
      {item.revoke_unconfirmed && <div className="notification is-warning is-light py-2 px-3 mt-3 mb-0 is-size-7">{REVOKE_UNCONFIRMED_NOTICE}</div>}
      <div className="is-flex is-flex-wrap-wrap is-align-items-center is-gap-2 mt-3">
        <RefreshControl item={item} />
        <BankFetchControl item={item} />
        <UpdateModeControls item={item} />
        <ConsentControl item={item} product="liabilities" />
        <ConsentControl item={item} product="investments" />
        <ConsentControl item={item} product="statements" />
        <RemoveControl item={item} />
      </div>
      <ul className="mt-3">
        {item.accounts.map((account) => (
          <AccountRow key={account.id} account={account} status={item.status} />
        ))}
      </ul>
    </li>
  );
}

/**
 * Linked accounts (FR-001 to FR-006, FR-003). Route element: takes no props.
 */
export function Links() {
  const { data: credentials, isLoading: loadingKeys } = useGetCredentialsQuery();
  const { data: items = [] } = useGetItemsQuery();
  const [createItem] = useCreateItemMutation();
  const [notice, setNotice] = useState<string | null>(null);

  const onSuccess = useCallback<PlaidLinkOnSuccess>(
    async (publicToken, metadata) => {
      setNotice(null);
      try {
        await createItem({
          public_token: publicToken,
          institution: {
            id: metadata.institution?.institution_id ?? null,
            name: metadata.institution?.name ?? '',
          },
          accounts: (metadata.accounts ?? []).map((a) => ({
            id: a.id,
            mask: a.mask ?? null,
            type: a.type ?? null,
            subtype: a.subtype ?? null,
          })),
        }).unwrap();
        setNotice('Linked. Your transactions are being downloaded.');
      } catch (error) {
        const code = (error as { data?: { error?: string } })?.data?.error;
        setNotice(code === 'already_linked' ? 'This institution is already linked.' : 'Linking failed. Please try again.');
      }
    },
    [createItem],
  );

  const onExit = useCallback<PlaidLinkOnExit>(() => {
    setNotice('Linking did not complete.');
  }, []);

  const configured = credentials?.configured === true;

  return (
    <section className="section">
      <div className="container">
      <div className="is-flex is-flex-wrap-wrap is-align-items-center is-justify-content-space-between is-gap-2 mb-5">
        <h1 className="title mb-0">Linked accounts</h1>
        {configured && (
          <LinkButton
            onSuccess={onSuccess}
            onExit={onExit}
            onTokenError={(message) => setNotice(message ?? 'Plaid could not be reached. Please try again in a few minutes.')}
          />
        )}
      </div>

      {!loadingKeys && !configured && (
        <div className="notification is-info is-light">
          Enter your Plaid keys in <Link to={SETTINGS_PATH}>Plaid settings</Link> before linking an institution.
        </div>
      )}

      {notice && (
        <div role="status" className="notification is-light">
          {notice}
        </div>
      )}

      {items.length === 0 ? (
        <p className="has-text-grey">No institutions are linked yet.</p>
      ) : (
        <ul>
          {items.map((item) => (
            <ItemCard key={item.id} item={item} />
          ))}
        </ul>
      )}
      </div>
    </section>
  );
}

export default Links;
