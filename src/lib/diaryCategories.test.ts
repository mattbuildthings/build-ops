import { describe, expect, it } from 'vitest';
import { DIARY_CATEGORIES, diaryCategoryLabel, normalizeDiaryCategory } from './diaryCategories';

describe('normalizeDiaryCategory', () => {
  it('keeps every value on the list as is', () => {
    for (const c of DIARY_CATEGORIES) expect(normalizeDiaryCategory(c)).toBe(c);
  });

  it('maps the wordings already in the database', () => {
    expect(normalizeDiaryCategory('Cơ điện (MEP)')).toBe('Điện nước (MEP)');
    expect(normalizeDiaryCategory('Điện nước')).toBe('Điện nước (MEP)');
    expect(normalizeDiaryCategory('Xây thô')).toBe('Xây thô');
    expect(normalizeDiaryCategory('An toàn lao động (HSE)')).toBe('An toàn lao động (HSE)');
  });

  it('maps the old prompt / editor list', () => {
    expect(normalizeDiaryCategory('Ép cọc')).toBe('Xây thô');
    expect(normalizeDiaryCategory('Bê tông')).toBe('Xây thô');
    expect(normalizeDiaryCategory('Thợ nề')).toBe('Xây thô');
    expect(normalizeDiaryCategory('Xây tô')).toBe('Xây hoàn thiện');
    expect(normalizeDiaryCategory('An toàn')).toBe('An toàn lao động (HSE)');
  });

  it('maps English values the old editor stored, and the English labels', () => {
    expect(normalizeDiaryCategory('Concrete')).toBe('Xây thô');
    expect(normalizeDiaryCategory('Electrical & plumbing')).toBe('Điện nước (MEP)');
    expect(normalizeDiaryCategory('Other')).toBe('Khác');
    expect(normalizeDiaryCategory('Safety (HSE)')).toBe('An toàn lao động (HSE)');
  });

  it('ignores case and accents, and tolerates extra words', () => {
    expect(normalizeDiaryCategory('  vat tu ')).toBe('Vật tư');
    expect(normalizeDiaryCategory('Thời tiết xấu')).toBe('Tiến độ / Thời tiết');
  });

  it('falls back to Khác for anything unknown or missing', () => {
    expect(normalizeDiaryCategory('Kế toán')).toBe('Khác');
    expect(normalizeDiaryCategory('')).toBe('Khác');
    expect(normalizeDiaryCategory(undefined)).toBe('Khác');
    expect(normalizeDiaryCategory(42)).toBe('Khác');
  });

  it('labels in English on request', () => {
    expect(diaryCategoryLabel('Xây thô', 'en')).toBe('Structure');
    expect(diaryCategoryLabel('Xây thô', 'vi')).toBe('Xây thô');
  });
});
