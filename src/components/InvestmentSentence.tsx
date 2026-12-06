import type { InvestmentStatus } from '../types';
import { formatDateTime } from './formatting';

/**
 * A link's investments sentence, exactly as the server sent it (never Plaid
 * text). An unavailable link adds the date Clarion will check again when the
 * server gives one; a failed link adds when the failed part was last updated.
 * Nothing is shown for a link without the block (a peer or an older node), for
 * one the product does not apply to, or without a sentence.
 */
export function InvestmentSentence({ status }: { status: InvestmentStatus | undefined | null }) {
  if (!status || status.state === 'not_applicable' || !status.message) return null;

  const part = status.failed_part;
  const updated =
    part === 'transactions'
      ? status.transactions_received_at
      : part === 'both' && (status.holdings_received_at === null || status.transactions_received_at === null)
        ? null
        : status.holdings_received_at;

  return (
    <div className="is-size-7 mt-2" data-testid="investment-sentence">
      <p>{status.message}</p>
      {status.state === 'unavailable' && status.next_check_at !== null && (
        <p className="has-text-grey">Clarion will check again on {new Date(status.next_check_at).toLocaleDateString()}</p>
      )}
      {status.state === 'failed' && <p className="has-text-grey">Last updated {formatDateTime(updated) ?? 'never'}</p>}
    </div>
  );
}

export default InvestmentSentence;
