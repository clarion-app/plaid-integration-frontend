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
    <div role="dialog" aria-modal="true" aria-labelledby={titleId} className="mt-2 rounded border bg-white p-3 shadow">
      <h3 id={titleId} className="font-semibold">
        Remove {item.institution_name}
      </h3>
      <p className="text-sm">
        Clarion will stop downloading from this institution and ask Plaid to revoke its access. What should happen to
        the transactions already downloaded?
      </p>
      <fieldset className="mt-2 text-sm">
        <legend className="sr-only">Downloaded transactions</legend>
        <label className="block">
          <input
            type="radio"
            name={groupName}
            value="keep"
            checked={choice === 'keep'}
            onChange={() => setChoice('keep')}
          />{' '}
          Keep downloaded transactions
        </label>
        <label className="block">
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
      {failed && <p className="mt-2 text-sm text-red-700">The link could not be removed. Please try again.</p>}
      <div className="mt-3 flex gap-2">
        <button
          type="button"
          className="rounded border px-2 py-1"
          onClick={onRemove}
          disabled={choice === null || isLoading}
        >
          Remove
        </button>
        <button type="button" className="rounded border px-2 py-1" onClick={onClose}>
          Cancel
        </button>
      </div>
    </div>
  );
}

export default RemoveLinkDialog;
