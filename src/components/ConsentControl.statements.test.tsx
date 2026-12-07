import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

/**
 * The consent step for statements on a link card: the same control as the
 * liabilities and investments ones, told which product to add. Plaid Link is
 * replaced by a mock of react-plaid-link's usePlaidLink that records the
 * options the component passes and when it calls open(); the test then plays
 * Link's callbacks. The other two products' control files are not touched.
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
import { statementStatus } from '../testing/statementFixtures';
import { renderAtRoute } from '../testing/renderWithStore';
import { useListStatementsQuery } from '../plaidIntegrationApi';
import { ConsentControl, GRANTED_FALLBACKS } from './ConsentControl';
import type { ItemType } from '../types';

const PATH = '/clarion-app/plaid-integration/links';
const ITEM_ID = 'item-uuid-consent';
const REPAIRED = `/items/${ITEM_ID}/repaired`;
const TOKEN = 'link-sandbox-fixture-statements';
const INVESTMENTS_TOKEN = 'link-sandbox-fixture-investments';
const CONTEXT_KEY = 'clarion-app.plaid-integration.link';
const GRANTED = 'Statements added. They will appear within a few minutes.';
const NOT_GRANTED = 'Plaid did not report statements as granted for this link. You can try again.';
const START_FAILED = 'Plaid could not start adding statements. Please try again in a few minutes.';

const successMetadata = {
  institution: { institution_id: 'ins_fixture_1', name: 'First Platypus Bank' },
  accounts: [],
  link_session_id: 'link-session-fixture-1',
  transfer_status: null,
};

const statementsOffered = () =>
  statementStatus({
    state: 'not_consented',
    message: "Add statements to keep this link's bank statements on this node.",
    checked_at: null,
    consent_offered: true,
  });

const investmentsOffered = () =>
  fixtures.investmentStatus({
    state: 'not_consented',
    message: "Add investment details to see the holdings and activity of this link's investment accounts.",
    holdings_received_at: null,
    transactions_received_at: null,
    checked_at: null,
    consent_offered: true,
  });

/** A link offered statements only: the other two products are not offered. */
function onlyStatements(): ItemType {
  return fixtures.item({
    id: ITEM_ID,
    liabilities: fixtures.liabilityStatus({ state: 'not_applicable', consent_offered: false }),
    investments: fixtures.investmentStatus({ state: 'not_applicable', consent_offered: false }),
    statements: statementsOffered(),
  }) as unknown as ItemType;
}

/** A link offered investments only, whose statements are not offered. */
function onlyInvestments(): ItemType {
  return fixtures.item({
    id: ITEM_ID,
    liabilities: fixtures.liabilityStatus({ state: 'not_applicable', consent_offered: false }),
    investments: investmentsOffered(),
    statements: statementStatus({ state: 'not_applicable', consent_offered: false }),
  }) as unknown as ItemType;
}

/** A link offered statements and investments. */
function both(): ItemType {
  return fixtures.item({
    id: ITEM_ID,
    liabilities: fixtures.liabilityStatus({ state: 'not_applicable', consent_offered: false }),
    investments: investmentsOffered(),
    statements: statementsOffered(),
  }) as unknown as ItemType;
}

const statementsButton = /add statements/i;
const investmentsButton = /add investment details/i;
const liabilitiesButton = /add liability details/i;

function show(item: ItemType, product: string = 'statements') {
  const Control = ConsentControl as unknown as React.ComponentType<{ item: ItemType; product?: string }>;
  return renderAtRoute(<Control item={item} product={product} />, PATH);
}

async function startLink(item: ItemType = onlyStatements()) {
  fakeBackend.on('POST', '/link-token', { status: 200, data: { link_token: TOKEN, expiration: '2026-12-06T14:00:00Z' } });
  show(item);
  await userEvent.setup().click(await screen.findByRole('button', { name: statementsButton }));
  await waitFor(() => expect(plaidLink.opened).toContain(TOKEN));
}

async function succeed(token: string = TOKEN) {
  await act(async () => {
    plaidLink.configs.get(token)!.onSuccess('public-sandbox-ignored', successMetadata);
  });
}

