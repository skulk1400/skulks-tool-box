import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

interface IfExpression {
  line: number;
  expression: string;
}

/**
 * Minimal YAML-key scanner for `if:` blocks (inline `${{ ... }}`, bare expressions,
 * or `>` / `|` block scalars) without adding a YAML runtime dependency.
 */
function extractIfExpressions(source: string): IfExpression[] {
  const lines = source.replace(/\r\n/g, '\n').split('\n');
  const found: IfExpression[] = [];
  for (let i = 0; i < lines.length; i++) {
    const match = /^(\s*)if:\s*(.*)$/.exec(lines[i] ?? '');
    if (!match) continue;
    const startLine = i + 1;
    const indent = match[1].length;
    const rest = match[2].trim();
    const parts: string[] = [];
    if (rest === '' || /^[>|][+-]?$/.test(rest)) {
      while (i + 1 < lines.length) {
        const next = lines[i + 1] ?? '';
        if (next.trim() !== '' && next.search(/\S/) <= indent) break;
        if (next.trim() !== '') parts.push(next.trim());
        i++;
      }
    } else {
      parts.push(rest);
    }
    found.push({ line: startLine, expression: parts.join(' ') });
  }
  return found;
}

describe('GitHub Actions workflow guardrails', () => {
  it('never references the forbidden `secrets` context inside any job/step `if:` expression', () => {
    const dir = resolve(process.cwd(), '.github/workflows');
    const files = readdirSync(dir).filter((name) => /\.ya?ml$/i.test(name)).sort();
    expect(files.length).toBeGreaterThanOrEqual(2);

    const violations: string[] = [];
    let checked = 0;
    for (const name of files) {
      const source = readFileSync(join(dir, name), 'utf8');
      for (const item of extractIfExpressions(source)) {
        checked++;
        if (/\bsecrets\s*\./i.test(item.expression)) {
          violations.push(
            `.github/workflows/${name}:${item.line} -> ${item.expression} (evaluate secrets under env: or step outputs instead)`,
          );
        }
      }
    }
    expect(checked).toBeGreaterThanOrEqual(3);
    expect(violations).toEqual([]);
  });

  it('scanner catches both inline ${{ secrets.* }} and folded multiline if: blocks', () => {
    const bad = [
      '      - name: inline',
      "        if: ${{ env.READY == 'true' && secrets.STB_KEYSTORE_BASE64 != '' }}",
      '      - name: folded',
      '        if: >-',
      "          steps.plan.outputs.publish == 'true' &&",
      "          secrets.STB_STORE_PASSWORD != ''",
      '        run: echo ok',
      '    if: bare == secrets.TOKEN',
    ].join('\n');
    const hits = extractIfExpressions(bad).filter((item) => /\bsecrets\s*\./i.test(item.expression));
    expect(hits.map((item) => item.line)).toEqual([2, 4, 8]);
  });

  it('android release gates keystore decode on plan output and keeps publish signature guards', () => {
    const yml = readFileSync(resolve(process.cwd(), '.github/workflows/android-release.yml'), 'utf8');
    expect(yml).toContain('echo "has_keystore=$HAS_KS"');
    expect(yml).toContain("if: ${{ steps.plan.outputs.has_keystore == 'true' }}");
    expect(yml).toContain('HAS_KS: ${{ secrets.STB_KEYSTORE_BASE64 != \'\' }}');
    expect(yml).toContain('Refusing to publish an unsigned or unverifiable APK.');
    expect(yml).toContain('CN=Android Debug');
  });

  it('android release uses the runner SDK instead of broken setup-android@v3 and pins build-tools 37', () => {
    const yml = readFileSync(resolve(process.cwd(), '.github/workflows/android-release.yml'), 'utf8');
    expect(yml).not.toMatch(/^\s*-?\s*uses:\s*android-actions\/setup-android@v3\b/m);
    expect(yml).not.toContain('android-actions/setup-android@v3');
    expect(yml).not.toContain('sdkmanager tools');
    expect(yml).toContain('uses: actions/setup-java@v5');
    expect(yml).toContain('"platform-tools" "platforms;android-37.0" "build-tools;37.0.0"');
    expect(yml).toContain('platforms/android-37.0');
    expect(yml).not.toMatch(/platforms;android-37(?![.\d])/);
    expect(yml).toContain('build-tools/37.0.0/apksigner');
  });

  it('android release restores gradlew +x before invoking it (Windows checkouts drop mode 100755)', () => {
    const yml = readFileSync(resolve(process.cwd(), '.github/workflows/android-release.yml'), 'utf8');
    const chmodAt = yml.indexOf('chmod +x ./gradlew');
    const invokeAt = yml.indexOf('./gradlew "$TASK"');
    expect(chmodAt).toBeGreaterThanOrEqual(0);
    expect(invokeAt).toBeGreaterThan(chmodAt);
  });

  it('uses Node-24-native action majors verified against upstream action.yml manifests', () => {
    const dir = resolve(process.cwd(), '.github/workflows');
    const files = readdirSync(dir).filter((name) => /\.ya?ml$/i.test(name));
    const legacyNode20 = /^\s*-?\s*uses:\s*(?:actions\/(?:checkout|setup-node|upload-artifact)@v[1-4]|gradle\/actions\/setup-gradle@v[1-4])\b/m;
    for (const name of files) {
      const yml = readFileSync(join(dir, name), 'utf8');
      expect(yml, `${name} still pins a Node-20-era action major`).not.toMatch(legacyNode20);
    }
    const android = readFileSync(join(dir, 'android-release.yml'), 'utf8');
    expect(android).toContain('uses: actions/checkout@v6');
    expect(android).toContain('uses: actions/setup-node@v6');
    expect(android).toContain('uses: actions/setup-java@v5');
    expect(android).toContain('uses: gradle/actions/setup-gradle@v5');
    expect(android).toContain('uses: actions/upload-artifact@v6');
  });
});
