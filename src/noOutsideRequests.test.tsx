import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

/**
 * SC-001, FR-003 (spec 141): the browser contacts only the node. For the
 * transactions screen and a transaction's detail, built from fixtures that
 * carry logo ids and counterparties, every address the DOM can make the
 * browser load starts with backend.url, and so does every fetch. The links screen is covered too.
 */

vi.mock('react-plaid-link', () => ({
  usePlaidLink: () => ({ open: () => {}, ready: false, error: null, exit: () => {}, submit: () => {} }),
  PlaidLink: () => null,
}));

vi.mock('./config', async () => (await import('./testing/fakeBackend')).configMock());
vi.mock('@clarion-app/frontend-base', async () => (await import('./testing/fakeBackend')).frontendBaseMock());

import { fakeBackend, fixtures, logoId } from './testing/fakeBackend';
import { renderAtRoute } from './testing/renderWithStore';
import { Transactions } from './Transactions';
import { Links } from './Links';
import { Investments } from './Investments';
import { Statements } from './Statements';
import { statementAccount, statementIn, statementsAnswer } from './testing/statementFixtures';

const PATH = '/clarion-app/plaid-integration/transactions';
const NODE = 'http://localhost:8000';

/** Every address the page can make the browser load, with what loads it. */
function loadedAddresses(): Array<{ what: string; address: string }> {
  const found: Array<{ what: string; address: string }> = [];
  for (const el of Array.from(document.querySelectorAll('[src]'))) {
    found.push({ what: `${el.tagName.toLowerCase()}[src]`, address: el.getAttribute('src') ?? '' });
  }
  for (const el of Array.from(document.querySelectorAll('[srcset]'))) {
    for (const candidate of (el.getAttribute('srcset') ?? '').split(',')) {
      const address = candidate.trim().split(/\s+/)[0];
      if (address) found.push({ what: `${el.tagName.toLowerCase()}[srcset]`, address });
    }
  }
  for (const el of Array.from(document.querySelectorAll('[poster]'))) {
    found.push({ what: 'poster', address: el.getAttribute('poster') ?? '' });
  }
  for (const el of Array.from(document.querySelectorAll('link[href]'))) {
    found.push({ what: 'link[href]', address: el.getAttribute('href') ?? '' });
  }
  for (const el of Array.from(document.querySelectorAll('[style]'))) {
    for (const match of (el.getAttribute('style') ?? '').matchAll(/url\(\s*['"]?([^'")]*)['"]?\s*\)/gi)) {
      found.push({ what: 'style url()', address: match[1] });
    }
  }
  return found;
}

function assertOnlyTheNode() {
  const html = document.body.innerHTML;
  expect(html).not.toMatch(/plaid-merchant-logos|plaid-category-icons|plaid\.com/i);
  for (const { what, address } of loadedAddresses()) {
    expect(address.startsWith(NODE), `${what} ${address} must start with ${NODE}`).toBe(true);
  }
}

