import { build } from 'esbuild';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
process.chdir(fileURLToPath(new URL('.', import.meta.url)));

const icon = await readFile('assets/icon.svg','utf8');
const standalone = process.argv.includes('--standalone');
const outDir = standalone ? 'dist/standalone/dist' : 'dist';
const common = {
  bundle: true, format: 'iife', minify: true,
  define: { '__LOGO_SVG__': JSON.stringify(icon), '__STANDALONE__': String(standalone), 'process.env.NODE_ENV': '"production"' },
  legalComments: 'inline'
};
const ui = await build({
  ...common, entryPoints: ['src/ui.tsx'], jsx: 'automatic', target: 'es2018',
  outfile: outDir+'/ui.js', loader: { '.svg': 'dataurl' }, write: false
});
const source = ext => {
  const file = ui.outputFiles.find(f => f.path.endsWith(ext));
  if (!file) throw new Error('Missing UI asset ' + ext);
  return file.text;
};
// Ship the variable font and its notice with the offline iframe.
const font = await readFile('fonts/manrope/Manrope-VariableFont_wght.ttf');
const fontLicense = await readFile('fonts/manrope/OFL.txt', 'utf8');
const reactLicense = await readFile('node_modules/react/LICENSE', 'utf8');
const fontStyle = `/* ${fontLicense} */
/* React, React DOM, Scheduler
${reactLicense} */
@font-face{font-family:Manrope;src:url(data:font/ttf;base64,${font.toString('base64')}) format('truetype');font-weight:200 800;font-style:normal;font-display:swap}
:root{--font:Manrope,system-ui,sans-serif}`;
const html = `<!doctype html><html lang="ru"><head><meta charset="utf-8">
<style>${fontStyle}
${source('.css')}</style></head><body><div id="root"></div>
<script>${source('.js').replace(/<\/script/gi, '<\\/script')}</script></body></html>`;
await mkdir(outDir, { recursive: true });
const hashLicense = await readFile('node_modules/js-sha256/LICENSE.txt', 'utf8');
await build({ ...common, entryPoints: ['src/code.ts'], target: 'es2017', outfile: outDir+'/code.js',
  banner: { js: '/*! js-sha256\n' + hashLicense + '\n*/' } });
await writeFile(outDir+'/ui.html', html);
if (standalone) {
  const plan = await build({...common,stdin:{contents:"export {prepare} from './src/plan'; export {mergeRows} from './src/history'",resolveDir:process.cwd()},globalName:'reviewPlan',write:false});
  await writeFile('dist/standalone/plan.js',plan.outputFiles[0].text);
  const fixture = await build({stdin:{contents:`import {screens} from './src/iris';import {formatMoney} from './src/calc';
    export default screens.map((s,i)=>({name:'Переводы · '+s.name,title:s.title,action:s.action,id:'frame'+i,textCount:12,amounts:s.rows.map(([label,kopecks],j)=>{
      const raw=formatMoney(kopecks);
      return {raw,kopecks,start:0,end:raw.length,layerId:i+'-'+j,label};
    })}));`,resolveDir:process.cwd()},bundle:true,format:'esm',write:false});
  const data = await import('data:text/javascript;base64,'+Buffer.from(fixture.outputFiles[0].contents).toString('base64'));
  await writeFile('dist/standalone/frames.json',JSON.stringify(data.default));
  const manifest = JSON.parse(await readFile('manifest.json','utf8'));
  manifest.networkAccess = {allowedDomains:['none']};
  manifest.id += '-standalone';
  await writeFile('dist/standalone/manifest.json', JSON.stringify(manifest,null,2)+'\n');
}
