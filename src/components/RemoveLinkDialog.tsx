import { useId, useState } from 'react';
import { useRemoveItemMutation } from '../plaidIntegrationApi';
import type { ItemType } from '../types';

/**
 * Remove a link (FR-024): the user must choose to keep or delete its
 * downloaded transactions before Remove is enabled; Remove sends
 * DELETE /items/{id}?keep_data=true|false through the slice's removeItem
 * mutation, which refetches the links. A refused removal keeps the dialog
 * open with a plain sentence; the server's text is never shown.
 */
export interface RemoveLinkDialogProps {
  item: Pick<ItemType, 'id' | 'institution_name'>;
  /** Called when the dialog is dismissed, and after the removal is accepted. */
  onClose: () => void;
}

type Choice = 'keep' | 'delete';

export function RemoveLinkDialog({ item, onClose }: RemoveLinkDialogProps) {
  const [choice, setChoice] = useState<Choice | null>(null);
  const [failed, setFailed] = useState(false);
  const [removeItem, { isLoading }] = useRemoveItemMutation();
  const titleId = useId();
  const groupName = useId();

  const onRemove = async () => {
    if (choice === null) {
      return;
    }
    setFailed(false);
    try {
      await removeItem({ id: item.id, keepData: choice === 'keep' }).unwrap();
      onClose();
    } catch {
      setFailed(true);
    }
  };

  return (
    <div role="dialog" aria-modal="true" aria-labelledby={titleId} className="box mt-2 mb-0" style={{ maxWidth: '36rem' }}>
      <h3 id={titleId} className="title is-6 mb-2">
        Remove {item.institution_name}
      </h3>
      <p className="is-size-7 mb-3">
        Clarion will stop downloading from this institution and ask Plaid to revoke its access. What should happen to
        the transactions already downloaded?
      </p>
      <fieldset className="field">
        <legend className="is-sr-only">Downloaded transactions</legend>
        <label className="radio is-block mb-1">
          <input
            type="radio"
            name={groupName}
            value="keep"
            checked={choice === 'keep'}
            onChange={() => setChoice('keep')}
          />{' '}
          Keep downloaded transactions
        </label>
        <label className="radio is-block mb-1">
          <input
            type="radio"
            name={groupName}
            value="delete"
            checked={choice === 'delete'}
            onChange={() => setChoice('delete')}
          />{' '}
          Delete them
        </label>
      </fieldset>
      {failed && <p className="help is-danger mb-2">The link could not be removed. Please try again.</p>}
      <div className="buttons mt-3">
        <button
          type="button"
          className={`button is-small is-danger${isLoading ? ' is-loading' : ''}`}
          onClick={onRemove}
          disabled={choice === null || isLoading}
        >
          Remove
        </button>
        <button type="button" className="button is-small" onClick={onClose}>
          Cancel
        </button>
      </div>
    </div>
  );
}

export default RemoveLinkDialog;
