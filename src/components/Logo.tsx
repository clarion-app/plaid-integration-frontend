import React, { useEffect, useState } from 'react';
import { backend } from '../config';

/**
 * A logo is a plain <img> aimed at this node (contracts/frontend.md §Logo). It
 * is built only from an id that matches the UUID pattern, so no address from
 * anywhere else can reach the page. Anything else, or a load error, shows the
 * inline placeholder, which makes no request. Logos are decorative: the name
 * is always shown beside them.
 */
export const LOGO_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function logoSrc(id: string | null | undefined): string | null {
  if (typeof id !== 'string' || !LOGO_ID_PATTERN.test(id)) return null;
  return `${backend.url}/api/clarion-app/plaid-integration/logos/${id}`;
}

export function Logo({ logoId, size }: { logoId: string | null | undefined; size: 24 | 40 }): JSX.Element {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [logoId]);

  const src = logoSrc(logoId);
  if (src !== null && !failed) {
    return (
      <img
        src={src}
        width={size}
        height={size}
        alt=""
        aria-hidden="true"
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        data-testid="plaid-logo"
        className="mr-2"
        style={{ verticalAlign: 'middle', objectFit: 'contain' }}
        onError={() => setFailed(true)}
      />
    );
  }

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      aria-hidden="true"
      data-testid="plaid-logo-placeholder"
      className="mr-2"
      style={{ verticalAlign: 'middle' }}
    >
      <rect x="1" y="1" width="22" height="22" rx="5" fill="currentColor" opacity="0.15" />
    </svg>
  );
}
