import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { LiabilityDetail } from './LiabilityDetail';
import { formatTimestamp } from './formatting';
import { fixtures } from '../testing/fakeBackend';
import type { AccountType } from '../types';

vi.mock('../config', async () => (await import('../testing/fakeBackend')).configMock());

/**
 * The liability detail beside an account (contracts/frontend.md §Links
 * screen, §Tests; FR-001 to FR-005; US1 scenarios 1 to 4 and 6). It renders
 * from the Account object alone: no store, no request. TZ is fixed to
 * America/Los_Angeles in src/test-setup.ts.
 *
 * The component takes one prop, `account` (it needs the liability, the
 * account's currency and, for a student loan or a mortgage, the account's
 * own balance). Each figure is one element reading "{Label}: {value}", as the
 * limit and utilisation lines of the Links screen do, so a line is found by
 * its label and read as a whole.
 */

type Props = Record<string, unknown>;

function account(liability: Record<string, unknown> | null, overrides: Props = {}): AccountType {
  return fixtures.account({
    id: 'acc-uuid-card',
    name: 'Platypus Card',
    type: 'credit',
    subtype: 'credit card',
    current_balance: '1542.3300',
    available_balance: null,
    credit_limit: '5000.0000',
    credit_utilization: 31,
    liability,
    ...overrides,
  }) as unknown as AccountType;
}

const student = (liability: Props = {}, overrides: Props = {}) =>
  account(fixtures.studentLiability(liability), { name: 'Platypus Student Loan', type: 'loan', subtype: 'student', current_balance: '17000.0000', credit_limit: null, credit_utilization: null, ...overrides });

const mortgage = (liability: Props = {}, overrides: Props = {}) =>
  account(fixtures.mortgageLiability(liability), { name: 'Platypus Mortgage', type: 'loan', subtype: 'mortgage', current_balance: '300000.0000', currency_code: 'CAD', credit_limit: null, credit_utilization: null, ...overrides });

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** The calendar date `iso` (Y-m-d) as any ordinary rendering of that very day: "Dec 23, 2026", "12/23/2026", "2026-12-23", "23 Dec 2026". */
function onDay(iso: string): RegExp {
  const [y, m, d] = iso.split('-').map(Number);
  const month = MONTHS[m - 1];
  return new RegExp(
    `(${month}[a-z]*\\.? ${d},? ${y})|(\\b${m}/${d}/${y})|(${iso})|(\\b${d} ${month}[a-z]* ${y})`,
  );
}

/** The one element whose text starts "{label}:". */
function line(label: string): HTMLElement {
  return screen.getByText(new RegExp(`^${label}:`));
}

