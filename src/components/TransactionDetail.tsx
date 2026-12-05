import { useEffect, useId, useRef } from 'react';
import type { ReactNode } from 'react';
import type { TransactionType } from '../types';
import { Logo } from './Logo';
import { formatDateTime, humanize, safeWebsiteHref, text } from './formatting';

export interface TransactionDetailProps {
  transaction: TransactionType;
  onClose: () => void;
}

const PAYMENT_LABELS: Array<[keyof TransactionType['payment_meta'], string]> = [
  ['reference_number', 'Reference number'],
  ['ppd_id', 'PPD ID'],
  ['payee', 'Payee'],
  ['payer', 'Payer'],
  ['by_order_of', 'By order of'],
  ['payment_method', 'Payment method'],
  ['payment_processor', 'Payment processor'],
  ['reason', 'Reason'],
];

function present(value: string | null | undefined): value is string {
  return typeof value === 'string' && value.trim() !== '';
}

/** A website: a link only when its address is safe, otherwise plain text. */
function Website({ value }: { value: string }) {
  const href = safeWebsiteHref(value);
  if (href === null) return <>{value}</>;
  return (
    <a href={href} target="_blank" rel="noopener noreferrer">
      {value}
    </a>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="mb-1">
      <dt className="has-text-grey is-size-7">{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode[] }) {
  const shown = children.filter(Boolean);
  if (shown.length === 0) return null;
  return (
    <section className="mb-4">
      <h3 className="subtitle is-6 mb-2">{title}</h3>
      <dl>{shown}</dl>
    </section>
  );
}

/**
 * The detail of one transaction, shown as a modal over the list. It renders
 * only from the row it is given: no request, no map and no image, and only
 * the values Plaid supplied.
 */
export function TransactionDetail({ transaction, onClose }: TransactionDetailProps) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    dialogRef.current?.focus();
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  const tx = transaction;
  const location = tx.location ?? ({} as Partial<TransactionType['location']>);
  const meta = tx.payment_meta ?? ({} as Partial<TransactionType['payment_meta']>);
  const counterparties = Array.isArray(tx.counterparties) ? tx.counterparties : [];

  const time = formatDateTime(tx.transaction_datetime);
  const authorized = formatDateTime(tx.authorized_datetime);
  const locationLines = [
    location.address,
    [location.city, location.region, location.postal_code].filter(present).join(', '),
    location.country,
  ].filter(present);
  const coordinates = present(location.lat) && present(location.lon) ? `${location.lat}, ${location.lon}` : null;
  const paymentRows = PAYMENT_LABELS.filter(([key]) => present(meta[key]));

  return (
    <div className="modal is-active">
      <div className="modal-background" onClick={onClose} />
      <div
        ref={dialogRef}
        className="modal-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
      >
        <header className="modal-card-head">
          <Logo logoId={tx.logo_id} size={40} />
          <p id={titleId} className="modal-card-title">
            {tx.name}
          </p>
          <button type="button" className="delete" aria-label="Close" onClick={onClose} />
        </header>
        <section className="modal-card-body">
          <Section title="When">
            {[
              <Row key="posted" label="Posted">{tx.date}</Row>,
              time && <Row key="time" label="Time">{time}</Row>,
              authorized ? (
                <Row key="auth" label="Authorized">{authorized}</Row>
              ) : (
                present(tx.authorized_date) && <Row key="authdate" label="Authorized">{tx.authorized_date}</Row>
              ),
            ]}
          </Section>

          <Section title="How">
            {[
              present(tx.payment_channel) && <Row key="channel" label="Payment channel">{humanize(tx.payment_channel)}</Row>,
              present(tx.account_owner) && <Row key="owner" label="Account owner">{tx.account_owner}</Row>,
              present(tx.check_number) && <Row key="check" label="Check number">{tx.check_number}</Row>,
            ]}
          </Section>

          <Section title="Merchant">
            {[
              present(tx.merchant_name) && <Row key="merchant" label="Merchant">{tx.merchant_name}</Row>,
              present(tx.merchant_website) && (
                <Row key="site" label="Website">
                  <Website value={tx.merchant_website} />
                </Row>
              ),
              present(tx.category_primary) && (
                <Row key="category" label="Category">
                  {humanize(tx.category_primary)}
                  {present(tx.category_confidence) && ` (${humanize(tx.category_confidence)} confidence)`}
                </Row>
              ),
            ]}
          </Section>

          <Section title="Where">
            {[
              ...locationLines.map((line, i) => (
                <Row key={`line${i}`} label={i === 0 ? 'Address' : 'Location'}>{line}</Row>
              )),
              present(location.store_number) && <Row key="store" label="Store number">{location.store_number}</Row>,
              coordinates && <Row key="coords" label="Coordinates">{coordinates}</Row>,
            ]}
          </Section>

          {counterparties.length > 0 && (
            <Section title="Counterparties">
              {counterparties.map((c, i) => (
                <Row key={`cp${i}`} label={present(c.type) ? humanize(c.type) : 'Counterparty'}>
                  {text(c.name)}
                  {present(c.website) && (
                    <>
                      {' '}
                      <Website value={c.website} />
                    </>
                  )}
                  {present(c.confidence_level) && ` (${humanize(c.confidence_level)} confidence)`}
                </Row>
              ))}
            </Section>
          )}

          {paymentRows.length > 0 && (
            <Section title="Payment references">
              {paymentRows.map(([key, label]) => (
                <Row key={key} label={label}>{meta[key]}</Row>
              ))}
            </Section>
          )}

          <Section title="Bank's original description">
            {[present(tx.original_description) && <Row key="orig" label="Description">{tx.original_description}</Row>]}
          </Section>
        </section>
      </div>
    </div>
  );
}

export default TransactionDetail;
