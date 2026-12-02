import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { operatorInstaller, developmentTarget, previewTarget } from '@runeditrun/rer/operator-installer';
import { selectLocalState } from '@runeditrun/rer/local/state';
import { commandAdapter as createCommandAdapter } from '@runeditrun/rer/adapter';
import { ownerDeploy } from '@runeditrun/rer/deploy';
import { invalid } from '@runeditrun/rer/errors';
import { localPortability } from '@runeditrun/rer/portability';
import { currencies } from '../../src/gauge/agency-currencies.ts';
import { portabilityPolicy } from './portability-policy.mjs';
import * as model from './ui/seed.mjs';

export { selectLocalState };
const lifecycle = operatorInstaller({
 database: 'gauge', features: model.features,
 async prepare({ root, input, store }) {
  const { content } = JSON.parse(await readFile(join(root, 'src/first-run.json'), 'utf8'));
  if (content && !currencies.includes(content.currency)) {
   throw invalid(`Set company.currency to a supported Gauge currency (${currencies.join(', ')}) and run setup again.`);
  }
  if (input.APP_NAME === undefined && input.PRIMARY_COLOR === undefined) return;
  await store.step('Saving application branding');
  const path = join(root, 'src/branding.json');
  const branding = JSON.parse(await readFile(path, 'utf8'));
  await writeFile(path, JSON.stringify({
   ...branding,
   name: input.APP_NAME ?? branding.name,
   primaryColor: input.PRIMARY_COLOR ?? branding.primaryColor,
  }, null, 2) + '\n');
 },
});
export const adapter = lifecycle;
export const { install } = lifecycle;
export const commandAdapter = createCommandAdapter(lifecycle, {
 dev: developmentTarget, preview: previewTarget, verify: ['pnpm', ['run', 'verify:app']], deploy: ownerDeploy('deploy.json', lifecycle),
 portability: localPortability({ database: 'gauge', policy: portabilityPolicy, transient: ['local runtime caches and logs'] }),
 setup: { manifestFile: 'rer-setup.json' }, browserModule: 'scripts/installer/ui/seed.mjs',
 mailOffSignIn: 'rer signin',
 // The run site (rer build --site, rer deploy --site, RER_SITE): Gauge's homepage, the Run page
 // and the docs built from docs/*.md, written to an ignored folder; its domain is in deploy-site.json.
 site: { entry: 'src/site/pages.ts', output: 'dist/site', declaration: 'deploy-site.json' },
 // Local dev identity: the local-only Worker entry, the build output rer build
 // scans for the dev layer.
 devIdentity: { entry: 'src/server.dev.ts', output: ['dist'] },
 localOnlyKeys: ['RER_DEV_ORIGIN', 'RER_DEV_IDENTITY'],
 product: model.product.name, input: { names: { email: 'OWNER_EMAIL', name: 'displayName' }, async defaults(root) { const { readFile } = await import('node:fs/promises'); const branding = JSON.parse(await readFile(join(root, 'src/branding.json'), 'utf8')); return { APP_NAME: branding.name, PRIMARY_COLOR: branding.primaryColor }; } },
});
