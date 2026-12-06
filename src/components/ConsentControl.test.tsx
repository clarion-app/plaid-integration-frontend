import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

/**
 * The consent step on a link card. Plaid Link is
 * replaced by a mock of react-plaid-link's usePlaidLink that records the
 * options the component passes and when it calls open(); the test then plays
 * Link's callbacks. The component takes one prop, `item`, and renders the
 * link's own offer: nothing unless `item.liabilities.consent_offered`.
 */

const plaidLink = vi.hoisted(() => ({
  configs: new Map<string, Record<string, any>>(),
  opened: [] as Array<string | null>,
  contextAtOpen: [] as Array<string | null>,
}));

vi.mock('react-plaid-link', () => ({
  usePlaidLink: (config: Record<string, any>) => {
    if (typeof config?.token === 'string') plaidLink.configs.set(config.token, config);
    return {
      open: () => {
        plaidLink.opened.push((config?.token as string | null) ?? null);
        plaidLink.contextAtOpen.push(sessionStorage.getItem('clarion-app.plaid-integration.link'));
      },
      ready: Boolean(config?.token),
      error: null,
      exit: () => {},
      submit: () => {},
    };
  },
  PlaidLink: () => null,
}));

vi.mock('../config', async () => (await import('../testing/fakeBackend')).configMock());
vi.mock('@clarion-app/frontend-base', async () => (await import('../testing/fakeBackend')).frontendBaseMock());

import { fakeBackend, fixtures } from '../testing/fakeBackend';
import { renderAtRoute } from '../testing/renderWithStore';
import { ConsentControl } from './ConsentControl';
import type { ItemType } from '../types';

const PATH = '/clarion-app/plaid-integration/links';
const ITEM_ID = 'item-uuid-consent';
const REPAIRED = `/items/${ITEM_ID}/repaired`;
const TOKEN = 'link-sandbox-fixture-consent';
const CONTEXT_KEY = 'clarion-app.plaid-integration.link';
const GRANTED = 'Liability details added. They will appear within a few minutes.';
const NOT_GRANTED = 'Plaid did not report liability details as granted for this link. You can try again.';
const START_FAILED = 'Plaid could not start adding liability details. Please try again in a few minutes.';
const NEEDS_REPAIR = 'Repair this link first, then add liability details.';

const successMetadata = {
  institution: { institution_id: 'ins_fixture_1', name: 'First Platypus Bank' },
  accounts: [],
  link_session_id: 'link-session-fixture-1',
  transfer_status: null,
};

function offered(): ItemType {
  return fixtures.item({
    id: ITEM_ID,
    liabilities: fixtures.liabilityStatus({
      state: 'not_consented',
      message: "Add liability details to see what you owe and when on this link's cards and loans.",
      received_at: null,
      checked_at: null,
      consent_offered: true,
    }),
    accounts: [fixtures.account({ type: 'credit', subtype: 'credit card' })],
  }) as unknown as ItemType;
}

function notOffered(state: string): ItemType {
  return fixtures.item({
    id: ITEM_ID,
    liabilities: fixtures.liabilityStatus({ state, consent_offered: false }),
  }) as unknown as ItemType;
}

function show(item: ItemType) {
  return renderAtRoute(<ConsentControl item={item} />, PATH);
}

const buttonName = /add liability details/i;

async function startLink() {
  fakeBackend.on('POST', '/link-token', { status: 200, data: { link_token: TOKEN, expiration: '2026-12-06T14:00:00Z' } });
  show(offered());
  await userEvent.setup().click(await screen.findByRole('button', { name: buttonName }));
  await waitFor(() => expect(plaidLink.opened).toContain(TOKEN));
}

