import { build } from 'esbuild';
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
process.chdir(fileURLToPath(new URL('.', import.meta.url)));

const common = {
  bundle: true, format: 'iife', minify: true,
  define: { 'process.env.NODE_ENV': '"production"' },
  legalComments: 'inline'
};
const ui = await build({
  ...common, entryPoints: ['src/ui.tsx'], jsx: 'automatic', target: 'es2018',
  outfile: 'dist/ui.js', write: false
});
const source = ext => {
  const file = ui.outputFiles.find(f => f.path.endsWith(ext));
  if (!file) throw new Error('Missing UI asset ' + ext);
  return file.text;
};
const html = `<!doctype html><html lang="ru"><head><meta charset="utf-8">
<style>${source('.css')}</style></head><body><div id="root"></div>
<script>${source('.js').replace(/<\/script/gi, '<\\/script')}</script></body></html>`;
await mkdir('dist', { recursive: true });
await build({ ...common, entryPoints: ['src/code.ts'], target: 'es2017', outfile: 'dist/code.js' });
await writeFile('dist/ui.html', html);
