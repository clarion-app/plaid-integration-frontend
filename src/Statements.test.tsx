import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

/**
 * The Statements screen (listing half), through the package's real slice and
 * components against the fake backend. The tests find things by roles, labels
 * and the sentences the server sends; the markup is not fixed.
 * Open and Download are covered in their own block below.
 */

vi.mock('./config', async () => (await import('./testing/fakeBackend')).configMock());
vi.mock('@clarion-app/frontend-base', async () => (await import('./testing/fakeBackend')).frontendBaseMock());

import { fakeBackend, fixtures, registeredChannelHandlers } from './testing/fakeBackend';
import { renderAtRoute } from './testing/renderWithStore';
import { Statements } from './Statements';
import './plaidRealtime';
import { StatementSentence } from './components/StatementSentence';
import { statementAccount, statementIn, statementLink, statementsAnswer, statementStatus } from './testing/statementFixtures';

const PATH = '/clarion-app/plaid-integration/statements';
const LINKS_PATH = '/clarion-app/plaid-integration/links';

const flat = (element: Element | null): string => (element?.textContent ?? '').replace(/\s+/g, ' ').trim();
const listCalls = () => fakeBackend.calls('GET', '/statements');
const lastParams = () => listCalls()[listCalls().length - 1]?.params ?? {};
const answer = (accounts: unknown[], links?: unknown[]) => ({ status: 200, data: statementsAnswer(accounts, links) });
/** The elements showing an account's name outside the filter's options. */
const accountText = (name: string) => screen.queryAllByText(new RegExp(name)).filter((el) => el.tagName !== 'OPTION');
const stamp = (iso: string) => new Date(iso).toLocaleString();

const ID = (n: number) => `3f2504e0-4f89-41d3-9a0c-0305e82c33${String(n).padStart(2, '0')}`;

describe('StatementSentence: what a link says about its statements', () => {
  it('shows the server\'s sentence exactly, never anything else of Plaid\'s', () => {
    render(<StatementSentence status={statementStatus({ state: 'waiting', message: 'Statements will appear in a few minutes.', checked_at: null })} />);

    expect(screen.getAllByText('Statements will appear in a few minutes.')).toHaveLength(1);
  });

  it('adds "Last updated {checked_at}" for a link that has been checked', () => {
    render(<StatementSentence status={statementStatus({ state: 'current', checked_at: '2026-12-05T09:00:00Z' })} />);

    expect(screen.getByText(/^Last updated /).textContent).toContain(stamp('2026-12-05T09:00:00Z'));
  });

  it('says "Last updated never" for a failed link that was never checked successfully', () => {
    render(<StatementSentence status={statementStatus({ state: 'failed', message: 'Statements could not be updated. Clarion will try again later.', checked_at: null })} />);

    expect(screen.getByText(/^Last updated never$/)).toBeInTheDocument();
  });

  it('takes "Last updated" from the last check and never from the time a document was last stored', () => {
    render(<StatementSentence status={statementStatus({ state: 'failed', message: 'x failed', checked_at: null, last_stored_at: '2026-12-05T09:00:00Z' })} />);

    expect(screen.getByText(/^Last updated never$/)).toBeInTheDocument();
    expect(document.body.textContent).not.toContain(stamp('2026-12-05T09:00:00Z'));
  });

  it('shows no "Last updated" for a link that has not been checked and has not failed', () => {
    render(<StatementSentence status={statementStatus({ state: 'waiting', message: 'Statements will appear in a few minutes.', checked_at: null })} />);

    expect(screen.queryByText(/Last updated/)).not.toBeInTheDocument();
  });

  it('adds "Next check {next_check_at}" when the server gives one', () => {
    render(<StatementSentence status={statementStatus({ state: 'unavailable', reason: 'plan', message: 'Your Plaid account does not include statements. Ask Plaid to enable it.', checked_at: null, next_check_at: '2026-12-13T09:00:00Z' })} />);

    expect(screen.getByText(/^Next check /).textContent).toContain(new Date('2026-12-13T09:00:00Z').toLocaleDateString());
  });

  it('shows no "Next check" without a date', () => {
    render(<StatementSentence status={statementStatus({ next_check_at: null })} />);

    expect(screen.queryByText(/Next check/)).not.toBeInTheDocument();
  });

  it('shows nothing for a missing block (a peer or an older node)', () => {
    const { container } = render(<StatementSentence status={undefined} />);

    expect(container).toBeEmptyDOMElement();
  });

  it('shows nothing for a link statements do not apply to, whatever message it carries', () => {
    const { container } = render(<StatementSentence status={statementStatus({ state: 'not_applicable', message: 'A sentence that must not be shown.', checked_at: null })} />);

    expect(container).toBeEmptyDOMElement();
  });
});

