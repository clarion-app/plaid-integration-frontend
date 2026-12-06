import { Logo } from './Logo';
import { formatDateTime } from './formatting';
import { formatMoney } from './Money';
import type { RecurringFrequency, RecurringStreamType } from '../types';

const FREQUENCY_WORDS: Record<RecurringFrequency, string> = {
  weekly: 'Every week',
  biweekly: 'Every two weeks',
  semi_monthly: 'Twice a month',
  monthly: 'Every month',
  annually: 'Every year',
  unknown: 'Frequency not known',
};

/** The frequency in words; a value the server adds later reads as not known. */
export function frequencyWords(frequency: string): string {
  return (FREQUENCY_WORDS as Record<string, string>)[frequency] ?? FREQUENCY_WORDS.unknown;
}

/**
 * One amount in its own currency, as words: "Average $15.49". A missing amount
 * is "not known"; a number with no currency says so; an unofficial code is
 * shown after the number, never as a symbol. Nothing is converted or added.
 */
export function amountText(label: string, amount: string | null, currency: string | null, official: boolean): string {
  if (amount === null || amount === '') return `${label} not known`;
  if (!currency) return `${label} ${formatMoney(amount, null)} (currency not known)`;
  if (!official) return `${label} ${formatMoney(amount, null)} ${currency}`;
  return `${label} ${formatMoney(amount, currency)}`;
}

/** The title of a stream: its description, or its merchant when the description is empty. */
export function streamTitle(stream: RecurringStreamType): string {
  return stream.description !== '' ? stream.description : (stream.merchant_name ?? '');
}

/**
 * Every value of one stream (FR-002), shared by a list row and the detail. It
 * renders only documented fields, each as plain text.
 */
export function StreamSummary({ stream }: { stream: RecurringStreamType }) {
  const ended = stream.state === 'ended';
  const title = streamTitle(stream);
  const account =
    stream.account_name !== null
      ? stream.account_mask
        ? `${stream.account_name} ••${stream.account_mask}`
        : stream.account_name
      : null;
  const where = [stream.institution_name, account].filter((part): part is string => !!part).join(' · ');
  const endedAt = formatDateTime(stream.ended_at);

  return (
    <div>
      <div>
        <Logo logoId={stream.logo_id} size={24} />
        <strong>{title}</strong>
        {ended && <span className="tag is-light ml-2">Ended</span>}
      </div>
      {stream.merchant_name && stream.merchant_name !== title && <div className="is-size-7">{' '}{stream.merchant_name}</div>}
      <div className="is-size-7">{' '}{frequencyWords(stream.frequency)}</div>
      <div className="is-size-7">{' '}
        {amountText('Average', stream.average_amount, stream.average_currency, stream.average_currency_is_official)}
        {' · '}
        {amountText('Last', stream.last_amount, stream.last_currency, stream.last_currency_is_official)}
      </div>
      {(stream.first_date || stream.last_date) && (
        <div className="is-size-7 has-text-grey">{' '}
          {stream.first_date ? `First seen ${stream.first_date}` : ''}
          {stream.first_date && stream.last_date ? ' · ' : ''}
          {stream.last_date ? `Last seen ${stream.last_date}` : ''}
        </div>
      )}
      {!ended && stream.predicted_next_date && <div className="is-size-7">{' '}{`Next expected ${stream.predicted_next_date}`}</div>}
      {ended && (
        <div className="is-size-7 has-text-grey">{' '}
          {endedAt ? `ended ${endedAt}` : 'ended'}
          {stream.end_reason === 'vanished' ? ' · no longer reported by Plaid' : ''}
        </div>
      )}
      {where && <div className="is-size-7 has-text-grey">{' '}{where}</div>}
    </div>
  );
}

export default StreamSummary;
