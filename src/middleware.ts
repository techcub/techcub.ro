import type { MiddlewareHandler } from 'astro';
import { withSecurityHeaders } from './lib/security-headers';

export const onRequest = (async ({ isPrerendered }, next) => {
  const response = await next();
  return isPrerendered ? response : withSecurityHeaders(response);
}) satisfies MiddlewareHandler;
