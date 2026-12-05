import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';

/**
 * T037 — <Links /> through its manifest route (/clarion-app/plaid-integration/links), following
 * llm-client-frontend's McpServerManagement.route.test.tsx: the host renders
 * a route element with no props, so the component must take none and must
 * still load its own data (FM; CLAUDE.md "Frontend wiring is invisible to
 * package tests").
 */

vi.mock('react-plaid-link', () => ({
  usePlaidLink: () => ({ open: () => {}, ready: false, error: null, exit: () => {}, submit: () => {} }),
  PlaidLink: () => null,
}));

vi.mock('./config', async () => (await import('./testing/fakeBackend')).configMock());
vi.mock('@clarion-app/frontend-base', async () => (await import('./testing/fakeBackend')).frontendBaseMock());

import { fakeBackend, fixtures } from './testing/fakeBackend';
import { renderAtRoute } from './testing/renderWithStore';
import { Links } from './Links';

const PATH = '/clarion-app/plaid-integration/links';

describe('Links via its declared route', () => {
  beforeEach(() => fakeBackend.reset());

  it('takes no required props (arity 0)', () => {
    expect(Links.length).toBe(0);
  });

  it('renders the seeded links when mounted with no props', async () => {
    fakeBackend.on('GET', '/credentials', { status: 200, data: fixtures.configured });
    fakeBackend.on('GET', '/items', { status: 200, data: { data: [fixtures.item({ institution_name: 'Routed Platypus Bank' })] } });

    renderAtRoute(<Links />, PATH);

    expect(await screen.findByText('Routed Platypus Bank')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /link an institution/i })).toBeInTheDocument();
  });
});
