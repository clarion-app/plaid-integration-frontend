import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';

/**
 * T037 — <PlaidSettings /> through its manifest route (/clarion-app/plaid-integration/settings), following
 * llm-client-frontend's McpServerManagement.route.test.tsx: the host renders
 * a route element with no props, so the component must take none and must
 * still load its own data (FM; CLAUDE.md "Frontend wiring is invisible to
 * package tests").
 */

vi.mock('./config', async () => (await import('./testing/fakeBackend')).configMock());
vi.mock('@clarion-app/frontend-base', async () => (await import('./testing/fakeBackend')).frontendBaseMock());

import { fakeBackend, fixtures } from './testing/fakeBackend';
import { renderAtRoute } from './testing/renderWithStore';
import { PlaidSettings } from './PlaidSettings';

const PATH = '/clarion-app/plaid-integration/settings';

describe('PlaidSettings via its declared route', () => {
  beforeEach(() => fakeBackend.reset());

  it('takes no required props (arity 0)', () => {
    expect(PlaidSettings.length).toBe(0);
  });

  it('renders the stored keys when mounted with no props', async () => {
    fakeBackend.on('GET', '/credentials', { status: 200, data: { ...fixtures.configured, client_id_last4: 'r0ut' } });

    renderAtRoute(<PlaidSettings />, PATH);

    expect(await screen.findByText(/a secret is stored/i)).toBeInTheDocument();
    expect(document.body.textContent).toContain('r0ut');
  });
});
