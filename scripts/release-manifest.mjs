#!/usr/bin/env node
/**
 * Updates public/releases.json from real build/release facts.
 *
 * Configure repository only (no fake release):
 *   node scripts/release-manifest.mjs --configure-only --repo OWNER/skulks-tool-box
 *
 * Record a published GitHub Release APK (used by CI and local maintainers):
 *   node scripts/release-manifest.mjs \
 *     --repo OWNER/skulks-tool-box --tag v0.1.0 \
 *     --apk artifacts/android/stb-release.apk \
 *     --published-at 2026-12-08T12:00:00Z \
 *     --notes-file RELEASE_NOTES.md
 *
 * Options: --out <path> (default public/releases.json), --asset-name <name> (default stb-release.apk),
 *          --version <x.y.z>, --version-code <int>, --min-android <label>, --notes <text>.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const OWNER_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/;
const REPO_RE = /^[A-Za-z0-9_.-]{1,100}$/;
const ASSET_RE = /^[A-Za-z0-9_.-]+\.apk$/;

function parseArgs(argv) {
  const out = { notes: [], flags: new Set() };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith('--')) throw new Error(`Unexpected argument: ${token}`);
    const key = token.slice(2);
    if (key === 'configure-only' || key === 'check' || key === 'dry-run') {
      out.flags.add(key);
      continue;
    }
    const value = argv[i + 1];
    if (!value || value.startsWith('--')) throw new Error(`Missing value for --${key}`);
    i += 1;
    if (key === 'notes') out.notes.push(value);
    else out[key] = value;
  }
  return out;
}

function readJson(file) {
  return JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
}

function writeJson(file, value) {
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

function parseRepo(slug) {
  if (!slug || !slug.includes('/')) throw new Error('Repository must look like OWNER/REPO (--repo or GITHUB_REPOSITORY).');
  const [owner, repo, extra] = slug.trim().split('/');
  if (extra || !OWNER_RE.test(owner) || !REPO_RE.test(repo) || owner.includes('YOUR_')) {
    throw new Error(`Invalid GitHub repository slug: '${slug}'`);
  }
  return { owner, repo };
}

function parseNotes(args) {
  const items = [...args.notes];
  if (args['notes-file']) {
    const body = readFileSync(args['notes-file'], 'utf8');
    for (const line of body.split(/\r?\n/)) {
      const bullet = line.match(/^\s*(?:[-*]|\d+\.)\s+(.+?)\s*$/);
      if (bullet) items.push(bullet[1]);
    }
    if (items.length === 0) {
      const firstParagraph = body.split(/\r?\n\s*\r?\n/).map((s) => s.replace(/^#+\s*/gm, '').replace(/\s+/g, ' ').trim()).find(Boolean);
      if (firstParagraph) items.push(firstParagraph.slice(0, 220));
    }
  }
  return items.filter((s) => typeof s === 'string' && s.trim()).map((s) => s.trim().slice(0, 240)).slice(0, 10);
}

