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

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fakeBackend, fixtures, logoId, registeredChannelHandlers } from './testing/fakeBackend';
import { PLAID_ACCOUNT_EVENT } from './plaidRealtime';
import { renderAtRoute } from './testing/renderWithStore';
import { Links } from './Links';
import { statementStatus } from './testing/statementFixtures';

const exportsOfIndex: Record<string, unknown> = await import('./index');
const pkg = JSON.parse(fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'package.json'), 'utf-8'));
const routes: Array<{ path: string; element: string }> = pkg.customFields?.clarion?.routes ?? [];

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

describe('Links logos through the manifest route (spec 141)', () => {
  beforeEach(() => fakeBackend.reset());

  it('renders the route the manifest declares, and every institution logo points at this node\'s logos route', async () => {
    const route = routes.find((r) => r.path === PATH);
    expect(route, 'the manifest declares the links route').toBeDefined();
    const name = (route as { element: string }).element.match(/^<\s*([A-Za-z0-9_]+)\s*\/>$/)?.[1] ?? '';
    const Component = exportsOfIndex[name] as React.ComponentType;
    expect(Component, `index.ts exports ${name}`).toBeTypeOf('function');

    fakeBackend.on('GET', '/credentials', { status: 200, data: fixtures.configured });
    fakeBackend.on('GET', '/items', {
      status: 200,
      data: {
        data: [
          fixtures.item({ institution_name: 'Routed Logo Bank', institution: fixtures.institution({ logo_id: logoId(41) }) }),
          fixtures.item({ id: 'item-uuid-2', institution_name: 'Routed Plain Bank', institution: null }),
        ],
      },
    });

    renderAtRoute(<Component />, (route as { path: string }).path);

    expect(await screen.findByText('Routed Logo Bank')).toBeInTheDocument();
    const images = Array.from(document.querySelectorAll('img[data-testid="plaid-logo"]'));
    expect(images, 'one logo for the link that has an id').toHaveLength(1);
    expect(images[0].getAttribute('src')).toMatch(/^http:\/\/localhost:8000\/api\/clarion-app\/plaid-integration\/logos\/[0-9a-f-]{36}$/);
    expect(document.querySelectorAll('svg[data-testid="plaid-logo-placeholder"]')).toHaveLength(1);
    expect(fakeBackend.requests.every((r) => !r.path.includes('logos')), 'the slice never requests a logo').toBe(true);
  });

  it('clicking "Fetch from bank" posts to the bank-fetch route and the returned in-progress Item shows without a reload', async () => {
    fakeBackend.on('GET', '/credentials', { status: 200, data: fixtures.configured });
    fakeBackend.on('GET', '/items', { status: 200, data: { data: [fixtures.item({ institution_name: 'Routed Platypus Bank' })] } });
    fakeBackend.onBankFetch('item-uuid-1', {
      status: 202,
      data: {
        data: fixtures.item({
          institution_name: 'Routed Platypus Bank',
          bank_fetch: fixtures.bankFetch({
            offered: false, reason: 'in_progress', state: 'in_progress',
            requested_at: '2026-12-05T10:00:00Z', in_progress_until: '2099-01-01T00:00:00Z',
          }),
        }),
      },
    });

    renderAtRoute(<Links />, PATH);
    const user = (await import('@testing-library/user-event')).default.setup();
    await user.click(await screen.findByRole('button', { name: /fetch from bank/i }));

    await waitFor(() => expect(fakeBackend.calls('POST', '/items/item-uuid-1/bank-fetch')).toHaveLength(1));
    expect(await screen.findByText('Fetching from the bank…')).toBeInTheDocument();
    expect(fakeBackend.calls('GET', '/items'), 'the mutation wrote the Item into the cache, no refetch').toHaveLength(1);
  });
});

