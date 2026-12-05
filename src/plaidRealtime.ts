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
import type { ItemStatusType } from './types';

export const PLAID_ITEM_STATUS_EVENT = '.ClarionApp\\PlaidIntegration\\Events\\PlaidItemStatusChanged';

/** SHAPE-ONLY (spec 142 Phase 4 tests): the event name; its handler is added by T062. */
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
      dispatch(plaidIntegrationApi.util.invalidateTags(['Items']));
    } else if (stale) {
      dispatch(plaidIntegrationApi.util.invalidateTags(['Items', 'Transactions']));
    }
  },
});
