import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

/**
 * T034 — the Plaid settings screen (contracts/api.md §Plaid keys; FR-029,
 * FR-030; research R9 "Secret entry", following life-log's
 * ServiceCredentialForm). The real slice and component run; only the HTTP
 * transport under createBaseQuery is scripted.
 */

vi.mock('./config', async () => (await import('./testing/fakeBackend')).configMock());
vi.mock('@clarion-app/frontend-base', async () => (await import('./testing/fakeBackend')).frontendBaseMock());

import { fakeBackend, fixtures } from './testing/fakeBackend';
import { renderAtRoute } from './testing/renderWithStore';
import { PlaidSettings } from './PlaidSettings';

const PATH = '/clarion-app/plaid-integration/settings';
const SENTINEL_SECRET = 'SENTINEL-PLAID-SECRET-137';

function savedShape(environment: string) {
  return { ...fixtures.configured, environment, client_id_last4: '0001' };
}

describe('PlaidSettings', () => {
  beforeEach(() => {
    fakeBackend.reset();
  });

  it('shows the form when no keys are stored', async () => {
    fakeBackend.on('GET', '/credentials', { status: 200, data: fixtures.unconfigured });

    renderAtRoute(<PlaidSettings />, PATH);

    expect(await screen.findByLabelText(/client id/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/environment/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/^secret/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/redirect/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /save/i })).toBeInTheDocument();
    expect(screen.queryByText(/a secret is stored/i)).not.toBeInTheDocument();
  });

  it('saving sends PUT /credentials with the typed values and then clears the secret input', async () => {
    const user = userEvent.setup();
    let stored: unknown = fixtures.unconfigured;
    fakeBackend.on('GET', '/credentials', () => ({ status: 200, data: stored }));
    fakeBackend.on('PUT', '/credentials', () => {
      stored = savedShape('sandbox');
      return { status: 200, data: stored };
    });

    renderAtRoute(<PlaidSettings />, PATH);

    await user.selectOptions(await screen.findByLabelText(/environment/i), 'sandbox');
    await user.type(screen.getByLabelText(/client id/i), 'client-id-fixture-0001');
    await user.type(screen.getByLabelText(/^secret/i), SENTINEL_SECRET);
    await user.click(screen.getByRole('button', { name: /save/i }));

    await waitFor(() => expect(fakeBackend.calls('PUT', '/credentials')).toHaveLength(1));
    const body = fakeBackend.calls('PUT', '/credentials')[0].body as Record<string, unknown>;
    expect(body).toMatchObject({ environment: 'sandbox', client_id: 'client-id-fixture-0001', secret: SENTINEL_SECRET });
    expect(body.redirect_uri ?? null).toBeNull();

    // The secret field is cleared once saved.
    await waitFor(() => {
      for (const input of Array.from(document.querySelectorAll('input'))) {
        expect(input.value).not.toContain(SENTINEL_SECRET);
      }
    });
  });

  it('the configured state shows that a secret is stored, the environment and the last 4 of the client id', async () => {
    fakeBackend.on('GET', '/credentials', { status: 200, data: fixtures.configured });

    renderAtRoute(<PlaidSettings />, PATH);

    expect(await screen.findByText(/a secret is stored/i)).toBeInTheDocument();
    expect(document.body.textContent).toMatch(/production/i);
    expect(document.body.textContent).toContain('a1b2');
    expect(screen.getByLabelText('New secret (leave blank to keep current)')).toBeInTheDocument();
  });

  it('a blank secret on update is sent as empty, so the stored one is kept', async () => {
    const user = userEvent.setup();
    fakeBackend.on('GET', '/credentials', { status: 200, data: fixtures.configured });
    fakeBackend.on('PUT', '/credentials', { status: 200, data: fixtures.configured });

    renderAtRoute(<PlaidSettings />, PATH);

    const secretField = await screen.findByLabelText('New secret (leave blank to keep current)');
    expect((secretField as HTMLInputElement).value).toBe('');
    await user.clear(screen.getByLabelText(/client id/i));
    await user.type(screen.getByLabelText(/client id/i), 'client-id-fixture-0001');
    await user.click(screen.getByRole('button', { name: /save/i }));

    await waitFor(() => expect(fakeBackend.calls('PUT', '/credentials')).toHaveLength(1));
    const body = fakeBackend.calls('PUT', '/credentials')[0].body as Record<string, unknown>;
    expect(body.secret).toBe('');
    expect(body.client_id).toBe('client-id-fixture-0001');
  });
});
