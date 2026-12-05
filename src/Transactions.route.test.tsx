import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

/**
 * T037 — <Transactions /> through its manifest route (/clarion-app/plaid-integration/transactions), following
 * llm-client-frontend's McpServerManagement.route.test.tsx: the host renders
 * a route element with no props, so the component must take none and must
 * still load its own data (FM; CLAUDE.md "Frontend wiring is invisible to
 * package tests").
 */

vi.mock('./config', async () => (await import('./testing/fakeBackend')).configMock());
vi.mock('@clarion-app/frontend-base', async () => (await import('./testing/fakeBackend')).frontendBaseMock());

import { fakeBackend, fixtures } from './testing/fakeBackend';
import { renderAtRoute } from './testing/renderWithStore';
import { Transactions } from './Transactions';

const PATH = '/clarion-app/plaid-integration/transactions';

describe('Transactions via its declared route', () => {
  beforeEach(() => fakeBackend.reset());

  it('takes no required props (arity 0)', () => {
    expect(Transactions.length).toBe(0);
  });

  it('renders the seeded transactions when mounted with no props', async () => {
    fakeBackend.on('GET', '/transactions', {
      status: 200,
      data: fixtures.page([fixtures.transaction({ name: 'Routed Coffee Shop' })]),
    });

    renderAtRoute(<Transactions />, PATH);

    await waitFor(() => expect(document.body.textContent).toContain('Routed Coffee Shop'));
    expect(fakeBackend.calls('GET', '/transactions')).toHaveLength(1);
  });
  it('opens a seeded row\'s detail, with its original description and location, when mounted with no props', async () => {
    fakeBackend.on('GET', '/transactions', {
      status: 200,
      data: fixtures.page([
        fixtures.transaction({
          name: 'Routed Detail Shop',
          payment_channel: 'in_store',
          original_description: 'ROUTED DETAIL SHOP #9 BOISE ID',
          location: { ...fixtures.transaction().location, address: '9 Main Street', city: 'Boise', region: 'ID' },
        }),
      ]),
    });

    renderAtRoute(<Transactions />, PATH);
    await waitFor(() => expect(document.body.textContent).toContain('Routed Detail Shop'));
    const requests = fakeBackend.requests.length;

    await userEvent.setup().click(screen.getByText('Routed Detail Shop'));

    const dialog = await screen.findByRole('dialog', { name: 'Routed Detail Shop' });
    expect(dialog.textContent).toContain('ROUTED DETAIL SHOP #9 BOISE ID');
    expect(dialog.textContent).toContain('9 Main Street');
    expect(dialog.textContent).toContain('Boise');
    expect(fakeBackend.requests.length).toBe(requests);
  });
});
