import type { HoldingType } from '../types';
import { formatDate, formatDecimal } from './formatting';
import { Money } from './Money';

const NOT_KNOWN = 'Not known';

function Known({ value, children }: { value: string | null; children: (value: string) => React.ReactNode }) {
  return value === null || value === undefined || value === '' ? <span className="has-text-grey">{NOT_KNOWN}</span> : <>{children(value)}</>;
}

/** The name a holding shows: the security's name, else its ticker, else "Unknown security". */
function securityName(holding: HoldingType): string {
  return holding.security?.name || holding.security?.ticker_symbol || 'Unknown security';
}

export interface HoldingsTableProps {
  holdings: HoldingType[];
  /** When the set was received; null means it never was. */
  receivedAt: string | null;
}

/**
 * One row per holding, each money value in the holding's own currency (an
 * unofficial code is shown as given) and every null as "Not known", never as
 * zero. Nothing here adds values up: there is no total row.
 */
export function HoldingsTable({ holdings, receivedAt }: HoldingsTableProps) {
  if (holdings.length === 0) {
    return <p className="has-text-grey">{receivedAt ? 'No holdings' : 'Holdings not received yet'}</p>;
  }

  return (
    <div className="table-container">
      <table className="table is-fullwidth is-narrow">
        <thead>
          <tr>
            <th>Security</th>
            <th>Ticker</th>
            <th>Type</th>
            <th>Quantity</th>
            <th>Price</th>
            <th>Price date</th>
            <th>Value</th>
            <th>Cost basis</th>
            <th>Currency</th>
          </tr>
        </thead>
        <tbody>
          {holdings.map((holding, index) => (
            <tr key={index}>
              <td>{securityName(holding)}</td>
              <td>
                <Known value={holding.security?.ticker_symbol ?? null}>{(v) => v}</Known>
              </td>
              <td>
                <Known value={holding.security?.type ?? null}>{(v) => v}</Known>
              </td>
              <td>
                <Known value={holding.quantity}>{formatDecimal}</Known>
              </td>
              <td>
                <Known value={holding.price}>{formatDecimal}</Known>
              </td>
              <td>
                <Known value={holding.price_as_of}>{formatDate}</Known>
              </td>
              <td>
                <Known value={holding.value}>{(v) => <Money value={v} currency={holding.currency_code} />}</Known>
              </td>
              <td>
                <Known value={holding.cost_basis}>{(v) => <Money value={v} currency={holding.currency_code} />}</Known>
              </td>
              <td>
                <Known value={holding.currency_code}>{(v) => v}</Known>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default HoldingsTable;
