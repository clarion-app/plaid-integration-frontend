import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';

/**
 * <StatementList account={...} />: one account's name, mask and statements,
 * as the server sent them. It reads nothing but its prop, so it renders with
 * no store and no router. Found by roles and the sentences the server sends;
 * the markup is not fixed.
 */

import { StatementList } from './StatementList';
import { statement, statementAccount, statementIn } from '../testing/statementFixtures';

const flat = (element: Element | null): string => (element?.textContent ?? '').replace(/\s+/g, ' ').trim();

const ID_A = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
const ID_B = '3f2504e0-4f89-41d3-9a0c-0305e82c3302';
const ID_C = '3f2504e0-4f89-41d3-9a0c-0305e82c3303';

describe('StatementList: the account', () => {
  it('names the account with its kind and mask, "Checking ··0000"', () => {
    render(<StatementList account={statementAccount()} />);

    expect(flat(document.body)).toContain('Checking ··0000');
  });

  it('shows the account name alone when it has no mask, and neither "null" nor "undefined" for any missing part', () => {
    render(<StatementList account={statementAccount({ mask: null, subtype: null })} />);

    expect(flat(document.body)).toContain('Checking');
    expect(flat(document.body)).not.toContain('··');
    expect(flat(document.body)).not.toMatch(/null|undefined/);
  });

  it('renders an account a peer has not replicated (every account field null) without throwing, and still lists its statements', () => {
    render(<StatementList account={statementAccount({ item_id: null, name: null, mask: null, type: null, subtype: null, statements: [statement({ id: ID_A })] })} />);

    expect(flat(document.body)).toContain('March 2026');
    expect(flat(document.body)).not.toMatch(/null|undefined/);
  });

  it('says "No statements" for an account with none', () => {
    render(<StatementList account={statementAccount({ statements: [] })} />);

    expect(screen.getByText('No statements')).toBeInTheDocument();
  });

  it('does not say "No statements" for an account that has some', () => {
    render(<StatementList account={statementAccount()} />);

    expect(screen.queryByText('No statements')).not.toBeInTheDocument();
  });
});

describe('StatementList: each statement', () => {
  it('shows the period as a month and year, "March 2026", and "Period not known" for a statement with none', () => {
    render(<StatementList account={statementAccount({ statements: [
      statement({ id: ID_A, period: { year: 2026, month: 3 } }),
      statement({ id: ID_B, period: null, posted_on: null }),
    ] })} />);

    expect(screen.getByText(/March 2026/)).toBeInTheDocument();
    expect(screen.getByText(/Period not known/)).toBeInTheDocument();
  });

  it('shows "Issued 1 Apr 2026" only when the statement has a posted date', () => {
    render(<StatementList account={statementAccount({ statements: [
      statement({ id: ID_A, period: { year: 2026, month: 3 }, posted_on: '2026-04-01' }),
      statement({ id: ID_B, period: { year: 2026, month: 2 }, posted_on: null }),
    ] })} />);

    expect(screen.getAllByText(/Issued /)).toHaveLength(1);
    expect(screen.getByText(/Issued 1 Apr 2026/)).toBeInTheDocument();
  });

  it('lists the statements in the order the server sent them, newest first', () => {
    render(<StatementList account={statementAccount({ statements: [
      statement({ id: ID_A, period: { year: 2026, month: 3 } }),
      statement({ id: ID_B, period: { year: 2026, month: 2 } }),
      statement({ id: ID_C, period: { year: 2025, month: 12 } }),
    ] })} />);

    const text = flat(document.body);
    expect(text.indexOf('March 2026')).toBeGreaterThanOrEqual(0);
    expect(text.indexOf('March 2026')).toBeLessThan(text.indexOf('February 2026'));
    expect(text.indexOf('February 2026')).toBeLessThan(text.indexOf('December 2025'));
  });

  it.each([
    ['waiting', 'This statement is waiting to be downloaded.'],
    ['retrying', 'This statement will be downloaded again later.'],
    ['refused', 'This statement could not be stored because it is too large.'],
    ['elsewhere', 'This statement is kept on the node where this link was made.'],
    ['removed', 'This statement was not downloaded and is no longer updated because the link was removed.'],
  ])('shows the server\'s sentence for a %s document, exactly once', (state, sentence) => {
    render(<StatementList account={statementAccount({ statements: [statementIn(state, ID_A)] })} />);

    expect(screen.getAllByText(sentence)).toHaveLength(1);
  });

  it('shows no sentence for a stored document', () => {
    render(<StatementList account={statementAccount({ statements: [statementIn('stored', ID_A)] })} />);

    expect(screen.queryByText(/waiting to be downloaded|downloaded again|too large|kept on the node|link was removed/)).not.toBeInTheDocument();
    expect(screen.getByText(/March 2026/)).toBeInTheDocument();
  });

  it('shows a sentence for each statement whose document is not stored, and only for those', () => {
    render(<StatementList account={statementAccount({ statements: [
      statementIn('waiting', ID_A, { period: { year: 2026, month: 3 } }),
      statementIn('refused', ID_B, { period: { year: 2026, month: 2 } }),
      statementIn('stored', ID_C, { period: { year: 2026, month: 1 } }),
    ] })} />);

    expect(screen.getAllByText('This statement is waiting to be downloaded.')).toHaveLength(1);
    expect(screen.getAllByText('This statement could not be stored because it is too large.')).toHaveLength(1);
    expect(screen.getByText(/January 2026/)).toBeInTheDocument();
  });
});

describe('StatementList: no document link yet', () => {
  it('has no Open or Download link for a stored, openable statement, and never shows a file name', () => {
    render(<StatementList account={statementAccount({ statements: [statementIn('stored', ID_A)] })} />);

    expect(screen.queryByRole('link', { name: /open|download/i })).not.toBeInTheDocument();
    expect(document.querySelector('a[href*="document"]')).toBeNull();
    expect(document.body.textContent).not.toMatch(/\.pdf|\.cps/);
  });
});