describe('Statements: what a link and its accounts show', () => {
  beforeEach(() => fakeBackend.reset());

  it('lists the link under its institution with its accounts, "Checking ··0000", and their statements newest first, with one list request', async () => {
    fakeBackend.on('GET', '/statements', answer([
      statementAccount({ statements: [
        statementIn('waiting', ID(1), { period: { year: 2026, month: 3 }, posted_on: '2026-04-01' }),
        statementIn('waiting', ID(2), { period: { year: 2026, month: 2 }, posted_on: '2026-03-01' }),
      ] }),
    ]));

    renderAtRoute(<Statements />, PATH);

    expect(await screen.findByRole('heading', { name: 'First Platypus Bank' })).toBeInTheDocument();
    const text = flat(document.body);
    expect(text).toContain('Checking ··0000');
    expect(text.indexOf('March 2026')).toBeGreaterThanOrEqual(0);
    expect(text.indexOf('March 2026')).toBeLessThan(text.indexOf('February 2026'));
    expect(text).toContain('Issued 1 Apr 2026');
    expect(text).toContain('Issued 1 Mar 2026');
    expect(listCalls()).toHaveLength(1);
  });

  it('shows the link\'s sentence with "Last updated {checked_at}" and "Next check {next_check_at}"', async () => {
    fakeBackend.on('GET', '/statements', answer(
      [statementAccount()],
      [statementLink({ status: statementStatus({ state: 'not_ready', message: "Plaid is still collecting this link's statements. Clarion will check again later.", checked_at: '2026-12-05T09:00:00Z', next_check_at: '2026-12-07T09:00:00Z' }) })],
    ));

    renderAtRoute(<Statements />, PATH);

    await screen.findByText("Plaid is still collecting this link's statements. Clarion will check again later.");
    expect(screen.getByText(/^Last updated /).textContent).toContain(stamp('2026-12-05T09:00:00Z'));
    expect(screen.getByText(/^Next check /).textContent).toContain(new Date('2026-12-07T09:00:00Z').toLocaleDateString());
  });

  it('says "Last updated never" for a failed link with no successful check, and does not take the time from a stored document', async () => {
    fakeBackend.on('GET', '/statements', answer(
      [statementAccount()],
      [statementLink({ status: statementStatus({ state: 'failed', message: 'Statements could not be updated. Clarion will try again later.', checked_at: null, last_stored_at: '2026-12-04T09:00:00Z' }) })],
    ));

    renderAtRoute(<Statements />, PATH);

    await screen.findByText('Statements could not be updated. Clarion will try again later.');
    expect(screen.getByText(/^Last updated never$/)).toBeInTheDocument();
    expect(document.body.textContent).not.toContain(stamp('2026-12-04T09:00:00Z'));
  });

  it('groups accounts under their own link', async () => {
    fakeBackend.on('GET', '/statements', answer(
      [
        statementAccount({ account_id: 'a1', item_id: 'item-1', name: 'Alpha Checking', mask: '1111' }),
        statementAccount({ account_id: 'a2', item_id: 'item-2', name: 'Beta Checking', mask: '2222' }),
      ],
      [
        statementLink({ item_id: 'item-1', institution_name: 'Alpha Bank' }),
        statementLink({ item_id: 'item-2', institution_name: 'Beta Bank' }),
      ],
    ));

    renderAtRoute(<Statements />, PATH);

    const alphaBank = await screen.findByRole('heading', { name: 'Alpha Bank' });
    const betaBank = screen.getByRole('heading', { name: 'Beta Bank' });
    const shown = (name: RegExp) => screen.getAllByText(name).filter((el) => el.tagName !== 'OPTION');
    const alphaAccount = shown(/Alpha Checking/);
    const betaAccount = shown(/Beta Checking/);
    expect(alphaAccount, 'the account is shown outside the filter').toHaveLength(1);
    expect(betaAccount).toHaveLength(1);
    const follows = (a: Element, b: Element) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(follows(alphaBank, alphaAccount[0])).toBe(true);
    expect(follows(alphaAccount[0], betaBank), "the first link's account comes before the second link").toBe(true);
    expect(follows(betaBank, betaAccount[0])).toBe(true);
  });

  it.each([
    ['waiting', 'This statement is waiting to be downloaded.'],
    ['retrying', 'This statement will be downloaded again later.'],
    ['refused', 'This statement could not be stored because it is too large.'],
    ['elsewhere', 'This statement is kept on the node where this link was made.'],
    ['removed', 'This statement was not downloaded and is no longer updated because the link was removed.'],
  ])('shows the server\'s sentence for a %s document', async (state, sentence) => {
    fakeBackend.on('GET', '/statements', answer([statementAccount({ statements: [statementIn(state, ID(1))] })]));

    renderAtRoute(<Statements />, PATH);

    expect(await screen.findByText(sentence)).toBeInTheDocument();
  });

  it('says "No statements" under an account with none', async () => {
    fakeBackend.on('GET', '/statements', answer([statementAccount({ statements: [] })]));

    renderAtRoute(<Statements />, PATH);

    expect(await screen.findByText('No statements')).toBeInTheDocument();
  });

  it('offers Open and Download for a stored, openable statement and shows no file name', async () => {
    fakeBackend.on('GET', '/statements', answer([statementAccount({ statements: [statementIn('stored', ID(1))] })]));

    renderAtRoute(<Statements />, PATH);

    await screen.findByText(/March 2026/);
    expect(screen.getAllByRole('link', { name: /open|download/i })).toHaveLength(2);
    expect(document.body.textContent).not.toMatch(/\.pdf|\.cps/);
  });
});

