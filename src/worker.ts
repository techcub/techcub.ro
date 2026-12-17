import { handle } from '@astrojs/cloudflare/handler';
import { withSecurityHeaders } from './lib/security-headers';

export default {
  async fetch(...args: Parameters<typeof handle>) {
    // Astro can reject a request (e.g. checkOrigin) before onRequest runs.
    return withSecurityHeaders(await handle(...args));
  },
};
