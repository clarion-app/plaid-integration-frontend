import type { StatementStatus } from '../types';
import { formatDateTime } from './formatting';

/**
 * A link's statements sentence, exactly as the server sent it (never Plaid
 * text). Under it, "Last updated" is the time of the last successful check
 * (never the time a document was last stored), or "never" for a link whose
 * checks have only failed, and "Next check" is the date the server names.
 * Nothing is shown for a link without the block (a peer or an older node) or
 * one the product does not apply to.
 */
export function StatementSentence({ status }: { status: StatementStatus | undefined | null }) {
  if (!status || status.state === 'not_applicable') return null;

  const updated = formatDateTime(status.checked_at);
  const showUpdated = updated !== null || status.state === 'failed';
  const next = status.next_check_at ? new Date(status.next_check_at) : null;
  const showNext = next !== null && !Number.isNaN(next.getTime());
  if (!status.message && !showUpdated && !showNext) return null;

  return (
    <div className="is-size-7 mt-2" data-testid="statement-sentence">
      {status.message && <p>{status.message}</p>}
      {showUpdated && <p className="has-text-grey">Last updated {updated ?? 'never'}</p>}
      {showNext && <p className="has-text-grey">Next check {next.toLocaleDateString()}</p>}
    </div>
  );
}

export default StatementSentence;