describe('Statements: dates keep their day in any time zone', () => {
  const zone = process.env.TZ;

  beforeEach(() => {
    fakeBackend.reset();
    process.env.TZ = 'America/Los_Angeles';
  });

  afterEach(() => {
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  });

  it('shows a date-only posted date as the same day west of UTC, "Issued 1 Apr 2026"', async () => {
    fakeBackend.on('GET', '/statements', answer([statementAccount({ statements: [statementIn('waiting', ID(1), { period: { year: 2026, month: 3 }, posted_on: '2026-04-01' })] })]));

    renderAtRoute(<Statements />, PATH);

    await screen.findByText(/March 2026/);
    expect(document.body.textContent).toContain('Issued 1 Apr 2026');
    expect(document.body.textContent).not.toContain('Issued 31 Mar 2026');
  });
});

describe('Statements: filters', () => {
  beforeEach(() => fakeBackend.reset());

  const two = () =>
    answer(
      [
        statementAccount({ account_id: 'a1', item_id: 'item-1', name: 'Alpha Checking', mask: '1111' }),
        statementAccount({ account_id: 'a2', item_id: 'item-2', name: 'Beta Checking', mask: '2222' }),
      ],
      [
        statementLink({ item_id: 'item-1', institution_name: 'Alpha Bank' }),
        statementLink({ item_id: 'item-2', institution_name: 'Beta Bank' }),
      ],
    );

  it('offers a Link and an Account filter built from the answer, each starting at "All"', async () => {
    fakeBackend.on('GET', '/statements', two());

    renderAtRoute(<Statements />, PATH);

    const link = await screen.findByLabelText('Link');
    const account = screen.getByLabelText('Account');
    expect(within(link).getByRole('option', { name: 'All links' })).toBeInTheDocument();
    expect(within(link).getByRole('option', { name: 'Alpha Bank' })).toBeInTheDocument();
    expect(within(account).getByRole('option', { name: 'All accounts' })).toBeInTheDocument();
    expect(within(account).getByRole('option', { name: /Beta Checking/ })).toBeInTheDocument();
  });

  it('asks the server for one link when a link is chosen, and for one account when an account is chosen', async () => {
    fakeBackend.on('GET', '/statements', two());
    renderAtRoute(<Statements />, PATH);
    const user = userEvent.setup();
    await waitFor(() => expect(accountText('Alpha Checking')).toHaveLength(1));
    expect(listCalls()).toHaveLength(1);
    expect(lastParams()).toEqual({});

    fakeBackend.on('GET', '/statements', answer([statementAccount({ account_id: 'a2', item_id: 'item-2', name: 'Beta Checking', mask: '2222' })], [statementLink({ item_id: 'item-2', institution_name: 'Beta Bank' })]));
    await user.selectOptions(screen.getByLabelText('Link'), 'Beta Bank');
    await waitFor(() => expect(lastParams().item_id).toBe('item-2'));
    await waitFor(() => expect(accountText('Alpha Checking')).toHaveLength(0));

    fakeBackend.on('GET', '/statements', two());
    await user.selectOptions(screen.getByLabelText('Link'), 'All links');
    await waitFor(() => expect(accountText('Alpha Checking')).toHaveLength(1));
    await user.selectOptions(screen.getByLabelText('Account'), screen.getByRole('option', { name: /Alpha Checking/ }));
    await waitFor(() => expect(lastParams().account_id).toBe('a1'));
  });
});

