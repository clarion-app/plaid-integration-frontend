import React from 'react';

/**
 * Shape-only stub (spec 141 T073 implements it): the exports contracts/frontend.md
 * §Logo names, with no behaviour.
 */
export const LOGO_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function logoSrc(_id: string | null | undefined): string | null {
  return null;
}

export function Logo(_props: { logoId: string | null | undefined; size: 24 | 40 }): JSX.Element {
  return <></>;
}
