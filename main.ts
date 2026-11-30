// Token Launch Radar — ensemble entrypoint (Node 22+, standard library only, offline, deterministic).
//
// Reads the sealed DefiLlama snapshot from --input <file|dir>, $MAKEFUN_INPUT_DIR/snapshot.json,
// or local fallbacks (/input/snapshot.json, ../kit/input/snapshot.json, ../input/snapshot.json),
// runs BOTH of the entrant's earlier models (lib/peer.ts "peer-multiple-1" and lib/ev.ts
// "ev-hazard-1") and merges them in lib/ensemble.ts ("ev-ensemble-1"): union universe of both
// boards, rank by the mean of the two models' rank percentiles, implied values calibrated to
// that order by isotonic regression on the geometric mean of the two models' values.
// Writes board.json (compact one-line JSON) and data.js into $MAKEFUN_OUTPUT_DIR (or ./out),
// copies dashboard/ and screenshots/ from main.ts's own directory, and generates dossier.json
// using vendor/makefun-board.ts. Never writes into the repository directory.
//
// Grader contract: invoked as `node /bot/main.ts` with no arguments, cwd=/, the repository
// read-only; inputs arrive via MAKEFUN_INPUT_DIR, outputs leave via MAKEFUN_OUTPUT_DIR.
//
// Local usage:
//   MAKEFUN_OUTPUT_DIR=out node main.ts --input ../kit/input/snapshot.json
//   node main.ts

import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { boardIssue, buildEnsemble, dataScript, ENSEMBLE_VERSION } from './lib/ensemble.ts';
import { parseSnapshot, SnapshotError } from './lib/ev.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const here = dirname(fileURLToPath(import.meta.url));

const TEXT_MAX_BYTES = 65_536;
const SCREENSHOT_CAPS = { max: 4, max_bytes: 524_288 };
const DASHBOARD_CAPS = { max_files: 400, max_bytes: 4_194_304 };
const IMAGE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

function readOptionalArg(name: string): string | null {
  const idx = process.argv.indexOf(`--${name}`);
  if (idx >= 0 && idx + 1 < process.argv.length) return process.argv[idx + 1]!;
  const eq = process.argv.find((a) => a.startsWith(`--${name}=`));
  return eq === undefined ? null : eq.slice(name.length + 3);
}

function hasFlag(name: string): boolean {
  return process.argv.includes(`--${name}`);
}

function toSnapshotPath(target: string): string {
  return target.endsWith('.json') ? target : join(target, 'snapshot.json');
}

function resolveInputFile(): string {
  const cliInput = readOptionalArg('input');
  if (cliInput !== null && cliInput.length > 0) return toSnapshotPath(cliInput);

  const envInputDir = process.env.MAKEFUN_INPUT_DIR?.trim();
  if (envInputDir) return toSnapshotPath(envInputDir);

  const candidates = [
    '/input/snapshot.json',
    resolve(here, '../kit/input/snapshot.json'),
    resolve(here, '../input/snapshot.json'),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return candidates[0]!;
}

function resolveOutDir(): string {
  const cliOut = readOptionalArg('output');
  if (cliOut !== null && cliOut.length > 0) return cliOut;

  const envOut = process.env.MAKEFUN_OUTPUT_DIR?.trim();
  if (envOut) return envOut;

  return './out';
}

function tryChmod(path: string, mode: number): void {
  try {
    chmodSync(path, mode);
  } catch {
    // Ignore EPERM/EROFS on pre-existing mount points (e.g. root-owned /output in sandbox).
  }
}

function writeReadableFile(path: string, content: string | Uint8Array): void {
  writeFileSync(path, content, { mode: 0o644 });
  tryChmod(path, 0o644);
}

function ensureDir(dir: string): void {
  const existed = existsSync(dir);
  mkdirSync(dir, { recursive: true, mode: 0o755 });
  if (!existed) tryChmod(dir, 0o755);
}

function copyRegularFiles(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  ensureDir(to);
  const names = readdirSync(from).sort();
  const copied: string[] = [];
  for (const name of names) {
    if (name.startsWith('.')) continue;
    const src = join(from, name);
    if (!statSync(src).isFile()) continue;
    const dst = join(to, name);
    writeReadableFile(dst, readFileSync(src));
    copied.push(name);
  }
  return copied;
}

/**
 * Defensive pass over the raw snapshot text: drop protocol rows too corrupt to rank (not an
 * object, missing/duplicate slug, missing name, non-finite tvl_usd) and watchlist entries that
 * name dropped rows, instead of refusing the whole snapshot over a few bad rows. The sealed
 * snapshot itself is well-formed, so on the real input this returns the text unchanged.
 */
function sanitizeSnapshotText(text: string): string {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return text;
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return text;
  const o = raw as Record<string, unknown>;
  if (!Array.isArray(o.protocols)) return text;
  const seen = new Set<string>();
  const kept = o.protocols.filter((v) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) return false;
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || p.slug.length === 0) return false;
    if (typeof p.name !== 'string') return false;
    if (typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) return false;
    if (seen.has(p.slug)) return false;
    seen.add(p.slug);
    return true;
  });
  const watch = Array.isArray(o.watchlist)
    ? o.watchlist.filter((s) => typeof s === 'string' && seen.has(s))
    : o.watchlist;
  if (kept.length === o.protocols.length && Array.isArray(o.watchlist) && watch.length === (o.watchlist as unknown[]).length) {
    return text;
  }
  return JSON.stringify({ ...o, protocols: kept, watchlist: watch });
}