describe('Links real-time balance through the manifest route (spec 142)', () => {
  beforeEach(() => fakeBackend.reset());

  const ACCOUNT = 'acc-uuid-1';

  it('clicking "Real-time balance" posts to the account route, shows progress, and a PlaidAccountChanged replaces the balance without a reload', async () => {
    const route = routes.find((r) => r.path === PATH);
    const name = (route as { element: string }).element.match(/^<\s*([A-Za-z0-9_]+)\s*\/>$/)?.[1] ?? '';
    const Component = exportsOfIndex[name] as React.ComponentType;
    fakeBackend.on('GET', '/credentials', { status: 200, data: fixtures.configured });
    fakeBackend.on('GET', '/items', { status: 200, data: { data: [fixtures.item({ institution_name: 'Routed Platypus Bank' })] } });
    const inProgress = fixtures.account({
      realtime_balance: fixtures.realtimeBalance({
        offered: false, reason: 'in_progress', state: 'in_progress', requested_at: '2026-12-05T10:00:00Z', in_progress_until: '2099-01-01T00:00:00Z',
      }),
    });
    fakeBackend.onRealtimeBalance(ACCOUNT, { status: 202, data: { data: inProgress } });

    const { store } = renderAtRoute(<Component />, (route as { path: string }).path);
    const user = (await import('@testing-library/user-event')).default.setup();
    await user.click(await screen.findByRole('button', { name: /^real-time balance$/i }));

    await waitFor(() => expect(fakeBackend.calls('POST', `/accounts/${ACCOUNT}/realtime-balance`)).toHaveLength(1));
    expect(await screen.findByText('Reading from the bank…')).toBeInTheDocument();
    expect(fakeBackend.calls('GET', '/items'), 'no refetch').toHaveLength(1);
    expect(fakeBackend.requests.every((r) => !r.path.includes('http')), 'every request stays under the package prefix').toBe(true);

    // The worker finished; the server pushes the account.
    const handler = registeredChannelHandlers.find((h) => h.event === PLAID_ACCOUNT_EVENT);
    expect(handler, 'a handler is registered for PlaidAccountChanged').toBeDefined();
    handler!.handler(
      {
        ...fixtures.account({
          current_balance: '400.5000', available_balance: '399.5000', balance_source: 'realtime', balance_realtime_at: '2026-12-05T10:00:30Z',
          balance_updated_at: '2026-12-05T10:00:30Z',
          realtime_balance: fixtures.realtimeBalance({ offered: false, reason: 'too_soon', state: 'ended', outcome: 'ok', ended_at: '2026-12-05T10:00:30Z', retry_at: '2026-12-05T10:05:00Z' }),
        }),
        item_id: 'item-uuid-1',
      },
      store.dispatch,
    );

    expect(await screen.findByText('Real-time')).toBeInTheDocument();
    expect(screen.getByText(/\$400\.50/)).toBeInTheDocument();
    expect(screen.queryByText('Reading from the bank…')).not.toBeInTheDocument();
    expect(fakeBackend.calls('GET', '/items'), 'updated in place, no reload').toHaveLength(1);
  });
});

