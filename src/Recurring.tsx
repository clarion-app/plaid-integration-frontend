import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useGetItemsQuery, useGetRecurringStreamsQuery } from './plaidIntegrationApi';
import { RecurringFilters, type RecurringFilterLink, type RecurringFilterValues } from './components/RecurringFilters';
import { StreamDetail } from './components/StreamDetail';
import { StreamSummary } from './components/StreamSummary';
import { TransactionDetail } from './components/TransactionDetail';
import { formatDateTime } from './components/formatting';
import type { RecurringLinkType, RecurringQueryArgs, RecurringStreamType, TransactionType } from './types';

/**
 * Recurring payments and income (spec 143 contracts/frontend.md), found by
 * Plaid and kept by the server. Route element: takes no props.
 *
 * Reads only the local node, so it works offline and never asks Plaid. Every
 * amount is shown in its own currency; nothing here adds amounts up, so no
 * total, subtotal or count of money exists. Every sentence about a link comes
 * from the server. Only documented fields are rendered.
 *
 * The filters and the open stream live in the URL (`item_id`, `account_id`,
 * `ended=hide`, `stream`), so a reload keeps them.
 */

function StreamRow({ stream, onOpen }: { stream: RecurringStreamType; onOpen: () => void }) {
  return (
    <div
      className="box py-3 mb-2"
      data-testid="recurring-row"
      role="button"
      tabIndex={0}
      style={{ cursor: 'pointer' }}
      onClick={onOpen}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onOpen();
        }
      }}
    >
      <StreamSummary stream={stream} />
    </div>
  );
}

function Section({
  testId,
  title,
  empty,
  streams,
  onOpen,
  loaded,
}: {
  testId: string;
  title: string;
  empty: string;
  streams: RecurringStreamType[];
  onOpen: (stream: RecurringStreamType) => void;
  loaded: boolean;
}) {
  return (
    <div className="mb-5" data-testid={testId}>
      <h2 className="title is-5">{title}</h2>
      {streams.map((stream) => (
        <StreamRow key={stream.id} stream={stream} onOpen={() => onOpen(stream)} />
      ))}
      {loaded && streams.length === 0 && <p className="has-text-grey">{empty}</p>}
    </div>
  );
}

function LinkStatus({ link }: { link: RecurringLinkType }) {
  const received = formatDateTime(link.received_at);
  const nextCheck = link.state === 'unavailable' ? formatDateTime(link.next_check_at) : null;

  return (
    <div className="notification is-light py-2 mb-2" data-testid="recurring-link-status">
      <strong>{link.institution_name ?? 'Bank link'}</strong>
      {link.state === 'checking' && <div className="is-size-7">Checking for recurring payments…</div>}
      {link.message && <div className="is-size-7">{link.message}</div>}
      {received && <div className="is-size-7 has-text-grey">{`Last updated ${received}`}</div>}
      {nextCheck && <div className="is-size-7 has-text-grey">{`Clarion will check again ${nextCheck}`}</div>}
    </div>
  );
}

export function Recurring() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [selected, setSelected] = useState<TransactionType | null>(null);

  const filters: RecurringFilterValues = {
    item_id: searchParams.get('item_id') || undefined,
    account_id: searchParams.get('account_id') || undefined,
    showEnded: searchParams.get('ended') !== 'hide',
  };
  const streamId = searchParams.get('stream') || null;

  const args: RecurringQueryArgs = {};
  if (filters.item_id) args.item_id = filters.item_id;
  if (filters.account_id) args.account_id = filters.account_id;
  if (!filters.showEnded) args.include_ended = 'false';

  const { data: items } = useGetItemsQuery(undefined);
  const links: RecurringFilterLink[] = useMemo(
    () =>
      (items ?? []).map((item) => ({
        id: item.id,
        name: item.institution_name ?? 'Bank link',
        accounts: item.accounts.map((a) => ({ id: a.id, name: a.name, mask: a.mask })),
      })),
    [items],
  );

  const { data, isLoading, isError } = useGetRecurringStreamsQuery(
    Object.keys(args).length === 0 ? undefined : args,
    // Going back to a filter set seen a moment ago asks again: the list is
    // the server's stored view, cheap to read, and must not be stale.
    { refetchOnMountOrArgChange: true },
  );

  const onFiltersChange = (next: RecurringFilterValues) => {
    setSearchParams(
      (current) => {
        const out = new URLSearchParams(current);
        const write = (key: string, value: string | undefined) => (value ? out.set(key, value) : out.delete(key));
        write('item_id', next.item_id);
        write('account_id', next.account_id);
        write('ended', next.showEnded ? undefined : 'hide');
        return out;
      },
      { replace: true },
    );
  };

  const open = (stream: RecurringStreamType) =>
    setSearchParams((current) => {
      const out = new URLSearchParams(current);
      out.set('stream', stream.id);
      return out;
    });

  const closeDetail = () =>
    setSearchParams(
      (current) => {
        const out = new URLSearchParams(current);
        out.delete('stream');
        return out;
      },
      { replace: true },
    );

  const listHref = (() => {
    const out = new URLSearchParams(searchParams);
    out.delete('stream');
    const query = out.toString();
    return query === '' ? '?' : `?${query}`;
  })();

  const streams = data?.data ?? [];
  const statuses = (data?.links ?? []).filter((link) => link.message || link.received_at);
  const loaded = !isLoading && data !== undefined;

  return (
    <section className="section">
      <div className="container">
        <h1 className="title">Recurring</h1>

        <RecurringFilters value={filters} links={links} onChange={onFiltersChange} />

        {isLoading && <p className="has-text-grey">Loading…</p>}
        {isError && !data && (
          <div role="alert" className="notification is-danger is-light">
            Recurring payments could not be loaded.
          </div>
        )}
        {isError && data && (
          <div role="status" className="notification is-warning is-light">
            Showing saved recurring payments; Clarion could not refresh them just now.
          </div>
        )}

        {statuses.map((link) => (
          <LinkStatus key={link.item_id} link={link} />
        ))}

        {streamId && (
          <StreamDetail
            key={streamId}
            id={streamId}
            listHref={listHref}
            onBack={closeDetail}
            onOpenTransaction={setSelected}
          />
        )}

        {(loaded || streams.length > 0) && (
          <>
            <Section
              testId="recurring-section-in"
              title="Money in"
              empty="No recurring money in."
              streams={streams.filter((s) => s.direction === 'in')}
              onOpen={open}
              loaded={loaded}
            />
            <Section
              testId="recurring-section-out"
              title="Money out"
              empty="No recurring money out."
              streams={streams.filter((s) => s.direction === 'out')}
              onOpen={open}
              loaded={loaded}
            />
          </>
        )}
      </div>
      {selected && <TransactionDetail transaction={selected} onClose={() => setSelected(null)} />}
    </section>
  );
}

export default Recurring;
