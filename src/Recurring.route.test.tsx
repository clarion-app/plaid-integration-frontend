import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

/**
 * Spec 143 T034: <Recurring /> through its manifest route. The host renders a
 * route element with no props, so the component must take none and load its
 * own data (CLAUDE.md "Frontend wiring is invisible to package tests").
 */

vi.mock('./config', async () => (await import('./testing/fakeBackend')).configMock());
vi.mock('@clarion-app/frontend-base', async () => (await import('./testing/fakeBackend')).frontendBaseMock());

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fakeBackend, fixtures } from './testing/fakeBackend';
import { renderAtRoute } from './testing/renderWithStore';
import { Recurring } from './Recurring';

const exportsOfIndex: Record<string, unknown> = await import('./index');
const pkg = JSON.parse(fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'package.json'), 'utf-8'));
const routes: Array<{ path: string; element: string }> = pkg.customFields?.clarion?.routes ?? [];

const PATH = '/clarion-app/plaid-integration/recurring';

function routedComponent(): { Component: React.ComponentType; path: string } {
  const route = routes.find((r) => r.path === PATH);
  expect(route, 'the manifest declares the recurring route').toBeDefined();
  const name = (route as { element: string }).element.match(/^<\s*([A-Za-z0-9_]+)\s*\/>$/)?.[1] ?? '';
  const Component = exportsOfIndex[name] as React.ComponentType;
  expect(Component, `index.ts exports ${name}`).toBeTypeOf('function');
  return { Component, path: (route as { path: string }).path };
}

describe('Recurring via its declared route', () => {
  beforeEach(() => fakeBackend.reset());

  it('takes no required props (arity 0)', () => {
    expect(Recurring.length).toBe(0);
  });

  it('the manifest element is the exported Recurring', () => {
    expect(routedComponent().Component).toBe(Recurring);
  });

  it('renders the seeded streams when mounted with no props, with exactly one list request', async () => {
    fakeBackend.on('GET', '/recurring', {
      status: 200,
      data: fixtures.recurringList([fixtures.recurringStream({ description: 'ROUTED STREAM' })]),
    });
    const { Component, path: routePath } = routedComponent();

    renderAtRoute(<Component />, routePath);

    await waitFor(() => expect(document.body.textContent).toContain('ROUTED STREAM'));
    expect(fakeBackend.calls('GET', '/recurring')).toHaveLength(1);
  });

  it('opens a stream\'s detail (one detail request) and then a transaction\'s dialog, when mounted with no props', async () => {
    const stream = fixtures.recurringStream({ id: 'routed-stream-1', description: 'ROUTED DETAIL STREAM' });
    fakeBackend.on('GET', '/recurring', { status: 200, data: fixtures.recurringList([stream]) });
    fakeBackend.on('GET', '/recurring/routed-stream-1', {
      status: 200,
      data: fixtures.recurringDetail(stream, [fixtures.transaction({ id: 'tx-r1', name: 'Routed Member Shop' })]),
    });
    const { Component, path: routePath } = routedComponent();
    renderAtRoute(<Component />, routePath);
    const user = userEvent.setup();

    const row = await waitFor(() => {
      const found = screen.queryAllByTestId('recurring-row').find((r) => (r.textContent ?? '').includes('ROUTED DETAIL STREAM'));
      if (!found) throw new Error('no row yet');
      return found;
    });
    await user.click(row);

    const panel = await screen.findByTestId('recurring-detail');
    await waitFor(() => expect(panel.textContent).toContain('Routed Member Shop'));
    expect(fakeBackend.calls('GET', '/recurring/routed-stream-1')).toHaveLength(1);

    await user.click(within(panel).getByText('Routed Member Shop'));

    expect(await screen.findByRole('dialog', { name: 'Routed Member Shop' })).toBeInTheDocument();
  });
});
