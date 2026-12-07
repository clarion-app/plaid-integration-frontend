import { backend } from '../config';

/**
 * The address of a statement's document is built only from an id that matches
 * the UUID pattern and is aimed only at this node, so no address from anywhere
 * else can reach the page.
 */
export const STATEMENT_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function statementDocumentUrl(id: string | null | undefined, download: boolean): string | null {
  if (typeof id !== 'string' || !STATEMENT_ID_PATTERN.test(id)) return null;
  const base = `${backend.url}/api/clarion-app/plaid-integration/statements/${id}/document`;
  return download ? `${base}?download=1` : base;
}
