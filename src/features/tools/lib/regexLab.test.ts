import { describe, expect, it } from 'vitest';
import { backtrackingRisk, runRegexLab } from './regexLab';

describe('offline Regex Lab', () => {
  it('collects bounded matches with capture groups and handles zero-length matches safely', () => {
    const res = runRegexLab('([a-z]+)@([a-z]+\\.co)\\b', 'gi', 'Mail A@STB.co or b@example.com');
    expect(res.matches).toHaveLength(1);
    expect(res.matches[0]?.groups).toEqual(['A', 'STB.co']);
    const zero = runRegexLab('.*?', 'g', 'ab');
    expect(zero.matches.length).toBeLessThanOrEqual(6);
    const many = runRegexLab('a', 'g', 'a'.repeat(500), 50);
    expect(many.matches).toHaveLength(50);
    expect(many.truncated).toBe(true);
  });

  it('warns on nested quantifiers and validates flags/input bounds', () => {
    expect(backtrackingRisk('(a+)+$')).toMatch(/Nested quantifiers/);
    expect(backtrackingRisk('^\\d{4}-\\d{2}$')).toBeNull();
    expect(() => runRegexLab('a', 'gg', 'a')).toThrow(/Flags/);
    expect(() => runRegexLab('(', 'g', 'x')).toThrow();
    expect(() => runRegexLab('a', 'g', 'x'.repeat(100_001))).toThrow(/100,000/);
  });
});
