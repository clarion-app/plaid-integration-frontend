import { useState } from 'react';
import { useGetTransactionsQuery } from './plaidIntegrationApi';
import { Money } from './components/Money';
import { humanizeCategory, text } from './components/formatting';

/**
 * Transactions, newest first (FR-014, FR-017). Each amount is shown in its
 * own row's currency with its direction ("−$42.15" out, "+$10.00" in); no
 * figure adds amounts up, so currencies never mix. Reads only the local
 * node, so it works offline (FR-018). Route element: takes no props.
 *
 * Unfiltered (T043); filters and search come in US3.
 */
export function Transactions() {
  const [page, setPage] = useState(1);
  const { data, isLoading, isError } = useGetTransactionsQuery(page === 1 ? undefined : { page });

  const rows = data?.data ?? [];
  const meta = data?.meta;
  const lastPage = meta ? Math.max(1, Math.ceil(meta.total / meta.per_page)) : 1;

  return (
    <div className="p-4">
      <h1 className="text-2xl font-bold mb-3">Transactions</h1>

      {isLoading && <p>Loading…</p>}
      {isError && <p role="alert">Transactions could not be loaded.</p>}
      {!isLoading && !isError && rows.length === 0 && <p>No transactions yet.</p>}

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
                <td>{text(row.account_name)}</td>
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