const inputFile = resolveInputFile();
if (!existsSync(inputFile)) {
  process.stderr.write(`token-radar: missing snapshot at ${inputFile}; pass --input <snapshot.json|dir> or set MAKEFUN_INPUT_DIR\n`);
  process.exit(2);
}

const outDir = resolveOutDir();
const skipDossier = hasFlag('skip-dossier');

let board: ReturnType<typeof buildEnsemble>['board'];
let radar: ReturnType<typeof buildEnsemble>['radar'];
let calibration: ReturnType<typeof buildEnsemble>['calibration'];
let counts: ReturnType<typeof buildEnsemble>['counts'];
let snapshot: ReturnType<typeof parseSnapshot>;
try {
  snapshot = parseSnapshot(sanitizeSnapshotText(readFileSync(inputFile, 'utf8')));
  ({ board, radar, calibration, counts } = buildEnsemble(snapshot));
} catch (err) {
  if (err instanceof SnapshotError) {
    process.stderr.write(`token-radar: unusable snapshot: ${err.message}\n`);
    process.exit(2);
  }
  throw err;
}

const issue = boardIssue(board, snapshot);
if (issue !== null) {
  process.stderr.write(`token-radar: board failed gate validation: ${issue}\n`);
  process.exit(1);
}

ensureDir(outDir);

const boardPayload = {
  as_of: snapshot.as_of,
  source: snapshot.source,
  floor_usd: snapshot.floor_usd,
  model_version: ENSEMBLE_VERSION,
  model_versions: radar.model_versions,
  calibration,
  counts,
  rows: board,
};

writeReadableFile(join(outDir, 'board.json'), `${JSON.stringify(boardPayload)}\n`);
writeReadableFile(join(outDir, 'data.js'), dataScript(radar));

const dashFiles = copyRegularFiles(join(here, 'dashboard'), join(outDir, 'dashboard'));
const shotFiles = copyRegularFiles(join(here, 'screenshots'), join(outDir, 'screenshots'));

if (!skipDossier) {
  if (shotFiles.length < 3 || shotFiles.length > 4) {
    process.stderr.write(`token-radar: screenshots/ has ${shotFiles.length} image(s); gate requires 3 to 4 PNG/JPEG images\n`);
    process.exit(1);
  }
  for (const name of shotFiles) {
    if (!IMAGE_NAME.test(name)) {
      process.stderr.write(`token-radar: invalid screenshot filename screenshots/${name}\n`);
      process.exit(1);
    }
  }
  const dossierBytes = buildDossier(outDir, {
    text_max_bytes: TEXT_MAX_BYTES,
    screenshots: SCREENSHOT_CAPS,
    dashboard: DASHBOARD_CAPS,
  });
  writeReadableFile(join(outDir, 'dossier.json'), dossierBytes);
}

process.stdout.write(
  `token-radar (${ENSEMBLE_VERSION}): ${counts.total_protocols} protocols -> union board of ${counts.pre_token_total} ` +
    `(peer universe ${counts.peer_universe}, EV universe ${counts.ev_universe}, ${counts.boundary_count} boundary kept), ` +
    `${counts.watchlist_count} watchlist, ${counts.excluded_derivative_count} excluded by both models, ` +
    `${counts.live_token_count} live-token\n` +
    `token-radar: EV calibration OLS alpha=${calibration.ols_alpha}, beta=${calibration.ols_beta} (n=${calibration.live_sample_trimmed}), ` +
    `mkt median 7d=${calibration.market_median_7d_pct}%\n` +
    `token-radar: wrote board.json (${board.length} rows), data.js, dashboard/ (${dashFiles.length} files), ` +
    `screenshots/ (${shotFiles.length} images)${skipDossier ? ' (dossier skipped)' : ', dossier.json'}\n`,
);