describe('Links liability detail through the manifest route (spec 144)', () => {
  beforeEach(() => fakeBackend.reset());

  it('renders the card fixture\'s liability detail, and none for checking, when mounted with no props', async () => {
    const route = routes.find((r) => r.path === PATH);
    expect(route, 'the manifest declares the links route').toBeDefined();
    const name = (route as { element: string }).element.match(/^<\s*([A-Za-z0-9_]+)\s*\/>$/)?.[1] ?? '';
    const Component = exportsOfIndex[name] as React.ComponentType;
    fakeBackend.on('GET', '/credentials', { status: 200, data: fixtures.configured });
    fakeBackend.on('GET', '/items', {
      status: 200,
      data: {
        data: [
          fixtures.item({
            institution_name: 'Routed Platypus Bank',
            consented_products: ['liabilities', 'transactions'],
            consented_products_at: '2026-12-06T09:00:00Z',
            liabilities: fixtures.liabilityStatus(),
            accounts: [
              fixtures.account({
                id: 'acc-routed-card', name: 'Routed Card', type: 'credit', subtype: 'credit card',
                current_balance: '1542.3300', credit_limit: '5000.0000', credit_utilization: 31,
                liability: fixtures.creditLiability(),
              }),
              fixtures.account({ id: 'acc-routed-checking', name: 'Routed Checking', liability: null }),
            ],
          }),
        ],
      },
    });

    renderAtRoute(<Component />, (route as { path: string }).path);

    expect(await screen.findByText('Routed Card')).toBeInTheDocument();
    const card = within(screen.getByText('Routed Card').closest('li') as HTMLElement);
    expect(card.getByText(/Limit:/)).toHaveTextContent('Limit: $5,000.00');
    expect(card.getByText(/^Statement balance:/)).toHaveTextContent('$1,542.33');
    expect(card.getByText(/^Minimum payment:/)).toHaveTextContent('$35.00');
    expect(card.getByText(/^Purchase: 15\.24 %/)).toBeInTheDocument();
    expect(card.getAllByText(/^Special:/)).toHaveLength(2);
    expect(card.getByText(/^Last updated/)).toBeInTheDocument();
    const checking = within(screen.getByText('Routed Checking').closest('li') as HTMLElement);
    expect(checking.queryByText(/Statement balance|Last updated/)).not.toBeInTheDocument();
    expect(fakeBackend.calls('GET', '/items')).toHaveLength(1);
    expect(fakeBackend.requests.every((r) => !r.path.includes('http')), 'every request stays under the package prefix').toBe(true);
  });

  it('shows a seeded unavailable link\'s sentence and date when mounted with no props', async () => {
    const route = routes.find((r) => r.path === PATH);
    const name = (route as { element: string }).element.match(/^<\s*([A-Za-z0-9_]+)\s*\/>$/)?.[1] ?? '';
    const Component = exportsOfIndex[name] as React.ComponentType;
    fakeBackend.on('GET', '/credentials', { status: 200, data: fixtures.configured });
    fakeBackend.on('GET', '/items', {
      status: 200,
      data: {
        data: [
          fixtures.item({
            institution_name: 'Routed Platypus Bank',
            liabilities: fixtures.liabilityStatus({
              state: 'unavailable', reason: 'plan', message: 'Your Plaid account does not include liability details.',
              received_at: null, checked_at: null, next_check_at: '2026-12-07T09:00:00Z',
            }),
          }),
        ],
      },
    });

    renderAtRoute(<Component />, (route as { path: string }).path);

    expect(await screen.findByText(/Your Plaid account does not include liability details\./)).toBeInTheDocument();
    expect(screen.getByText(/Clarion will check again on/)).toHaveTextContent(new Date('2026-12-07T09:00:00Z').toLocaleDateString());
  });
});

describe('Links consent step through the manifest route', () => {
  beforeEach(() => fakeBackend.reset());

  it('shows the consent action of a seeded offering link, and not of a seeded plain link, when mounted with no props', async () => {
    fakeBackend.on('GET', '/credentials', { status: 200, data: fixtures.configured });
    fakeBackend.on('GET', '/items', {
      status: 200,
      data: {
        data: [
          fixtures.item({
            id: 'item-routed-offering',
            institution_name: 'Routed Offering Bank',
            liabilities: fixtures.liabilityStatus({
              state: 'not_consented',
              message: "Add liability details to see what you owe and when on this link's cards and loans.",
              received_at: null,
              checked_at: null,
              consent_offered: true,
            }),
          }),
          fixtures.item({ id: 'item-routed-plain', institution_name: 'Routed Plain Bank' }),
        ],
      },
    });

    renderAtRoute(<Links />, PATH);

    const offering = within((await screen.findByText('Routed Offering Bank')).closest('li') as HTMLElement);
    expect(offering.getByRole('button', { name: /add liability details/i })).toBeInTheDocument();
    const plain = within(screen.getByText('Routed Plain Bank').closest('li') as HTMLElement);
    expect(plain.queryByRole('button', { name: /add liability details/i })).not.toBeInTheDocument();
  });
});

