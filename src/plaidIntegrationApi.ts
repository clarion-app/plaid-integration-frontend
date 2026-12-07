import { createApi } from '@reduxjs/toolkit/query/react';
import { createBaseQuery } from '@clarion-app/frontend-base';
import { backend } from './config';
import type {
  AccountType,
  CreateItemPayload,
  CreateLinkTokenPayload,
  CredentialsType,
  InvestmentQueryArgs,
  InvestmentTransactionQueryArgs,
  InvestmentTransactionsAnswer,
  InvestmentsAnswer,
  ItemType,
  LinkTokenType,
  MarkRepairedPayload,
  MarkRepairedResult,
  RefreshResultType,
  RecurringListType,
  RecurringQueryArgs,
  RecurringStreamDetailType,
  RemoveItemPayload,
  SaveCredentialsPayload,
  StatementQueryArgs,
  StatementsAnswer,
  TransactionPageType,
  TransactionQueryArgs,
} from './types';

/**
 * The package's one RTK Query slice (contracts/frontend-manifest.md), listed
 * in customFields.clarion.api. Endpoints follow contracts/api.md.
 *
 * saveCredentials carries the secret in its arguments, which RTK keeps in
 * state until the mutation is reset: callers must reset() it once it settles
 * (PlaidSettings does).
 */