describe('ConsentControl for statements', () => {
  beforeEach(() => {
    fakeBackend.reset();
    plaidLink.configs.clear();
    plaidLink.opened = [];
    plaidLink.contextAtOpen = [];
    sessionStorage.clear();
  });

  it('is labelled "Add statements" and shown on a link offered statements whose other products are not offered', async () => {
    show(onlyStatements());

    expect(await screen.findByRole('button', { name: statementsButton })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: investmentsButton })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: liabilitiesButton })).not.toBeInTheDocument();
    expect(fakeBackend.requests, 'nothing is asked of the server just by showing the card').toHaveLength(0);
  });

  it('is hidden when only investments are offered: the gate reads the product\'s own block', () => {
    show(onlyInvestments());

    expect(screen.queryByRole('button', { name: statementsButton })).not.toBeInTheDocument();
    expect(screen.queryByText(/add statements/i)).not.toBeInTheDocument();
  });

  it('is hidden on a link without a statements block at all (a peer or an older node)', () => {
    const bare = fixtures.item({ id: ITEM_ID, investments: investmentsOffered() }) as Record<string, unknown>;
    delete bare.statements;
    expect('statements' in bare, 'premise: the key is absent').toBe(false);

    show(bare as unknown as ItemType);

    expect(screen.queryByRole('button', { name: statementsButton })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: investmentsButton }), 'the investments offer is not this control\'s').not.toBeInTheDocument();
  });

  it('is hidden when the statements block says the step is not offered', () => {
    show(fixtures.item({ id: ITEM_ID, statements: statementStatus({ state: 'current', consent_offered: false }) }) as unknown as ItemType);

    expect(screen.queryByRole('button', { name: statementsButton })).not.toBeInTheDocument();
  });

  it('has "Statements added." as its own granted fallback, beside the other two', () => {
    expect(GRANTED_FALLBACKS).toMatchObject({
      liabilities: 'Liability details added.',
      investments: 'Investment details added.',
      statements: 'Statements added.',
    });
  });

  it('clicking it asks for a consent token for this link and the statements product, and stores the context first', async () => {
    await startLink();

    expect(fakeBackend.calls('POST', '/link-token')).toHaveLength(1);
    expect(fakeBackend.calls('POST', '/link-token')[0].body).toEqual({ item_id: ITEM_ID, mode: 'consent', product: 'statements' });
    const atOpen = plaidLink.contextAtOpen[plaidLink.opened.indexOf(TOKEN)];
    expect(atOpen, 'the OAuth return route can resume from the stored context').not.toBeNull();
    expect(JSON.parse(atOpen!)).toEqual({ link_token: TOKEN, mode: 'consent', item_id: ITEM_ID, product: 'statements' });
    expect(fakeBackend.calls('POST', REPAIRED), 'nothing is recorded before Link succeeds').toHaveLength(0);
  });

  it('on success it posts the completion with the statements product and shows the server\'s sentence', async () => {
    await startLink();
    fakeBackend.onConsentCompletion(ITEM_ID, 'granted', GRANTED, {}, 'statements');

    await succeed();

    await waitFor(() => expect(fakeBackend.calls('POST', REPAIRED)).toHaveLength(1));
    expect(fakeBackend.calls('POST', REPAIRED)[0].body).toEqual({ mode: 'consent', product: 'statements' });
    expect(await screen.findByText(GRANTED)).toBeInTheDocument();
    expect(fakeBackend.calls('POST', '/items'), 'a consent step never creates a link').toHaveLength(0);
    expect(sessionStorage.getItem(CONTEXT_KEY)).toBeNull();
  });

  it('prefers the server\'s sentence to the fallback when both could be shown', async () => {
    await startLink();
    fakeBackend.onConsentCompletion(ITEM_ID, 'granted', 'The server\'s own words about statements.', {}, 'statements');

    await succeed();

    expect(await screen.findByText('The server\'s own words about statements.')).toBeInTheDocument();
    expect(screen.queryByText('Statements added.')).not.toBeInTheDocument();
  });

  it('a granted answer with no message shows "Statements added."', async () => {
    await startLink();
    fakeBackend.onConsentCompletion(ITEM_ID, 'granted', null, {}, 'statements');

    await succeed();

    expect(await screen.findByText('Statements added.')).toBeInTheDocument();
    expect(screen.queryByText('Investment details added.')).not.toBeInTheDocument();
    expect(screen.queryByText('Liability details added.')).not.toBeInTheDocument();
  });

  it('a not-granted answer with no message shows nothing of its own', async () => {
    await startLink();
    fakeBackend.onConsentCompletion(ITEM_ID, 'not_granted', null, {}, 'statements');

    await succeed();

    await waitFor(() => expect(fakeBackend.calls('POST', REPAIRED)).toHaveLength(1));
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('shows a not-granted answer\'s sentence as the server sent it', async () => {
    await startLink();
    fakeBackend.onConsentCompletion(ITEM_ID, 'not_granted', NOT_GRANTED, {}, 'statements');

    await succeed();

    expect(await screen.findByText(NOT_GRANTED)).toBeInTheDocument();
    expect(screen.queryByText(GRANTED)).not.toBeInTheDocument();
  });

  it('a refused completion shows the server\'s sentence and nothing of its own', async () => {
    await startLink();
    fakeBackend.on('POST', REPAIRED, { status: 409, data: { error: 'needs_repair', message: 'Repair this link first, then add statements.' } });

    await succeed();

    expect(await screen.findByText('Repair this link first, then add statements.')).toBeInTheDocument();
  });

  it('a granted completion refetches GET /statements, so the open Statements screen shows the new documents', async () => {
    fakeBackend.on('POST', '/link-token', { status: 200, data: { link_token: TOKEN, expiration: '2026-12-06T14:00:00Z' } });
    function Probe() {
      useListStatementsQuery();
      return null;
    }
    const Control = ConsentControl as unknown as React.ComponentType<{ item: ItemType; product: string }>;
    renderAtRoute(
      <>
        <Probe />
        <Control item={onlyStatements()} product="statements" />
      </>,
      PATH,
    );
    await waitFor(() => expect(fakeBackend.calls('GET', '/statements')).toHaveLength(1));
    await userEvent.setup().click(await screen.findByRole('button', { name: statementsButton }));
    await waitFor(() => expect(plaidLink.opened).toContain(TOKEN));
    fakeBackend.onConsentCompletion(ITEM_ID, 'granted', GRANTED, {}, 'statements');

    await succeed();

    await waitFor(() => expect(fakeBackend.calls('GET', '/statements')).toHaveLength(2));
  });

  it('cancelling Link posts nothing, shows nothing and clears the context', async () => {
    await startLink();

    await act(async () => {
      plaidLink.configs.get(TOKEN)!.onExit(null, { institution: null, status: 'choose_device', link_session_id: 'link-session-fixture-1', request_id: 'req-fixture-1' });
    });

    expect(fakeBackend.calls('POST', REPAIRED)).toHaveLength(0);
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(sessionStorage.getItem(CONTEXT_KEY)).toBeNull();
    expect(screen.getByRole('button', { name: statementsButton }), 'the owner may try again').toBeInTheDocument();
  });

  it('a 502 from the token request shows the server\'s sentence and opens no Link', async () => {
    fakeBackend.on('POST', '/link-token', { status: 502, data: { error: 'plaid_unavailable', message: START_FAILED } });
    show(onlyStatements());

    await userEvent.setup().click(await screen.findByRole('button', { name: statementsButton }));

    expect(await screen.findByText(START_FAILED)).toBeInTheDocument();
    expect(plaidLink.opened).toEqual([]);
    expect(fakeBackend.calls('POST', REPAIRED)).toHaveLength(0);
  });

  it('two controls on one link work independently: each asks for its own product and shows its own answer', async () => {
    fakeBackend.on('POST', '/link-token', (request) => ({
      status: 200,
      data: { link_token: (request.body as { product: string }).product === 'statements' ? TOKEN : INVESTMENTS_TOKEN, expiration: '2026-12-06T14:00:00Z' },
    }));
    const Control = ConsentControl as unknown as React.ComponentType<{ item: ItemType; product?: string }>;
    renderAtRoute(
      <>
        <Control item={both()} product="investments" />
        <Control item={both()} product="statements" />
      </>,
      PATH,
    );
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: statementsButton }));
    await waitFor(() => expect(plaidLink.opened).toContain(TOKEN));
    expect(plaidLink.opened, 'the investments control did not start').not.toContain(INVESTMENTS_TOKEN);
    expect(fakeBackend.calls('POST', '/link-token')[0].body).toEqual({ item_id: ITEM_ID, mode: 'consent', product: 'statements' });
    fakeBackend.onConsentCompletion(ITEM_ID, 'granted', GRANTED, {}, 'statements');

    await succeed();

    expect(await screen.findByText(GRANTED)).toBeInTheDocument();
    expect(screen.getAllByRole('status'), 'only one control shows a sentence').toHaveLength(1);
    expect(screen.getByRole('button', { name: investmentsButton }), 'the other control is untouched').toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: investmentsButton }));
    await waitFor(() => expect(plaidLink.opened).toContain(INVESTMENTS_TOKEN));
    expect(fakeBackend.calls('POST', '/link-token')[1].body).toEqual({ item_id: ITEM_ID, mode: 'consent', product: 'investments' });
  });
});
