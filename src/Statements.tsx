import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useListStatementsQuery } from './plaidIntegrationApi';
import { StatementFilters, type StatementFilterValues } from './components/StatementFilters';
import { StatementList } from './components/StatementList';
import { StatementSentence } from './components/StatementSentence';
import type { StatementAccount, StatementLink, StatementQueryArgs } from './types';

/**
 * Statements (each linked bank's statements, per account). Route element:
 * takes no props.
 *
 * Reads only the local node through GET /statements, so it works offline and
 * never asks Plaid. Every sentence about a link or a document comes from the
 * server, and every field of an account may be missing (a peer).
 */

interface Group {
  key: string;
  link: StatementLink | null;
  accounts: StatementAccount[];
}

/** The accounts under their link, in the server's order; an account whose link has not arrived goes under "Unknown link". */
function groupByLink(accounts: StatementAccount[], links: StatementLink[]): Group[] {
  const groups: Group[] = links.map((link) => ({
    key: link.item_id,
    link,
    accounts: accounts.filter((account) => account.item_id === link.item_id),
  }));
  const listed = new Set(links.map((link) => link.item_id));
  const orphans = accounts.filter((account) => account.item_id === null || !listed.has(account.item_id));
  if (orphans.length > 0) groups.push({ key: 'unknown', link: null, accounts: orphans });

  return groups.filter((group) => group.accounts.length > 0 || (group.link !== null && group.link.status.state !== 'not_applicable' && !!group.link.status.message));
}

export function Statements() {
  const [filters, setFilters] = useState<StatementFilterValues>({});

  const args: StatementQueryArgs = {};
  if (filters.item_id) args.item_id = filters.item_id;
  if (filters.account_id) args.account_id = filters.account_id;

  const { data, isLoading, isError } = useListStatementsQuery(Object.keys(args).length === 0 ? undefined : args, {
    // Going back to a filter set seen a moment ago asks again: the list is
    // the server's stored view, cheap to read, and must not be stale.
    refetchOnMountOrArgChange: true,
  });

  const accounts = data?.accounts ?? [];
  const links = data?.links ?? [];
  const loaded = !isLoading && data !== undefined;
  const empty = loaded && accounts.length === 0 && !filters.item_id && !filters.account_id;

  return (
    <section className="section">
      <div className="container">
        <h1 className="title">Statements</h1>

        {isLoading && <p className="has-text-grey">Loading…</p>}
        {isError && !data && (
          <div role="alert" className="notification is-danger is-light">
            Statements could not be loaded.
          </div>
        )}
        {isError && data && (
          <div role="status" className="notification is-warning is-light">
            Showing saved statements; Clarion could not refresh them just now.
          </div>
        )}

        {loaded && <StatementFilters value={filters} links={links} accounts={accounts} onChange={setFilters} />}

        {empty && (
          <p className="mb-4">
            Add statements to a linked bank from Linked accounts to keep its statements here.{' '}
            <Link to="/clarion-app/plaid-integration/links">Go to Linked accounts</Link>
          </p>
        )}

        {groupByLink(accounts, links).map((group) => (
          <div key={group.key} className="mb-5" data-testid={`statement-link-${group.key}`}>
            <h2 className="title is-5 mb-1">{group.link?.institution_name ?? 'Unknown link'}</h2>
            <StatementSentence status={group.link?.status} />
            <div className="mt-3">
              {group.accounts.map((account) => (
                <StatementList key={account.account_id} account={account} />
              ))}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

export default Statements;
