import type { InvestmentAccountType } from '../types';
import { formatDateTime } from './formatting';
import { HoldingsTable } from './HoldingsTable';
import { InvestmentTransactionsList } from './InvestmentTransactionsList';
import { Money } from './Money';

const TRUNCATED = 'Only the first holdings Plaid reported are shown for this account.';

/** One investment account: what it is, its balance, when its holdings were last updated, and the holdings. */
export function InvestmentAccountCard({ account }: { account: InvestmentAccountType }) {
  const kind = [account.type, account.subtype].filter((part): part is string => !!part).join(' / ');
  const received = formatDateTime(account.holdings_received_at);

  return (
    <section className="box" data-testid={`investment-account-${account.id}`}>
      <div className="is-flex is-flex-wrap-wrap is-align-items-baseline is-column-gap-3">
        <h3 className="title is-6 mb-0">{account.name ?? 'Unknown account'}</h3>
        {account.mask && <span className="is-size-7 has-text-grey">••{account.mask}</span>}
        {kind && <span className="is-size-7 has-text-grey">{kind}</span>}
        {account.current_balance !== null && <Money value={account.current_balance} currency={account.currency_code} />}
        {account.link_removed && <span className="tag is-light">No longer updated</span>}
      </div>
      <p className="is-size-7 has-text-grey mb-2">{received ? `Holdings last updated ${received}` : 'Holdings not received yet'}</p>
      {account.holdings_truncated && <p className="is-size-7 has-text-warning-dark mb-2">{TRUNCATED}</p>}
      <HoldingsTable holdings={account.holdings} receivedAt={account.holdings_received_at} />
      <InvestmentTransactionsList accountId={account.id} />
    </section>
  );
}

export default InvestmentAccountCard;
