import { useCallback, useState } from 'react';
import type { PlaidLinkOnExit, PlaidLinkOnSuccess } from 'react-plaid-link';
import { useMarkRepairedMutation } from '../plaidIntegrationApi';
import type { ConsentProduct, ItemType } from '../types';
import { LinkButton } from './LinkButton';

const PRODUCT: ConsentProduct = 'liabilities';
const GENERIC_FAILURE = 'Clarion could not record the change. Please try again.';

function serverMessage(error: unknown): string | null {
  const message = (error as { data?: { message?: unknown } })?.data?.message;
  return typeof message === 'string' && message !== '' ? message : null;
}

/**
 * "Add liability details" on a link card: update-mode Link that asks the
 * bank for one more permission, then POST /items/{id}/repaired with
 * {mode: 'consent', product}. Shown only when the server offers the step.
 * Every sentence shown is the server's own.
 */
export function ConsentControl({ item }: { item: ItemType }) {
  const [markRepaired] = useMarkRepairedMutation();
  const [notice, setNotice] = useState<string | null>(null);

  const onSuccess = useCallback<PlaidLinkOnSuccess>(() => {
    void (async () => {
      setNotice(null);
      try {
        const result = await markRepaired({ id: item.id, mode: 'consent', product: PRODUCT }).unwrap();
        const message = result.consent?.message;
        setNotice(typeof message === 'string' && message !== '' ? message : result.consent?.outcome === 'granted' ? 'Liability details added.' : null);
      } catch (error) {
        setNotice(serverMessage(error) ?? GENERIC_FAILURE);
      }
    })();
  }, [item.id, markRepaired]);

  const onExit = useCallback<PlaidLinkOnExit>(() => {
    setNotice(null);
  }, []);

  const onTokenError = useCallback((message: string | null) => {
    setNotice(message ?? 'Plaid could not be reached. Please try again in a few minutes.');
  }, []);

  if (!item.liabilities?.consent_offered && notice === null) {
    return null;
  }

  return (
    <div className="is-flex is-align-items-center is-gap-2">
      {item.liabilities?.consent_offered && (
        <LinkButton
          label="Add liability details"
          mode="consent"
          itemId={item.id}
          product={PRODUCT}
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
