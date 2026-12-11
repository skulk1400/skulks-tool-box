/** Bounded offline regex tester for Code Generator (no eval, capped matches/input, ReDoS heuristic warning). */

export interface RegexMatchView { index: number; end: number; match: string; groups: string[] }
export interface RegexLabResult { matches: RegexMatchView[]; truncated: boolean; elapsedMs: number; warning: string | null }

/** Heuristic only: flags classic nested-quantifier patterns like (a+)+ or (\w*)* that can backtrack catastrophically. */
export function backtrackingRisk(pattern: string): string | null {
  if (/\([^)]*[+*][^)]*\)[+*{]/.test(pattern) || /\([^)]*\|[^)]*\)[+*{]/.test(pattern)) {
    return 'Nested quantifiers detected (e.g. (a+)+): this pattern can backtrack exponentially on non-matching input. Test on short strings first.';
  }
  return null;
}

export function runRegexLab(pattern: string, flags: string, input: string, maxMatches = 200): RegexLabResult {
  if (!pattern) throw new Error('Enter a regular expression pattern.');
  if (pattern.length > 500) throw new Error('Pattern is limited to 500 characters.');
  if (input.length > 100_000) throw new Error('Test text is capped at 100,000 characters in the offline lab.');
  if (!/^[dgimsuvy]*$/.test(flags) || new Set(flags).size !== flags.length || (flags.includes('u') && flags.includes('v'))) {
    throw new Error('Flags must be unique letters from d g i m s u v y (u and v are mutually exclusive).');
  }
  const warning = backtrackingRisk(pattern);
  const effectiveFlags = flags.includes('g') ? flags : `${flags}g`;
  const re = new RegExp(pattern, effectiveFlags);
  const started = performance.now();
  const matches: RegexMatchView[] = [];
  let truncated = false;
  let result: RegExpExecArray | null;
  while ((result = re.exec(input)) !== null) {
    if (matches.length >= maxMatches) { truncated = true; break; }
    matches.push({
      index: result.index,
      end: result.index + result[0].length,
      match: result[0],
      groups: result.slice(1).map((g) => g ?? ''),
    });
    if (performance.now() - started > 400) {
      truncated = true;
      break; // cooperative time budget for pathological patterns on short inputs
    }
    if (result[0].length === 0) re.lastIndex++; // zero-length match safety
  }
  return { matches, truncated, elapsedMs: Math.round((performance.now() - started) * 100) / 100, warning };
}
