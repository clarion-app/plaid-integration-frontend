/**
 * Test support (excluded from the build by tsconfig): the statements answers
 * the screen tests script on the fake backend. Kept apart from fakeBackend.ts
 * so these builders can be read before the screen exists; like the rest of
 * the support they import nothing from the package.
 */

/** A link's `statements` block: current, last checked 2026-12-06 09:00 UTC, unless overridden. */
export const statementStatus = (overrides: Record<string, unknown> = {}) => ({
  state: 'current',
  reason: null,
  message: null,
  checked_at: '2026-12-06T09:00:00Z',
  last_stored_at: null,
  next_check_at: null,
  downloading: false,
  consent_offered: false,
  ...overrides,
});

/** A statement's document block: waiting unless overridden. */
export const statementDocument = (overrides: Record<string, unknown> = {}) => ({
  state: 'waiting',
  message: 'This statement is waiting to be downloaded.',
  bytes: null,
  stored_at: null,
  openable: false,
  ...overrides,
});

/** A Statement: March 2026, issued 2026-04-01, waiting for its document, unless overridden. */
export const statement = (overrides: Record<string, unknown> = {}) => ({
  id: '3f2504e0-4f89-41d3-9a0c-0305e82c3301',
  period: { year: 2026, month: 3 },
  posted_on: '2026-04-01',
  document: statementDocument(),
  ...overrides,
});

/** A statement of one document state, with the server's own sentence for it. */
export const statementIn = (state: string, id: string, overrides: Record<string, unknown> = {}) => {
  const documents: Record<string, Record<string, unknown>> = {
    stored: { state: 'stored', message: null, bytes: 123456, stored_at: '2026-12-06T09:00:00Z', openable: true },
    waiting: { state: 'waiting', message: 'This statement is waiting to be downloaded.' },
    retrying: { state: 'retrying', message: 'This statement will be downloaded again later.' },
    refused: { state: 'refused', message: 'This statement could not be stored because it is too large.' },
    elsewhere: { state: 'elsewhere', message: 'This statement is kept on the node where this link was made.' },
    removed: { state: 'removed', message: 'This statement was not downloaded and is no longer updated because the link was removed.' },
  };

  return statement({ id, document: statementDocument(documents[state]), ...overrides });
};

/** A StatementAccount: "Checking ··0000" of the fixture link, with one statement, unless overridden. */
export const statementAccount = (overrides: Record<string, unknown> = {}) => ({
  account_id: 'acc-uuid-1',
  item_id: 'item-uuid-1',
  name: 'Checking',
  mask: '0000',
  type: 'depository',
  subtype: 'checking',
  statements: [statement()],
  ...overrides,
});

/** One entry of `links` in GET /statements. */
export const statementLink = (overrides: Record<string, unknown> = {}) => ({
  item_id: 'item-uuid-1',
  institution_name: 'First Platypus Bank',
  status: statementStatus(),
  ...overrides,
});

/** The body of GET /statements. */
export const statementsAnswer = (accounts: unknown[], links: unknown[] = [statementLink()]) => ({ links, accounts });
