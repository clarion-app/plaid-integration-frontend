import { describe, it, expect, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Manifest verification — spec 137 T017, contracts/frontend-manifest.md.
 *
 * Adapted from llm-client-frontend's src/manifest.test.ts. package.json is
 * read as data (it is the manifest the host consumes). index.ts is NOT parsed
 * as text: the module is imported and its real exports are inspected, so a
 * component that is exported but broken, or an api slice exported under a
 * different binding, is caught by behaviour rather than by spelling
 * (CLAUDE.md: no test asserts on source text).
 *
 * The host generates its store from customFields.clarion.api and its routes
 * from customFields.clarion.routes; a route element receives no props.
 */

const baseQueryCalls: Array<Record<string, unknown>> = [];

vi.mock('@clarion-app/frontend-base', () => ({
  createBackendConfig: () => ({
    backend: { url: 'http://localhost:8000', token: 'test-token', user: { id: 'user-1', name: '', email: '' } },
    updateFrontend: () => {},
  }),
  createBaseQuery: (options: Record<string, unknown>) => {
    baseQueryCalls.push(options);
    return async () => ({ data: {} });
  },
  registerUserChannelHandler: () => {},
}));

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pkg = JSON.parse(fs.readFileSync(path.resolve(__dirname, '..', 'package.json'), 'utf-8'));

const clarion = pkg.customFields?.clarion ?? {};
const routes: Array<{ path: string; element: string }> = clarion.routes ?? [];
const menu: { name?: string; entries?: Array<{ name: string; path: string }> } = clarion.menu ?? {};
const menuEntries = menu.entries ?? [];
const apiList: string[] = clarion.api ?? [];

const exportsOfIndex: Record<string, unknown> = await import('./index');

const EXPECTED_ROUTES = [
  { path: '/clarion-app/plaid-integration/transactions', element: 'Transactions' },
  { path: '/clarion-app/plaid-integration/recurring', element: 'Recurring' },
  { path: '/clarion-app/plaid-integration/investments', element: 'Investments' },
  { path: '/clarion-app/plaid-integration/statements', element: 'Statements' },
  { path: '/clarion-app/plaid-integration/links', element: 'Links' },
  { path: '/clarion-app/plaid-integration/settings', element: 'PlaidSettings' },
  { path: '/clarion-app/plaid-integration/oauth-return', element: 'OAuthReturn' },
];

const EXPECTED_MENU = [
  { name: 'Transactions', path: '/clarion-app/plaid-integration/transactions' },
  { name: 'Recurring', path: '/clarion-app/plaid-integration/recurring' },
  { name: 'Investments', path: '/clarion-app/plaid-integration/investments' },
  { name: 'Statements', path: '/clarion-app/plaid-integration/statements' },
  { name: 'Linked accounts', path: '/clarion-app/plaid-integration/links' },
  { name: 'Plaid settings', path: '/clarion-app/plaid-integration/settings' },
];

function componentNameFromElement(element: string): string {
  const m = element.match(/^<\s*([A-Za-z0-9_]+)\s*\/>$/);
  if (!m) {
    throw new Error(`manifest.test.ts: could not parse a component name out of route element "${element}"`);
  }
  return m[1];
}

/** An RTK Query slice, recognised by what it is rather than by its name. */
function isApiSlice(value: unknown): value is { reducerPath: string; reducer: unknown; middleware: unknown } {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { reducerPath?: unknown }).reducerPath === 'string' &&
    typeof (value as { reducer?: unknown }).reducer === 'function' &&
    typeof (value as { middleware?: unknown }).middleware === 'function'
  );
}

describe('manifest — routes (FM)', () => {
  it('declares exactly the seven routes, each with its element', () => {
    expect(routes.map((r) => ({ path: r.path, element: componentNameFromElement(r.element) }))).toEqual(EXPECTED_ROUTES);
  });

  it.each(EXPECTED_ROUTES)('$element is exported from index.ts as a component taking no props', ({ element }) => {
    const component = exportsOfIndex[element];
    expect(typeof component, `${element} is not exported from index.ts`).toBe('function');
    expect((component as (...args: unknown[]) => unknown).length).toBe(0);
  });

  it('every route element in package.json is exported from index.ts', () => {
    const missing = routes
      .map((r) => componentNameFromElement(r.element))
      .filter((name) => typeof exportsOfIndex[name] !== 'function');
    expect(missing).toEqual([]);
  });

  it('no Messages/Message route remains', () => {
    for (const route of routes) {
      expect(route.path).not.toMatch(/messages/i);
      expect(componentNameFromElement(route.element)).not.toMatch(/^Messages?$/);
    }
  });
});

describe('manifest — menu (FM)', () => {
  it('is named "Finances"', () => {
    expect(menu.name).toBe('Finances');
  });

  it('has exactly the six entries, in order', () => {
    expect(menuEntries).toEqual(EXPECTED_MENU);
  });

  it('has no entry for /oauth-return', () => {
    expect(menuEntries.some((e) => e.path.includes('oauth-return'))).toBe(false);
  });

  it('every menu entry points at a declared route', () => {
    const routePaths = new Set(routes.map((r) => r.path));
    expect(menuEntries.filter((e) => !routePaths.has(e.path))).toEqual([]);
  });
});

describe('manifest — api (FM)', () => {
  it('lists exactly plaidIntegrationApi', () => {
    expect(apiList).toEqual(['plaidIntegrationApi']);
  });

  it('every exported RTK Query slice is listed in clarion.api, and nothing listed is missing from the exports', () => {
    const exportedSlices = Object.entries(exportsOfIndex)
      .filter(([, value]) => isApiSlice(value))
      .map(([name]) => name)
      .sort();

    expect(exportedSlices).toEqual([...apiList].sort());
    for (const name of apiList) {
      expect(isApiSlice(exportsOfIndex[name]), `${name} is listed in clarion.api but is not an exported slice`).toBe(true);
    }
  });

  it('the slice uses the package reducerPath and route prefix', () => {
    const slice = exportsOfIndex.plaidIntegrationApi;
    expect(isApiSlice(slice)).toBe(true);
    expect((slice as { reducerPath: string }).reducerPath).toBe('clarion-app-plaid-integration-api');
    expect(baseQueryCalls.some((options) => options.routePrefix === '/api/clarion-app/plaid-integration')).toBe(true);
  });
});

describe('manifest — the scaffold is gone (FM)', () => {
  it('index.ts exports no Messages or Message', () => {
    expect(Object.keys(exportsOfIndex)).not.toContain('Messages');
    expect(Object.keys(exportsOfIndex)).not.toContain('Message');
  });

  it('no export is a leftover message hook or type helper', () => {
    expect(Object.keys(exportsOfIndex).filter((name) => /message/i.test(name))).toEqual([]);
  });
});
