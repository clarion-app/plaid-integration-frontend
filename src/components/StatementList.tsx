import type { Statement, StatementAccount } from '../types';
import { statementDocumentUrl } from './statementUrls';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "March 2026", or "Period not known". */
function periodLabel(period: Statement['period']): string {
  if (!period || period.month < 1 || period.month > 12) return 'Period not known';
  return `${MONTHS[period.month - 1]} ${period.year}`;
}

/** A date-only value as "1 Apr 2026", read from its digits so no time zone can move the day; null for anything else. */
function issuedLabel(postedOn: string | null): string | null {
  const match = postedOn?.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return null;
  const month = Number(match[2]);
  if (month < 1 || month > 12) return null;
  return `${Number(match[3])} ${SHORT_MONTHS[month - 1]} ${match[1]}`;
}

/**
 * One account's statements, as the server sent them: the account's name and
 * mask, then each statement newest first with its period, its issue date when
 * there is one and, for a document that is not stored, the server's sentence.
 * A document this node holds also gets Open and Download, aimed at the node.
 * It reads only its prop, and every account field may be null (a peer that has
 * not replicated the account yet).
 */
export function StatementList({ account }: { account: StatementAccount }) {
  const title = `${account.name ?? 'Unknown account'}${account.mask ? ` ··${account.mask}` : ''}`;

  return (
    <section className="box" data-testid={`statement-account-${account.account_id}`}>
      <h3 className="title is-6 mb-2">{title}</h3>
      {account.statements.length === 0 && <p className="is-size-7 has-text-grey">No statements</p>}
      <ul>
        {account.statements.map((statement) => {
          const issued = issuedLabel(statement.posted_on);
          const openUrl = statement.document.openable ? statementDocumentUrl(statement.id, false) : null;
          const downloadUrl = statement.document.openable ? statementDocumentUrl(statement.id, true) : null;

          return (
            <li key={statement.id} className="mb-2" data-testid={`statement-${statement.id}`}>
              <span>{periodLabel(statement.period)}</span>
              {issued && <span className="is-size-7 has-text-grey ml-3">Issued {issued}</span>}
              {openUrl && downloadUrl && (
                <span className="ml-3">
                  <a href={openUrl} target="_blank" rel="noopener noreferrer">Open</a>
                  <a href={downloadUrl} download className="ml-3">Download</a>
                </span>
              )}
              {statement.document.state !== 'stored' && statement.document.message && (
                <p className="is-size-7 has-text-grey">{statement.document.message}</p>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export default StatementList;
