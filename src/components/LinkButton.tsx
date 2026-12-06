import { useCallback, useEffect, useState } from 'react';
import { usePlaidLink, PlaidLinkOnExit, PlaidLinkOnSuccess } from 'react-plaid-link';
import { useCreateLinkTokenMutation } from '../plaidIntegrationApi';
import { CONSENT_PRODUCTS, type ConsentProduct, type UpdateMode } from '../types';

/** Where the OAuth return route finds the Link session to resume (research R9). */
export const LINK_CONTEXT_KEY = 'clarion-app.plaid-integration.link';

/** A new link, or one of the two update-mode flows on an existing link. */
export type LinkMode = 'link' | UpdateMode;

/**
 * What the OAuth return route needs to finish the same flow: the short-lived
 * link token, the mode and, in update mode, the link's id. Never an access
 * token.
 */
export interface LinkContext {
  link_token: string;
  mode: LinkMode;
  item_id?: string;
  /** Present for mode 'consent' only. */
  product?: ConsentProduct;
}

/** The stored context, or null when there is none or it is malformed. */
export function readLinkContext(): LinkContext | null {
  try {
    const raw = sessionStorage.getItem(LINK_CONTEXT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<LinkContext>;
    if (typeof parsed.link_token !== 'string' || parsed.link_token === '') return null;
    if (parsed.mode !== undefined && !['link', 'repair', 'accounts', 'consent'].includes(parsed.mode as string)) return null;
    const mode: LinkMode =
      parsed.mode === 'repair' || parsed.mode === 'accounts' || parsed.mode === 'consent' ? parsed.mode : 'link';
    if (mode !== 'link' && (typeof parsed.item_id !== 'string' || parsed.item_id === '')) return null;
    if (mode === 'consent') {
      const product = parsed.product;
      if (typeof product !== 'string' || !(CONSENT_PRODUCTS as readonly string[]).includes(product)) return null;
      return { link_token: parsed.link_token, mode, item_id: parsed.item_id, product: product as ConsentProduct };
    }
    return mode === 'link' ? { link_token: parsed.link_token, mode } : { link_token: parsed.link_token, mode, item_id: parsed.item_id };
  } catch {
    return null;
  }
}

export interface LinkButtonProps {
  label?: string;
  /** 'link' (default) for a new link; 'repair', 'accounts' and 'consent' need itemId. */
  mode?: LinkMode;
  itemId?: string;
  /** The product to add; required with mode 'consent'. */
  product?: ConsentProduct;
  className?: string;
  onSuccess: PlaidLinkOnSuccess;
  /** Link closed without linking: `error` is null when the user cancelled. */
  onExit: PlaidLinkOnExit;
  /** The link token could not be made; `message` is the server's plain explanation, if any. */
  onTokenError?: (message: string | null) => void;
}

/**
 * Fetches a link token (POST /link-token, with {item_id, mode} in update
 * mode) and opens Plaid Link with it. Before open() it stores the Link
 * context in sessionStorage for the OAuth return route; the context is
 * removed when Link finishes either way. Never an access token.
 */
export function LinkButton({
  label = 'Link an institution',
  mode = 'link',
  itemId,
  product,
  className = 'button is-primary',
  onSuccess,
  onExit,
  onTokenError,
}: LinkButtonProps) {
  const [createLinkToken, { isLoading }] = useCreateLinkTokenMutation();
  const [token, setToken] = useState<string | null>(null);
  const [opened, setOpened] = useState(false);

  const handleSuccess = useCallback<PlaidLinkOnSuccess>(
    (publicToken, metadata) => {
      sessionStorage.removeItem(LINK_CONTEXT_KEY);
      setToken(null);
      onSuccess(publicToken, metadata);
    },
    [onSuccess],
  );

  const handleExit = useCallback<PlaidLinkOnExit>(
    (error, metadata) => {
      sessionStorage.removeItem(LINK_CONTEXT_KEY);
      setToken(null);
      onExit(error, metadata);
    },
    [onExit],
  );

  const { open, ready } = usePlaidLink({ token, onSuccess: handleSuccess, onExit: handleExit });

  useEffect(() => {
    if (token && ready && !opened) {
      setOpened(true);
      open();
    }
  }, [token, ready, opened, open]);

  async function start() {
    setOpened(false);
    try {
      const result = await (
        mode === 'link'
          ? createLinkToken()
          : mode === 'consent'
            ? createLinkToken({ item_id: itemId, mode, product })
            : createLinkToken({ item_id: itemId, mode })
      ).unwrap();
      const context: LinkContext =
        mode === 'link'
          ? { link_token: result.link_token, mode }
          : mode === 'consent'
            ? { link_token: result.link_token, mode, item_id: itemId, product }
            : { link_token: result.link_token, mode, item_id: itemId };
      sessionStorage.setItem(LINK_CONTEXT_KEY, JSON.stringify(context));
      setToken(result.link_token);
    } catch (error) {
      const message = (error as { data?: { message?: unknown } })?.data?.message;
      onTokenError?.(typeof message === 'string' && message !== '' ? message : null);
    }
  }

  return (
    <button type="button" onClick={start} disabled={isLoading} className={className}>
      {label}
    </button>
  );
}

export default LinkButton;