export const plaidIntegrationApi = createApi({
  reducerPath: 'clarion-app-plaid-integration-api',
  baseQuery: createBaseQuery({ routePrefix: '/api/clarion-app/plaid-integration', backendConfig: backend }),
  tagTypes: ['Credentials', 'Items', 'Transactions', 'Recurring', 'Investments', 'Statements'],
  endpoints: (build) => ({
    getCredentials: build.query<CredentialsType, void>({
      query: () => '/credentials',
      providesTags: ['Credentials'],
    }),

    saveCredentials: build.mutation<CredentialsType, SaveCredentialsPayload>({
      query: (body) => ({ url: '/credentials', method: 'PUT', body }),
      invalidatesTags: ['Credentials', 'Items'],
    }),

    deleteCredentials: build.mutation<void, void>({
      query: () => ({ url: '/credentials', method: 'DELETE' }),
      invalidatesTags: ['Credentials', 'Items'],
    }),

    createLinkToken: build.mutation<LinkTokenType, CreateLinkTokenPayload | void>({
      query: (body) => ({ url: '/link-token', method: 'POST', body: body ?? {} }),
    }),

    createItem: build.mutation<ItemType, CreateItemPayload>({
      query: (body) => ({ url: '/items', method: 'POST', body }),
      transformResponse: (response: { data: ItemType }) => response.data,
      invalidatesTags: ['Items', 'Transactions'],
    }),

    getItems: build.query<ItemType[], void>({
      query: () => '/items',
      transformResponse: (response: { data: ItemType[] }) => response?.data ?? [],
      providesTags: ['Items'],
    }),

    refreshItem: build.mutation<RefreshResultType, string>({
      query: (id) => ({ url: `/items/${encodeURIComponent(id)}/refresh`, method: 'POST' }),
      invalidatesTags: ['Items'],
    }),

    /**
     * POST /items/{id}/bank-fetch (202 or 200 {data: Item}; 409 {error,
     * message, retry_at?}). The returned Item is written into the cached
     * getItems list, so the fetch shows at once; nothing is invalidated, and
     * a second open screen follows the PlaidItemStatusChanged broadcast.
     */
    fetchFromBank: build.mutation<ItemType, string>({
      query: (id) => ({ url: `/items/${encodeURIComponent(id)}/bank-fetch`, method: 'POST' }),
      transformResponse: (response: { data: ItemType }) => response.data,
      async onQueryStarted(_id, { dispatch, queryFulfilled }) {
        try {
          const { data: item } = await queryFulfilled;
          dispatch(
            plaidIntegrationApi.util.updateQueryData('getItems', undefined, (draft) => {
              const index = draft.findIndex((cached) => cached.id === item.id);
              if (index >= 0) draft[index] = item;
            }),
          );
        } catch {
          // A refusal or a failure changes nothing in the list; the caller shows it.
        }
      },
    }),

    /**
     * POST /accounts/{id}/realtime-balance (202 {data: Account}, the reading in
     * progress). The returned Account is written into the cached getItems
     * list, so the progress shows at once; nothing is invalidated, and the
     * result follows the PlaidAccountChanged broadcast.
     */
    readRealtimeBalance: build.mutation<AccountType, string>({
      query: (id) => ({ url: `/accounts/${encodeURIComponent(id)}/realtime-balance`, method: 'POST' }),
      transformResponse: (response: { data: AccountType }) => response.data,
      async onQueryStarted(_id, { dispatch, queryFulfilled }) {
        try {
          const { data: account } = await queryFulfilled;
          dispatch(
            plaidIntegrationApi.util.updateQueryData('getItems', undefined, (draft) => {
              for (const item of draft) {
                const index = item.accounts.findIndex((cached) => cached.id === account.id);
                if (index >= 0) {
                  item.accounts[index] = account;
                  return;
                }
              }
            }),
          );
        } catch {
          // A refusal or a failure changes nothing in the list; the caller shows it.
        }
      },
    }),

    markRepaired: build.mutation<MarkRepairedResult, MarkRepairedPayload>({
      query: ({ id, mode, product }) => ({
        url: `/items/${encodeURIComponent(id)}/repaired`,
        method: 'POST',
        body: mode === 'consent' ? { mode, product } : { mode },
      }),
      invalidatesTags: ['Items', 'Investments', 'Statements'],
    }),

    /**
     * DELETE /items/{id}?keep_data=true|false (202 {data: Item}, status
     * removing). The revoke and cleanup run on the server's queue.
     */
    removeItem: build.mutation<ItemType, RemoveItemPayload>({
      query: ({ id, keepData }) => ({
        url: `/items/${encodeURIComponent(id)}`,
        method: 'DELETE',
        params: { keep_data: keepData ? 'true' : 'false' },
      }),
      transformResponse: (response: { data: ItemType }) => response.data,
      // A removal with its data drops the link's recurring streams too.
      invalidatesTags: ['Items', 'Transactions', 'Recurring', 'Investments', 'Statements'],
    }),

    getTransactions: build.query<TransactionPageType, TransactionQueryArgs | void>({
      query: (args) => ({ url: '/transactions', params: args ?? {} }),
      providesTags: ['Transactions'],
    }),

    /** GET /recurring: the owner's streams and the status of each link. Read-only; nothing here asks Plaid. */
    getRecurringStreams: build.query<RecurringListType, RecurringQueryArgs | void>({
      query: (args) => ({ url: '/recurring', params: args ?? {} }),
      providesTags: ['Recurring'],
    }),

    /** GET /investments: the owner's investment accounts with their holdings, and the status of each link. Read-only; nothing here asks Plaid. */
    getInvestments: build.query<InvestmentsAnswer, InvestmentQueryArgs | void>({
      query: (args) => ({ url: '/investments', params: args ?? {} }),
      providesTags: ['Investments'],
    }),

    /** GET /investments/transactions: one investment account's transactions, newest first, a page at a time. Read-only; nothing here asks Plaid. */
    listInvestmentTransactions: build.query<InvestmentTransactionsAnswer, InvestmentTransactionQueryArgs>({
      query: (args) => ({ url: '/investments/transactions', params: args }),
      providesTags: ['Investments'],
    }),

    /** GET /statements: the owner's statements per link and account, with each document's state. Read-only; nothing here asks Plaid. */
    listStatements: build.query<StatementsAnswer, StatementQueryArgs | void>({
      query: (args) => ({ url: '/statements', params: args ?? {} }),
      providesTags: ['Statements'],
    }),

    /** GET /recurring/{id}: one stream with the transactions it groups, newest first. */
    getRecurringStream: build.query<RecurringStreamDetailType, string>({
      query: (id) => `/recurring/${encodeURIComponent(id)}`,
      transformResponse: (response: { data: RecurringStreamDetailType }) => response.data,
      providesTags: (_result, _error, id) => [{ type: 'Recurring', id }, 'Recurring'],
    }),
  }),
});

export const {
  useGetCredentialsQuery,
  useSaveCredentialsMutation,
  useDeleteCredentialsMutation,
  useCreateLinkTokenMutation,
  useCreateItemMutation,
  useGetItemsQuery,
  useRefreshItemMutation,
  useFetchFromBankMutation,
  useReadRealtimeBalanceMutation,
  useMarkRepairedMutation,
  useRemoveItemMutation,
  useGetTransactionsQuery,
  useGetRecurringStreamsQuery,
  useGetRecurringStreamQuery,
  useGetInvestmentsQuery,
  useListInvestmentTransactionsQuery,
  useListStatementsQuery,
} = plaidIntegrationApi;
