import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

/**
 * The consent step for investments on a link card: the same control as the
 * liabilities one, told which product to add. Plaid Link is replaced by a
 * mock of react-plaid-link's usePlaidLink that records the options the
 * component passes and when it calls open(); the test then plays Link's
 * callbacks. The liabilities control's own file is not touched.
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
import { useGetInvestmentsQuery } from '../plaidIntegrationApi';
import { ConsentControl } from './ConsentControl';
import type { ItemType } from '../types';

const PATH = '/clarion-app/plaid-integration/links';
const ITEM_ID = 'item-uuid-consent';
const REPAIRED = `/items/${ITEM_ID}/repaired`;
const TOKEN = 'link-sandbox-fixture-investments';
const LIABILITIES_TOKEN = 'link-sandbox-fixture-liabilities';
const CONTEXT_KEY = 'clarion-app.plaid-integration.link';
const GRANTED = 'Investment details added. They will appear within a few minutes.';
const NOT_GRANTED = 'Plaid did not report investment details as granted for this link. You can try again.';
const START_FAILED = 'Plaid could not start adding investment details. Please try again in a few minutes.';

const successMetadata = {
  institution: { institution_id: 'ins_fixture_1', name: 'First Platypus Bank' },
  accounts: [],
  link_session_id: 'link-session-fixture-1',
  transfer_status: null,
};

const investmentsOffered = () =>
  fixtures.investmentStatus({
    state: 'not_consented',
    message: "Add investment details to see the holdings and activity of this link's investment accounts.",
    holdings_received_at: null,
    transactions_received_at: null,
    checked_at: null,
    consent_offered: true,
  });

const liabilitiesOffered = () =>
  fixtures.liabilityStatus({
    state: 'not_consented',
    message: "Add liability details to see what you owe and when on this link's cards and loans.",
    received_at: null,
    checked_at: null,
    consent_offered: true,
  });

/** A link offered investments only, whose liabilities are not offered. */
function onlyInvestments(): ItemType {
  return fixtures.item({
    id: ITEM_ID,
    liabilities: fixtures.liabilityStatus({ state: 'not_applicable', consent_offered: false }),
    investments: investmentsOffered(),
    accounts: [fixtures.account({ type: 'investment', subtype: 'brokerage' })],
  }) as unknown as ItemType;
}

/** A link offered liabilities only. */
function onlyLiabilities(): ItemType {
  return fixtures.item({
    id: ITEM_ID,
    liabilities: liabilitiesOffered(),
    investments: fixtures.investmentStatus({ state: 'not_applicable', consent_offered: false }),
  }) as unknown as ItemType;
}

/** A link offered both. */
function both(): ItemType {
  return fixtures.item({ id: ITEM_ID, liabilities: liabilitiesOffered(), investments: investmentsOffered() }) as unknown as ItemType;
}

const investmentsButton = /add investment details/i;
const liabilitiesButton = /add liability details/i;

function show(item: ItemType, product: 'investments' | 'liabilities' = 'investments') {
  const Control = ConsentControl as unknown as React.ComponentType<{ item: ItemType; product?: string }>;
  return renderAtRoute(<Control item={item} product={product} />, PATH);
}

async function startLink(item: ItemType = onlyInvestments()) {
  fakeBackend.on('POST', '/link-token', { status: 200, data: { link_token: TOKEN, expiration: '2026-12-06T14:00:00Z' } });
  show(item);
  await userEvent.setup().click(await screen.findByRole('button', { name: investmentsButton }));
  await waitFor(() => expect(plaidLink.opened).toContain(TOKEN));
}

async function succeed(token: string = TOKEN) {
  await act(async () => {
    plaidLink.configs.get(token)!.onSuccess('public-sandbox-ignored', successMetadata);
  });
}

