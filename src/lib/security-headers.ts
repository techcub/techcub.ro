// Cloudflare applies public/_headers only to static assets.
const securityHeaders = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
};

export function withSecurityHeaders(response: Response): Response {
  // Avoid copying responses already secured by Astro or Cloudflare.
  let secured = response;
  for (const [name, value] of Object.entries(securityHeaders)) {
    if (response.headers.has(name)) continue;
    // Redirects and upstream responses can have immutable headers.
    if (secured === response) secured = new Response(response.body, response);
    secured.headers.set(name, value);
  }
  return secured;
}
