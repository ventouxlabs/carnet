import { describe, it, expect } from 'vitest';
import { resolveEditedBody } from './wysiwygBaseline';
import { planWysiwygSave } from './wysiwygSave';

describe('resolveEditedBody', () => {
  it('returns the seed byte-for-byte when edited equals the baseline', () => {
    const seed = '* a\n* b';
    expect(resolveEditedBody({ seed, baseline: '- a\n- b\n', edited: '- a\n- b\n' })).toBe(seed);
  });

  it('returns the edited text when it differs from the baseline', () => {
    expect(resolveEditedBody({ seed: '* a', baseline: '- a\n', edited: '- a\n- b\n' })).toBe('- a\n- b\n');
  });

  it('returns the edited text when there is no baseline', () => {
    expect(resolveEditedBody({ seed: '* a', baseline: null, edited: '- a\n' })).toBe('- a\n');
  });

  it('an unedited open+save plans no write', () => {
    const seed = '* a\n* b';
    const body = resolveEditedBody({ seed, baseline: '- a\n- b\n', edited: '- a\n- b\n' });
    const plan = planWysiwygSave({
      header: '---\ntags: [x]\n---\n',
      editedBody: body,
      editTags: ['x'],
      originalTags: ['x'],
      currentBody: '---\ntags: [x]\n---\n' + seed,
    });
    expect(plan.shouldWrite).toBe(false);
  });

  it('a missing baseline behaves as before (normalized body is written)', () => {
    const plan = planWysiwygSave({
      header: '',
      editedBody: '- a\n',
      editTags: [],
      originalTags: [],
      currentBody: '* a',
    });
    expect(plan.shouldWrite).toBe(true);
  });
});
