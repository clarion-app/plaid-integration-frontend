/**
 * Test support (excluded from the build by tsconfig): render through
 * MemoryRouter → Provider with a store holding the package's real slice,
 * the way the host mounts a manifest route.
 *
 * Import only after `@clarion-app/frontend-base` is mocked.
 */
import React from 'react';
import { render } from '@testing-library/react';
import { Provider } from 'react-redux';
import { configureStore } from '@reduxjs/toolkit';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { plaidIntegrationApi } from '../plaidIntegrationApi';

export function createTestStore() {
  return configureStore({
    reducer: {
      [plaidIntegrationApi.reducerPath]: plaidIntegrationApi.reducer,
    },
    middleware: (getDefault) => getDefault().concat(plaidIntegrationApi.middleware),
  });
}

export type TestStore = ReturnType<typeof createTestStore>;

/** Render `element` at `path`, entered at `entry` (defaults to `path`). */
export function renderAtRoute(element: React.ReactElement, path: string, entry?: string) {
  const store = createTestStore();
  const result = render(
    <MemoryRouter initialEntries={[entry ?? path]}>
      <Provider store={store}>
        <Routes>
          <Route path={path} element={element} />
          <Route path="*" element={<div data-testid="navigated-away" />} />
        </Routes>
      </Provider>
    </MemoryRouter>,
  );
  return { ...result, store };
}
