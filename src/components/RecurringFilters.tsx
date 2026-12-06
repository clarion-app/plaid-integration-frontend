import { useId } from 'react';

export interface RecurringFilterValues {
  item_id?: string;
  account_id?: string;
  /** False hides ended streams. */
  showEnded: boolean;
}

export interface RecurringFilterLink {
  id: string;
  name: string;
  accounts: Array<{ id: string; name: string; mask?: string | null }>;
}

export interface RecurringFiltersProps {
  value: RecurringFilterValues;
  links: RecurringFilterLink[];
  onChange: (next: RecurringFilterValues) => void;
}

/**
 * The Recurring filter bar (FR-003): a link, an account of that link, and
 * whether ended streams are shown. Controlled: the screen keeps the values in
 * the URL and each change reports the whole next set.
 */
export function RecurringFilters({ value, links, onChange }: RecurringFiltersProps) {
  const id = useId();
  const chosen = links.find((link) => link.id === value.item_id);
  const accounts = chosen ? chosen.accounts : links.reduce<RecurringFilterLink['accounts']>((all, link) => all.concat(link.accounts), []);

  const setLink = (itemId: string) => {
    const next: RecurringFilterValues = { ...value, item_id: itemId || undefined };
    const target = links.find((link) => link.id === itemId);
    // An account that is not one of the chosen link's no longer applies.
    if (target && value.account_id && !target.accounts.some((account) => account.id === value.account_id)) {
      next.account_id = undefined;
    }
    onChange(next);
  };

  return (
    <div className="box is-flex is-flex-wrap-wrap is-align-items-flex-end is-gap-3" role="search">
      <div className="field mb-0">
        <label className="label is-small" htmlFor={`${id}-link`}>Link</label>
        <div className="select is-small">
          <select id={`${id}-link`} value={value.item_id ?? ''} onChange={(e) => setLink(e.target.value)}>
            <option value="">All links</option>
            {links.map((link) => (
              <option key={link.id} value={link.id}>
                {link.name}
              </option>
            ))}
          </select>
        </div>
      </div>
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
              <option key={account.id} value={account.id}>
                {account.mask ? `${account.name} ••${account.mask}` : account.name}
              </option>
            ))}
          </select>
        </div>
      </div>
      <div className="field mb-0">
        <label className="checkbox">
          <input
            type="checkbox"
            className="mr-1"
            checked={value.showEnded}
            onChange={(e) => onChange({ ...value, showEnded: e.target.checked })}
          />
          Show ended
        </label>
      </div>
    </div>
  );
}

export default RecurringFilters;