describe('ConsentControl for investments', () => {
  beforeEach(() => {
    fakeBackend.reset();
    plaidLink.configs.clear();
    plaidLink.opened = [];
    plaidLink.contextAtOpen = [];
    sessionStorage.clear();
  });

  it('is labelled "Add investment details" and shown on a link offered investments whose liabilities are not offered', async () => {
    show(onlyInvestments());

    expect(await screen.findByRole('button', { name: investmentsButton })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: liabilitiesButton })).not.toBeInTheDocument();
    expect(fakeBackend.requests, 'nothing is asked of the server just by showing the card').toHaveLength(0);
  });

  it('is hidden when only liabilities are offered: the gate reads the product\'s own block', () => {
    show(onlyLiabilities());

    expect(screen.queryByRole('button', { name: investmentsButton })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: liabilitiesButton })).not.toBeInTheDocument();
    expect(screen.queryByText(/add investment details/i)).not.toBeInTheDocument();
  });

  it('is hidden on a link without an investments block at all', () => {
    const bare = fixtures.item({ id: ITEM_ID, liabilities: liabilitiesOffered() }) as Record<string, unknown>;
    delete bare.investments;
    expect('investments' in bare, 'premise: the key is absent').toBe(false);

    show(bare as unknown as ItemType);

    expect(screen.queryByRole('button', { name: investmentsButton })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: liabilitiesButton }), 'the liabilities offer is not this control\'s').not.toBeInTheDocument();
  });

  it('without a product it is still the liabilities control: it shows on a liabilities offer and not on an investments one', async () => {
    const Control = ConsentControl as unknown as React.ComponentType<{ item: ItemType }>;
    const first = renderAtRoute(<Control item={onlyInvestments()} />, PATH);
    expect(screen.queryByRole('button', { name: liabilitiesButton })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: investmentsButton })).not.toBeInTheDocument();
    first.unmount();

    renderAtRoute(<Control item={onlyLiabilities()} />, PATH);

    expect(await screen.findByRole('button', { name: liabilitiesButton })).toBeInTheDocument();
  });

  it('clicking it asks for a consent token for this link and the investments product, and stores the context first', async () => {
    await startLink();

    expect(fakeBackend.calls('POST', '/link-token')).toHaveLength(1);
    expect(fakeBackend.calls('POST', '/link-token')[0].body).toEqual({ item_id: ITEM_ID, mode: 'consent', product: 'investments' });
    const atOpen = plaidLink.contextAtOpen[plaidLink.opened.indexOf(TOKEN)];
    expect(atOpen, 'the OAuth return route can resume from the stored context').not.toBeNull();
    expect(JSON.parse(atOpen!)).toEqual({ link_token: TOKEN, mode: 'consent', item_id: ITEM_ID, product: 'investments' });
    expect(fakeBackend.calls('POST', REPAIRED), 'nothing is recorded before Link succeeds').toHaveLength(0);
  });

  it('on success it posts the completion with the investments product and shows the server\'s sentence', async () => {
    await startLink();
    fakeBackend.onConsentCompletion(ITEM_ID, 'granted', GRANTED, {}, 'investments');

    await succeed();

    await waitFor(() => expect(fakeBackend.calls('POST', REPAIRED)).toHaveLength(1));
    expect(fakeBackend.calls('POST', REPAIRED)[0].body).toEqual({ mode: 'consent', product: 'investments' });
    expect(await screen.findByText(GRANTED)).toBeInTheDocument();
    expect(fakeBackend.calls('POST', '/items'), 'a consent step never creates a link').toHaveLength(0);
    expect(sessionStorage.getItem(CONTEXT_KEY)).toBeNull();
  });

  it('a granted answer with no message shows "Investment details added."', async () => {
    await startLink();
    fakeBackend.onConsentCompletion(ITEM_ID, 'granted', null, {}, 'investments');

    await succeed();

    expect(await screen.findByText('Investment details added.')).toBeInTheDocument();
    expect(screen.queryByText('Liability details added.')).not.toBeInTheDocument();
  });

  it('the fake backend answers the product it was told: consent.product is investments', async () => {
    fakeBackend.onConsentCompletion(ITEM_ID, 'granted', null, {}, 'investments');
    fakeBackend.onConsentCompletion('item-other', 'granted', null);

    const investments = fakeBackend.handle({ url: REPAIRED, method: 'POST', body: { mode: 'consent', product: 'investments' } });
    const liabilities = fakeBackend.handle({ url: '/items/item-other/repaired', method: 'POST', body: { mode: 'consent', product: 'liabilities' } });

    expect('data' in investments && (investments.data as { consent: { product: string } }).consent.product).toBe('investments');
    expect('data' in liabilities && (liabilities.data as { consent: { product: string } }).consent.product).toBe('liabilities');
  });

  it('shows a not-granted answer\'s sentence as the server sent it', async () => {
    await startLink();
    fakeBackend.onConsentCompletion(ITEM_ID, 'not_granted', NOT_GRANTED, {}, 'investments');

    await succeed();

    expect(await screen.findByText(NOT_GRANTED)).toBeInTheDocument();
    expect(screen.queryByText(GRANTED)).not.toBeInTheDocument();
  });

  it('a granted completion refetches GET /investments, so the open Investments screen shows the new link', async () => {
    fakeBackend.on('POST', '/link-token', { status: 200, data: { link_token: TOKEN, expiration: '2026-12-06T14:00:00Z' } });
    function Probe() {
      useGetInvestmentsQuery();
      return null;
    }
    const Control = ConsentControl as unknown as React.ComponentType<{ item: ItemType; product: string }>;
    renderAtRoute(
      <>
        <Probe />
        <Control item={onlyInvestments()} product="investments" />
      </>,
      PATH,
    );
    await waitFor(() => expect(fakeBackend.calls('GET', '/investments')).toHaveLength(1));
    await userEvent.setup().click(await screen.findByRole('button', { name: investmentsButton }));
    await waitFor(() => expect(plaidLink.opened).toContain(TOKEN));
    fakeBackend.onConsentCompletion(ITEM_ID, 'granted', GRANTED, {}, 'investments');

    await succeed();

    await waitFor(() => expect(fakeBackend.calls('GET', '/investments')).toHaveLength(2));
  });

  it('cancelling Link posts nothing, shows nothing and clears the context', async () => {
    await startLink();

    await act(async () => {
      plaidLink.configs.get(TOKEN)!.onExit(null, { institution: null, status: 'choose_device', link_session_id: 'link-session-fixture-1', request_id: 'req-fixture-1' });
    });

    expect(fakeBackend.calls('POST', REPAIRED)).toHaveLength(0);
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(sessionStorage.getItem(CONTEXT_KEY)).toBeNull();
    expect(screen.getByRole('button', { name: investmentsButton }), 'the owner may try again').toBeInTheDocument();
  });

  it('a 502 from the token request shows the server\'s sentence and opens no Link', async () => {
    fakeBackend.on('POST', '/link-token', { status: 502, data: { error: 'plaid_unavailable', message: START_FAILED } });
    show(onlyInvestments());

    await userEvent.setup().click(await screen.findByRole('button', { name: investmentsButton }));

    expect(await screen.findByText(START_FAILED)).toBeInTheDocument();
    expect(plaidLink.opened).toEqual([]);
    expect(fakeBackend.calls('POST', REPAIRED)).toHaveLength(0);
  });

  it('two controls on one link work independently: each asks for its own product and shows its own answer', async () => {
    fakeBackend.on('POST', '/link-token', (request) => ({
      status: 200,
      data: { link_token: (request.body as { product: string }).product === 'investments' ? TOKEN : LIABILITIES_TOKEN, expiration: '2026-12-06T14:00:00Z' },
    }));
    const Control = ConsentControl as unknown as React.ComponentType<{ item: ItemType; product?: string }>;
    renderAtRoute(
      <>
        <Control item={both()} />
        <Control item={both()} product="investments" />
      </>,
      PATH,
    );
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: investmentsButton }));
    await waitFor(() => expect(plaidLink.opened).toContain(TOKEN));
    expect(plaidLink.opened, 'the liabilities control did not start').not.toContain(LIABILITIES_TOKEN);
    expect(fakeBackend.calls('POST', '/link-token')[0].body).toEqual({ item_id: ITEM_ID, mode: 'consent', product: 'investments' });
    fakeBackend.onConsentCompletion(ITEM_ID, 'granted', GRANTED, {}, 'investments');

    await succeed();

    expect(await screen.findByText(GRANTED)).toBeInTheDocument();
    expect(screen.getAllByText(/details added/i), 'only one control shows a sentence').toHaveLength(1);
    expect(screen.getByRole('button', { name: liabilitiesButton }), 'the other control is untouched').toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: liabilitiesButton }));
    await waitFor(() => expect(plaidLink.opened).toContain(LIABILITIES_TOKEN));
    expect(fakeBackend.calls('POST', '/link-token')[1].body).toEqual({ item_id: ITEM_ID, mode: 'consent', product: 'liabilities' });
  });
});