describe('Statements: nothing to show', () => {
  beforeEach(() => fakeBackend.reset());

  it('tells the owner how to get statements, with a link to the Links screen, when the answer is empty', async () => {
    fakeBackend.on('GET', '/statements', answer([], []));

    const { container } = renderAtRoute(<Statements />, PATH);

    expect(await screen.findByText('Add statements to a linked bank from Linked accounts to keep its statements here.')).toBeInTheDocument();
    const link = container.querySelector(`a[href$="${LINKS_PATH}"]`);
    expect(link, 'a link to the Links screen').not.toBeNull();
    expect(screen.queryByText('No statements')).not.toBeInTheDocument();
  });

  it('does not show the empty-answer sentence while the answer is still loading or when there are accounts', async () => {
    fakeBackend.on('GET', '/statements', answer([statementAccount()]));

    renderAtRoute(<Statements />, PATH);

    expect(screen.queryByText(/Add statements to a linked bank/)).not.toBeInTheDocument();
    await screen.findByText(/March 2026/);
    expect(screen.queryByText(/Add statements to a linked bank/)).not.toBeInTheDocument();
  });
});

describe('Statements: an answer from a peer', () => {
  beforeEach(() => fakeBackend.reset());

  it('renders an account whose row has not arrived (null name, mask, kind and link) without throwing, and lists its statements', async () => {
    fakeBackend.on('GET', '/statements', answer(
      [statementAccount({ account_id: 'peer-acc', item_id: null, name: null, mask: null, type: null, subtype: null, statements: [statementIn('elsewhere', ID(1))] })],
      [],
    ));

    renderAtRoute(<Statements />, PATH);

    expect(await screen.findByText('This statement is kept on the node where this link was made.')).toBeInTheDocument();
    expect(screen.getByText(/March 2026/)).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/null|undefined/);
  });

  it('renders a link with no institution name without throwing', async () => {
    fakeBackend.on('GET', '/statements', answer([statementAccount()], [statementLink({ institution_name: null })]));

    renderAtRoute(<Statements />, PATH);

    await screen.findByText(/March 2026/);
    expect(document.body.textContent).not.toMatch(/null|undefined/);
  });
});

describe('Statements: Open and Download on the screen', () => {
  beforeEach(() => fakeBackend.reset());

  const DOCUMENT = (id: string) => `http://localhost:8000/api/clarion-app/plaid-integration/statements/${id}/document`;

  it('shows Open and Download for each stored statement, pointing at the node, and for no other statement', async () => {
    fakeBackend.on('GET', '/statements', answer([statementAccount({ statements: [
      statementIn('stored', ID(1), { period: { year: 2026, month: 3 } }),
      statementIn('waiting', ID(2), { period: { year: 2026, month: 2 } }),
      statementIn('stored', ID(3), { period: { year: 2026, month: 1 } }),
    ] })]));

    renderAtRoute(<Statements />, PATH);

    await screen.findByText(/March 2026/);
    const open = screen.getAllByRole('link', { name: /open/i });
    expect(open.map((a) => a.getAttribute('href'))).toEqual([DOCUMENT(ID(1)), DOCUMENT(ID(3))]);
    for (const a of open) {
      expect(a).toHaveAttribute('target', '_blank');
      expect(a.getAttribute('rel') ?? '').toMatch(/noopener/);
      expect(a.getAttribute('rel') ?? '').toMatch(/noreferrer/);
    }
    const download = screen.getAllByRole('link', { name: /download/i });
    expect(download.map((a) => a.getAttribute('href'))).toEqual([`${DOCUMENT(ID(1))}?download=1`, `${DOCUMENT(ID(3))}?download=1`]);
    for (const a of download) expect(a).toHaveAttribute('download');
    expect(within(screen.getByTestId(`statement-${ID(2)}`)).queryByRole('link')).toBeNull();
  });

  it('offers no document link in a peer\'s answer, where the documents are kept elsewhere, beside the one stored here', async () => {
    fakeBackend.on('GET', '/statements', answer([statementAccount({ statements: [
      statementIn('stored', ID(1), { period: { year: 2026, month: 4 } }),
      statementIn('elsewhere', ID(2)), statementIn('removed', ID(3), { period: { year: 2026, month: 2 } }),
    ] })]));

    renderAtRoute(<Statements />, PATH);

    await screen.findByText('This statement is kept on the node where this link was made.');
    expect(screen.getAllByRole('link', { name: /open|download/i }).map((a) => a.getAttribute('href'))).toEqual([DOCUMENT(ID(1)), `${DOCUMENT(ID(1))}?download=1`]);
  });

  it('builds no href from an id that is not a UUID, even for an openable statement', async () => {
    fakeBackend.on('GET', '/statements', answer([statementAccount({ statements: [
      statementIn('stored', 'https://evil.example/doc', { period: { year: 2026, month: 3 } }),
      statementIn('stored', ID(4), { period: { year: 2026, month: 2 } }),
    ] })]));

    renderAtRoute(<Statements />, PATH);

    await screen.findByText(/March 2026/);
    expect(screen.getAllByRole('link', { name: /open/i }).map((a) => a.getAttribute('href'))).toEqual([DOCUMENT(ID(4))]);
    expect(document.querySelector('a[href*="evil.example"]')).toBeNull();
  });

  it('opening a document is a plain link: the screen itself requests nothing but GET /statements', async () => {
    fakeBackend.on('GET', '/statements', answer([statementAccount({ statements: [statementIn('stored', ID(1))] })]));

    renderAtRoute(<Statements />, PATH);

    await screen.findByRole('link', { name: /open/i });
    expect(fakeBackend.requests.map((r) => `${r.method} ${r.path}`)).toEqual(['GET /statements']);
  });
});

