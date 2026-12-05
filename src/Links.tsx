import { useCallback, useState } from 'react';
import { Link } from 'react-router-dom';
import type { PlaidLinkOnExit, PlaidLinkOnSuccess } from 'react-plaid-link';
import {
  useCreateItemMutation,
  useGetCredentialsQuery,
  useGetItemsQuery,
  useRefreshItemMutation,
} from './plaidIntegrationApi';
import { LinkButton } from './components/LinkButton';
import { Money } from './components/Money';
import { formatTimestamp } from './components/formatting';
import type { AccountType, ItemStatus, ItemType } from './types';

const SETTINGS_PATH = '/clarion-app/plaid-integration/settings';

const STATUS_LABELS: Record<ItemStatus, string> = {
  active: 'Active',
  syncing_history: 'Downloading history',
  failed: 'Failed',
  needs_attention: 'Needs attention',
  removing: 'Removing',
  disconnected: 'Disconnected',
};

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

function ItemCard({ item }: { item: ItemType }) {
  return (
    <li className="rounded border p-3" data-testid={`item-${item.id}`}>
      <div className="flex flex-wrap items-baseline gap-x-3">
        <h2 className="text-lg font-semibold">{item.institution_name}</h2>
        <span className="text-sm">{STATUS_LABELS[item.status] ?? item.status}</span>
        <span className="text-sm text-gray-600">Last updated: {formatTimestamp(item.last_success_at)}</span>
      </div>
      {item.message && <p className="text-sm text-red-700">{item.message}</p>}
      <RefreshControl item={item} />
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
