import { createApi } from '@reduxjs/toolkit/query/react';
import { createBaseQuery } from '@clarion-app/frontend-base';
import { backend } from '.';
import { LaravelModelType } from '@clarion-app/types';

export interface MessageType extends LaravelModelType {
  to: string;
  from: string;
  message: string;
}

export const plaidIntegrationApi = createApi({
  reducerPath: 'clarion-app-plaid-integration-api',
  baseQuery: createBaseQuery({ routePrefix: '/api/clarion-app/plaid-integration', backendConfig: backend }),
  tagTypes: ['Message'],
  endpoints: (builder) => ({
    getMessages: builder.query<MessageType[], void>({
      query: () => '/messages',
      providesTags: ['Message'],
    }),
    getMessage: builder.query<MessageType, string>({
      query: (id) => `/messages/${id}`,
      providesTags: ['Message'],
    }),
    createMessage: builder.mutation<MessageType, Partial<MessageType>>({
      query: (message) => ({
        url: '/messages',
        method: 'POST',
        body: message,
      }),
      invalidatesTags: ['Message'],
    }),
    updateMessage: builder.mutation<MessageType, { id: string; message: Partial<MessageType> }>({
      query: ({ id, message }) => ({
        url: `/messages/${id}`,
        method: 'PUT',
        body: message,
      }),
      invalidatesTags: ['Message'],
    }),
    deleteMessage: builder.mutation<void, string>({
      query: (id) => ({
        url: `/messages/${id}`,
        method: 'DELETE',
      }),
      invalidatesTags: ['Message'],
    }),
  }),
});

// Extract hooks
export const {
  useGetMessagesQuery,
  useGetMessageQuery,
  useCreateMessageMutation,
  useUpdateMessageMutation,
  useDeleteMessageMutation,
} = plaidIntegrationApi;
