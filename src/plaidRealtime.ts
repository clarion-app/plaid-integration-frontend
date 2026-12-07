/**
 * Side-effect module (imported from index.ts): registers the handler for
 * PlaidItemStatusChanged on the user's private channel (contracts/api.md
 * §Broadcast), following life-log-frontend's connectionRealtime.ts.
 *
 * The payload is the Item resource without accounts. A cached item with the
 * same id is updated in place, keeping its accounts; an id the cache does not
 * hold (a link made in another tab) invalidates the Items tag instead.
 *
 * When a download ends, or a link becomes disconnected (a finished removal),
 * the payload alone is not enough: the download wrote accounts, balances and
 * transactions, and a removal deleted the link or marked its accounts and
 * rows disconnected. Items and Transactions are then refetched (T081,
 * reconciliation defect D2).
 */

import { registerUserChannelHandler } from '@clarion-app/frontend-base';
import { plaidIntegrationApi } from './plaidIntegrationApi';
import type { AccountChangedType, ItemStatusType } from './types';

export const PLAID_ITEM_STATUS_EVENT = '.ClarionApp\\PlaidIntegration\\Events\\PlaidItemStatusChanged';

/** One account's live update (queued, started and ended real-time readings). */
export const PLAID_ACCOUNT_EVENT = '.ClarionApp\\PlaidIntegration\\Events\\PlaidAccountChanged';

registerUserChannelHandler({
  event: PLAID_ITEM_STATUS_EVENT,
  handler: (payload, dispatch) => {
    const status = payload as ItemStatusType;
    if (!status || typeof status.id !== 'string') return;

    // The recipe runs synchronously inside dispatch, and only when a cache
    // entry exists, so the flag is settled when it is read.
    let replaced = false;
    let stale = false;

    dispatch(
      plaidIntegrationApi.util.updateQueryData('getItems', undefined, (draft) => {
        const cached = draft.find((item) => item.id === status.id);
        if (!cached) return;
        const downloadEnded = cached.syncing && !status.syncing;
        const becameDisconnected = cached.status !== 'disconnected' && status.status === 'disconnected';
        stale = downloadEnded || becameDisconnected;
        const { accounts: _ignored, ...fields } = status as ItemStatusType & { accounts?: unknown };
        Object.assign(cached, fields);
        replaced = true;
      }),
    );

    if (!replaced) {
      dispatch(plaidIntegrationApi.util.invalidateTags(['Items', 'Statements']));
    } else if (stale) {
      dispatch(plaidIntegrationApi.util.invalidateTags(['Items', 'Transactions', 'Recurring', 'Statements']));
    } else {
      // The link-level block of the statements screen follows the link's status.
      dispatch(plaidIntegrationApi.util.invalidateTags(['Statements']));
    }
  },
});

/** A link's statements, or the state of its statements check, changed. The payload is `{ item_id }` only. */
export const PLAID_STATEMENTS_EVENT = '.ClarionApp\\PlaidIntegration\\Events\\PlaidStatementsChanged';

registerUserChannelHandler({
  event: PLAID_STATEMENTS_EVENT,
  handler: (payload, dispatch) => {
    const changed = payload as { item_id?: unknown } | null;
    if (!changed || typeof changed.item_id !== 'string') return;
    dispatch(plaidIntegrationApi.util.invalidateTags(['Statements', 'Items']));
  },
});

/**
 * PlaidAccountChanged: the payload is an Account plus `item_id`. The cached
 * account of that item is replaced in place, so the balance, its label and the
 * reading's progress update without a reload; the item's own fields and the
 * other accounts are untouched. An item or account the cache does not hold
 * (made in another tab) invalidates the Items tag instead.
 */
registerUserChannelHandler({
  event: PLAID_ACCOUNT_EVENT,
  handler: (payload, dispatch) => {
    const changed = payload as AccountChangedType | null;
    if (!changed || typeof changed.id !== 'string' || typeof changed.item_id !== 'string') return;

    let replaced = false;
    const { item_id: itemId, ...account } = changed;

    dispatch(
      plaidIntegrationApi.util.updateQueryData('getItems', undefined, (draft) => {
        const item = draft.find((cached) => cached.id === itemId);
        const index = item ? item.accounts.findIndex((cached) => cached.id === account.id) : -1;
        if (!item || index < 0) return;
        item.accounts[index] = account;
        replaced = true;
      }),
    );

    if (!replaced) {
      dispatch(plaidIntegrationApi.util.invalidateTags(['Items']));
    }
  },
});

/** A link's recurring streams were checked (spec 143 R12). The payload is `{ item_id }` only. */
export const PLAID_RECURRING_EVENT = '.ClarionApp\\PlaidIntegration\\Events\\PlaidRecurringStreamsChanged';

registerUserChannelHandler({
  event: PLAID_RECURRING_EVENT,
  handler: (payload, dispatch) => {
    const changed = payload as { item_id?: unknown } | null;
    if (!changed || typeof changed.item_id !== 'string') return;
    dispatch(plaidIntegrationApi.util.invalidateTags(['Recurring']));
  },
});

/** A link's liability check was recorded. The payload is `{ item_id }` only. */
export const PLAID_LIABILITIES_EVENT = '.ClarionApp\\PlaidIntegration\\Events\\PlaidLiabilitiesChanged';

registerUserChannelHandler({
  event: PLAID_LIABILITIES_EVENT,
  handler: (payload, dispatch) => {
    const changed = payload as { item_id?: unknown } | null;
    if (!changed || typeof changed.item_id !== 'string') return;
    dispatch(plaidIntegrationApi.util.invalidateTags(['Items']));
  },
});

/** A link's investment holdings or transactions were recorded. The payload is `{ item_id }` only. */
export const PLAID_INVESTMENTS_EVENT = '.ClarionApp\\PlaidIntegration\\Events\\PlaidInvestmentsChanged';

registerUserChannelHandler({
  event: PLAID_INVESTMENTS_EVENT,
  handler: (payload, dispatch) => {
    const changed = payload as { item_id?: unknown } | null;
    if (!changed || typeof changed.item_id !== 'string') return;
    dispatch(plaidIntegrationApi.util.invalidateTags(['Investments', 'Items']));
  },
});
