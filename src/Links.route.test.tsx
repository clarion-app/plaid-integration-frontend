import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';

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

  it('shows the limit and utilisation of a seeded card and neither for a seeded checking account', async () => {
    fakeBackend.on('GET', '/credentials', { status: 200, data: fixtures.configured });
    fakeBackend.on('GET', '/items', {
      status: 200,
      data: {
        data: [
          fixtures.item({
            institution_name: 'Routed Platypus Bank',
            accounts: [
              fixtures.account({ id: 'acc-routed-checking', name: 'Routed Checking' }),
              fixtures.account({
                id: 'acc-routed-card',
                name: 'Routed Card',
                type: 'credit',
                subtype: 'credit card',
                current_balance: '1700.0000',
                credit_limit: '5000.0000',
                credit_utilization: 34,
              }),
            ],
          }),
        ],
      },
    });

    renderAtRoute(<Links />, PATH);

    expect(await screen.findByText('Routed Card')).toBeInTheDocument();
    const card = within(screen.getByText('Routed Card').closest('li') as HTMLElement);
    expect(card.getByText(/Limit:/)).toHaveTextContent('Limit: $5,000.00');
    expect(card.getByText(/Utilisation:/)).toHaveTextContent('Utilisation: 34%');
    const checking = within(screen.getByText('Routed Checking').closest('li') as HTMLElement);
    expect(checking.queryByText(/Limit/)).not.toBeInTheDocument();
    expect(checking.queryByText(/Utilisation/)).not.toBeInTheDocument();
  });

  it('shows the expiry warning and Repair of a seeded expiring link when mounted with no props', async () => {
    fakeBackend.on('GET', '/credentials', { status: 200, data: fixtures.configured });
    fakeBackend.on('GET', '/items', {
      status: 200,
      data: {
        data: [
          fixtures.item({
            institution_name: 'Expiring Platypus Bank',
            connection_health: {
              ...fixtures.item().connection_health,
              consent_expires_at: '2026-12-10T12:00:00Z',
              consent_state: 'expiring_soon',
              consent_warning: true,
              checked_at: '2026-12-05T09:00:00Z',
            },
          }),
        ],
      },
    });

    renderAtRoute(<Links />, PATH);

    expect(await screen.findByText(/Access to Expiring Platypus Bank expires on .*Use Repair to renew it before downloads stop/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^repair$/i })).toBeInTheDocument();
  });

  it('shows both labelled times and the last-checked line of a seeded item when mounted with no props', async () => {
    fakeBackend.on('GET', '/credentials', { status: 200, data: fixtures.configured });
    fakeBackend.on('GET', '/items', {
      status: 200,
      data: {
        data: [
          fixtures.item({
            institution_name: 'Fresh Platypus Bank',
            connection_health: {
              ...fixtures.item().connection_health,
              bank_last_success_at: '2026-12-01T08:30:00Z',
              bank_last_failure_at: '2026-12-03T22:15:00Z',
              bank_latest_failed: true,
              stale: true,
              checked_at: '2026-12-05T09:00:00Z',
            },
          }),
        ],
      },
    });

    renderAtRoute(<Links />, PATH);

    expect(await screen.findByText(/^Clarion last downloaded from Plaid:/)).toBeInTheDocument();
    expect(screen.getByText(/^Plaid last updated from your bank:/)).toHaveTextContent(new Date('2026-12-01T08:30:00Z').toLocaleString());
    expect(screen.getByText(/^Clarion last checked this connection with Plaid:/)).toHaveTextContent(new Date('2026-12-05T09:00:00Z').toLocaleString());
    expect(screen.getByText(/^Plaid's latest update from your bank failed on/)).toBeInTheDocument();
    expect(screen.getByText('Stale')).toBeInTheDocument();
  });

  it('shows the institution details of a seeded item when mounted with no props', async () => {
    fakeBackend.on('GET', '/credentials', { status: 200, data: fixtures.configured });
    fakeBackend.on('GET', '/items', {
      status: 200,
      data: {
        data: [
          fixtures.item({
            institution_name: 'Routed Institution Bank',
            institution: {
              name: 'Routed Institution Inc',
              website: 'https://www.routed.example',
              oauth: true,
              health: 'degraded',
              health_checked_at: '2026-12-05T09:00:00Z',
              problem_reported: true,
            },
          }),
        ],
      },
    });

    renderAtRoute(<Links />, PATH);

    expect(await screen.findByText("Signs in on Routed Institution Inc's own website")).toBeInTheDocument();
    expect(screen.getByText(/^Plaid's report on this institution:/)).toHaveTextContent(
      `Having problems (checked ${new Date('2026-12-05T09:00:00Z').toLocaleString()})`,
    );
    expect(screen.getByText('Plaid reports problems at this institution')).toBeInTheDocument();
    expect(document.body.querySelector('a[href="https://www.routed.example"]')).not.toBeNull();
  });
});
