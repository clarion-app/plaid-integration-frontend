import { useCallback, useEffect, useState } from 'react';
import { usePlaidLink, PlaidLinkOnExit, PlaidLinkOnSuccess } from 'react-plaid-link';
import { useCreateLinkTokenMutation } from '../plaidIntegrationApi';

/** Where the OAuth return route finds the link token to resume (research R9). */
export const LINK_CONTEXT_KEY = 'clarion-app.plaid-integration.link';

export interface LinkButtonProps {
  label?: string;
  onSuccess: PlaidLinkOnSuccess;
  /** Link closed without linking: `error` is null when the user cancelled. */
  onExit: PlaidLinkOnExit;
  onTokenError?: () => void;
}

/**
 * Fetches a link token (POST /link-token) and opens Plaid Link with it.
 * Only the short-lived link token is kept in sessionStorage, for the OAuth
 * return route; never an access token.
 */
export function LinkButton({ label = 'Link an institution', onSuccess, onExit, onTokenError }: LinkButtonProps) {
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
      const result = await createLinkToken().unwrap();
      sessionStorage.setItem(LINK_CONTEXT_KEY, JSON.stringify({ link_token: result.link_token, mode: 'link' }));
      setToken(result.link_token);
    } catch {
      onTokenError?.();
    }
  }

  return (
    <button type="button" onClick={start} disabled={isLoading} className="rounded bg-blue-600 px-3 py-1 text-white">
      {label}
    </button>
  );
}

export default LinkButton;
