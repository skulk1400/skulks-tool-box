import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = process.cwd();
const read = (rel: string) => readFileSync(resolve(root, rel), 'utf8');

describe('update ZIP & version guardrails', () => {
  it('apply-update -WhatIf stages & verifies with -WhatIf:$false, then exits before backups or writes', () => {
    const ps = read('scripts/apply-update.ps1');
    expect(ps).toContain('New-Item -ItemType Directory -Path $workDir -Force -WhatIf:$false');
    expect(ps).toContain('New-Item -ItemType Directory -Path $stageDir -Force -WhatIf:$false');
    const whatIfBlock = ps.indexOf('if ($WhatIfPreference) {\n    $previewId');
    const backupCopy = ps.indexOf('[System.IO.File]::Copy($dest, $saved, $true)');
    const versionWrite = ps.indexOf('Write-Utf8NoBom $versionPath');
    const verifyRun = ps.indexOf('& npm.cmd run verify');
    expect(whatIfBlock).toBeGreaterThan(0);
    expect(backupCopy).toBeGreaterThan(whatIfBlock);
    expect(versionWrite).toBeGreaterThan(whatIfBlock);
    expect(verifyRun).toBeGreaterThan(whatIfBlock);
    expect(ps.slice(whatIfBlock, backupCopy)).toContain('return');
    expect(ps).toContain('Remove-Item -LiteralPath $workDir -Recurse -Force -ErrorAction SilentlyContinue -WhatIf:$false');
    const initId = ps.indexOf("$manifestUpdateId = ''");
    const manifestBranch = ps.indexOf('if ($null -ne $manifest) {');
    expect(initId).toBeGreaterThan(0);
    expect(manifestBranch).toBeGreaterThan(initId);
  });

  it('merges lastUpdateId/updateSequence onto post-apply stb.version.json, never the pre-apply snapshot', () => {
    const ps = read('scripts/apply-update.ps1');
    const applyLoop = ps.indexOf("Write-FileAtomic $dest $op.StagedFile");
    const bookkeep = ps.indexOf('if ($manifestUpdateId) {\n      # Re-read stb.version.json AFTER file writes');
    const versionWrite = ps.indexOf('Write-Utf8NoBom $versionPath');
    expect(applyLoop).toBeGreaterThan(0);
    expect(bookkeep).toBeGreaterThan(applyLoop);
    expect(versionWrite).toBeGreaterThan(bookkeep);
    const block = ps.slice(bookkeep, versionWrite + 80);
    expect(block).toContain("$versionPath = Join-Path $Root 'stb.version.json'");
    expect(block).toContain('Get-Content -LiteralPath $versionPath -Raw -Encoding UTF8 | ConvertFrom-Json');
    expect(block).toContain("$postVersion | Add-Member -NotePropertyName lastUpdateId -NotePropertyValue $manifestUpdateId -Force");
    expect(block).not.toContain('($versionInfo | ConvertTo-Json');
  });

  it('both packer and applier refuse CI-owned public/releases.json and secret/generated paths', () => {
    const apply = read('scripts/apply-update.ps1');
    const pack = read('scripts/new-update.ps1');
    expect(apply).toContain("'stb-update.json', 'public/releases.json'");
    expect(pack).toContain("$lower -eq 'stb-update.json' -or $lower -eq 'public/releases.json'");
    expect(apply).toContain('android/app/src/main/assets/public/');
    expect(pack).toContain('app/src/main/assets/public');
    expect(pack).toContain('p12|pfx');
  });

  it('.gitattributes keeps gradlew & shell scripts LF and treats signing/APK/image files as binary', () => {
    const attrs = read('.gitattributes');
    expect(attrs).toMatch(/^\/android\/gradlew text eol=lf$/m);
    expect(attrs).toMatch(/^\*\.sh text eol=lf$/m);
    expect(attrs).toMatch(/jar,keystore,jks,p12,pfx,apk,aab,zip\} binary/m);
  });

  it('keeps package.json, lockfile and stb.version.json aligned and never behind the published feed', () => {
    const pkg = JSON.parse(read('package.json')) as { version: string };
    const lock = JSON.parse(read('package-lock.json')) as { version: string; packages: Record<string, { version?: string }> };
    const version = JSON.parse(read('stb.version.json')) as { versionName: string; versionCode: number; appId: string; lastUpdateId?: string };
    const feed = JSON.parse(read('public/releases.json')) as { latest?: { versionCode?: number; publishedAt?: string | null } };
    const hint = 'package.json / lockfile / stb.version.json drifted (check whether an applier overwrote stb.version.json with a pre-apply snapshot)';
    expect(pkg.version, `package.json vs stb.version.json (${version.lastUpdateId ?? 'no update id'}): ${hint}`).toBe(version.versionName);
    expect(lock.version, `package-lock.json root vs stb.version.json: ${hint}`).toBe(version.versionName);
    expect(lock.packages['']?.version, `package-lock.json packages[""] vs stb.version.json: ${hint}`).toBe(version.versionName);
    expect(version.appId).toBe('ke.skulks.toolbox');
    expect(Number.isInteger(version.versionCode) && version.versionCode >= 1).toBe(true);
    if (feed.latest?.publishedAt && typeof feed.latest.versionCode === 'number') {
      expect(version.versionCode, 'stb.version.json versionCode must not be behind the published feed').toBeGreaterThanOrEqual(feed.latest.versionCode);
    }
  });

  it('verify enforces zero-warning ESLint and locks transitive tar to >=8.0.2 (high-severity advisory fix)', () => {
    const pkg = JSON.parse(read('package.json')) as { scripts: Record<string, string>; overrides?: Record<string, string>; engines: { node: string } };
    const lock = JSON.parse(read('package-lock.json')) as { packages: Record<string, { version?: string }> };
    expect(pkg.scripts.verify).toContain('npm run lint -- --max-warnings=0');
    expect(pkg.engines.node).toBe('>=24.0.0'); // tar@8 requires Node >=22
    expect(pkg.overrides?.tar).toBe('^8.1.7');
    const tarVersion = lock.packages['node_modules/tar']?.version ?? '0.0.0';
    const [major, minor, patch] = tarVersion.split('.').map((n) => Number.parseInt(n, 10));
    expect([major, minor, patch], `installed lockfile tar@${tarVersion} must be >= 8.0.2`).toSatisfy(
      ([ma, mi, pa]: number[]) => ma > 8 || (ma === 8 && (mi > 0 || pa >= 2)),
    );
  });
});
