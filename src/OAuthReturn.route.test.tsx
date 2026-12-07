import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';

/**
 * T037 — <OAuthReturn /> through its manifest route (/clarion-app/plaid-integration/oauth-return), following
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
import { OAuthReturn } from './OAuthReturn';

const PATH = '/clarion-app/plaid-integration/oauth-return';

describe('OAuthReturn via its declared route', () => {
  beforeEach(() => {
    fakeBackend.reset();
    sessionStorage.clear();
  });

  it('takes no required props (arity 0)', () => {
    expect(OAuthReturn.length).toBe(0);
  });

  it('with no stored link token it shows "Nothing to resume"', async () => {
    renderAtRoute(<OAuthReturn />, PATH, `${PATH}?oauth_state_id=fixture-state-1`);

    expect(await screen.findByText(/Nothing to resume/i)).toBeInTheDocument();
    expect(fakeBackend.calls('POST', '/items')).toHaveLength(0);
  });

  it.each([
    ['without an item id', { link_token: 'link-sandbox-route', mode: 'consent', product: 'liabilities' }],
    ['with an unknown product', { link_token: 'link-sandbox-route', mode: 'consent', item_id: 'item-uuid-1', product: 'assets' }],
  ])('a stored consent context %s is refused: "Nothing to resume" and no request', async (_name, context) => {
    sessionStorage.setItem('clarion-app.plaid-integration.link', JSON.stringify(context));

    renderAtRoute(<OAuthReturn />, PATH, `${PATH}?oauth_state_id=fixture-state-1`);

    expect(await screen.findByText(/Nothing to resume/i)).toBeInTheDocument();
    expect(fakeBackend.requests).toHaveLength(0);
  });

  it('a stored investments consent context is read and resumed rather than refused', async () => {
    sessionStorage.setItem('clarion-app.plaid-integration.link', JSON.stringify({ link_token: 'link-sandbox-route', mode: 'consent', item_id: 'item-uuid-1', product: 'investments' }));

    renderAtRoute(<OAuthReturn />, PATH, `${PATH}?oauth_state_id=fixture-state-1`);

    expect(await screen.findByText(/Finishing/i)).toBeInTheDocument();
    expect(screen.queryByText(/Nothing to resume/i)).not.toBeInTheDocument();
  });

  it('a stored statements consent context is read and resumed rather than refused', async () => {
    sessionStorage.setItem('clarion-app.plaid-integration.link', JSON.stringify({ link_token: 'link-sandbox-route', mode: 'consent', item_id: 'item-uuid-1', product: 'statements' }));

    renderAtRoute(<OAuthReturn />, PATH, `${PATH}?oauth_state_id=fixture-state-1`);

    expect(await screen.findByText(/Finishing/i)).toBeInTheDocument();
    expect(screen.queryByText(/Nothing to resume/i)).not.toBeInTheDocument();
  });

  it('a stored consent context for a product that does not exist is refused: "Nothing to resume" and no request', async () => {
    sessionStorage.setItem('clarion-app.plaid-integration.link', JSON.stringify({ link_token: 'link-sandbox-route', mode: 'consent', item_id: 'item-uuid-1', product: 'assets' }));

    renderAtRoute(<OAuthReturn />, PATH, `${PATH}?oauth_state_id=fixture-state-1`);

    expect(await screen.findByText(/Nothing to resume/i)).toBeInTheDocument();
    expect(fakeBackend.requests).toHaveLength(0);
  });
});