describe('noOutsideRequests — nothing but the node is contacted', () => {
  let fetched: string[] = [];

  beforeEach(() => {
    fakeBackend.reset();
    fetched = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo | URL) => {
      fetched.push(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
      return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const rows = () => [
    fixtures.transaction({
      logo_id: logoId(21),
      merchant_website: 'fixturecoffee.example',
      counterparties: [
        { name: 'Fixture Coffee', type: 'merchant', website: 'fixturecoffee.example', entity_id: 'x', confidence_level: 'VERY_HIGH' },
        { name: 'Fixture Pay', type: 'payment_app', website: 'fixturepay.example', entity_id: null, confidence_level: 'MEDIUM' },
      ],
    }),
    fixtures.transaction({ id: 'tx-uuid-2', name: 'Fixture Second Shop', merchant_name: 'Second', logo_id: logoId(22) }),
    fixtures.transaction({ id: 'tx-uuid-3', name: 'Fixture Plain Shop', merchant_name: 'Plain', logo_id: null }),
  ];

  it('the transactions screen: every loaded address is the node\'s, and there are logos to check', async () => {
    fakeBackend.on('GET', '/transactions', { status: 200, data: fixtures.page(rows()) });

    renderAtRoute(<Transactions />, PATH);

    await waitFor(() => expect(document.body.textContent).toContain('Fixture Coffee Shop'));
    expect(document.querySelectorAll('img').length, 'premise: logos are drawn, so there is something to check').toBeGreaterThanOrEqual(2);
    assertOnlyTheNode();
    for (const url of fetched) expect(url.startsWith(NODE), `fetch ${url}`).toBe(true);
  });

  it('a transaction\'s detail: the larger logo and the counterparties load nothing from outside', async () => {
    fakeBackend.on('GET', '/transactions', { status: 200, data: fixtures.page(rows()) });

    renderAtRoute(<Transactions />, PATH);
    await waitFor(() => expect(document.body.textContent).toContain('Fixture Coffee Shop'));
    await userEvent.setup().click(screen.getByText('Fixture Coffee Shop'));
    const dialog = await screen.findByRole('dialog', { name: 'Fixture Coffee Shop' });

    expect(dialog.querySelector('img[data-testid="plaid-logo"]'), 'premise: the detail draws its logo').not.toBeNull();
    expect(dialog.textContent).toContain('Fixture Pay');
    assertOnlyTheNode();
    for (const url of fetched) expect(url.startsWith(NODE), `fetch ${url}`).toBe(true);
  });

  it('an address in an unexpected field or in logo_id itself is never loaded', async () => {
    fakeBackend.on('GET', '/transactions', {
      status: 200,
      data: fixtures.page([
        fixtures.transaction({
          name: 'Hostile Shop',
          logo_id: 'https://plaid-merchant-logos.plaid.com/fixture_coffee_1.png',
          logo_url: 'https://plaid-merchant-logos.plaid.com/fixture_coffee_2.png',
          counterparties: [
            { name: 'Hostile Pay', type: 'merchant', website: null, entity_id: null, confidence_level: null,
              logo_url: 'https://plaid-merchant-logos.plaid.com/fixture_pay_1.png' },
          ],
        }),
      ]),
    });

    renderAtRoute(<Transactions />, PATH);
    await waitFor(() => expect(document.body.textContent).toContain('Hostile Shop'));

    expect(document.querySelector('img'), 'no image for a logo_id that is an address').toBeNull();
    expect(document.querySelector('svg[data-testid="plaid-logo-placeholder"]'), 'the placeholder instead').not.toBeNull();
    assertOnlyTheNode();
  });

  it('the links screen: the institution logos load only from the node, and an address in logo_id is never loaded', async () => {
    fakeBackend.on('GET', '/credentials', { status: 200, data: fixtures.configured });
    fakeBackend.on('GET', '/items', {
      status: 200,
      data: {
        data: [
          fixtures.item({ institution_name: 'Logo Bank', institution: fixtures.institution({ logo_id: logoId(61) }) }),
          fixtures.item({
            id: 'item-uuid-2', institution_name: 'Hostile Bank',
            institution: fixtures.institution({ logo_id: 'https://plaid-merchant-logos.plaid.com/ins_1.png', logo_url: 'https://plaid.com/ins_1.png' }),
          }),
          fixtures.item({ id: 'item-uuid-3', institution_name: 'Plain Bank', institution: null }),
        ],
      },
    });

    renderAtRoute(<Links />, '/clarion-app/plaid-integration/links');

    await waitFor(() => expect(document.body.textContent).toContain('Hostile Bank'));
    expect(document.querySelectorAll('img').length, 'premise: the one real logo is drawn').toBe(1);
    expect(document.querySelectorAll('svg[data-testid="plaid-logo-placeholder"]').length, 'the others get the placeholder').toBe(2);
    assertOnlyTheNode();
    for (const url of fetched) expect(url.startsWith(NODE), `fetch ${url}`).toBe(true);
  });

  it('the Investments screen: it requests only GET /investments and GET /investments/transactions, and every address it loads is the node\'s', async () => {
    fakeBackend.on('GET', '/investments', {
      status: 200,
      data: fixtures.investmentsAnswer([fixtures.awkwardBrokerage()]),
    });

    renderAtRoute(<Investments />, '/clarion-app/plaid-integration/investments');

    await waitFor(() => expect(document.body.textContent).toContain('Fixture Index Fund'));
    assertOnlyTheNode();
    await waitFor(() => expect(fakeBackend.requests.map((r) => r.path)).toContain('/investments/transactions'));
    const asked = fakeBackend.requests.map((r) => `${r.method} ${r.path}`);
    expect(asked).toEqual(['GET /investments', 'GET /investments/transactions']);
    for (const url of fetched) expect(url.startsWith(NODE), `fetch ${url}`).toBe(true);
  });

  it('the Statements screen: it requests only GET /statements, and every address it loads or links to is the node\'s', async () => {
    const id = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
    fakeBackend.on('GET', '/statements', {
      status: 200,
      data: statementsAnswer([statementAccount({ statements: [statementIn('stored', id), statementIn('waiting', '3f2504e0-4f89-41d3-9a0c-0305e82c3302')] })]),
    });

    renderAtRoute(<Statements />, '/clarion-app/plaid-integration/statements');

    await waitFor(() => expect(document.body.textContent).toContain('March 2026'));
    const links = Array.from(document.querySelectorAll('a[href]')).map((a) => a.getAttribute('href') ?? '');
    expect(links.length, 'premise: Open and Download are drawn, so there is something to check').toBe(2);
    for (const href of links) expect(href.startsWith(NODE), `a[href] ${href} must start with ${NODE}`).toBe(true);
    assertOnlyTheNode();
    expect(fakeBackend.requests.map((r) => `${r.method} ${r.path}`)).toEqual(['GET /statements']);
    for (const url of fetched) expect(url.startsWith(NODE), `fetch ${url}`).toBe(true);
  });

  it('the Statements screen never links to an address from the answer: a hostile id gets no link beside a valid one', async () => {
    fakeBackend.on('GET', '/statements', {
      status: 200,
      data: statementsAnswer([statementAccount({ statements: [
        statementIn('stored', '3f2504e0-4f89-41d3-9a0c-0305e82c3301', { period: { year: 2026, month: 3 } }),
        statementIn('stored', 'https://evil.example/x.pdf', { period: { year: 2026, month: 2 } }),
      ] })]),
    });

    renderAtRoute(<Statements />, '/clarion-app/plaid-integration/statements');

    await waitFor(() => expect(document.body.textContent).toContain('March 2026'));
    const hrefs = Array.from(document.querySelectorAll('a[href]')).map((a) => a.getAttribute('href') ?? '');
    expect(hrefs.length, 'premise: the valid statement has its two links').toBe(2);
    for (const href of hrefs) expect(href.startsWith(NODE), `a[href] ${href}`).toBe(true);
    expect(document.querySelector('a[href*="evil.example"]')).toBeNull();
    assertOnlyTheNode();
    for (const url of fetched) expect(url.startsWith(NODE), `fetch ${url}`).toBe(true);
  });
});
