import { useCallback, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { PlaidLinkOnExit, PlaidLinkOnSuccess } from 'react-plaid-link';
import {
  useCreateItemMutation,
  useGetCredentialsQuery,
  useGetItemsQuery,
  useMarkRepairedMutation,
  useRefreshItemMutation,
} from './plaidIntegrationApi';
import { LinkButton } from './components/LinkButton';
import { Money } from './components/Money';
import { RemoveLinkDialog } from './components/RemoveLinkDialog';
import { formatTimestamp } from './components/formatting';
import type { AccountType, ItemStatus, ItemType, UpdateMode } from './types';

const SETTINGS_PATH = '/clarion-app/plaid-integration/settings';

/** A link removed with its data kept, and its accounts (FR-026). */
const DISCONNECTED_LABEL = 'Disconnected — no longer updated';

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

function AccountRow({ account }: { account: AccountType }) {
  return (
    <li className="flex flex-wrap gap-x-4 py-1 text-sm">
      <span className="font-medium">{account.name}</span>
      {account.mask && <span className="text-gray-600">••{account.mask}</span>}
      <span className="text-gray-600">{account.subtype ?? account.type}</span>
      <span>
        Current: <Money value={account.current_balance} currency={account.currency_code} />
      </span>
      <span>
        Available: <Money value={account.available_balance} currency={account.currency_code} />
      </span>
      {account.closed && <span className="text-gray-600">Closed or no longer shared</span>}
      {account.disconnected && <span className="text-gray-600">{DISCONNECTED_LABEL}</span>}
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
    <div className="mt-2 flex flex-wrap items-center gap-x-3 text-sm">
      {item.syncing ? (
        <span role="status">Downloading…</span>
      ) : (
        <button type="button" className="rounded border px-2 py-1" onClick={onRefresh} disabled={isLoading}>
          Refresh now
        </button>
      )}
      {notice && <span>{notice}</span>}
    </div>
  );
}

/** States in which the link's shared accounts may be changed (FR-034, R11). */
const ACCOUNTS_UPDATABLE: ItemStatus[] = ['active', 'failed'];

/**
 * Repair (needs_attention) or Update accounts (active/failed): update-mode
 * Link through LinkButton, then POST /items/{id}/repaired with the mode.
 * keys_changed points to the settings instead; transactions_unavailable
 * offers nothing here (removal is the only way out).
 */
function UpdateModeControls({ item }: { item: ItemType }) {
  const [markRepaired] = useMarkRepairedMutation();
  const [notice, setNotice] = useState<string | null>(null);

  const finish = useCallback(
    async (mode: UpdateMode) => {
      setNotice(null);
      try {
        await markRepaired({ id: item.id, mode }).unwrap();
        setNotice(mode === 'repair' ? 'Repaired. Downloading resumes now.' : 'Accounts updated. Downloading now.');
      } catch {
        setNotice('Clarion could not record the change. Please try again.');
      }
    },
    [item.id, markRepaired],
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
        <span>
          Restore the original keys in <Link to={SETTINGS_PATH}>Plaid settings</Link>, or remove this link.
        </span>
      );
    } else if (item.attention_reason !== 'transactions_unavailable') {
      control = (
        <LinkButton
          label="Repair"
          mode="repair"
          itemId={item.id}
          className="rounded border px-2 py-1"
          onSuccess={onRepaired}
          onExit={onExit}
          onTokenError={onTokenError}
        />
      );
    }
  } else if (ACCOUNTS_UPDATABLE.includes(item.status)) {
    control = (
      <LinkButton
        label="Update accounts"
        mode="accounts"
        itemId={item.id}
        className="rounded border px-2 py-1"
        onSuccess={onAccountsUpdated}
        onExit={onExit}
        onTokenError={onTokenError}
      />
    );
  }

  if (control === null && notice === null) {
    return null;
  }

  return (
    <div className="mt-2 flex flex-wrap items-center gap-x-3 text-sm">
      {control}
      {notice && <span>{notice}</span>}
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
    <div className="mt-2 text-sm">
      {open ? (
        <RemoveLinkDialog item={item} onClose={() => setOpen(false)} />
      ) : (
        <button type="button" className="rounded border px-2 py-1" onClick={() => setOpen(true)}>
          Remove link
        </button>
      )}
    </div>
  );
}

function ItemCard({ item }: { item: ItemType }) {
  return (
    <li className="rounded border p-3" data-testid={`item-${item.id}`}>
      <div className="flex flex-wrap items-baseline gap-x-3">
        <h2 className="text-lg font-semibold">{item.institution_name}</h2>
        <span className="text-sm">{STATUS_LABELS[item.status] ?? item.status}</span>
        <span className="text-sm text-gray-600">Last updated: {formatTimestamp(item.last_success_at)}</span>
      </div>
      {item.message && <p className="text-sm text-red-700">{item.message}</p>}
      {item.no_transactions_reported && (
        <p className="text-sm text-gray-600">No transactions were reported for these accounts.</p>
      )}
      {item.revoke_unconfirmed && <p className="text-sm text-red-700">{REVOKE_UNCONFIRMED_NOTICE}</p>}
      <RefreshControl item={item} />
      <UpdateModeControls item={item} />
      <RemoveControl item={item} />
      <ul className="mt-2">
        {item.accounts.map((account) => (
          <AccountRow key={account.id} account={account} />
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
    <div className="p-4">
      <h1 className="text-2xl font-bold mb-3">Linked accounts</h1>

      {!loadingKeys && !configured && (
        <p className="mb-3">
          Enter your Plaid keys in <Link to={SETTINGS_PATH}>Plaid settings</Link> before linking an institution.
        </p>
      )}

      {configured && (
        <div className="mb-3">
          <LinkButton
            onSuccess={onSuccess}
            onExit={onExit}
            onTokenError={() => setNotice('Plaid could not be reached. Please try again in a few minutes.')}
          />
        </div>
      )}

      {notice && (
        <p role="status" className="mb-3 text-sm">
          {notice}
        </p>
      )}

      {items.length === 0 ? (
        <p className="text-gray-600">No institutions are linked yet.</p>
      ) : (
        <ul className="space-y-3">
          {items.map((item) => (
            <ItemCard key={item.id} item={item} />
          ))}
        </ul>
      )}
    </div>
  );
}

export default Links;
