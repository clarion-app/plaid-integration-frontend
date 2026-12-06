import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { usePlaidLink } from 'react-plaid-link';
import { useCreateItemMutation, useMarkRepairedMutation } from './plaidIntegrationApi';
import { LINK_CONTEXT_KEY, readLinkContext, type LinkContext } from './components/LinkButton';
import { GRANTED_FALLBACKS } from './components/ConsentControl';

const LINKS_PATH = '/clarion-app/plaid-integration/links';

/**
 * Where an OAuth institution sends the user back (research R9). Re-opens
 * Link with the link token LinkButton stored in sessionStorage and
 * receivedRedirectUri = this page's full address, then finishes the stored
 * flow: a new link posts /items; a repair or account update posts
 * /items/{id}/repaired with its mode. The stored context is removed when
 * Link finishes either way. Route element: takes no props.
 */
export function OAuthReturn() {
  const [context] = useState<LinkContext | null>(() => readLinkContext());
  const [createItem] = useCreateItemMutation();
  const [markRepaired] = useMarkRepairedMutation();
  const [outcome, setOutcome] = useState<string | null>(null);
  const token = context?.link_token ?? null;

  const { open, ready } = usePlaidLink({
    token,
    receivedRedirectUri: token ? window.location.href : undefined,
    onSuccess: async (publicToken, metadata) => {
      sessionStorage.removeItem(LINK_CONTEXT_KEY);

      if (context && context.mode !== 'link' && context.item_id) {
        try {
          if (context.mode === 'consent') {
            const result = await markRepaired({ id: context.item_id, mode: 'consent', product: context.product }).unwrap();
            const message = result.consent?.message;
            setOutcome(typeof message === 'string' && message !== '' ? message : result.consent?.outcome === 'granted' ? GRANTED_FALLBACKS[context.product ?? 'liabilities'] : 'Done.');
            return;
          }
          await markRepaired({ id: context.item_id, mode: context.mode }).unwrap();
          setOutcome(context.mode === 'repair' ? 'Repaired. Downloading resumes now.' : 'Accounts updated. Downloading now.');
        } catch (error) {
          if (context.mode === 'consent') {
            const message = (error as { data?: { message?: unknown } })?.data?.message;
            setOutcome(typeof message === 'string' && message !== '' ? message : 'Clarion could not record the change. Please try again from the linked accounts page.');
            return;
          }
          setOutcome('Clarion could not record the change. Please try again from the linked accounts page.');
        }
        return;
      }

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
      setOutcome('Plaid Link closed before finishing.');
    },
  });

  useEffect(() => {
    if (token && ready) open();
  }, [token, ready, open]);

  return (
    <section className="section">
      <div className="container" style={{ maxWidth: '40rem' }}>
        <h1 className="title">Returning from your bank</h1>
        <div className="box">
          {!token && <p>Nothing to resume. Start linking from the linked accounts page.</p>}
          {token && !outcome && <p className="has-text-grey">Finishing…</p>}
          {outcome && <p role="status">{outcome}</p>}
          <p className="mt-4">
            <Link to={LINKS_PATH} className="button is-light">Back to linked accounts</Link>
          </p>
        </div>
      </div>
    </section>
  );
}

export default OAuthReturn;
