import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { TransactionDetail } from './TransactionDetail';
import { fixtures, logoId } from '../testing/fakeBackend';
import type { TransactionType } from '../types';

vi.mock('../config', async () => (await import('../testing/fakeBackend')).configMock());

/**
 * The transaction detail modal (contracts/frontend.md §Detail, §Link rule;
 * FR-003, FR-013..FR-015; acceptance 1.1-1.7). It renders from the row
 * object alone: no store, no request. TZ is fixed to America/Los_Angeles in
 * src/test-setup.ts.
 */

const NAME = 'Fixture Coffee Shop';

function row(overrides: Record<string, unknown> = {}): TransactionType {
  return fixtures.transaction({ name: NAME, ...overrides }) as unknown as TransactionType;
}

const fullRow = () =>
  row({
    payment_channel: 'in_store',
    merchant_website: 'fixturecoffee.example',
    merchant_entity_id: 'eyg8o776k0QmNgVpAmaQj4WgzW9Qzo6O51gdd',
    category_confidence: 'VERY_HIGH',
    transaction_datetime: '2026-12-01T10:15:30Z',
    authorized_datetime: '2026-12-01T09:00:00Z',
    check_number: '1042',
    account_owner: 'Pat Example',
    original_description: 'FIXTURE COFFEE #12 SEATTLE WA 4521',
    location: {
      address: '12 Pike Street', city: 'Seattle', region: 'WA', postal_code: '98101',
      country: 'US', store_number: 'Store 12', lat: '47.608013', lon: '-122.335167',
    },
    payment_meta: {
      reference_number: 'REF-0001', ppd_id: 'PPD-0001', payee: 'Fixture Coffee Ltd', payer: 'Pat Payer',
      by_order_of: 'Pat Example Trust', payment_method: 'ACH', payment_processor: 'Fixture Processor',
      reason: 'Morning coffee',
    },
    counterparties: [
      { name: 'Fixture Coffee', type: 'merchant', website: 'fixturecoffee.example', entity_id: 'x', confidence_level: 'VERY_HIGH' },
      { name: 'Fixture Pay', type: 'payment_app', website: 'fixturepay.example', entity_id: null, confidence_level: 'MEDIUM' },
    ],
  });

function show(transaction: TransactionType, onClose = vi.fn()) {
  const result = render(<TransactionDetail transaction={transaction} onClose={onClose} />);
  return { ...result, onClose };
}

const dialogText = () => screen.getByRole('dialog').textContent ?? '';
const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The label (a pattern) is followed, within a few separator characters, by the value. */
function expectLabelled(label: string, value: string) {
  expect(dialogText()).toMatch(new RegExp(`(?:${label})\\W{0,4}${escape(value)}`, 'i'));
}

