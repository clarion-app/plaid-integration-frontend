import { useId, useState } from 'react';
import { useListInvestmentTransactionsQuery } from '../plaidIntegrationApi';
import type { InvestmentTransactionType } from '../types';
import { formatDecimal } from './formatting';
import { Money } from './Money';

const NOT_KNOWN = 'Not known';
const EMPTY = 'No investment transactions in this range.';

function Known({ value, children }: { value: string | null | undefined; children: (value: string) => React.ReactNode }) {
  return value === null || value === undefined || value === '' ? <span className="has-text-grey">{NOT_KNOWN}</span> : <>{children(value)}</>;
}

/** The type of a transaction; its subtype stands in when the type is missing. */
function typeOf(transaction: InvestmentTransactionType): string | null {
  return transaction.type || transaction.subtype || null;
}

/** The security's name, else its ticker; an empty string for a transaction without one. */
function securityOf(transaction: InvestmentTransactionType): { name: string; ticker: string | null } | null {
  const security = transaction.security;
  if (!security) return null;
  const name = security.name || security.ticker_symbol || '';
  const ticker = security.name && security.ticker_symbol ? security.ticker_symbol : null;
  return name ? { name, ticker } : null;
}

export interface InvestmentTransactionsListProps {
  /** The Clarion id of the investment account. */
  accountId: string;
}

/**
 * One investment account's transactions, newest first as the server sends
 * them, a page at a time with an optional date range. Each money value is
 * shown in the transaction's own currency, every null as "Not known" (never
 * as zero), and a transaction without a security leaves that cell empty.
 */
export function InvestmentTransactionsList({ accountId }: InvestmentTransactionsListProps) {
  const id = useId();
  const [page, setPage] = useState(1);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');

  // A page is asked for again each time it is shown, so a page turned back to is current.
  const { data, isLoading, isError } = useListInvestmentTransactionsQuery(
    {
      account_id: accountId,
      page,
      ...(from ? { from } : {}),
      ...(to ? { to } : {}),
    },
    { refetchOnMountOrArgChange: true },
  );

  const rows = data?.data ?? [];
  const meta = data?.meta;
  const hasNext = !!meta && meta.page * meta.per_page < meta.total;
  const hasPrevious = !!meta && meta.page > 1;

  const changeRange = (setter: (value: string) => void) => (value: string) => {
    setter(value);
    setPage(1);
  };

  return (
    <div className="mt-3">
      <div className="is-flex is-flex-wrap-wrap is-align-items-flex-end is-gap-3 mb-2">
        <div className="field mb-0">
          <label className="label is-small" htmlFor={`${id}-from`}>From</label>
          <input id={`${id}-from`} className="input is-small" type="date" value={from} onChange={(e) => changeRange(setFrom)(e.target.value)} />
        </div>
        <div className="field mb-0">
          <label className="label is-small" htmlFor={`${id}-to`}>To</label>
          <input id={`${id}-to`} className="input is-small" type="date" value={to} onChange={(e) => changeRange(setTo)(e.target.value)} />
        </div>
      </div>

      {isError ? (
        <p className="has-text-danger">Investment transactions could not be loaded.</p>
      ) : isLoading ? (
        <p className="has-text-grey">Loading investment transactions…</p>
      ) : rows.length === 0 ? (
        <p className="has-text-grey">{EMPTY}</p>
      ) : (
        <div className="table-container">
          <table className="table is-fullwidth is-narrow">
            <thead>
              <tr>
                <th>Date</th>
                <th>Type</th>
                <th>Security</th>
                <th>Description</th>
                <th>Quantity</th>
                <th>Price</th>
                <th>Amount</th>
                <th>Fees</th>
                <th>Currency</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((transaction) => {
                const security = securityOf(transaction);
                return (
                  <tr key={transaction.id}>
                    <td>{transaction.date}</td>
                    <td>
                      <Known value={typeOf(transaction)}>{(v) => v}</Known>
                    </td>
                    <td>
                      {security && (
                        <>
                          {security.name}
                          {security.ticker && <span className="has-text-grey"> {security.ticker}</span>}
                        </>
                      )}
                    </td>
                    <td>
                      <Known value={transaction.description}>{(v) => v}</Known>
                    </td>
                    <td>
                      <Known value={transaction.quantity}>{formatDecimal}</Known>
                    </td>
                    <td>
                      <Known value={transaction.price}>{formatDecimal}</Known>
                    </td>
                    <td>
                      <Known value={transaction.amount}>{(v) => <Money value={v} currency={transaction.currency_code} />}</Known>
                    </td>
                    <td>
                      <Known value={transaction.fees}>{(v) => <Money value={v} currency={transaction.currency_code} />}</Known>
                    </td>
                    <td>
                      <Known value={transaction.currency_code}>{(v) => v}</Known>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {(hasPrevious || hasNext) && (
        <div className="buttons mt-2">
          <button type="button" className="button is-small" disabled={!hasPrevious} onClick={() => setPage((p) => Math.max(1, p - 1))}>
            Previous
          </button>
          <button type="button" className="button is-small" disabled={!hasNext} onClick={() => setPage((p) => p + 1)}>
            Next
          </button>
        </div>
      )}
    </div>
  );
}

export default InvestmentTransactionsList;
