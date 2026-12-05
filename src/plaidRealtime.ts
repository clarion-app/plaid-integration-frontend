/**
 * Side-effect module (imported from index.ts): registers the handler for
 * PlaidItemStatusChanged on the user's private channel (contracts/api.md
 * §Broadcast), following life-log-frontend's connectionRealtime.ts.
 *
 * The payload is the Item resource without accounts. A cached item with the
 * same id is updated in place, keeping its accounts; an id the cache does not
 * hold (a link made in another tab) invalidates the Items tag instead.
 */

import { registerUserChannelHandler } from '@clarion-app/frontend-base';
import { plaidIntegrationApi } from './plaidIntegrationApi';
import type { ItemStatusType } from './types';

export const PLAID_ITEM_STATUS_EVENT = '.ClarionApp\\PlaidIntegration\\Events\\PlaidItemStatusChanged';

registerUserChannelHandler({
  event: PLAID_ITEM_STATUS_EVENT,
  handler: (payload, dispatch) => {
    const status = payload as ItemStatusType;
    if (!status || typeof status.id !== 'string') return;

    // The recipe runs synchronously inside dispatch, and only when a cache
    // entry exists, so the flag is settled when it is read.
    let replaced = false;

    dispatch(
      plaidIntegrationApi.util.updateQueryData('getItems', undefined, (draft) => {
        const cached = draft.find((item) => item.id === status.id);
        if (!cached) return;
        const { accounts: _ignored, ...fields } = status as ItemStatusType & { accounts?: unknown };
        Object.assign(cached, fields);
        replaced = true;
      }),
    );

    if (!replaced) {
      dispatch(plaidIntegrationApi.util.invalidateTags(['Items']));
    }
  },
});