describe('Statements: live updates on an open screen (spec 146 US4)', () => {
  beforeEach(() => fakeBackend.reset());

  const STATEMENTS_EVENT = '.ClarionApp\\PlaidIntegration\\Events\\PlaidStatementsChanged';
  const ITEM_EVENT = '.ClarionApp\\PlaidIntegration\\Events\\PlaidItemStatusChanged';
  const handlerFor = (event: string) => registeredChannelHandlers.find((h) => h.event === event);

  it('shows a newly listed statement without a reload when PlaidStatementsChanged arrives', async () => {
    fakeBackend.on('GET', '/statements', answer([statementAccount({ statements: [statementIn('waiting', ID(1), { period: { year: 2026, month: 3 } })] })]));
    const { store } = renderAtRoute(<Statements />, PATH);
    await screen.findByText(/March 2026/);
    expect(screen.queryByText(/April 2026/)).toBeNull();

    fakeBackend.on('GET', '/statements', answer([statementAccount({ statements: [
      statementIn('waiting', ID(2), { period: { year: 2026, month: 4 }, posted_on: '2026-05-01' }),
      statementIn('waiting', ID(1), { period: { year: 2026, month: 3 } }),
    ] })]));
    const handler = handlerFor(STATEMENTS_EVENT);
    expect(handler, 'a handler is registered').toBeDefined();
    handler!.handler({ item_id: 'item-uuid-1' }, store.dispatch);

    expect(await screen.findByText(/April 2026/)).toBeInTheDocument();
    expect(listCalls()).toHaveLength(2);
  });

  it('shows a statement as openable without a reload once its document is stored', async () => {
    fakeBackend.on('GET', '/statements', answer([statementAccount({ statements: [statementIn('waiting', ID(1))] })]));
    const { store } = renderAtRoute(<Statements />, PATH);
    await screen.findByText(/March 2026/);
    expect(screen.queryByRole('link', { name: /open/i })).toBeNull();

    fakeBackend.on('GET', '/statements', answer([statementAccount({ statements: [statementIn('stored', ID(1))] })]));
    const handler = handlerFor(STATEMENTS_EVENT);
    expect(handler, 'a handler is registered').toBeDefined();
    handler!.handler({ item_id: 'item-uuid-1' }, store.dispatch);

    expect(await screen.findByRole('link', { name: /open/i })).toBeInTheDocument();
  });

  it.each([
    ['a plan memo', statementStatus({ state: 'unavailable', message: 'Your Plaid plan does not include statements.' }), 'Your Plaid plan does not include statements.'],
    ['a full store', statementStatus({ state: 'storage_full', message: 'Clarion has no room to store more statements.' }), 'Clarion has no room to store more statements.'],
    ['a failed check', statementStatus({ state: 'failed', message: 'Clarion could not update these statements.' }), 'Clarion could not update these statements.'],
    ['a download in progress', statementStatus({ state: 'current', downloading: true, message: 'Clarion is downloading statements.' }), 'Clarion is downloading statements.'],
  ])('shows the link-level change of %s without a reload when PlaidStatementsChanged arrives', async (_label, status, sentence) => {
    fakeBackend.on('GET', '/statements', answer([statementAccount()]));
    const { store } = renderAtRoute(<Statements />, PATH);
    await screen.findByText(/March 2026/);
    expect(screen.queryByText(sentence)).toBeNull();

    fakeBackend.on('GET', '/statements', answer([statementAccount()], [statementLink({ status })]));
    const handler = handlerFor(STATEMENTS_EVENT);
    expect(handler, 'a handler is registered').toBeDefined();
    handler!.handler({ item_id: 'item-uuid-1' }, store.dispatch);

    expect(await screen.findByText(sentence)).toBeInTheDocument();
  });

  it('shows a consent completion without a reload when PlaidItemStatusChanged arrives', async () => {
    fakeBackend.on('GET', '/statements', answer([], [statementLink({ status: statementStatus({ state: 'not_consented', message: 'Add statements to see them here.', consent_offered: true }) })]));
    const { store } = renderAtRoute(<Statements />, PATH);
    await screen.findByText('Add statements to see them here.');

    fakeBackend.on('GET', '/statements', answer([statementAccount()], [statementLink({ status: statementStatus({ state: 'waiting', message: 'Clarion will look for statements soon.' }) })]));
    const handler = handlerFor(ITEM_EVENT);
    expect(handler, 'a handler is registered').toBeDefined();
    const { accounts: _omitted, ...payload } = fixtures.item({ status: 'active', syncing: false });
    handler!.handler(payload, store.dispatch);

    expect(await screen.findByText('Clarion will look for statements soon.')).toBeInTheDocument();
    expect(listCalls()).toHaveLength(2);
  });
});

