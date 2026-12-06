import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useGetInvestmentsQuery } from './plaidIntegrationApi';
import { InvestmentAccountCard } from './components/InvestmentAccountCard';
import { InvestmentFilters, type InvestmentFilterValues } from './components/InvestmentFilters';
import { InvestmentSentence } from './components/InvestmentSentence';
import type { InvestmentAccountType, InvestmentLinkType, InvestmentQueryArgs } from './types';

/**
 * Investments (the holdings of each investment account). Route element: takes
 * no props.
 *
 * Reads only the local node through GET /investments, so it works offline and
 * never asks Plaid. Every value is shown in its own currency; nothing here
 * adds values up, so no total or subtotal exists. Every sentence about a link
 * comes from the server.
 */

interface Group {
  key: string;
  link: InvestmentLinkType | null;
  accounts: InvestmentAccountType[];
}

/** The accounts under their link, in the server's order; an account whose link has not arrived goes under "Unknown link". */
function groupByLink(accounts: InvestmentAccountType[], links: InvestmentLinkType[]): Group[] {
  const groups: Group[] = links.map((link) => ({
    key: link.item_id,
    link,
    accounts: accounts.filter((account) => account.item_id === link.item_id),
  }));
  const listed = new Set(links.map((link) => link.item_id));
  const orphans = accounts.filter((account) => !listed.has(account.item_id));
  if (orphans.length > 0) groups.push({ key: 'unknown', link: null, accounts: orphans });

  return groups.filter((group) => group.accounts.length > 0 || (group.link !== null && group.link.state !== 'not_applicable' && !!group.link.message));
}

export function Investments() {
  const [filters, setFilters] = useState<InvestmentFilterValues>({});

  const args: InvestmentQueryArgs = {};
  if (filters.item_id) args.item_id = filters.item_id;
  if (filters.account_id) args.account_id = filters.account_id;

  const { data, isLoading, isError } = useGetInvestmentsQuery(Object.keys(args).length === 0 ? undefined : args, {
    // Going back to a filter set seen a moment ago asks again: the list is
    // the server's stored view, cheap to read, and must not be stale.
    refetchOnMountOrArgChange: true,
  });

  const accounts = data?.data ?? [];
  const links = data?.links ?? [];
  const loaded = !isLoading && data !== undefined;
  const offered = links.some((link) => link.consent_offered || link.state === 'not_consented');
  const empty = loaded && accounts.length === 0 && !filters.item_id && !filters.account_id;

  return (
    <section className="section">
      <div className="container">
        <h1 className="title">Investments</h1>

        {isLoading && <p className="has-text-grey">Loading…</p>}
        {isError && !data && (
          <div role="alert" className="notification is-danger is-light">
            Investments could not be loaded.
          </div>
        )}
        {isError && data && (
          <div role="status" className="notification is-warning is-light">
            Showing saved investments; Clarion could not refresh them just now.
          </div>
        )}

        {loaded && <InvestmentFilters value={filters} links={links} accounts={accounts} onChange={setFilters} />}

        {empty && (
          <div className="mb-4">
            <p>You have no investment accounts yet.</p>
            {offered && (
              <p>
                Add investment details to a link on the Linked accounts screen.{' '}
                <Link to="/clarion-app/plaid-integration/links">Go to Linked accounts</Link>
              </p>
            )}
          </div>
        )}

        {groupByLink(accounts, links).map((group) => (
          <div key={group.key} className="mb-5" data-testid={`investment-link-${group.key}`}>
            <h2 className="title is-5 mb-1">{group.link?.institution_name ?? 'Unknown link'}</h2>
            <InvestmentSentence status={group.link ?? undefined} />
            <div className="mt-3">
              {group.accounts.map((account) => (
                <InvestmentAccountCard key={account.id} account={account} />
              ))}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

export default Investments;
