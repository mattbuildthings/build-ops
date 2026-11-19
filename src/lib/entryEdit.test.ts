import { describe, expect, it } from 'vitest';
import { changedSections, cleanExtraction, editableExtraction, revisionNote, type EntryEditDraft } from './entryEdit';

const base = (): EntryEditDraft => ({
  transcription: 'Đổ bê tông sàn tầng 3',
  workDate: '2026-09-04',
  extracted: { category: 'Bê tông', materials: [{ item: 'Bê tông', quantity: '45', unit: 'm3' }], labor: [] }
});

describe('editableExtraction', () => {
  it('fills the required arrays and category on a null or partial extraction', () => {
    expect(editableExtraction(null, 'Khác')).toEqual({ category: 'Khác', materials: [], labor: [] });
    expect(editableExtraction({ category: '', materials: undefined as any, labor: [] }, 'Khác').category).toBe('Khác');
  });
  it('keeps the optional sections it was given', () => {
    const e = editableExtraction({ category: 'An toàn', materials: [], labor: [], is_flagged: true }, 'Khác');
    expect(e.is_flagged).toBe(true);
  });
});

describe('cleanExtraction', () => {
  it('drops rows added and left blank, keeps filled ones', () => {
    const out = cleanExtraction({
      category: 'Vật tư',
      materials: [{ item: 'Xi măng', quantity: '30' }, { item: '', quantity: '', unit: '' }],
      labor: [{ role: '  ', count: 1, hours: '' }]
    });
    expect(out.materials).toHaveLength(1);
    expect(out.labor).toHaveLength(0);
  });
});

describe('changedSections', () => {
  it('reports nothing for an untouched entry, including one with absent optional fields', () => {
    const b = base();
    const a: EntryEditDraft = { ...b, extracted: { ...b.extracted, delays: [], safety: {}, is_flagged: false } };
    expect(changedSections(b, a)).toEqual([]);
  });
  it('names each changed section in display order', () => {
    const b = base();
    const a: EntryEditDraft = {
      transcription: 'Đổ bê tông sàn tầng 3, 46 khối',
      workDate: '2026-09-04',
      extracted: { ...b.extracted, materials: [{ item: 'Bê tông', quantity: '46', unit: 'm3' }], is_flagged: true }
    };
    expect(changedSections(b, a)).toEqual(['nội dung ghi chép', 'vật tư', 'cờ cần chú ý']);
  });
  it('ignores a blank row added then left empty, and surrounding whitespace', () => {
    const b = base();
    const a: EntryEditDraft = {
      ...b,
      transcription: b.transcription + '  ',
      extracted: { ...b.extracted, labor: [{ role: '', hours: '' }] }
    };
    expect(changedSections(b, a)).toEqual([]);
  });
});

describe('revisionNote', () => {
  it('says whether a filed record was amended', () => {
    expect(revisionNote(['vật tư'], true)).toBe('Quản trị sửa nhật ký đã lưu kho: vật tư');
    expect(revisionNote([], false)).toBe('Sửa nhật ký nháp');
  });
});
