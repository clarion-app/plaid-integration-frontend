import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { usePlaidLink } from 'react-plaid-link';
import { useCreateItemMutation } from './plaidIntegrationApi';
import { LINK_CONTEXT_KEY } from './components/LinkButton';

const LINKS_PATH = '/clarion-app/plaid-integration/links';

function storedLinkToken(): string | null {
  try {
    const raw = sessionStorage.getItem(LINK_CONTEXT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { link_token?: unknown };
    return typeof parsed.link_token === 'string' && parsed.link_token !== '' ? parsed.link_token : null;
  } catch {
    return null;
  }
}

/**
 * Where an OAuth institution sends the user back (research R9). Re-opens
 * Link with the link token LinkButton kept in sessionStorage and
 * receivedRedirectUri. Minimal version (T043): a new link only; repair and
 * update-accounts resumes come in T071. Route element: takes no props.
 */
export function OAuthReturn() {
  const [token] = useState<string | null>(() => storedLinkToken());
  const [createItem] = useCreateItemMutation();
  const [outcome, setOutcome] = useState<string | null>(null);

  const { open, ready } = usePlaidLink({
    token,
    receivedRedirectUri: token ? window.location.href : undefined,
    onSuccess: async (publicToken, metadata) => {
      sessionStorage.removeItem(LINK_CONTEXT_KEY);
      try {
        await createItem({
          public_token: publicToken,
          institution: { id: metadata.institution?.institution_id ?? null, name: metadata.institution?.name ?? '' },
          accounts: (metadata.accounts ?? []).map((a) => ({ id: a.id, mask: a.mask ?? null, type: a.type ?? null, subtype: a.subtype ?? null })),
        }).unwrap();
        setOutcome('Linked. Your transactions are being downloaded.');
      } catch (error) {
        const code = (error as { data?: { error?: string } })?.data?.error;
        setOutcome(code === 'already_linked' ? 'This institution is already linked.' : 'Linking failed. Please try again.');
      }
    },
    onExit: () => {
      sessionStorage.removeItem(LINK_CONTEXT_KEY);
      setOutcome('Linking did not complete.');
    },
  });

  useEffect(() => {
    if (token && ready) open();
  }, [token, ready, open]);

  return (
    <div className="p-4">
      <h1 className="text-2xl font-bold mb-3">Returning from your bank</h1>
      {!token && <p>Nothing to resume. Start linking from the linked accounts page.</p>}
      {token && !outcome && <p>Finishing the link…</p>}
      {outcome && <p role="status">{outcome}</p>}
      <p className="mt-3">
        <Link to={LINKS_PATH}>Back to linked accounts</Link>
      </p>
    </div>
  );
}

export default OAuthReturn;