function inspectApk(apkPath) {
  if (!existsSync(apkPath)) throw new Error(`APK not found: ${apkPath}`);
  const stat = statSync(apkPath);
  if (stat.size < 100_000) throw new Error(`APK is unexpectedly small (${stat.size} bytes): ${apkPath}`);
  const fdBuffer = readFileSync(apkPath);
  if (fdBuffer[0] !== 0x50 || fdBuffer[1] !== 0x4b) throw new Error(`Not a ZIP/APK container: ${apkPath}`);
  // Central directory filenames are stored verbatim; both AndroidManifest.xml and classes dex entries must be present.
  const latin = fdBuffer.toString('latin1');
  if (!latin.includes('AndroidManifest.xml')) throw new Error('APK is missing AndroidManifest.xml.');
  if (!/classes\d*\.dex/.test(latin)) throw new Error('APK has no DEX bytecode entries.');
  return {
    sizeBytes: stat.size,
    sha256: createHash('sha256').update(fdBuffer).digest('hex'),
  };
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = parseArgs(process.argv.slice(2));
const outPath = path.resolve(root, args.out ?? 'public/releases.json');
const versionFile = path.resolve(root, 'stb.version.json');
const stbVersion = readJson(versionFile);

const current = existsSync(outPath)
  ? readJson(outPath)
  : {
      schemaVersion: 1,
      appId: stbVersion.appId,
      productName: 'Skulks Tool Box',
      github: { owner: 'YOUR_GITHUB_USERNAME', repo: 'skulks-tool-box', configured: false },
      latest: {
        version: stbVersion.versionName, versionCode: stbVersion.versionCode, publishedAt: null,
        minAndroid: 'Android 8.0 (API 26)', assetName: 'stb-release.apk', downloadUrl: null,
        sha256: null, sizeBytes: null, notes: [],
      },
    };

if (args.flags.has('check')) {
  const problems = [];
  if (!current.github?.configured) problems.push('github.configured is false');
  if (!current.latest?.publishedAt) problems.push('latest.publishedAt is null');
  if (!/^[a-f0-9]{64}$/.test(current.latest?.sha256 ?? '')) problems.push('latest.sha256 is not a 64-char hex digest');
  if (!(current.latest?.sizeBytes > 0)) problems.push('latest.sizeBytes must be > 0');
  if (!String(current.latest?.downloadUrl ?? '').startsWith('https://github.com/')) problems.push('latest.downloadUrl is not an https://github.com URL');
  if (problems.length) {
    console.error(`[STB] Release manifest check failed: ${problems.join('; ')}`);
    process.exit(1);
  }
  console.log(`[STB] Release manifest OK: v${current.latest.version} (${current.latest.versionCode}) -> ${current.latest.downloadUrl}`);
  process.exit(0);
}

const repoSlug = args.repo ?? process.env.GITHUB_REPOSITORY;
const repo = parseRepo(repoSlug);
const assetName = args['asset-name'] ?? current.latest.assetName ?? 'stb-release.apk';
if (!ASSET_RE.test(assetName)) throw new Error(`Unsafe APK asset name: '${assetName}'`);

const next = structuredClone(current);
next.schemaVersion = 1;
next.appId = stbVersion.appId;
next.productName = 'Skulks Tool Box';
next.github = { owner: repo.owner, repo: repo.repo, configured: true };

if (args.flags.has('configure-only')) {
  next.latest = {
    ...next.latest,
    version: String(next.latest.version ?? stbVersion.versionName),
    versionCode: Number(next.latest.versionCode ?? stbVersion.versionCode),
    assetName,
    minAndroid: args['min-android'] ?? next.latest.minAndroid ?? 'Android 8.0 (API 26)',
  };
} else {
  if (!args.apk) throw new Error('--apk <path> is required unless --configure-only is passed.');
  if (!args.tag || !/^v\d+\.\d+\.\d+([-+][0-9A-Za-z.-]+)?$/.test(args.tag)) {
    throw new Error('--tag must look like v0.1.0 (optionally with pre-release suffix).');
  }
  const versionName = args.version ?? args.tag.slice(1);
  const versionCode = Number(args['version-code'] ?? stbVersion.versionCode);
  if (!Number.isInteger(versionCode) || versionCode < 1) throw new Error(`Invalid versionCode: ${args['version-code']}`);
  if (args.tag.slice(1).split('+')[0] !== versionName.split('+')[0]) {
    throw new Error(`Tag ${args.tag} does not match version ${versionName}.`);
  }
  const publishedAt = args['published-at'] ?? new Date().toISOString();
  if (Number.isNaN(Date.parse(publishedAt))) throw new Error(`Invalid --published-at timestamp: ${publishedAt}`);
  const { sizeBytes, sha256 } = inspectApk(path.resolve(root, args.apk));
  const notes = parseNotes(args);
  next.latest = {
    version: versionName,
    versionCode,
    publishedAt: new Date(publishedAt).toISOString(),
    minAndroid: args['min-android'] ?? next.latest.minAndroid ?? 'Android 8.0 (API 26)',
    assetName,
    downloadUrl: `https://github.com/${repo.owner}/${repo.repo}/releases/download/${encodeURIComponent(args.tag)}/${encodeURIComponent(assetName)}`,
    sha256,
    sizeBytes,
    notes: notes.length ? notes : next.latest.notes ?? [],
  };
}

if (args.flags.has('dry-run')) {
  console.log(JSON.stringify(next, null, 2));
} else {
  writeJson(outPath, next);
  console.log(`[STB] Wrote ${path.relative(root, outPath)} (${repo.owner}/${repo.repo})`);
  if (!args.flags.has('configure-only')) {
    console.log(`[STB] v${next.latest.version} (code ${next.latest.versionCode}) · ${next.latest.sizeBytes} bytes · sha256 ${next.latest.sha256}`);
  } else {
    console.log('[STB] Repository configured only; no release URL was invented.');
  }
}
