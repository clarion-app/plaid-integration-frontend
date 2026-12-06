import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { waitFor } from '@testing-library/react';

/**
 * <Investments /> through its manifest route. The host renders a route element
 * with no props, in a store built from `customFields.clarion.api`, so the
 * component must take none and load its own data.
 */

vi.mock('./config', async () => (await import('./testing/fakeBackend')).configMock());
vi.mock('@clarion-app/frontend-base', async () => (await import('./testing/fakeBackend')).frontendBaseMock());

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fakeBackend, fixtures } from './testing/fakeBackend';
import { renderAtRoute } from './testing/renderWithStore';

const exportsOfIndex: Record<string, unknown> = await import('./index');
const pkg = JSON.parse(fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'package.json'), 'utf-8'));
const routes: Array<{ path: string; element: string }> = pkg.customFields?.clarion?.routes ?? [];
const apis: string[] = pkg.customFields?.clarion?.api ?? [];

const PATH = '/clarion-app/plaid-integration/investments';

function routedComponent(): { Component: React.ComponentType; path: string } {
  const route = routes.find((r) => r.path === PATH);
  expect(route, 'the manifest declares the investments route').toBeDefined();
  const name = (route as { element: string }).element.match(/^<\s*([A-Za-z0-9_]+)\s*\/>$/)?.[1] ?? '';
  const Component = exportsOfIndex[name] as React.ComponentType;
  expect(Component, `index.ts exports ${name}`).toBeTypeOf('function');
  return { Component, path: (route as { path: string }).path };
}

describe('Investments via its declared route', () => {
  beforeEach(() => fakeBackend.reset());

  it('the manifest names the slice that carries the investments endpoints', () => {
    expect(apis).toContain('plaidIntegrationApi');
  });

  it('takes no required props (arity 0) and the manifest element is the exported Investments', () => {
    const { Component } = routedComponent();
    expect(Component.length).toBe(0);
    expect(Component.name).toBe('Investments');
  });

  it('renders a holding from the fake backend when mounted with no props, with exactly one list request', async () => {
    fakeBackend.on('GET', '/investments', {
      status: 200,
      data: fixtures.investmentsAnswer([
        fixtures.investmentAccount({ name: 'ROUTED BROKERAGE', holdings: [fixtures.holding({ security: fixtures.security({ name: 'ROUTED HOLDING FUND' }) })] }),
      ]),
    });
    const { Component, path: routePath } = routedComponent();

    renderAtRoute(<Component />, routePath);

    await waitFor(() => expect(document.body.textContent).toContain('ROUTED HOLDING FUND'));
    expect(document.body.textContent).toContain('ROUTED BROKERAGE');
    expect(fakeBackend.calls('GET', '/investments')).toHaveLength(1);
  });
});