describe('LiabilityDetail', () => {
  it('renders nothing for an account without liability detail', () => {
    const { container } = render(<LiabilityDetail account={account(null)} />);

    expect(container).toBeEmptyDOMElement();
  });

  describe('a credit card', () => {
    it('lists every APR as "{label}: {percentage} %", each with its balance and interest when given, in the order sent', () => {
      render(<LiabilityDetail account={account(fixtures.creditLiability())} />);

      const aprs = screen.getAllByText(/^(Purchase|Special): [0-9.]+ %/);
      expect(aprs.map((el) => (el.textContent ?? '').match(/^[^%]+%/)?.[0])).toEqual([
        'Purchase: 15.24 %',
        'Special: 0 %',
        'Special: 9.99 %',
      ]);
      expect(screen.getByText(/^Purchase: 15\.24 %/)).toHaveTextContent(/on \$1,200\.00/);
      expect(screen.getByText(/^Purchase: 15\.24 %/)).toHaveTextContent(/interest \$15\.21/);
      expect(screen.getByText(/^Special: 0 %/)).toHaveTextContent(/on \$300\.50/);
      expect(screen.getByText(/^Special: 9\.99 %/)).toHaveTextContent(/interest \$0\.66/);
    });

    it('lists two APRs of the same type separately and shows an APR without a balance or a charge as the rate alone', () => {
      render(
        <LiabilityDetail
          account={account(fixtures.creditLiability({
            aprs: [
              fixtures.liabilityApr({ type: 'cash_apr', percentage: '27.990000' }),
              fixtures.liabilityApr({ type: 'cash_apr', percentage: '27.990000' }),
            ],
          }))}
        />,
      );

      const rows = screen.getAllByText(/^Cash advance: 27\.99 %/);
      expect(rows).toHaveLength(2);
      for (const row of rows) {
        expect(row.textContent).toBe('Cash advance: 27.99 %');
        expect(row).not.toHaveTextContent(/\bon\b/);
        expect(row).not.toHaveTextContent(/interest/);
      }
    });

    it.each([
      ['purchase_apr', 'Purchase'],
      ['cash_apr', 'Cash advance'],
      ['balance_transfer_apr', 'Balance transfer'],
      ['penalty_apr', 'Penalty'],
      ['special', 'Special'],
      ['introductory_apr', 'introductory_apr'],
    ])('shows the APR type %s as "%s"', (type, label) => {
      render(<LiabilityDetail account={account(fixtures.creditLiability({ aprs: [fixtures.liabilityApr({ type, percentage: '4.500000' })] }))} />);

      expect(screen.getByText(`${label}: 4.5 %`)).toBeInTheDocument();
    });

    it('shows the statement, the minimum payment, the next due date, the last payment and the overdue answer', () => {
      render(<LiabilityDetail account={account(fixtures.creditLiability())} />);

      expect(line('Statement balance')).toHaveTextContent('$1,542.33');
      expect(line('Statement balance')).toHaveTextContent(onDay('2026-11-28'));
      expect(line('Minimum payment')).toHaveTextContent('$35.00');
      expect(line('Next due')).toHaveTextContent(onDay('2026-12-23'));
      expect(line('Last payment')).toHaveTextContent('$120.00');
      expect(line('Last payment')).toHaveTextContent(onDay('2026-11-20'));
      expect(line('Overdue')).toHaveTextContent('Overdue: No');
    });

    it.each([
      [true, 'Overdue: Yes'],
      [false, 'Overdue: No'],
      [null, 'Overdue: Not known'],
    ])('shows is_overdue %s as "%s"', (isOverdue, text) => {
      render(<LiabilityDetail account={account(fixtures.creditLiability({ is_overdue: isOverdue }))} />);

      expect(line('Overdue')).toHaveTextContent(text);
    });

    it('shows "Not known" for every value Plaid did not give', () => {
      render(
        <LiabilityDetail
          account={account(fixtures.creditLiability({
            aprs: [],
            is_overdue: null,
            last_payment_amount: null,
            last_payment_date: null,
            last_statement_balance: null,
            last_statement_issue_date: null,
            minimum_payment_amount: null,
            next_payment_due_date: null,
          }))}
        />,
      );

      for (const label of ['Statement balance', 'Minimum payment', 'Next due', 'Last payment', 'Overdue']) {
        expect(line(label), label).toHaveTextContent('Not known');
      }
      expect(document.body.textContent).not.toMatch(/null|undefined|NaN|Invalid/);
    });

    it('shows an APR whose rate is missing as "Not known" rather than as a number', () => {
      render(<LiabilityDetail account={account(fixtures.creditLiability({ aprs: [fixtures.liabilityApr({ percentage: null })] }))} />);

      expect(screen.getByText(/^Purchase:/)).toHaveTextContent('Purchase: Not known');
      expect(document.body.textContent).not.toMatch(/null|NaN/);
    });
  });

  describe('a student loan', () => {
    it('shows every field of the loan, the account balance as "Balance", and each amount in the account currency', () => {
      render(<LiabilityDetail account={student()} />);

      expect(line('Interest rate')).toHaveTextContent('Interest rate: 5.25 %');
      expect(line('Loan')).toHaveTextContent('Fixture Direct Loan');
      expect(line('Status')).toHaveTextContent(/repayment/i);
      expect(line('Repayment plan')).toHaveTextContent('Standard repayment');
      expect(line('Outstanding interest')).toHaveTextContent('$310.75');
      expect(line('Original principal')).toHaveTextContent('$20,000.00');
      expect(line('Balance')).toHaveTextContent('Balance: $17,000.00');
      expect(line('Expected payoff')).toHaveTextContent(onDay('2034-06-30'));
      expect(line('Minimum payment')).toHaveTextContent('$250.00');
      expect(line('Next due')).toHaveTextContent(onDay('2026-12-15'));
      expect(line('Last payment')).toHaveTextContent('$250.00');
      expect(line('Last payment')).toHaveTextContent(onDay('2026-11-15'));
      expect(line('Statement balance')).toHaveTextContent('$18,250.40');
      expect(line('Statement balance')).toHaveTextContent(onDay('2026-11-01'));
      expect(line('Overdue')).toHaveTextContent('Overdue: No');
    });

    it('shows "Not known" for every value Plaid did not give', () => {
      render(
        <LiabilityDetail
          account={student({
            is_overdue: null,
            interest_rate_percentage: null,
            loan_name: null,
            loan_status_type: null,
            repayment_plan_type: null,
            repayment_plan_description: null,
            outstanding_interest_amount: null,
            origination_principal_amount: null,
            expected_payoff_date: null,
            minimum_payment_amount: null,
            next_payment_due_date: null,
            last_payment_amount: null,
            last_payment_date: null,
            last_statement_balance: null,
            last_statement_issue_date: null,
          })}
        />,
      );

      for (const label of [
        'Interest rate', 'Loan', 'Status', 'Repayment plan', 'Outstanding interest', 'Original principal',
        'Expected payoff', 'Minimum payment', 'Next due', 'Last payment', 'Statement balance', 'Overdue',
      ]) {
        expect(line(label), label).toHaveTextContent('Not known');
      }
      expect(line('Balance'), 'the account\'s own balance is still shown').toHaveTextContent('$17,000.00');
    });
  });

  describe('a mortgage', () => {
    it('shows every field of the mortgage in the account currency (CAD here), never in dollars', () => {
      render(<LiabilityDetail account={mortgage()} />);

      expect(line('Interest rate')).toHaveTextContent(/3\.875 %.*fixed/i);
      expect(line('Loan type')).toHaveTextContent('conventional');
      expect(line('Term')).toHaveTextContent('30 year');
      expect(line('Original principal')).toHaveTextContent('CA$350,000.00');
      expect(line('Balance')).toHaveTextContent('Balance: CA$300,000.00');
      expect(line('Escrow balance')).toHaveTextContent('CA$2,450.10');
      expect(line('Maturity')).toHaveTextContent(onDay('2051-01-01'));
      expect(line('Monthly payment')).toHaveTextContent('CA$1,850.00');
      expect(line('Next due')).toHaveTextContent(onDay('2027-01-01'));
      expect(line('Past due')).toHaveTextContent('CA$0.00');
      expect(line('Late fee')).toHaveTextContent('CA$0.00');
      expect(line('Last payment')).toHaveTextContent('CA$1,850.00');
      expect(line('Last payment')).toHaveTextContent(onDay('2026-12-01'));
    });

    it('shows "Not known" for every value Plaid did not give', () => {
      render(
        <LiabilityDetail
          account={mortgage({
            interest_rate_percentage: null,
            interest_rate_type: null,
            loan_type_description: null,
            loan_term: null,
            origination_principal_amount: null,
            escrow_balance: null,
            maturity_date: null,
            next_monthly_payment: null,
            next_payment_due_date: null,
            past_due_amount: null,
            current_late_fee: null,
            last_payment_amount: null,
            last_payment_date: null,
          })}
        />,
      );

      for (const label of [
        'Interest rate', 'Loan type', 'Term', 'Original principal', 'Escrow balance', 'Maturity',
        'Monthly payment', 'Next due', 'Past due', 'Late fee', 'Last payment',
      ]) {
        expect(line(label), label).toHaveTextContent('Not known');
      }
    });
  });

  describe('currency, rates, dates, freshness', () => {
    it('formats each account in its own currency and adds no figure across accounts', () => {
      render(
        <>
          <LiabilityDetail account={account(fixtures.creditLiability(), { currency_code: 'EUR' })} />
          <LiabilityDetail account={student()} />
          <LiabilityDetail account={mortgage()} />
        </>,
      );

      expect(screen.getAllByText(/^Statement balance:/)[0]).toHaveTextContent('€1,542.33');
      expect(screen.getAllByText(/^Statement balance:/)[1]).toHaveTextContent('$18,250.40');
      expect(document.body.textContent).not.toMatch(/total|combined|net |sum of/i);
      // 1,542.33 + 18,250.40 = 19,792.73; nothing may show a sum.
      expect(document.body.textContent).not.toContain('19,792.73');
      expect(document.body.textContent).not.toContain('19792.73');
    });

    it.each([
      ['15.240000', '15.24'],
      ['0.000000', '0'],
      ['100.000000', '100'],
      ['10.500000', '10.5'],
      ['123.456789', '123.456789'],
      ['0.000010', '0.00001'],
      ['9.990000', '9.99'],
      // Past what a number holds exactly: the digits are never parsed.
      ['0.0000001', '0.0000001'],
      ['12345678901234567.500000', '12345678901234567.5'],
    ])('renders the rate %s as %s from the decimal string, trimming only trailing zeros', (rate, shown) => {
      render(<LiabilityDetail account={student({ interest_rate_percentage: rate })} />);

      expect(line('Interest rate').textContent).toMatch(new RegExp(`^Interest rate: ${shown.replace('.', '\\.')} %`));
    });

    it('renders an APR rate the same way', () => {
      render(<LiabilityDetail account={account(fixtures.creditLiability({ aprs: [fixtures.liabilityApr({ percentage: '100.000000' })] }))} />);

      expect(screen.getByText(/^Purchase:/).textContent).toBe('Purchase: 100 %');
    });

    it('shows a date as the same calendar day in a time zone behind UTC (America/Los_Angeles)', () => {
      expect(process.env.TZ, 'premise: the suite runs behind UTC').toBe('America/Los_Angeles');
      render(<LiabilityDetail account={account(fixtures.creditLiability({ next_payment_due_date: '2026-12-23', last_payment_date: '2027-01-01' }))} />);

      expect(line('Next due')).toHaveTextContent(onDay('2026-12-23'));
      expect(line('Next due')).not.toHaveTextContent(onDay('2026-12-22'));
      expect(line('Last payment')).toHaveTextContent(onDay('2027-01-01'));
      expect(line('Last payment')).not.toHaveTextContent(onDay('2026-12-31'));
    });

    it('shows "Last updated" with the time the detail was received, in the local zone', () => {
      render(<LiabilityDetail account={account(fixtures.creditLiability({ received_at: '2026-12-06T09:00:00Z' }))} />);

      expect(screen.getByText(/^Last updated/)).toHaveTextContent(`Last updated ${formatTimestamp('2026-12-06T09:00:00Z')}`);
    });
  });
});
