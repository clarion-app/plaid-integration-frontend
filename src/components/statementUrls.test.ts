import { describe, it, expect, vi } from 'vitest';

/**
 * The address of a statement's document: built only from an id that matches
 * the UUID pattern, aimed only at this node. Anything else gives null, so no
 * link is ever made from text the answer carried.
 */

vi.mock('../config', async () => (await import('../testing/fakeBackend')).configMock());

import { STATEMENT_ID_PATTERN, statementDocumentUrl } from './statementUrls';

const ID = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
const BASE = 'http://localhost:8000/api/clarion-app/plaid-integration/statements/';

describe('statementDocumentUrl', () => {
  it('is the node address of the document for a valid id', () => {
    expect(statementDocumentUrl(ID, false)).toBe(`${BASE}${ID}/document`);
  });

  it('adds ?download=1 and nothing else when a download is asked for', () => {
    expect(statementDocumentUrl(ID, true)).toBe(`${BASE}${ID}/document?download=1`);
  });

  it('accepts an upper-case id, as the logo pattern does', () => {
    expect(statementDocumentUrl(ID.toUpperCase(), false)).toBe(`${BASE}${ID.toUpperCase()}/document`);
  });

  it('is null for anything that is not a UUID: a path, a URL, a traversal, a padded id, an empty string', () => {
    for (const bad of [
      'https://statements.plaid.com/x.pdf',
      `/api/clarion-app/plaid-integration/statements/${ID}/document`,
      '../' + ID,
      `${ID}/../x`,
      ID + '?x=1',
      ' ' + ID,
      ID + ' ',
      ID + '\n',
      '',
      'not-an-id',
      '3f2504e0-4f89-41d3-9a0c-0305e82c330',
    ]) {
      expect(statementDocumentUrl(bad, false), JSON.stringify(bad)).toBeNull();
      expect(statementDocumentUrl(bad, true), JSON.stringify(bad)).toBeNull();
    }
  });

  it('is null for a value that is not a string at all', () => {
    for (const bad of [null, undefined, 42, {}, [ID]]) {
      expect(statementDocumentUrl(bad as unknown as string, false)).toBeNull();
    }
  });
});

describe('STATEMENT_ID_PATTERN', () => {
  it('matches a UUID and nothing wider', () => {
    expect(STATEMENT_ID_PATTERN.test(ID)).toBe(true);
    expect(STATEMENT_ID_PATTERN.test(`x${ID}`)).toBe(false);
    expect(STATEMENT_ID_PATTERN.test(`${ID}x`)).toBe(false);
    expect(STATEMENT_ID_PATTERN.test('3f2504e0-4f89-01d3-9a0c-0305e82c3301')).toBe(false);
  });
});
