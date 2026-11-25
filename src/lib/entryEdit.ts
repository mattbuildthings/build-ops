import type { ExtractedData } from './types';

/**
 * Pure helpers for editing a saved diary entry. No Supabase import, so they
 * are unit-tested (entryEdit.test.ts) and safe to import anywhere.
 */

/** What the edit form holds: the editable parts of an entry. */
export interface EntryEditDraft {
  transcription: string;
  workDate: string; // YYYY-MM-DD, '' when unknown
  extracted: ExtractedData;
}

/**
 * Older and failed-extraction entries can have extracted_data null or missing
 * the two required arrays; the editor needs a complete object to work on.
 */
export function editableExtraction(data: ExtractedData | null | undefined, fallbackCategory: string): ExtractedData {
  return {
    ...(data ?? {}),
    category: data?.category || fallbackCategory,
    materials: data?.materials ?? [],
    labor: data?.labor ?? []
  };
}

/**
 * Rows the editor added and left blank are noise in a filed record. Numbers
 * are ignored: "add worker" pre-fills count 1, so a row with no text is blank
 * whatever its numbers say.
 */
function isBlankRow(row: Record<string, unknown>): boolean {
  return Object.values(row).every((v) => typeof v === 'number' || v === undefined || v === null || String(v).trim() === '');
}

const ARRAY_KEYS = ['materials', 'labor', 'delays', 'deliveries', 'equipment', 'visitors', 'quantities'] as const;

/** Drops blank rows the person added but never filled in. */
export function cleanExtraction(data: ExtractedData): ExtractedData {
  const out: ExtractedData = { ...data };
  for (const key of ARRAY_KEYS) {
    const rows = out[key] as Array<Record<string, unknown>> | undefined;
    if (rows) (out as any)[key] = rows.filter((r) => !isBlankRow(r));
  }
  return out;
}

/** Vietnamese label per section, as written into entry_revisions.note. */
const SECTION_LABELS: Array<[keyof ExtractedData | 'transcription' | 'workDate', string]> = [
  ['transcription', 'nội dung ghi chép'],
  ['workDate', 'ngày thi công'],
  ['category', 'hạng mục'],
  ['materials', 'vật tư'],
  ['labor', 'nhân công'],
  ['delays', 'chậm trễ / sự cố'],
  ['deliveries', 'vật tư nhận về'],
  ['equipment', 'thiết bị'],
  ['visitors', 'khách'],
  ['safety', 'an toàn'],
  ['quantities', 'khối lượng'],
  ['meeting_notes', 'biên bản họp'],
  ['is_flagged', 'cờ cần chú ý']
];

/** Treats undefined, null, '' and [] as the same "nothing", so opening and
 *  saving an untouched entry reports no change. */
function norm(v: unknown): string {
  if (v === undefined || v === null || v === '') return '';
  if (Array.isArray(v) && v.length === 0) return '';
  if (typeof v === 'object' && v && Object.values(v).every((x) => x === undefined || x === null || x === '')) return '';
  if (v === false) return '';
  return JSON.stringify(v);
}

/** Which parts of the entry an edit changed, in display order. */
export function changedSections(before: EntryEditDraft, after: EntryEditDraft): string[] {
  const b = { transcription: before.transcription.trim(), workDate: before.workDate, ...cleanExtraction(before.extracted) };
  const a = { transcription: after.transcription.trim(), workDate: after.workDate, ...cleanExtraction(after.extracted) };
  return SECTION_LABELS.filter(([key]) => norm((b as any)[key]) !== norm((a as any)[key])).map(([, label]) => label);
}

/** The entry_revisions note for an edit, e.g. "Sửa: vật tư, nhân công". */
export function revisionNote(sections: string[], afterFiling: boolean): string {
  const prefix = afterFiling ? 'Quản trị sửa nhật ký đã lưu kho' : 'Sửa nhật ký nháp';
  return sections.length ? `${prefix}: ${sections.join(', ')}` : prefix;
}
