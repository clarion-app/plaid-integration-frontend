import React from 'react';
import Money from './Money';
import { formatTimestamp } from './formatting';
import type { AccountType, Liability, LiabilityApr } from '../types';

const NOT_KNOWN = 'Not known';

const APR_LABELS: Record<string, string> = {
  purchase_apr: 'Purchase',
  cash_apr: 'Cash advance',
  balance_transfer_apr: 'Balance transfer',
  penalty_apr: 'Penalty',
  special: 'Special',
};

/**
 * A rate from its decimal string with only trailing zeros trimmed
 * ("15.240000" gives "15.24", "0.000000" gives "0"). The digits are never
 * parsed into a number, so a long rate is shown exactly.
 */
function rate(value: string | null): string | null {
  if (value === null || !/^-?\d+(\.\d+)?$/.test(value)) return null;
  if (!value.includes('.')) return value;
  const trimmed = value.replace(/0+$/, '').replace(/\.$/, '');
  return trimmed === '-0' ? '0' : trimmed;
}

/**
 * A calendar date (Y-m-d) as that same day, whatever the time zone: the
 * date is built and formatted in UTC so it never shifts.
 */
function calendarDate(value: string | null): string | null {
  const match = value === null ? null : /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (match === null) return null;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString('en-US', { timeZone: 'UTC', year: 'numeric', month: 'short', day: 'numeric' });
}

function Amount({ value, currency }: { value: string | null; currency: string | null }) {
  return value === null ? <>{NOT_KNOWN}</> : <Money value={value} currency={currency} />;
}

function Figure({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <span className="is-size-7">
      {label}: {children}
    </span>
  );
}

function AmountFigure({ label, value, currency }: { label: string; value: string | null; currency: string | null }) {
  return (
    <Figure label={label}>
      <Amount value={value} currency={currency} />
    </Figure>
  );
}

function TextFigure({ label, value }: { label: string; value: string | null }) {
  return <Figure label={label}>{value === null || value === '' ? NOT_KNOWN : value}</Figure>;
}

function DateFigure({ label, value }: { label: string; value: string | null }) {
  return <TextFigure label={label} value={calendarDate(value)} />;
}

/** An amount with the date it belongs to, e.g. "Last payment: $120.00 on Nov 20, 2026". */
function AmountOnDate({ label, amount, date, currency }: { label: string; amount: string | null; date: string | null; currency: string | null }) {
  const shown = calendarDate(date);
  return (
    <Figure label={label}>
      <Amount value={amount} currency={currency} />
      {shown !== null && <> on {shown}</>}
    </Figure>
  );
}

function RateFigure({ value, type }: { value: string | null; type: string | null }) {
  const shown = rate(value);
  return <Figure label="Interest rate">{shown === null ? NOT_KNOWN : `${shown} %${type ? ` ${type}` : ''}`}</Figure>;
}

function AprLine({ apr, currency }: { apr: LiabilityApr; currency: string | null }) {
  const label = APR_LABELS[apr.type] ?? apr.type;
  const shown = rate(apr.percentage);
  return (
    <span className="is-size-7">
      {shown === null ? `${label}: ${NOT_KNOWN}` : `${label}: ${shown} %`}
      {apr.balance_subject_to_apr !== null && (
        <>
          {' on '}
          <Money value={apr.balance_subject_to_apr} currency={currency} />
        </>
      )}
      {apr.interest_charge_amount !== null && (
        <>
          {' interest '}
          <Money value={apr.interest_charge_amount} currency={currency} />
        </>
      )}
    </span>
  );
}

function Overdue({ value }: { value: boolean | null }) {
  return <TextFigure label="Overdue" value={value === null ? null : value ? 'Yes' : 'No'} />;
}

function CreditLines({ liability, account }: { liability: Liability; account: AccountType }) {
  const currency = account.currency_code;
  return (
    <>
      <AmountOnDate label="Statement balance" amount={liability.last_statement_balance} date={liability.last_statement_issue_date} currency={currency} />
      <AmountFigure label="Minimum payment" value={liability.minimum_payment_amount} currency={currency} />
      <DateFigure label="Next due" value={liability.next_payment_due_date} />
      <AmountOnDate label="Last payment" amount={liability.last_payment_amount} date={liability.last_payment_date} currency={currency} />
      <Overdue value={liability.is_overdue} />
    </>
  );
}

function StudentLines({ liability, account }: { liability: Liability; account: AccountType }) {
  const currency = account.currency_code;
  return (
    <>
      <RateFigure value={liability.interest_rate_percentage} type={null} />
      <TextFigure label="Loan" value={liability.loan_name} />
      <TextFigure label="Status" value={liability.loan_status_type} />
      <TextFigure label="Repayment plan" value={liability.repayment_plan_description ?? liability.repayment_plan_type} />
      <AmountFigure label="Outstanding interest" value={liability.outstanding_interest_amount} currency={currency} />
      <AmountFigure label="Original principal" value={liability.origination_principal_amount} currency={currency} />
      <AmountFigure label="Balance" value={account.current_balance} currency={currency} />
      <DateFigure label="Expected payoff" value={liability.expected_payoff_date} />
      <CreditLines liability={liability} account={account} />
    </>
  );
}

function MortgageLines({ liability, account }: { liability: Liability; account: AccountType }) {
  const currency = account.currency_code;
  return (
    <>
      <RateFigure value={liability.interest_rate_percentage} type={liability.interest_rate_type} />
      <TextFigure label="Loan type" value={liability.loan_type_description} />
      <TextFigure label="Term" value={liability.loan_term} />
      <AmountFigure label="Original principal" value={liability.origination_principal_amount} currency={currency} />
      <AmountFigure label="Balance" value={account.current_balance} currency={currency} />
      <AmountFigure label="Escrow balance" value={liability.escrow_balance} currency={currency} />
      <DateFigure label="Maturity" value={liability.maturity_date} />
      <AmountFigure label="Monthly payment" value={liability.next_monthly_payment} currency={currency} />
      <DateFigure label="Next due" value={liability.next_payment_due_date} />
      <AmountFigure label="Past due" value={liability.past_due_amount} currency={currency} />
      <AmountFigure label="Late fee" value={liability.current_late_fee} currency={currency} />
      <AmountOnDate label="Last payment" amount={liability.last_payment_amount} date={liability.last_payment_date} currency={currency} />
    </>
  );
}

/**
 * The stored liability detail beside one account (contracts/frontend.md
 * §Links screen). Renders from the account alone: no store, no request.
 * Every amount is in the account's own currency and nothing is added across
 * accounts. A null value reads "Not known".
 */
export function LiabilityDetail({ account }: { account: AccountType }) {
  const liability = account.liability;
  if (liability === null || liability === undefined) return null;

  return (
    <div className="is-flex is-flex-wrap-wrap is-column-gap-4" data-testid={`liability-${account.id}`}>
      {liability.kind === 'credit' &&
        liability.aprs.map((apr, index) => <AprLine key={index} apr={apr} currency={account.currency_code} />)}
      {liability.kind === 'credit' && <CreditLines liability={liability} account={account} />}
      {liability.kind === 'student' && <StudentLines liability={liability} account={account} />}
      {liability.kind === 'mortgage' && <MortgageLines liability={liability} account={account} />}
      <span className="is-size-7 has-text-grey">Last updated {formatTimestamp(liability.received_at)}</span>
    </div>
  );
}

export default LiabilityDetail;
