/**
 * The transaction filter bar (FR-015, FR-016). T061 stub: the types are
 * fixed by the tests; the component is implemented in T062.
 */

export interface TransactionFilterValues {
  account_id?: string;
  from?: string;
  to?: string;
  min_amount?: string;
  max_amount?: string;
  q?: string;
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

export function TransactionFilters(_props: TransactionFiltersProps) {
  return null;
}

export default TransactionFilters;