describe('Links investments sentence through the manifest route', () => {
  beforeEach(() => fakeBackend.reset());

  it('shows a seeded link\'s investments sentence, and renders a seeded link without an investments block, when mounted with no props', async () => {
    const bare = fixtures.item({ id: 'item-routed-bare', institution_name: 'Routed Bare Bank' }) as Record<string, unknown>;
    delete bare.investments;
    expect('investments' in bare, 'premise: the key is absent').toBe(false);
    fakeBackend.on('GET', '/credentials', { status: 200, data: fixtures.configured });
    fakeBackend.on('GET', '/items', {
      status: 200,
      data: {
        data: [
          fixtures.item({
            id: 'item-routed-inv',
            institution_name: 'Routed Investing Bank',
            investments: fixtures.investmentStatus({ state: 'waiting', message: 'Investment details will appear in a few minutes.' }),
          }),
          bare,
        ],
      },
    });
    const route = routes.find((r) => r.path === PATH);
    expect(route, 'the manifest declares the links route').toBeDefined();
    const name = (route as { element: string }).element.match(/^<\s*([A-Za-z0-9_]+)\s*\/>$/)?.[1] ?? '';
    const Component = exportsOfIndex[name] as React.ComponentType;

    renderAtRoute(<Component />, PATH);

    const investing = within((await screen.findByText('Routed Investing Bank')).closest('li') as HTMLElement);
    expect(investing.getByText('Investment details will appear in a few minutes.')).toBeInTheDocument();
    const plain = within(screen.getByText('Routed Bare Bank').closest('li') as HTMLElement);
    expect(plain.queryByText(/nvestment details/)).not.toBeInTheDocument();
  });
});

describe('Links statements sentence through the manifest route', () => {
  beforeEach(() => fakeBackend.reset());

  it('shows a seeded link\'s statements sentence with its last check, and renders a seeded link without a statements block, when mounted with no props', async () => {
    const bare = fixtures.item({ id: 'item-routed-bare-stmt', institution_name: 'Routed Bare Statement Bank' }) as Record<string, unknown>;
    delete bare.statements;
    expect('statements' in bare, 'premise: the key is absent').toBe(false);
    fakeBackend.on('GET', '/credentials', { status: 200, data: fixtures.configured });
    fakeBackend.on('GET', '/items', {
      status: 200,
      data: {
        data: [
          fixtures.item({
            id: 'item-routed-stmt',
            institution_name: 'Routed Statement Bank',
            statements: statementStatus({ state: 'waiting', message: 'Statements will appear in a few minutes.', checked_at: '2026-12-05T09:00:00Z' }),
          }),
          bare,
        ],
      },
    });
    const route = routes.find((r) => r.path === PATH);
    expect(route, 'the manifest declares the links route').toBeDefined();
    const name = (route as { element: string }).element.match(/^<\s*([A-Za-z0-9_]+)\s*\/>$/)?.[1] ?? '';
    const Component = exportsOfIndex[name] as React.ComponentType;

    renderAtRoute(<Component />, PATH);

    const stated = within((await screen.findByText('Routed Statement Bank')).closest('li') as HTMLElement);
    expect(stated.getByText('Statements will appear in a few minutes.')).toBeInTheDocument();
    expect(stated.getByText(/^Last updated /)).toHaveTextContent(new Date('2026-12-05T09:00:00Z').toLocaleString());
    const plain = within(screen.getByText('Routed Bare Statement Bank').closest('li') as HTMLElement);
    expect(plain.queryByText(/Last updated/)).not.toBeInTheDocument();
    expect(plain.queryByText(/Statements will appear/)).not.toBeInTheDocument();
  });
});

