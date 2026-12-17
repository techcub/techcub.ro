import { readFileSync } from 'node:fs';
import type { APIContext } from 'astro';
import { describe, expect, it, vi } from 'vitest';
import { handle } from '@astrojs/cloudflare/handler';
import worker from '../worker';
import { onRequest } from '../middleware';

vi.mock('@astrojs/cloudflare/handler', () => ({ handle: vi.fn() }));

const policy = readFileSync('public/_headers', 'utf8').split('\n\n')[0].split('\n').slice(1);

function apply(response: Response, isPrerendered = false) {
  return onRequest({ isPrerendered } as APIContext, async () => response);
}

describe('Worker response security headers', () => {
  it.each([200, 400, 403, 404, 503])('preserves a %i API response', async (status) => {
    const body = JSON.stringify({ success: status === 200 });
    const headers = {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      'Access-Control-Allow-Origin': 'https://techcub.ro',
      Vary: 'Origin',
    };
    const result = await apply(new Response(body, { status, headers }));
    expect(result.status).toBe(status);
    expect(await result.text()).toBe(body);
    expect(policy).toHaveLength(5);
    for (const line of policy) {
      const [name, value] = line.trim().split(': ');
      expect(result.headers.get(name)).toBe(value);
    }
    for (const [name, value] of Object.entries(headers)) {
      expect(result.headers.get(name)).toBe(value);
    }
  });

  it('preserves stricter policies without introducing CORS or caching', async () => {
    const result = await apply(
      new Response(null, { status: 204, headers: { 'Referrer-Policy': 'no-referrer' } })
    );
    expect(result.body).toBeNull();
    expect(result.headers.get('Referrer-Policy')).toBe('no-referrer');
    expect(result.headers.has('Access-Control-Allow-Origin')).toBe(false);
    expect(result.headers.has('Cache-Control')).toBe(false);
  });

  it('handles immutable redirects without changing their destination', async () => {
    const result = await apply(Response.redirect('https://techcub.ro/en/', 308));
    expect(result.status).toBe(308);
    expect(result.headers.get('Location')).toBe('https://techcub.ro/en/');
    expect(result.headers.get('X-Frame-Options')).toBe('DENY');
  });

  it('leaves prerendered responses to the static asset policy', async () => {
    const response = new Response('static');
    expect(await apply(response, true)).toBe(response);
  });
});

describe('Worker fallback', () => {
  const args = [new Request('https://techcub.ro/api/contact'), {}, {}] as Parameters<typeof handle>;

  it('secures early origin rejections without changing the rejection', async () => {
    const rejection = new Response('Forbidden', { status: 403 });
    vi.mocked(handle).mockResolvedValueOnce(rejection);
    const result = await worker.fetch(...args);
    expect(result.status).toBe(403);
    expect(await result.text()).toBe('Forbidden');
    expect(result.headers.get('X-Frame-Options')).toBe('DENY');
    expect(result.headers.has('Access-Control-Allow-Origin')).toBe(false);
  });

  it('passes through responses already secured by middleware', async () => {
    const response = await apply(Response.json({ success: true }));
    vi.mocked(handle).mockResolvedValueOnce(response);
    expect(await worker.fetch(...args)).toBe(response);
  });
});
