// Prints the usage totals from the live database. Run with `npm run stats`. It only reads.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const file = new URL('./stats.sql', import.meta.url);
// Each query has a heading in the comment above it.
const blocks = readFileSync(file, 'utf8').split(/\n\s*\n/).map((b) => b.trim()).filter(Boolean);
for (const block of blocks) {
  const title = block.split('\n').filter((l) => l.startsWith('--')).map((l) => l.replace(/^--\s*/, '')).join(' ');
  const query = block.split('\n').filter((l) => !l.startsWith('--')).join('\n').trim().replace(/;$/, '');
  if (!query) continue;
  const out = execFileSync('npx', ['wrangler', 'd1', 'execute', 'touchdrummer', '--remote', '--json', '--command', query], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  const rows = JSON.parse(out)[0].results;
  console.log(`\n${title}`);
  if (!rows.length) {
    console.log('  (none yet)');
    continue;
  }
  const cols = Object.keys(rows[0]);
  const width = cols.map((c) => Math.max(c.length, ...rows.map((r) => String(r[c] ?? '').length)));
  const line = (cells) => '  ' + cells.map((c, i) => String(c ?? '').padEnd(width[i])).join('  ');
  console.log(line(cols));
  for (const r of rows) console.log(line(cols.map((c) => r[c])));
}
