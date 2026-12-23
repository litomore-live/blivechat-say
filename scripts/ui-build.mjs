import {existsSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

export const root = fileURLToPath(new URL('../ui', import.meta.url));

export async function ensureUiBuild() {
  if (existsSync(join(root, 'dist/index.html'))) return;
  const {build} = await import('vite');
  await build({root});
}
