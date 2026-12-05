import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

/**
 * T076 — the remove dialog (contracts/api.md §DELETE /items/{id}; FR-024).
 * Nothing is removed until the user has chosen to keep or delete the
 * downloaded transactions; Remove then sends DELETE with that keep_data,
 * through the package's real slice (only the transport is scripted).
 */

vi.mock('../config', async () => (await import('../testing/fakeBackend')).configMock());
vi.mock('@clarion-app/frontend-base', async () => (await import('../testing/fakeBackend')).frontendBaseMock());

import { fakeBackend, fixtures } from '../testing/fakeBackend';
import { renderAtRoute } from '../testing/renderWithStore';
import { RemoveLinkDialog } from './RemoveLinkDialog';

const PATH = '/clarion-app/plaid-integration/links';
const ITEM_ID = 'item-uuid-1';
const DELETE_PATH = `/items/${ITEM_ID}`;

function renderDialog(onClose = vi.fn()) {
  renderAtRoute(<RemoveLinkDialog item={fixtures.item()} onClose={onClose} />, PATH);
  return onClose;
}

const keepChoice = () => screen.getByRole('radio', { name: /keep downloaded transactions/i });
const deleteChoice = () => screen.getByRole('radio', { name: /delete them/i });
const removeButton = () => screen.getByRole('button', { name: /^remove$/i });

describe('RemoveLinkDialog', () => {
  beforeEach(() => {
    fakeBackend.reset();
    fakeBackend.on('DELETE', DELETE_PATH, { status: 202, data: { data: fixtures.item({ status: 'removing' }) } });
  });

  it('names the institution and offers the two choices, neither chosen', async () => {
    renderDialog();

    expect(await screen.findByRole('dialog')).toHaveTextContent('First Platypus Bank');
    expect(keepChoice()).not.toBeChecked();
    expect(deleteChoice()).not.toBeChecked();
  });

  it('Remove stays disabled, and sends nothing, until a choice is made', async () => {
    const user = userEvent.setup();
    renderDialog();

    await screen.findByRole('radio', { name: /keep downloaded transactions/i });
    expect(removeButton()).toBeDisabled();
    await user.click(removeButton());
    expect(fakeBackend.calls('DELETE', DELETE_PATH)).toHaveLength(0);

    await user.click(keepChoice());
    expect(removeButton()).toBeEnabled();
  });

  it.each([
    ['Keep downloaded transactions', 'true'],
    ['Delete them', 'false'],
  ])('choosing "%s" sends DELETE with keep_data=%s and closes once accepted', async (choice, keepData) => {
    const user = userEvent.setup();
    const onClose = renderDialog();

    await user.click(await screen.findByRole('radio', { name: new RegExp(choice, 'i') }));
    await user.click(removeButton());

    await waitFor(() => expect(fakeBackend.calls('DELETE', DELETE_PATH)).toHaveLength(1));
    expect(fakeBackend.calls('DELETE', DELETE_PATH)[0].params.keep_data).toBe(keepData);
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it('changing the choice before Remove sends only the last one', async () => {
    const user = userEvent.setup();
    renderDialog();

    await user.click(await screen.findByRole('radio', { name: /delete them/i }));
    await user.click(keepChoice());
    await user.click(removeButton());

    await waitFor(() => expect(fakeBackend.calls('DELETE', DELETE_PATH)).toHaveLength(1));
    expect(fakeBackend.calls('DELETE', DELETE_PATH)[0].params.keep_data).toBe('true');
  });

  it('Cancel closes without removing anything', async () => {
    const user = userEvent.setup();
    const onClose = renderDialog();

    await user.click(await screen.findByRole('radio', { name: /delete them/i }));
    await user.click(screen.getByRole('button', { name: /cancel/i }));

    expect(onClose).toHaveBeenCalled();
    expect(fakeBackend.calls('DELETE', DELETE_PATH)).toHaveLength(0);
  });

  it('a refused removal keeps the dialog open with a plain message', async () => {
    const user = userEvent.setup();
    fakeBackend.on('DELETE', DELETE_PATH, { status: 500, data: { message: 'Server Error' } });
    const onClose = renderDialog();

    await user.click(await screen.findByRole('radio', { name: /keep downloaded transactions/i }));
    await user.click(removeButton());

    expect(await screen.findByText(/could not be removed/i)).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    expect(document.body.textContent).not.toContain('Server Error');
  });
});
