import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { build } from 'esbuild';

const root = path.resolve(import.meta.dirname, '..');
const entry = path.join(root, 'src', 'motion-ui.js');
const outfile = path.join(root, 'public', 'motion-ui.js');

const result = await build({
  entryPoints: [entry],
  outfile,
  bundle: true,
  minify: true,
  format: 'iife',
  target: ['es2020'],
  legalComments: 'none',
  metafile: true,
});

const outBytes = fs.statSync(outfile).size;

const requiredFiles = [
  'public/index.html',
  'public/rank.html',
  'public/mrshahidbabu.html',
  'public/motion-ui.js',
  'api/test.js',
  'api/admin.js',
  'lib/questions.js',
  'lib/config.js',
  'lib/store.js',
  'lib/auth.js',
  'lib/attempts.js',
  'lib/http.js',
  'dev-server.js',
];

for (const rel of requiredFiles) {
  const full = path.join(root, rel);
  if (!fs.existsSync(full)) {
    throw new Error(`Missing required file: ${rel}`);
  }
  if (rel.endsWith('.js') && rel !== 'public/motion-ui.js') {
    execFileSync(process.execPath, ['--check', full], { stdio: 'inherit' });
  }
}

for (const page of ['public/index.html', 'public/rank.html', 'public/mrshahidbabu.html']) {
  const html = fs.readFileSync(path.join(root, page), 'utf8');
  if (!html.includes('/motion-ui.js')) {
    throw new Error(`${page} does not reference /motion-ui.js`);
  }
}

console.log(`Build verified: public/motion-ui.js (${(outBytes / 1024).toFixed(1)} kB)`);
