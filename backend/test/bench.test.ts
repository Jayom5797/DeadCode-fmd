import { termRecall, wordErrorRate, words } from '../src/bench/wer';

describe('voice benchmark metrics', () => {
  test('WER counts substitutions, deletions and insertions', () => {
    expect(wordErrorRate('300 hinges 100 mm', '300 hinges 100 mm')).toBe(0);
    expect(wordErrorRate('300 hinges 100 mm', '300 hinge 100 mm')).toBe(0.25);
    expect(wordErrorRate('300 hinges 100 mm', '300 hinges')).toBe(0.5);
    expect(wordErrorRate('hinges', 'the hinges please')).toBe(2);
    expect(() => wordErrorRate('', 'x')).toThrow();
  });
  test('normalises case, punctuation and Devanagari digits', () => {
    expect(words('मुझे १०० Hinges, चाहिए।')).toEqual(['मुझे', '100', 'hinges', 'चाहिए']);
    expect(wordErrorRate('SS 304 handle', 'ss 304, handle.')).toBe(0);
  });
  test('term recall finds whole domain terms only', () => {
    expect(termRecall(['100 mm', 'SS 304', '300'], 'need 300 hinges 100 mm in ss 304')).toBe(1);
    expect(termRecall(['100 mm', 'SS 304'], 'need 1000 mm hinges in ss 202')).toBe(0);
    expect(termRecall([], 'x')).toBe(1);
  });
});
