// Token Radar's entrypoint (Node 22, standard library only).
//
// The program reads the sealed snapshot, ranks every protocol that records no token by the market
// cap a token would command (lib/model.ts), and writes to the output directory:
//
//   board.json      the ranked board: every row with its implied value, its range and its farm plan
//   data.js         the same board and its comparison sets, as one classic script the page reads
//   dashboard/      a copy of this repository's dashboard (index.html, app.css, app.js)
//   screenshots/    a copy of this repository's screenshots
//   dossier.json    the summary the judge reads, written by the vendored make.fun library
//
// It opens no socket, reads no clock and rolls no dice: two runs on one snapshot write the same
// bytes. Where the snapshot is: --input <snapshot.json | directory>, else $MAKEFUN_INPUT_DIR, else
// /input. Where the output goes: --output <directory>, else $MAKEFUN_OUTPUT_DIR, else /output.
//
//   MAKEFUN_OUTPUT_DIR=out node main.ts --input <the kit>/input/snapshot.json

import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { boardIssue, buildRadar, dataScript, parseSnapshot } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const here = fileURLToPath(new URL('.', import.meta.url));

/** The scorer's own limits, which this program holds itself to before it hands anything in. */
const TEXT_MAX_BYTES = 65_536;
const SCREENSHOT_CAPS = { max: 4, max_bytes: 524_288 };
const DASHBOARD_CAPS = { max_files: 400, max_bytes: 4_194_304 };
const IMAGE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;
const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const JPEG_MAGIC = [0xff, 0xd8, 0xff];

/** `--name <value>` or `--name=<value>` out of the arguments, else the fallback. */
function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const withEquals = process.argv.find((a) => a.startsWith(`--${name}=`));
  return withEquals === undefined ? fallback : withEquals.slice(name.length + 3);
}

function fail(message: string): never {
  process.stderr.write(`token radar: ${message}\n`);
  process.exit(1);
}

// ---------------------------------------------------------------- the snapshot

const inputArg = arg('input', join(process.env.MAKEFUN_INPUT_DIR ?? '/input', 'snapshot.json'));
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) fail(`no snapshot at ${inputFile}: pass --input <snapshot.json | directory> or mount the sealed /input`);

const snapshotBytes = readFileSync(inputFile);
const snapshot = parseSnapshot(snapshotBytes.toString('utf8'));
const { board, radar } = buildRadar(snapshot);
const issue = boardIssue(board, snapshot);
if (issue !== null) fail(`the model wrote a board the gate refuses: ${issue}`);

const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');
mkdirSync(out, { recursive: true });

// ---------------------------------------------------------------- board.json and data.js

writeFileSync(
  join(out, 'board.json'),
  `${JSON.stringify({
    model: radar.model_version,
    method: 'implied_value_usd = tvl_usd x median(market cap / TVL of the snapshot\'s token-bearing peers in the category, else the sector, else all) x growth x maturity',
    snapshot: { as_of: snapshot.as_of, source: snapshot.source, sha256: createHash('sha256').update(snapshotBytes).digest('hex') },
    counts: radar.counts,
    rows: board,
  })}\n`,
);
writeFileSync(join(out, 'data.js'), dataScript(radar));

// ---------------------------------------------------------------- the page and its screenshots

/** The regular files of one of this repository's directories, by name; dot files are not handed in. */
function sourceFiles(dir: string, what: string): string[] {
  if (!existsSync(dir)) fail(`this repository has no ${what}/ directory`);
  return readdirSync(dir)
    .filter((name) => !name.startsWith('.') && statSync(join(dir, name)).isFile())
    .sort();
}

/** Copy `from`'s files into a fresh `to`, so the output holds what this run writes and nothing older. */
function copyFresh(from: string, to: string, names: string[]): void {
  rmSync(to, { recursive: true, force: true });
  mkdirSync(to, { recursive: true });
  for (const name of names) copyFileSync(join(from, name), join(to, name));
}

const page = sourceFiles(join(here, 'dashboard'), 'dashboard');
if (!page.includes('index.html')) fail('dashboard/ holds no index.html');
if (page.some((n) => !/\.html$/.test(n) && !/\.css$/.test(n) && !/\.js$/.test(n))) fail('dashboard/ holds a file that is not .html, .css or .js');
if (!page.some((n) => n.endsWith('.css')) || !page.some((n) => n.endsWith('.js'))) fail('dashboard/ needs at least one .css file and one .js file');
// The gate refuses a page that names a network address. Visible text may carry one; the source here
// carries none at all, so nothing in it can be read as a request.
for (const name of page) {
  const text = readFileSync(join(here, 'dashboard', name), 'utf8');
  if (text.includes('http://') || text.includes('https://')) fail(`dashboard/${name} names an http:// or https:// address, and the page must render with no network`);
}
copyFresh(join(here, 'dashboard'), join(out, 'dashboard'), page);

const shots = sourceFiles(join(here, 'screenshots'), 'screenshots');
if (shots.length < 3 || shots.length > SCREENSHOT_CAPS.max) fail(`screenshots/ holds ${shots.length} images: hand in 3 or 4, the board, a detail view and a filtered view`);
for (const name of shots) {
  if (!IMAGE_NAME.test(name)) fail(`screenshots/${name}: a name is letters, digits and . _ -, 1 to 128 characters`);
  const bytes = readFileSync(join(here, 'screenshots', name));
  const isPng = PNG_MAGIC.every((b, i) => bytes[i] === b);
  const isJpeg = JPEG_MAGIC.every((b, i) => bytes[i] === b);
  if (!isPng && !isJpeg) fail(`screenshots/${name} is neither a PNG nor a JPEG`);
}
copyFresh(join(here, 'screenshots'), join(out, 'screenshots'), shots);

// The dossier is written last: the scorer rebuilds it from this output and compares bytes.
writeFileSync(
  join(out, 'dossier.json'),
  buildDossier(out, { text_max_bytes: TEXT_MAX_BYTES, screenshots: SCREENSHOT_CAPS, dashboard: DASHBOARD_CAPS }),
);

process.stdout.write(
    `token radar: ${snapshot.protocols.length} protocols, ${snapshot.watchlist.length} on the watchlist; ${board.length} rows ranked ` +
    `(${radar.counts.watchlist} watchlist, ${radar.counts.offlist} off the list, ${radar.counts.early} early), ${radar.counts.priced_peers} token-bearing peers\n` +
    `token radar: wrote ${join(out, 'board.json')}, ${join(out, 'data.js')}, ${join(out, 'dashboard')} (${page.length} files), ` +
    `${join(out, 'screenshots')} (${shots.length} images) and ${join(out, 'dossier.json')}\n`,
);