describe('TransactionDetail', () => {
  it('shows every section and value of a full row', () => {
    show(fullRow());
    const text = dialogText();

    expect(text).toContain(NAME);
    expect(text).toContain('2026-12-01');
    expect(text).toMatch(/in store/i);
    expect(text).not.toContain('in_store');
    expect(text).toContain('Pat Example');
    expect(text).toContain('1042');
    expect(text).toContain('fixturecoffee.example');
    expect(text).toMatch(/food and drink/i);
    expect(text).toMatch(/very high/i);
    expect(text).not.toContain('VERY_HIGH');
    expect(text).toContain('FIXTURE COFFEE #12 SEATTLE WA 4521');

    for (const part of ['12 Pike Street', 'Seattle', 'WA', '98101', 'US', 'Store 12']) {
      expect(text).toContain(part);
    }
    expect(text).toContain('47.608013, -122.335167');

    expect(text).toContain('Fixture Coffee');
    expect(text).toContain('Fixture Pay');
    expect(text).toMatch(/payment app/i);
    expect(text).not.toContain('payment_app');
    expect(text).toMatch(/merchant/i);
    expect(text).toContain('fixturepay.example');
    expect(text).toMatch(/medium/i);

    expectLabelled('reference(?: number)?', 'REF-0001');
    expectLabelled('PPD(?: id)?', 'PPD-0001');
    expectLabelled('payee', 'Fixture Coffee Ltd');
    expectLabelled('payer', 'Pat Payer');
    expectLabelled('by order of', 'Pat Example Trust');
    expectLabelled('(?:payment )?method', 'ACH');
    expectLabelled('(?:payment )?processor', 'Fixture Processor');
    expectLabelled('reason', 'Morning coffee');
  });

  it('shows the time and the authorized time in the browser time zone, and the date agrees with them', () => {
    show(row({ date: '2026-12-01', transaction_datetime: '2026-12-02T03:30:00Z', authorized_datetime: '2026-12-02T02:00:00Z' }));
    const text = dialogText();

    // 03:30 UTC on 2 December is 7:30 PM on 1 December in Los Angeles.
    expect(text).toContain(new Date('2026-12-02T03:30:00Z').toLocaleString());
    expect(text).toContain(new Date('2026-12-02T02:00:00Z').toLocaleString());
    expect(text).toMatch(/12\/1\/2026/);
    expect(text).not.toMatch(/12\/2\/2026/);
    expect(text).toMatch(/authorized/i);
  });

  it('a partial row shows only what was supplied: no blanks, placeholders or empty sections', () => {
    show(row({
      payment_channel: 'online',
      location: {
        address: null, city: 'Portland', region: 'OR', postal_code: null, country: null, store_number: null, lat: null, lon: null,
      },
      payment_meta: {
        reference_number: null, ppd_id: null, payee: 'Only Payee', payer: null, by_order_of: null,
        payment_method: null, payment_processor: null, reason: null,
      },
    }));
    const text = dialogText();

    expect(text).toMatch(/online/i);
    expect(text).toContain('Portland');
    expect(text).toContain('OR');
    expectLabelled('payee', 'Only Payee');
    for (const absent of [/null/, /undefined/, /NaN/, /\b0, 0\b/, /12:00\s?AM/i, /ppd/i, /payer/i, /by order of/i, /processor/i, /reason/i,
      /check number/i, /counterpart/i, /original description/i, /authorized/i, /owner/i, /store number/i, /postal/i, /coordinates/i]) {
      expect(text).not.toMatch(absent);
    }
  });

  it('a row with no detail at all shows only what the list row already had, with no empty section', () => {
    show(row());
    const text = dialogText();

    expect(text).toContain(NAME);
    expect(text).toContain('2026-12-01');
    for (const absent of [/null/, /undefined/, /NaN/, /\b0, 0\b/, /12:00\s?AM/i, /counterpart/i, /payment reference/i,
      /original description/i, /check number/i, /coordinates/i, /owner/i]) {
      expect(text).not.toMatch(absent);
    }
  });

  it('a row with only a posted date shows the date and no time of day', () => {
    show(row({ transaction_datetime: null, authorized_datetime: null }));
    const text = dialogText();

    expect(text).toContain('2026-12-01');
    expect(text).not.toMatch(/\d{1,2}:\d{2}/);
    expect(text).not.toMatch(/AM|PM/);
    expect(text).not.toMatch(/authorized/i);
  });

  describe('website link rule', () => {
    const anchorFor = (text: string) => screen.queryAllByRole('link').find((a) => a.textContent?.includes(text));

    it('turns a bare host into an https link that opens safely in a new tab', () => {
      show(row({ merchant_website: 'uber.com' }));

      const link = anchorFor('uber.com');
      expect(link).toBeDefined();
      expect(link).toHaveAttribute('href', 'https://uber.com/');
      expect(link).toHaveAttribute('target', '_blank');
      expect(link?.getAttribute('rel') ?? '').toMatch(/noopener/);
      expect(link?.getAttribute('rel') ?? '').toMatch(/noreferrer/);
    });

    it('keeps an https address as it is', () => {
      show(row({ merchant_website: 'https://x.example/p' }));

      expect(anchorFor('x.example/p')).toHaveAttribute('href', 'https://x.example/p');
    });

    it('links a counterparty website by the same rule', () => {
      show(row({ counterparties: [{ name: 'Uber', type: 'merchant', website: 'uber.com', entity_id: null, confidence_level: null }] }));

      expect(anchorFor('uber.com')).toHaveAttribute('href', 'https://uber.com/');
    });

    it.each(['javascript:alert(1)', 'data:text/html,<b>x</b>', '//evil.example/x', '/relative/path', 'ftp://files.example/x'])(
      'shows %s as plain text with no anchor',
      (value) => {
        show(row({
          merchant_website: value,
          counterparties: [{ name: 'Someone', type: null, website: value, entity_id: null, confidence_level: null }],
        }));

        expect(dialogText()).toContain(value);
        expect(screen.queryAllByRole('link')).toHaveLength(0);
        expect(document.querySelectorAll('a[href]')).toHaveLength(0);
      },
    );
  });

  it('loads nothing from any address a transaction carries', () => {
    const url = 'https://remote.example/tracker.png';
    show(row({
      name: url, merchant_name: url, merchant_website: url, merchant_entity_id: url, original_description: url,
      account_owner: url, check_number: url, payment_channel: 'online', category_confidence: 'HIGH',
      location: { address: url, city: url, region: url, postal_code: url, country: url, store_number: url, lat: '1.5', lon: '2.5' },
      payment_meta: {
        reference_number: url, ppd_id: url, payee: url, payer: url, by_order_of: url,
        payment_method: url, payment_processor: url, reason: url,
      },
      counterparties: [{ name: url, type: url, website: url, entity_id: url, confidence_level: 'HIGH', logo_url: url }],
      // Addresses a server might send even though this API never serves them.
      logo_url: url,
      category_icon_url: url,
    }));

    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(document.querySelectorAll('img, iframe, object, embed, picture, video, audio, source')).toHaveLength(0);
    expect(document.querySelectorAll('[src], [srcset], [data]')).toHaveLength(0);
    expect(document.body.innerHTML).not.toMatch(/url\(/);
  });

  describe('as a dialog', () => {
    it('is a modal dialog labelled by the transaction name', () => {
      show(fullRow());

      const dialog = screen.getByRole('dialog', { name: NAME });
      expect(dialog).toHaveAttribute('aria-modal', 'true');
    });

    it('closes from the close button', async () => {
      const { onClose } = show(fullRow());

      await userEvent.setup().click(screen.getByRole('button', { name: /close/i }));

      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('closes on Escape', async () => {
      const { onClose } = show(fullRow());

      await userEvent.setup().keyboard('{Escape}');

      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('closes on a click on the background', async () => {
      const { onClose, container } = show(fullRow());
      const background = (container.querySelector('.modal-background') ?? document.querySelector('.modal-background')) as HTMLElement | null;
      expect(background, 'the Bulma modal has a background element').not.toBeNull();

      await userEvent.setup().click(background as HTMLElement);

      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('does not close when the dialog content is clicked', async () => {
      const { onClose } = show(fullRow());

      await userEvent.setup().click(screen.getByText('FIXTURE COFFEE #12 SEATTLE WA 4521'));

      expect(onClose).not.toHaveBeenCalled();
    });
  });
});

describe('TransactionDetail logo (spec 141)', () => {
  const header = () => screen.getByRole('dialog').querySelector('.modal-card-head') as HTMLElement;

  it('shows the stored logo at 40 px in the header, before the title', () => {
    show(row({ logo_id: logoId(5) }));

    const logo = header().querySelector('img[data-testid="plaid-logo"]') as HTMLImageElement;
    expect(logo, 'a logo in the header').not.toBeNull();
    expect(logo.getAttribute('src')).toBe(`http://localhost:8000/api/clarion-app/plaid-integration/logos/${logoId(5)}`);
    expect(logo.getAttribute('width')).toBe('40');
    expect(logo.getAttribute('height')).toBe('40');
    const title = header().querySelector('.modal-card-title') as HTMLElement;
    expect(logo.compareDocumentPosition(title) & Node.DOCUMENT_POSITION_FOLLOWING, 'the logo comes before the title').toBeTruthy();
    expect(screen.getByRole('dialog', { name: NAME })).toBeInTheDocument();
  });

  it('shows the placeholder, same size and place, when there is no logo', () => {
    show(row({ logo_id: null }));

    const placeholder = header().querySelector('svg[data-testid="plaid-logo-placeholder"]');
    expect(placeholder, 'the placeholder in the header').not.toBeNull();
    expect(placeholder?.getAttribute('width')).toBe('40');
    expect(header().querySelector('img')).toBeNull();
    const title = header().querySelector('.modal-card-title') as HTMLElement;
    expect((placeholder as Element).compareDocumentPosition(title) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('keeps the name beside the logo and the rest of the dialog as before', () => {
    show(fullRow());

    expect(header().textContent).toContain(NAME);
    expect(dialogText()).toContain('Fixture Pay');
    expect(dialogText()).toContain('FIXTURE COFFEE #12 SEATTLE WA 4521');
    expect(header().querySelector('svg[data-testid="plaid-logo-placeholder"]'), 'a row without a logo id shows the placeholder').not.toBeNull();
  });
});
