import type { ItemType } from '../types';

/**
 * Remove a link (FR-024): the user must choose to keep or delete its
 * downloaded transactions before Remove is enabled; Remove sends
 * DELETE /items/{id}?keep_data=true|false. T077 stub: no behaviour yet (T078).
 */
export interface RemoveLinkDialogProps {
  item: Pick<ItemType, 'id' | 'institution_name'>;
  /** Called when the dialog is dismissed, and after the removal is accepted. */
  onClose: () => void;
}

export function RemoveLinkDialog(_props: RemoveLinkDialogProps) {
  return null;
}

export default RemoveLinkDialog;
