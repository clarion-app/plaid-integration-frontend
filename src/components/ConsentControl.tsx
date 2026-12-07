import { useCallback, useState } from 'react';
import type { PlaidLinkOnExit, PlaidLinkOnSuccess } from 'react-plaid-link';
import { useMarkRepairedMutation } from '../plaidIntegrationApi';
import type { ConsentProduct, ItemType } from '../types';
import { LinkButton } from './LinkButton';

const LABELS: Record<ConsentProduct, string> = {
  liabilities: 'Add liability details',
  investments: 'Add investment details',
  statements: 'Add statements',
};
/** Shown after a granted step when the server sent no sentence of its own. */
export const GRANTED_FALLBACKS: Record<ConsentProduct, string> = {
  liabilities: 'Liability details added.',
  investments: 'Investment details added.',
  statements: 'Statements added.',
};
const GENERIC_FAILURE = 'Clarion could not record the change. Please try again.';

function serverMessage(error: unknown): string | null {
  const message = (error as { data?: { message?: unknown } })?.data?.message;
  return typeof message === 'string' && message !== '' ? message : null;
}

/**
 * "Add liability details" or "Add investment details" on a link card: update-mode Link that asks the
 * bank for one more permission, then POST /items/{id}/repaired with
 * {mode: 'consent', product}. Shown only when the server offers the step.
 * Every sentence shown is the server's own.
 */
export function ConsentControl({ item, product = 'liabilities' }: { item: ItemType; product?: ConsentProduct }) {
  const [markRepaired] = useMarkRepairedMutation();
  const [notice, setNotice] = useState<string | null>(null);

  const onSuccess = useCallback<PlaidLinkOnSuccess>(() => {
    void (async () => {
      setNotice(null);
      try {
        const result = await markRepaired({ id: item.id, mode: 'consent', product }).unwrap();
        const message = result.consent?.message;
        setNotice(typeof message === 'string' && message !== '' ? message : result.consent?.outcome === 'granted' ? GRANTED_FALLBACKS[product] : null);
      } catch (error) {
        setNotice(serverMessage(error) ?? GENERIC_FAILURE);
      }
    })();
  }, [item.id, markRepaired, product]);

  const onExit = useCallback<PlaidLinkOnExit>(() => {
    setNotice(null);
  }, []);

  const onTokenError = useCallback((message: string | null) => {
    setNotice(message ?? 'Plaid could not be reached. Please try again in a few minutes.');
  }, []);

  const offered = item[product]?.consent_offered === true;
  if (!offered && notice === null) {
    return null;
  }

  return (
    <div className="is-flex is-align-items-center is-gap-2">
      {offered && (
        <LinkButton
          label={LABELS[product]}
          mode="consent"
          itemId={item.id}
          product={product}
          className="button is-small is-light"
          onSuccess={onSuccess}
          onExit={onExit}
          onTokenError={onTokenError}
        />
      )}
      {notice && <span className="is-size-7 has-text-grey" role="status">{notice}</span>}
    </div>
  );
}

export default ConsentControl;