describe('Statements: every sentence the server can send (spec 146 US5)', () => {
  beforeEach(() => fakeBackend.reset());

  const LINK_SENTENCES: Array<[string, string]> = [
    ['unavailable', 'Your Plaid account does not include statements. Ask Plaid to enable it.'],
    ['unavailable', 'This institution does not provide statements through Plaid.'],
    ['not_consented', 'Add statements to see the monthly statements of this link\'s accounts.'],
    ['storage_full', 'Statements could not be stored because the space set aside for them is full.'],
    ['checking', 'Clarion is checking this link\'s statements.'],
    ['not_ready', "Plaid is still collecting this link's statements. Clarion will check again later."],
    ['failed', 'Clarion could not reach Plaid, so statements could not be updated. Clarion will try again later.'],
    ['failed', 'Statements could not be updated. Clarion will try again later.'],
    ['paused', 'Sign in to the bank again to update statements.'],
    ['removed', 'This link was removed, so its statements are no longer updated.'],
    ['other_node', 'This link is kept on another node.'],
  ];

  it.each(LINK_SENTENCES)('shows the %s sentence "%s" exactly once and nothing else of the answer', async (state, message) => {
    fakeBackend.on('GET', '/statements', answer(
      [statementAccount()],
      [statementLink({ status: statementStatus({ state, message, checked_at: null }) })],
    ));

    renderAtRoute(<Statements />, PATH);

    await screen.findByText(message);
    expect(screen.getAllByText(message)).toHaveLength(1);
  });

  const DOCUMENT_STATES = ['waiting', 'retrying', 'refused', 'elsewhere', 'removed'];

  it.each(DOCUMENT_STATES)('shows the server\'s own sentence for a %s document and offers no Open or Download', async (state) => {
    const stmt = statementIn(state, ID(7));
    fakeBackend.on('GET', '/statements', answer([statementAccount({ statements: [stmt] })]));

    renderAtRoute(<Statements />, PATH);

    const message = (stmt as { document: { message: string } }).document.message;
    await screen.findByText(message);
    expect(screen.queryByRole('link', { name: 'Open' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Download' })).not.toBeInTheDocument();
  });

  it('shows no sentence for a stored document, which has its own Open and Download', async () => {
    fakeBackend.on('GET', '/statements', answer([statementAccount({ statements: [statementIn('stored', ID(8))] })]));

    renderAtRoute(<Statements />, PATH);

    expect(await screen.findByRole('link', { name: 'Open' })).toBeInTheDocument();
    expect(document.body.textContent).not.toContain('This statement ');
  });
});
