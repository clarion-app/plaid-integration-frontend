import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useGetItemsQuery, useGetTransactionsQuery } from './plaidIntegrationApi';
import { Logo } from './components/Logo';
import { Money } from './components/Money';
import { humanize, humanizeCategory, text } from './components/formatting';
import { TransactionDetail } from './components/TransactionDetail';
import type { TransactionType } from './types';
import {
  TransactionFilters,
  type TransactionFilterAccount,
  type TransactionFilterValues,
} from './components/TransactionFilters';

/** The filters, in the order they appear in the URL's query string. */
const FILTER_KEYS = ['account_id', 'from', 'to', 'min_amount', 'max_amount', 'q', 'payment_channel'] as const;

function filtersFrom(params: URLSearchParams): TransactionFilterValues {
  const out: TransactionFilterValues = {};
  for (const key of FILTER_KEYS) {
    const value = params.get(key);
    if (value !== null && value !== '') (out as Record<string, string>)[key] = value;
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
  const [selected, setSelected] = useState<TransactionType | null>(null);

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
    <section className="section">
      <div className="container">
      <h1 className="title">Transactions</h1>

      <TransactionFilters value={filters} accounts={accounts} onChange={onFiltersChange} />

      {isLoading && <p className="has-text-grey">Loading…</p>}
      {isError && (
        <div role="alert" className="notification is-danger is-light">
          {filtered ? 'Transactions could not be loaded. Check the filters.' : 'Transactions could not be loaded.'}
        </div>
      )}
      {!isLoading && !isFetching && !isError && rows.length === 0 && (
        <p className="has-text-grey">{filtered ? 'No transactions match these filters.' : 'No transactions yet.'}</p>
      )}

      {rows.length > 0 && (
        <div className="table-container">
        <table className="table is-fullwidth is-striped is-hoverable is-narrow">
          <thead>
            <tr>
              <th>Date</th>
              <th>Description</th>
              <th>Merchant</th>
              <th>Account</th>
              <th>Category</th>
              <th className="has-text-right">Amount</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id} data-direction={row.direction} style={{ cursor: 'pointer' }} onClick={() => setSelected(row)}>
                <td style={{ whiteSpace: 'nowrap' }}>{row.date}</td>
                <td>
                  <button
                    type="button"
                    className="button is-ghost p-0"
                    style={{ height: 'auto', textDecoration: 'none', whiteSpace: 'normal', textAlign: 'left' }}
                    aria-label={`Show details of ${row.name}`}
                  >
                    {row.name}
                  </button>
                  {row.payment_channel && <span className="tag is-light ml-2">{humanize(row.payment_channel)}</span>}
                  {row.pending && <span className="tag is-warning is-light ml-2">pending</span>}
                </td>
                <td>
                  <Logo logoId={row.logo_id} size={24} />
                  {text(row.merchant_name)}
                </td>
                <td>
                  {text(row.account_name)}
                  {row.account_disconnected && (
                    <span className="tag is-light ml-2" title="This link was removed; its transactions were kept">
                      Disconnected
                    </span>
                  )}
                </td>
                <td title={text(row.category_detailed)}>{humanizeCategory(row.category_primary)}</td>
                <td className={row.direction === 'out' ? 'has-text-right' : 'has-text-right has-text-success'} style={{ whiteSpace: 'nowrap' }}>
                  <Money value={row.amount} currency={row.currency_code} direction={row.direction} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      )}

      {meta && lastPage > 1 && (
        <div className="is-flex is-align-items-center is-justify-content-space-between mt-3">
          <button type="button" className="button is-small" disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>
            Previous
          </button>
          <span className="is-size-7 has-text-grey">
            Page {meta.page} of {lastPage}
          </span>
          <button type="button" className="button is-small" disabled={page >= lastPage} onClick={() => setPage((p) => p + 1)}>
            Next
          </button>
        </div>
      )}
      </div>
      {selected && <TransactionDetail transaction={selected} onClose={() => setSelected(null)} />}
    </section>
  );
}

export default Transactions;
