import { createApi } from '@reduxjs/toolkit/query/react';
import { createBaseQuery } from '@clarion-app/frontend-base';
import { backend } from './config';

/**
 * The package's one RTK Query slice (contracts/frontend-manifest.md), listed
 * in customFields.clarion.api. Endpoints are added per user story (T043+).
 */
export const plaidIntegrationApi = createApi({
  reducerPath: 'clarion-app-plaid-integration-api',
  baseQuery: createBaseQuery({ routePrefix: '/api/clarion-app/plaid-integration', backendConfig: backend }),
  tagTypes: ['Credentials', 'Items', 'Transactions'],
  endpoints: () => ({}),
});
