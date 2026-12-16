import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// Astro extracts processed scripts even when a branch is false. Check what
// actually reaches the page, including small modules inlined by the bundler.
async function buildPages(enabled: boolean) {
  const root = mkdtempSync(join(tmpdir(), 'astro-conditional-scripts-'));
  try {
    cpSync('package.json', join(root, 'package.json'));
    symlinkSync(resolve('node_modules'), join(root, 'node_modules'), 'junction');
    for (const dir of ['components', 'config', 'lib', 'i18n']) {
      cpSync(resolve('src', dir), join(root, 'src', dir), { recursive: true });
    }
    mkdirSync(join(root, 'src/pages'), { recursive: true });
    writeFileSync(
      join(root, 'astro.config.mjs'),
      `import { defineConfig, envField } from 'astro/config';
       import icon from 'astro-icon';
       export default defineConfig({
         integrations: [icon()],
         vite: { resolve: { alias: { '@': ${JSON.stringify(join(root, 'src'))} } } },
         env: { schema: {
           PUBLIC_CONSENT_ENABLED: envField.boolean({context:'client', access:'public'}),
           PUBLIC_PRIVACY_POLICY_URL: envField.string({context:'client', access:'public', default:''})
         } }
       });`
    );
    writeFileSync(
      join(root, 'src/pages/[kind].astro'),
      `---
import Alert from '@/components/ui/feedback/Alert/Alert.astro';
import ConsentBanner from '@/components/ui/overlay/ConsentBanner/ConsentBanner.astro';
export function getStaticPaths() {
  return ['static', 'mixed'].map(kind => ({ params: { kind } }));
}
const dismissible = Astro.params.kind === 'mixed';
---
<html><head><title>Script inclusion</title></head><body>
  <Alert>Static</Alert>
  <Alert dismissible={dismissible}>First</Alert>
  <Alert dismissible={dismissible}>Second</Alert>
  <ConsentBanner />
</body></html>`
    );
    await promisify(execFile)(
      process.execPath,
      [resolve('node_modules/astro/bin/astro.mjs'), 'build'],
      {
        cwd: root,
        env: {
          ...process.env,
          NODE_ENV: 'production',
          PUBLIC_CONSENT_ENABLED: String(enabled),
          ASTRO_TELEMETRY_DISABLED: '1',
        },
      }
    );
    const output = join(root, 'dist');
    return ['static', 'mixed'].map((kind) => {
      const html = readFileSync(join(output, kind, 'index.html'), 'utf8');
      const modules = Array.from(
        html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g),
        ([, attrs, body]) => {
          const src = attrs.match(/src="([^"]+)"/)?.[1];
          return src ? readFileSync(join(output, src), 'utf8') : body;
        }
      );
      return { html, modules, dismissible: kind === 'mixed' };
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

describe('conditional production scripts', () => {
  it.each([false, true])(
    'includes only the required modules once (consent enabled: %s)',
    async (enabled) => {
      for (const { html, modules, dismissible } of await buildPages(enabled)) {
        expect(html.includes('id="consent-banner"')).toBe(enabled);
        expect(html.match(/<button[^>]*data-dismiss-alert/g) ?? []).toHaveLength(
          dismissible ? 2 : 0
        );
        expect
          .soft(modules.filter((code) => code.includes('consent-config-data')))
          .toHaveLength(enabled ? 1 : 0);
        expect
          .soft(modules.filter((code) => code.includes('[data-dismiss-alert]')))
          .toHaveLength(dismissible ? 1 : 0);
      }
    },
    30000
  );
});