describe('Links investments consent step through the manifest route', () => {
  beforeEach(() => fakeBackend.reset());

  it('shows the investments action of a seeded offering link, none on a plain one, and starts the step with no props', async () => {
    fakeBackend.on('GET', '/credentials', { status: 200, data: fixtures.configured });
    fakeBackend.on('GET', '/items', {
      status: 200,
      data: {
        data: [
          fixtures.item({
            id: 'item-routed-invest',
            institution_name: 'Routed Investing Offer Bank',
            liabilities: fixtures.liabilityStatus({ state: 'not_applicable', consent_offered: false }),
            investments: fixtures.investmentStatus({
              state: 'not_consented',
              message: "Add investment details to see the holdings and activity of this link's investment accounts.",
              holdings_received_at: null,
              transactions_received_at: null,
              checked_at: null,
              consent_offered: true,
            }),
          }),
          fixtures.item({ id: 'item-routed-plain-inv', institution_name: 'Routed Plain Investing Bank' }),
        ],
      },
    });
    fakeBackend.on('POST', '/link-token', { status: 200, data: { link_token: 'link-sandbox-routed-invest', expiration: '2026-12-06T14:00:00Z' } });
    const route = routes.find((r) => r.path === PATH);
    expect(route, 'the manifest declares the links route').toBeDefined();
    const name = (route as { element: string }).element.match(/^<\s*([A-Za-z0-9_]+)\s*\/>$/)?.[1] ?? '';
    const Component = exportsOfIndex[name] as React.ComponentType;

    renderAtRoute(<Component />, PATH);

    const offering = within((await screen.findByText('Routed Investing Offer Bank')).closest('li') as HTMLElement);
    const action = offering.getByRole('button', { name: /add investment details/i });
    const plain = within(screen.getByText('Routed Plain Investing Bank').closest('li') as HTMLElement);
    expect(plain.queryByRole('button', { name: /add investment details/i })).not.toBeInTheDocument();

    action.click();

    await waitFor(() => expect(fakeBackend.calls('POST', '/link-token')).toHaveLength(1));
    expect(fakeBackend.calls('POST', '/link-token')[0].body).toEqual({ item_id: 'item-routed-invest', mode: 'consent', product: 'investments' });
  });
});

describe('Links statements consent step through the manifest route', () => {
  beforeEach(() => fakeBackend.reset());

  it('shows the statements action of a seeded offering link, none on a plain one, and starts the step with no props', async () => {
    fakeBackend.on('GET', '/credentials', { status: 200, data: fixtures.configured });
    fakeBackend.on('GET', '/items', {
      status: 200,
      data: {
        data: [
          fixtures.item({
            id: 'item-routed-stmt',
            institution_name: 'Routed Statement Offer Bank',
            liabilities: fixtures.liabilityStatus({ state: 'not_applicable', consent_offered: false }),
            investments: fixtures.investmentStatus({ state: 'not_applicable', consent_offered: false }),
            statements: statementStatus({
              state: 'not_consented',
              message: "Add statements to keep this link's bank statements on this node.",
              checked_at: null,
              consent_offered: true,
            }),
          }),
          fixtures.item({ id: 'item-routed-plain-stmt', institution_name: 'Routed Plain Statement Bank' }),
        ],
      },
    });
    fakeBackend.on('POST', '/link-token', { status: 200, data: { link_token: 'link-sandbox-routed-stmt', expiration: '2026-12-06T14:00:00Z' } });
    const route = routes.find((r) => r.path === PATH);
    expect(route, 'the manifest declares the links route').toBeDefined();
    const name = (route as { element: string }).element.match(/^<\s*([A-Za-z0-9_]+)\s*\/>$/)?.[1] ?? '';
    const Component = exportsOfIndex[name] as React.ComponentType;

    renderAtRoute(<Component />, PATH);

    const offering = within((await screen.findByText('Routed Statement Offer Bank')).closest('li') as HTMLElement);
    const action = offering.getByRole('button', { name: /add statements/i });
    const plain = within(screen.getByText('Routed Plain Statement Bank').closest('li') as HTMLElement);
    expect(plain.queryByRole('button', { name: /add statements/i })).not.toBeInTheDocument();

    action.click();

    await waitFor(() => expect(fakeBackend.calls('POST', '/link-token')).toHaveLength(1));
    expect(fakeBackend.calls('POST', '/link-token')[0].body).toEqual({ item_id: 'item-routed-stmt', mode: 'consent', product: 'statements' });
  });
});
