import { Link } from 'react-router-dom';
import { useGetRecurringStreamQuery } from '../plaidIntegrationApi';
import { Money } from './Money';
import { StreamSummary } from './StreamSummary';
import { text } from './formatting';
import type { TransactionType } from '../types';

export interface StreamDetailProps {
  id: string;
  /** Where "Back to recurring payments" goes after a 404 (the list, with its filters). */
  listHref: string;
  onBack: () => void;
  onOpenTransaction: (transaction: TransactionType) => void;
}

/**
 * One stream with the transactions it groups, newest first (FR-004). The
 * transactions come from the server already resolved; clicking one opens the
 * existing transaction detail with the row in hand, so nothing more is
 * requested.
 */
export function StreamDetail({ id, listHref, onBack, onOpenTransaction }: StreamDetailProps) {
  const { data, isLoading, isError, error } = useGetRecurringStreamQuery(id);
  const missing = isError && (error as { status?: number } | undefined)?.status === 404;

  return (
    <div className="box" data-testid="recurring-detail">
      <button type="button" className="button is-small mb-3" onClick={onBack}>
        Back
      </button>

      {isLoading && <p className="has-text-grey">Loading…</p>}
      {missing && (
        <div>
          <p>This recurring payment is no longer available.</p>
          <Link to={listHref}>Back to recurring payments</Link>
        </div>
      )}
      {isError && !missing && !data && <p role="alert">This recurring payment could not be loaded.</p>}

      {data && (
        <>
          <StreamSummary stream={data} />
          {data.link?.message && <p className="is-size-7 mt-2">{data.link.message}</p>}

          <h3 className="title is-6 mt-4">Transactions</h3>
          {data.transactions.length === 0 ? (
            <p className="has-text-grey">No transactions are held for this payment yet.</p>
          ) : (
            <div className="table-container">
              <table className="table is-fullwidth is-narrow is-hoverable">
                <tbody>
                  {data.transactions.map((row) => (
                    <tr
                      key={row.id}
                      data-testid="recurring-detail-transaction"
                      style={{ cursor: 'pointer' }}
                      onClick={() => onOpenTransaction(row)}
                    >
                      <td style={{ whiteSpace: 'nowrap' }}>{row.date}</td>
                      <td>{text(row.name)}</td>
                      <td className="has-text-right" style={{ whiteSpace: 'nowrap' }}>
                        <Money value={row.amount} currency={row.currency_code} direction={row.direction} />
                      </td>
                      <td>{row.pending ? 'Pending' : 'Posted'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  );
}

export default StreamDetail;
