import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useGetItemsQuery, useGetTransactionsQuery } from './plaidIntegrationApi';
import { Money } from './components/Money';
import { humanizeCategory, text } from './components/formatting';
import {
  TransactionFilters,
  type TransactionFilterAccount,
  type TransactionFilterValues,
} from './components/TransactionFilters';

/** The filters, in the order they appear in the URL's query string. */
const FILTER_KEYS = ['account_id', 'from', 'to', 'min_amount', 'max_amount', 'q'] as const;

function filtersFrom(params: URLSearchParams): TransactionFilterValues {
  const out: TransactionFilterValues = {};
  for (const key of FILTER_KEYS) {
    const value = params.get(key);
    if (value !== null && value !== '') out[key] = value;
  }
  return out;
}

/**
 * Transactions, newest first (FR-014, FR-017). Each amount is shown in its
 * own row's currency with its direction ("−$42.15" out, "+$10.00" in); no
 * figure adds amounts up, so currencies never mix. Reads only the local
 * node, so it works offline (FR-018). Route element: takes no props.
 *
 * Filters and search (FR-015, FR-016) live in the URL's query string, so a
 * reload keeps them; changing one goes back to the first page (FR-019).
 * The accounts offered come from GET /items.
 */
export function Transactions() {
  const [searchParams, setSearchParams] = useSearchParams();
  const filters = useMemo(() => filtersFrom(searchParams), [searchParams]);
  const [page, setPage] = useState(1);

  const { data: items } = useGetItemsQuery(undefined);
  const accounts: TransactionFilterAccount[] = useMemo(
    () =>
      (items ?? []).reduce<TransactionFilterAccount[]>(
        (all, item) => all.concat(item.accounts.map((a) => ({ id: a.id, name: a.name, mask: a.mask }))),
        [],
      ),
    [items],
  );

  const args = page === 1 ? filters : { ...filters, page };
  const { data, isLoading, isError, isFetching } = useGetTransactionsQuery(
    Object.keys(args).length === 0 ? undefined : args,
  );

  const filtered = Object.keys(filters).length > 0;

  const onFiltersChange = (next: TransactionFilterValues) => {
    setSearchParams(
      (current) => {
        const out = new URLSearchParams(current);
        for (const key of FILTER_KEYS) {
          const value = next[key];
          if (value !== undefined && value !== '') out.set(key, value);
          else out.delete(key);
        }
        return out;
      },
      { replace: true },
    );
    setPage(1);
  };

  const rows = data?.data ?? [];
  const meta = data?.meta;
  const lastPage = meta ? Math.max(1, Math.ceil(meta.total / meta.per_page)) : 1;

  return (
    <div className="p-4">
      <h1 className="text-2xl font-bold mb-3">Transactions</h1>

      <TransactionFilters value={filters} accounts={accounts} onChange={onFiltersChange} />

      {isLoading && <p>Loading…</p>}
      {isError && (
        <p role="alert">
          {filtered ? 'Transactions could not be loaded. Check the filters.' : 'Transactions could not be loaded.'}
        </p>
      )}
      {!isLoading && !isFetching && !isError && rows.length === 0 && (
        <p>{filtered ? 'No transactions match these filters.' : 'No transactions yet.'}</p>
      )}

      {rows.length > 0 && (
        <table className="w-full text-sm">
          <thead>
            <tr>
              <th className="text-left">Date</th>
              <th className="text-left">Description</th>
              <th className="text-left">Merchant</th>
              <th className="text-left">Account</th>
              <th className="text-left">Category</th>
              <th className="text-right">Amount</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id} data-direction={row.direction}>
                <td>{row.date}</td>
                <td>
                  {row.name}
                  {row.pending && <span className="ml-2 rounded bg-yellow-100 px-1 text-xs">pending</span>}
                </td>
                <td>{text(row.merchant_name)}</td>
                <td>
                  {text(row.account_name)}
                  {row.account_disconnected && (
                    <span className="ml-2 rounded bg-gray-200 px-1 text-xs" title="This link was removed; its transactions were kept">
                      Disconnected
                    </span>
                  )}
                </td>
                <td title={text(row.category_detailed)}>{humanizeCategory(row.category_primary)}</td>
                <td className={row.direction === 'out' ? 'text-right' : 'text-right text-green-700'}>
                  <Money value={row.amount} currency={row.currency_code} direction={row.direction} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {meta && lastPage > 1 && (
        <div className="mt-3 flex items-center gap-3">
          <button type="button" disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>
            Previous
          </button>
          <span>
            Page {meta.page} of {lastPage}
          </span>
          <button type="button" disabled={page >= lastPage} onClick={() => setPage((p) => p + 1)}>
            Next
          </button>
        </div>
      )}
    </div>
  );
}

export default Transactions;