describe('ConsentControl', () => {
  beforeEach(() => {
    fakeBackend.reset();
    plaidLink.configs.clear();
    plaidLink.opened = [];
    plaidLink.contextAtOpen = [];
    sessionStorage.clear();
  });

  it.each(['current', 'not_applicable', 'checking', 'unavailable', 'failed', 'waiting', 'paused'])(
    'shows nothing for a link whose liabilities state is %s and which is not offered the step',
    (state) => {
      show(notOffered(state));

      expect(screen.queryByRole('button', { name: buttonName })).not.toBeInTheDocument();
      expect(screen.queryByText(/add liability details/i)).not.toBeInTheDocument();
      expect(fakeBackend.requests, 'nothing is asked of the server just by showing the card').toHaveLength(0);
    },
  );

  it('offers "Add liability details" when the server says the step is offered', async () => {
    show(offered());

    expect(await screen.findByRole('button', { name: buttonName })).toBeInTheDocument();
    expect(fakeBackend.requests).toHaveLength(0);
  });

  it('clicking it asks for a consent token for this link and the product, opens Link, and stores the context first', async () => {
    await startLink();

    expect(fakeBackend.calls('POST', '/link-token')).toHaveLength(1);
    expect(fakeBackend.calls('POST', '/link-token')[0].body).toEqual({ item_id: ITEM_ID, mode: 'consent', product: 'liabilities' });

    const atOpen = plaidLink.contextAtOpen[plaidLink.opened.indexOf(TOKEN)];
    expect(atOpen, 'the OAuth return route can resume from the stored context').not.toBeNull();
    expect(JSON.parse(atOpen!)).toEqual({ link_token: TOKEN, mode: 'consent', item_id: ITEM_ID, product: 'liabilities' });
    expect(fakeBackend.calls('POST', REPAIRED), 'nothing is recorded before Link succeeds').toHaveLength(0);
  });

  it('on success it posts the completion with the mode and product, shows the answer message, and clears the context', async () => {
    await startLink();
    fakeBackend.on('POST', REPAIRED, {
      status: 200,
      data: { data: fixtures.item({ id: ITEM_ID }), consent: { product: 'liabilities', outcome: 'granted', message: GRANTED } },
    });

    await act(async () => {
      plaidLink.configs.get(TOKEN)!.onSuccess('public-sandbox-ignored', successMetadata);
    });

    await waitFor(() => expect(fakeBackend.calls('POST', REPAIRED)).toHaveLength(1));
    expect(fakeBackend.calls('POST', REPAIRED)[0].body).toEqual({ mode: 'consent', product: 'liabilities' });
    expect(await screen.findByText(GRANTED)).toBeInTheDocument();
    expect(fakeBackend.calls('POST', '/items'), 'a consent step never creates a link').toHaveLength(0);
    expect(sessionStorage.getItem(CONTEXT_KEY)).toBeNull();
  });

  it('shows a not-granted answer\'s sentence as the server sent it', async () => {
    await startLink();
    fakeBackend.on('POST', REPAIRED, {
      status: 200,
      data: { data: fixtures.item({ id: ITEM_ID }), consent: { product: 'liabilities', outcome: 'not_granted', message: NOT_GRANTED } },
    });

    await act(async () => {
      plaidLink.configs.get(TOKEN)!.onSuccess('public-sandbox-ignored', successMetadata);
    });

    expect(await screen.findByText(NOT_GRANTED)).toBeInTheDocument();
    expect(screen.queryByText(GRANTED)).not.toBeInTheDocument();
  });

  it('cancelling Link posts nothing, shows nothing and clears the context', async () => {
    await startLink();

    await act(async () => {
      plaidLink.configs.get(TOKEN)!.onExit(null, { institution: null, status: 'choose_device', link_session_id: 'link-session-fixture-1', request_id: 'req-fixture-1' });
    });

    expect(fakeBackend.calls('POST', REPAIRED)).toHaveLength(0);
    expect(fakeBackend.requests.filter((r) => r.method === 'POST')).toHaveLength(1); // the token request only
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(screen.queryByText(GRANTED)).not.toBeInTheDocument();
    expect(screen.queryByText(NOT_GRANTED)).not.toBeInTheDocument();
    expect(sessionStorage.getItem(CONTEXT_KEY)).toBeNull();
    expect(screen.getByRole('button', { name: buttonName }), 'the owner may try again').toBeInTheDocument();
  });

  it.each([
    [409, { error: 'needs_repair', message: NEEDS_REPAIR }, NEEDS_REPAIR],
    [502, { error: 'plaid_unavailable', message: START_FAILED }, START_FAILED],
  ])('a %i from the token request shows the server\'s message and opens no Link', async (status, data, message) => {
    fakeBackend.on('POST', '/link-token', { status, data });
    show(offered());

    await userEvent.setup().click(await screen.findByRole('button', { name: buttonName }));

    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(plaidLink.opened).toEqual([]);
    expect(fakeBackend.calls('POST', REPAIRED)).toHaveLength(0);
    expect(sessionStorage.getItem(CONTEXT_KEY)).toBeNull();
  });

  it('a 409 from the completion shows the server\'s message and nothing of its own', async () => {
    await startLink();
    fakeBackend.on('POST', REPAIRED, { status: 409, data: { error: 'needs_repair', message: NEEDS_REPAIR } });

    await act(async () => {
      plaidLink.configs.get(TOKEN)!.onSuccess('public-sandbox-ignored', successMetadata);
    });

    expect(await screen.findByText(NEEDS_REPAIR)).toBeInTheDocument();
    expect(screen.queryByText(GRANTED)).not.toBeInTheDocument();
  });
});
