import React, { useState } from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { TransactionFilters, type TransactionFilterValues } from './TransactionFilters';

/**
 * T060 — the filter bar on its own (contracts/api.md §GET /transactions;
 * FR-015, FR-016). It is controlled: the screen owns the values (they live in
 * the URL) and the bar reports each change as the whole next set of filters.
 * Search is debounced: typing does not report every keystroke.
 */

const accounts = [
  { id: 'acc-uuid-1', name: 'Checking', mask: '0000' },
  { id: 'acc-uuid-2', name: 'Travel Card', mask: '4444' },
];

/** A parent that owns the values, as Transactions does. */
function Harness({ initial = {}, spy }: { initial?: TransactionFilterValues; spy: (next: TransactionFilterValues) => void }) {
  const [value, setValue] = useState<TransactionFilterValues>(initial);
  return (
    <TransactionFilters
      value={value}
      accounts={accounts}
      onChange={(next) => {
        spy(next);
        setValue(next);
      }}
    />
  );
}

const last = (spy: ReturnType<typeof vi.fn>) => spy.mock.calls[spy.mock.calls.length - 1]?.[0] as TransactionFilterValues | undefined;

describe('TransactionFilters', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('lists every account under "All accounts" and reports the chosen account id', async () => {
    const spy = vi.fn();
    render(<Harness spy={spy} />);

    const select = screen.getByLabelText(/^account$/i) as HTMLSelectElement;
    const labels = Array.from(select.options).map((o) => o.textContent ?? '');
    expect(labels[0]).toMatch(/all accounts/i);
    expect(labels.some((l) => l.includes('Checking'))).toBe(true);
    expect(labels.some((l) => l.includes('Travel Card'))).toBe(true);

    await userEvent.setup().selectOptions(select, 'acc-uuid-2');
    expect(last(spy)).toEqual(expect.objectContaining({ account_id: 'acc-uuid-2' }));

    await userEvent.setup().selectOptions(select, select.options[0]);
    expect(last(spy)?.account_id ?? '').toBe('');
  });

  it('reports the date range and amount bounds, keeping the other filters', async () => {
    const spy = vi.fn();
    render(<Harness spy={spy} initial={{ account_id: 'acc-uuid-1' }} />);

    fireEvent.change(screen.getByLabelText(/^from$/i), { target: { value: '2026-11-01' } });
    fireEvent.change(screen.getByLabelText(/^to$/i), { target: { value: '2026-11-30' } });
    const user = userEvent.setup();
    await user.type(screen.getByLabelText(/^min amount$/i), '20');
    await user.type(screen.getByLabelText(/^max amount$/i), '50.5');

    expect(last(spy)).toEqual(
      expect.objectContaining({
        account_id: 'acc-uuid-1',
        from: '2026-11-01',
        to: '2026-11-30',
        min_amount: '20',
        max_amount: '50.5',
      }),
    );
  });

  it('debounces the search box: one report after typing stops, not one per keystroke', async () => {
    vi.useFakeTimers();
    const spy = vi.fn();
    render(<Harness spy={spy} initial={{ from: '2026-11-01' }} />);

    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    await user.type(screen.getByLabelText(/^search$/i), 'cof');

    const withQ = () => spy.mock.calls.map((c) => c[0] as TransactionFilterValues).filter((v) => v.q !== undefined && v.q !== '');
    expect(withQ()).toEqual([]);

    await act(async () => {
      vi.advanceTimersByTime(1000);
    });

    expect(withQ()).toHaveLength(1);
    expect(withQ()[0]).toEqual(expect.objectContaining({ q: 'cof', from: '2026-11-01' }));
  });

  it('shows the values it is given (filters restored from the URL)', () => {
    render(
      <TransactionFilters
        accounts={accounts}
        onChange={() => {}}
        value={{ account_id: 'acc-uuid-2', from: '2026-01-01', to: '2026-02-01', min_amount: '5', max_amount: '9', q: 'coffee' }}
      />,
    );

    expect((screen.getByLabelText(/^account$/i) as HTMLSelectElement).value).toBe('acc-uuid-2');
    expect((screen.getByLabelText(/^from$/i) as HTMLInputElement).value).toBe('2026-01-01');
    expect((screen.getByLabelText(/^to$/i) as HTMLInputElement).value).toBe('2026-02-01');
    expect((screen.getByLabelText(/^min amount$/i) as HTMLInputElement).value).toBe('5');
    expect((screen.getByLabelText(/^max amount$/i) as HTMLInputElement).value).toBe('9');
    expect((screen.getByLabelText(/^search$/i) as HTMLInputElement).value).toBe('coffee');
  });

  it('offers a "Payment channel" select with All, Online, In store and Other', () => {
    render(<Harness spy={vi.fn()} />);

    const select = screen.getByLabelText(/^payment channel$/i) as HTMLSelectElement;
    expect(select.tagName).toBe('SELECT');
    expect(Array.from(select.options).map((o) => o.textContent)).toEqual(['All', 'Online', 'In store', 'Other']);
    expect(Array.from(select.options).map((o) => o.value)).toEqual(['', 'online', 'in_store', 'other']);
    expect(select.value).toBe('');
  });

  it('reports the chosen channel with the other filters kept, and All clears it', async () => {
    const spy = vi.fn();
    render(<Harness spy={spy} initial={{ account_id: 'acc-uuid-1', q: 'coffee' }} />);
    const select = screen.getByLabelText(/^payment channel$/i) as HTMLSelectElement;
    const user = userEvent.setup();

    await user.selectOptions(select, 'in_store');
    expect(last(spy)).toEqual(expect.objectContaining({ payment_channel: 'in_store', account_id: 'acc-uuid-1', q: 'coffee' }));
    expect(select.value).toBe('in_store');

    await user.selectOptions(select, 'online');
    expect(last(spy)?.payment_channel).toBe('online');

    await user.selectOptions(select, select.options[0]);
    expect(last(spy)?.payment_channel ?? '').toBe('');
    expect(last(spy)).toEqual(expect.objectContaining({ account_id: 'acc-uuid-1' }));
  });

  it('shows the channel it is given (restored from the URL)', () => {
    render(<TransactionFilters accounts={accounts} onChange={() => {}} value={{ payment_channel: 'other' }} />);

    expect((screen.getByLabelText(/^payment channel$/i) as HTMLSelectElement).value).toBe('other');
  });
});
