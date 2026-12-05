import { useEffect, useId, useRef, useState } from 'react';
import type { PaymentChannel } from '../types';

/**
 * The transaction filter bar (FR-015, FR-016). Controlled: the screen owns the
 * values (they live in the URL) and every change is reported as the whole next
 * set of filters. The account, dates and amounts report on each change; the
 * search box keeps its own text and reports once typing has paused.
 *
 * Amounts are kept and reported as the text typed, never as a Number; the
 * server compares them as decimals.
 */

export interface TransactionFilterValues {
  account_id?: string;
  from?: string;
  to?: string;
  min_amount?: string;
  max_amount?: string;
  q?: string;
  payment_channel?: PaymentChannel;
}

export interface TransactionFilterAccount {
  id: string;
  name: string;
  mask?: string | null;
}

export interface TransactionFiltersProps {
  value: TransactionFilterValues;
  accounts: TransactionFilterAccount[];
  onChange: (next: TransactionFilterValues) => void;
}

/** How long the search box waits after the last keystroke before reporting. */
export const SEARCH_DEBOUNCE_MS = 350;

function accountLabel(account: TransactionFilterAccount): string {
  return account.mask ? `${account.name} ••${account.mask}` : account.name;
}

export function TransactionFilters({ value, accounts, onChange }: TransactionFiltersProps) {
  const [searchText, setSearchText] = useState(value.q ?? '');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // The debounced report must use the filters as they are when it fires, not
  // as they were at the keystroke.
  const latest = useRef({ value, onChange });
  latest.current = { value, onChange };

  // A q set from outside (the URL, a reset) replaces the box's text.
  useEffect(() => {
    setSearchText(value.q ?? '');
  }, [value.q]);

  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current);
    },
    [],
  );

  const set = (key: keyof TransactionFilterValues, next: string) => {
    onChange({ ...value, [key]: next } as TransactionFilterValues);
  };

  const onSearch = (next: string) => {
    setSearchText(next);
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      timer.current = null;
      const { value: current, onChange: report } = latest.current;
      if ((current.q ?? '') !== next) report({ ...current, q: next });
    }, SEARCH_DEBOUNCE_MS);
  };

  const id = useId();

  return (
    <div className="box is-flex is-flex-wrap-wrap is-align-items-flex-end is-gap-3" role="search">
      <div className="field mb-0">
        <label className="label is-small" htmlFor={`${id}-account`}>Account</label>
        <div className="select is-small">
        <select
          id={`${id}-account`}
          value={value.account_id ?? ''}
          onChange={(e) => set('account_id', e.target.value)}
        >
          <option value="">All accounts</option>
          {accounts.map((account) => (
            <option key={account.id} value={account.id}>
              {accountLabel(account)}
            </option>
          ))}
        </select>
        </div>
      </div>
      <div className="field mb-0">
        <label className="label is-small" htmlFor={`${id}-from`}>From</label>
        <input id={`${id}-from`} type="date" className="input is-small" value={value.from ?? ''} onChange={(e) => set('from', e.target.value)} />
      </div>
      <div className="field mb-0">
        <label className="label is-small" htmlFor={`${id}-to`}>To</label>
        <input id={`${id}-to`} type="date" className="input is-small" value={value.to ?? ''} onChange={(e) => set('to', e.target.value)} />
      </div>
      <div className="field mb-0">
        <label className="label is-small" htmlFor={`${id}-min`}>Min amount</label>
        <input
          id={`${id}-min`}
          type="text"
          inputMode="decimal"
          className="input is-small" style={{ width: '7rem' }}
          value={value.min_amount ?? ''}
          onChange={(e) => set('min_amount', e.target.value)}
        />
      </div>
      <div className="field mb-0">
        <label className="label is-small" htmlFor={`${id}-max`}>Max amount</label>
        <input
          id={`${id}-max`}
          type="text"
          inputMode="decimal"
          className="input is-small" style={{ width: '7rem' }}
          value={value.max_amount ?? ''}
          onChange={(e) => set('max_amount', e.target.value)}
        />
      </div>
      <div className="field mb-0">
        <label className="label is-small" htmlFor={`${id}-channel`}>Payment channel</label>
        <div className="select is-small">
          <select
            id={`${id}-channel`}
            value={value.payment_channel ?? ''}
            onChange={(e) => set('payment_channel', e.target.value)}
          >
            <option value="">All</option>
            <option value="online">Online</option>
            <option value="in_store">In store</option>
            <option value="other">Other</option>
          </select>
        </div>
      </div>
      <div className="field mb-0">
        <label className="label is-small" htmlFor={`${id}-q`}>Search</label>
        <input id={`${id}-q`} type="search" className="input is-small" value={searchText} onChange={(e) => onSearch(e.target.value)} />
      </div>
    </div>
  );
}

export default TransactionFilters;
