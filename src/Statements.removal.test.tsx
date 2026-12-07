import { describe, it, expect, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';

/**
 * A removal changes what the Statements screen lists: the link's statements go
 * with its data, and a kept link's waiting statements change their sentence.
 * The screen is mounted with the package's real slice and a button that sends
 * the real removal mutation; the screen must fetch its list again after the
 * removal, whichever way the owner chose.
 */

vi.mock('./config', async () => (await import('./testing/fakeBackend')).configMock());
vi.mock('@clarion-app/frontend-base', async () => (await import('./testing/fakeBackend')).frontendBaseMock());

import { fakeBackend, fixtures } from './testing/fakeBackend';
import { renderAtRoute } from './testing/renderWithStore';
import { Statements } from './Statements';
import { useRemoveItemMutation } from './plaidIntegrationApi';
import { statementAccount, statementIn, statementsAnswer } from './testing/statementFixtures';

const PATH = '/clarion-app/plaid-integration/statements';
const ITEM_ID = 'item-uuid-1';
const listCalls = () => fakeBackend.calls('GET', '/statements');

function RemoveButtons() {
  const [remove] = useRemoveItemMutation();
  return (
    <>
      <button onClick={() => void remove({ id: ITEM_ID, keepData: false })}>remove with data</button>
      <button onClick={() => void remove({ id: ITEM_ID, keepData: true })}>remove keeping data</button>
    </>
  );
}

describe('Statements: a removal refetches the list', () => {
  beforeEach(() => {
    fakeBackend.reset();
    fakeBackend.on('GET', '/statements', {
      status: 200,
      data: statementsAnswer([statementAccount({ statements: [statementIn('waiting', '3f2504e0-4f89-41d3-9a0c-0305e82c3301', { period: { year: 2026, month: 3 }, posted_on: '2026-04-01' })] })]),
    });
    fakeBackend.on('DELETE', `/items/${ITEM_ID}`, { status: 202, data: { data: fixtures.item({ status: 'removing' }) } });
  });

  it.each([
    ['with its data', 'remove with data', 'false'],
    ['keeping its data', 'remove keeping data', 'true'],
  ])('a link removed %s makes the screen fetch the statements again', async (_label, button, keepData) => {
    const user = userEvent.setup();
    renderAtRoute(
      <>
        <Statements />
        <RemoveButtons />
      </>,
      PATH,
    );
    await screen.findByRole('heading', { name: 'First Platypus Bank' });
    expect(listCalls(), 'premise: one list request so far').toHaveLength(1);

    await user.click(screen.getByRole('button', { name: button }));

    await waitFor(() => expect(fakeBackend.calls('DELETE', `/items/${ITEM_ID}`)).toHaveLength(1));
    expect(fakeBackend.calls('DELETE', `/items/${ITEM_ID}`)[0].params.keep_data).toBe(keepData);
    await waitFor(() => expect(listCalls().length, 'the list was fetched again').toBeGreaterThan(1));
  });
});
