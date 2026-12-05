import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';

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
});
