import { useId } from 'react';
import type { StatementAccount, StatementLink } from '../types';

export interface StatementFilterValues {
  item_id?: string;
  account_id?: string;
}

export interface StatementFiltersProps {
  value: StatementFilterValues;
  links: StatementLink[];
  accounts: StatementAccount[];
  onChange: (next: StatementFilterValues) => void;
}

const linkName = (link: StatementLink) => link.institution_name ?? 'Unknown link';

/**
 * The Statements filter bar: a link and an account, built from the answer
 * itself. A select shows only when there is something to choose between, or a
 * choice is active (so it can be cleared). An account is named with its link,
 * so two accounts of one name stay apart.
 */
export function StatementFilters({ value, links, accounts, onChange }: StatementFiltersProps) {
  const id = useId();
  const showLinks = links.length > 1 || !!value.item_id;
  const showAccounts = accounts.length > 1 || !!value.account_id;
  if (!showLinks && !showAccounts) return null;

  const names = new Map(links.map((link) => [link.item_id, linkName(link)]));

  return (
    <div className="box is-flex is-flex-wrap-wrap is-align-items-flex-end is-gap-3" role="search">
      {showLinks && (
        <div className="field mb-0">
          <label className="label is-small" htmlFor={`${id}-link`}>Link</label>
          <div className="select is-small">
            <select
              id={`${id}-link`}
              value={value.item_id ?? ''}
              onChange={(e) => onChange({ item_id: e.target.value || undefined, account_id: undefined })}
            >
              <option value="">All links</option>
              {links.map((link) => (
                <option key={link.item_id} value={link.item_id}>{linkName(link)}</option>
              ))}
            </select>
          </div>
        </div>
      )}
      {showAccounts && (
        <div className="field mb-0">
          <label className="label is-small" htmlFor={`${id}-account`}>Account</label>
          <div className="select is-small">
            <select
              id={`${id}-account`}
              value={value.account_id ?? ''}
              onChange={(e) => onChange({ ...value, account_id: e.target.value || undefined })}
            >
              <option value="">All accounts</option>
              {accounts.map((account) => (
                <option key={account.account_id} value={account.account_id}>
                  {`${account.name ?? 'Unknown account'} (${(account.item_id !== null && names.get(account.item_id)) || 'Unknown link'})`}
                </option>
              ))}
            </select>
          </div>
        </div>
      )}
    </div>
  );
}

export default StatementFilters;
