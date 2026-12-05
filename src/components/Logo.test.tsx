import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render } from '@testing-library/react';

/**
 * contracts/frontend.md §Logo and §Tests. A logo is a plain <img> aimed at
 * this node and built only from an id that matches the UUID pattern; anything
 * else, or a load error, shows the inline placeholder (which makes no request).
 */

vi.mock('../config', async () => (await import('../testing/fakeBackend')).configMock());

import { Logo, LOGO_ID_PATTERN, logoSrc } from './Logo';
import { logoId } from '../testing/fakeBackend';

const BASE = 'http://localhost:8000/api/clarion-app/plaid-integration/logos/';

const img = (container: HTMLElement) => container.querySelector('img[data-testid="plaid-logo"]');
const placeholder = (container: HTMLElement) => container.querySelector('svg[data-testid="plaid-logo-placeholder"]');

describe('logoSrc', () => {
  it('is the node address for a valid id and null for anything else', () => {
    expect(logoSrc(logoId(1))).toBe(BASE + logoId(1));
    for (const bad of [
      'https://plaid-merchant-logos.plaid.com/fixture_coffee_1.png',
      '/api/clarion-app/plaid-integration/logos/' + logoId(1),
      logoId(1) + '/../x',
      ' ' + logoId(1),
      '',
      null,
      undefined,
    ]) {
      expect(logoSrc(bad as string | null | undefined), JSON.stringify(bad)).toBeNull();
    }
  });

  it('LOGO_ID_PATTERN is the UUID pattern of the contract', () => {
    expect(LOGO_ID_PATTERN.test(logoId(7))).toBe(true);
    expect(LOGO_ID_PATTERN.test('not-a-uuid')).toBe(false);
  });
});

describe('Logo', () => {
  it.each([24, 40] as const)('a valid id renders one <img> of the node address with the contract attributes at %i px', (size) => {
    const { container } = render(<Logo logoId={logoId(2)} size={size} />);

    const image = img(container) as HTMLImageElement;
    expect(image, 'an <img> with data-testid plaid-logo').not.toBeNull();
    expect(container.querySelectorAll('img')).toHaveLength(1);
    expect(image.getAttribute('src')).toBe(BASE + logoId(2));
    expect(image.getAttribute('width')).toBe(String(size));
    expect(image.getAttribute('height')).toBe(String(size));
    expect(image.getAttribute('alt')).toBe('');
    expect(image.getAttribute('aria-hidden')).toBe('true');
    expect(image.getAttribute('loading')).toBe('lazy');
    expect(image.getAttribute('decoding')).toBe('async');
    expect(image.getAttribute('referrerpolicy')).toBe('no-referrer');
    expect(placeholder(container)).toBeNull();
  });

  it.each([
    ['an https address', 'https://plaid-merchant-logos.plaid.com/fixture_coffee_1.png'],
    ['a path', '/api/clarion-app/plaid-integration/logos/' + logoId(1)],
    ['an empty value', ''],
    ['null', null],
    ['undefined', undefined],
  ])('%s gives the placeholder and no <img>', (_label, value) => {
    const { container } = render(<Logo logoId={value as string | null | undefined} size={24} />);

    expect(container.querySelector('img')).toBeNull();
    const svg = placeholder(container) as SVGElement;
    expect(svg, 'the placeholder <svg> with data-testid plaid-logo-placeholder').not.toBeNull();
    expect(svg.getAttribute('width')).toBe('24');
    expect(svg.getAttribute('height')).toBe('24');
    expect(svg.getAttribute('aria-hidden')).toBe('true');
  });

  it('the placeholder has no src or href, no text and no external reference', () => {
    const { container } = render(<Logo logoId={null} size={40} />);

    const svg = placeholder(container) as SVGElement;
    expect(svg).not.toBeNull();
    expect(svg.getAttribute('width')).toBe('40');
    expect(container.querySelectorAll('[src], [href], [xlink\\:href], image, use')).toHaveLength(0);
    expect(container.textContent).toBe('');
    expect(container.innerHTML).not.toMatch(/https?:\/\//i);
  });

  it('a load error switches to the placeholder, and a changed logoId resets it', () => {
    const { container, rerender } = render(<Logo logoId={logoId(3)} size={24} />);
    const image = img(container) as HTMLImageElement;
    expect(image).not.toBeNull();

    fireEvent.error(image);
    expect(container.querySelector('img'), 'after the error').toBeNull();
    expect(placeholder(container), 'the placeholder after the error').not.toBeNull();

    rerender(<Logo logoId={logoId(3)} size={24} />);
    expect(container.querySelector('img'), 'the same id stays failed').toBeNull();

    rerender(<Logo logoId={logoId(4)} size={24} />);
    expect((img(container) as HTMLImageElement | null)?.getAttribute('src'), 'a new id tries again').toBe(BASE + logoId(4));
    expect(placeholder(container)).toBeNull();
  });
});
