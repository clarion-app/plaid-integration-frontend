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

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fakeBackend, fixtures, logoId } from './testing/fakeBackend';
import { renderAtRoute } from './testing/renderWithStore';
import { Transactions } from './Transactions';

const exportsOfIndex: Record<string, unknown> = await import('./index');
const pkg = JSON.parse(fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'package.json'), 'utf-8'));
const routes: Array<{ path: string; element: string }> = pkg.customFields?.clarion?.routes ?? [];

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

describe('Transactions logos through the manifest route (spec 141)', () => {
  beforeEach(() => fakeBackend.reset());

  it('renders the route the manifest declares, and every logo image points at this node\'s logos route', async () => {
    const route = routes.find((r) => r.path === PATH);
    expect(route, 'the manifest declares the transactions route').toBeDefined();
    const name = (route as { element: string }).element.match(/^<\s*([A-Za-z0-9_]+)\s*\/>$/)?.[1] ?? '';
    const Component = exportsOfIndex[name] as React.ComponentType;
    expect(Component, `index.ts exports ${name}`).toBeTypeOf('function');

    fakeBackend.on('GET', '/transactions', {
      status: 200,
      data: fixtures.page([
        fixtures.transaction({ name: 'Routed Logo Shop', logo_id: logoId(11) }),
        fixtures.transaction({ id: 'tx-uuid-2', name: 'Routed Second Shop', logo_id: logoId(12) }),
        fixtures.transaction({ id: 'tx-uuid-3', name: 'Routed Plain Shop', logo_id: null }),
      ]),
    });

    renderAtRoute(<Component />, (route as { path: string }).path);

    await waitFor(() => expect(document.body.textContent).toContain('Routed Logo Shop'));
    const images = Array.from(document.querySelectorAll('img[data-testid="plaid-logo"]'));
    expect(images, 'one logo per row that has an id').toHaveLength(2);
    for (const image of images) {
      expect(image.getAttribute('src')).toMatch(/^http:\/\/localhost:8000\/api\/clarion-app\/plaid-integration\/logos\/[0-9a-f-]{36}$/);
    }
    expect(document.querySelectorAll('svg[data-testid="plaid-logo-placeholder"]')).toHaveLength(1);
    expect(fakeBackend.requests.every((r) => !r.path.includes('logos')), 'the slice never requests a logo').toBe(true);
  });
});
