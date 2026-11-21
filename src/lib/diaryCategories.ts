/**
 * The ONE list of diary (Nhật Ký) categories.
 *
 * Used by the AI prompt (api/extract.ts), the server-side check of what the AI
 * returned, the edit form's dropdown and the Nhật Ký filter chips. Before this
 * there were three different lists -- the prompt's, the editor's, and whatever
 * older entries said -- and since the filter built its chips from the values
 * it found, every new wording the AI came up with became a new chip.
 *
 * The stored value is always the Vietnamese name below, whatever the UI
 * language (the editor used to store t('Khác'), i.e. "Other" in English mode).
 * Display goes through diaryCategoryLabel().
 *
 * Old values are mapped when READ (normalizeDiaryCategory), not rewritten in
 * the database: most old entries are filed, and a filed entry is locked.
 *
 * Pure -- imported by api/extract.ts, so no client-only imports here.
 * Not the same thing as the nine-code EXPENSE taxonomy (expenseTypes.ts),
 * which budgets money; these describe what a site log is about.
 */

export const DIARY_CATEGORIES = [
  'Xây thô',
  'Xây hoàn thiện',
  'Điện nước (MEP)',
  'Vật tư',
  'Thiết bị / Máy móc',
  'An toàn lao động (HSE)',
  'Tiến độ / Thời tiết',
  'Khác'
] as const;

export type DiaryCategory = (typeof DIARY_CATEGORIES)[number];

export const DIARY_CATEGORY_FALLBACK: DiaryCategory = 'Khác';

/** What each one covers -- fed to the AI so it picks consistently. */
export const DIARY_CATEGORY_HINTS: Record<DiaryCategory, string> = {
  'Xây thô': 'ép cọc, móng, cốp pha, cốt thép, đổ bê tông, xây tường',
  'Xây hoàn thiện': 'trát / tô, bả, sơn, ốp lát, trần, cửa',
  'Điện nước (MEP)': 'điện, nước, ống, cơ điện, điều hòa, PCCC',
  'Vật tư': 'giao nhận, kiểm đếm, thiếu hụt vật tư',
  'Thiết bị / Máy móc': 'máy móc, xe, thiết bị hỏng hoặc chờ',
  'An toàn lao động (HSE)': 'an toàn, tai nạn, kiểm tra an toàn, vệ sinh',
  'Tiến độ / Thời tiết': 'mưa, nắng, chậm tiến độ, ngừng việc',
  'Khác': 'không thuộc mục nào ở trên'
};

const EN: Record<DiaryCategory, string> = {
  'Xây thô': 'Structure',
  'Xây hoàn thiện': 'Finishing',
  'Điện nước (MEP)': 'MEP (electrical & plumbing)',
  'Vật tư': 'Materials',
  'Thiết bị / Máy móc': 'Equipment',
  'An toàn lao động (HSE)': 'Safety (HSE)',
  'Tiến độ / Thời tiết': 'Schedule / weather',
  'Khác': 'Other'
};

export function diaryCategoryLabel(c: DiaryCategory, lang: 'vi' | 'en'): string {
  return lang === 'en' ? EN[c] : c;
}

const fold = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

/** Older wordings (and the English the editor used to store) -> the list. */
const LEGACY: Array<[string, DiaryCategory]> = [
  ['xay tho', 'Xây thô'],
  ['ep coc', 'Xây thô'],
  ['be tong', 'Xây thô'],
  ['tho ne', 'Xây thô'],
  ['phan tho', 'Xây thô'],
  ['xay to', 'Xây hoàn thiện'],
  ['hoan thien', 'Xây hoàn thiện'],
  ['dien nuoc', 'Điện nước (MEP)'],
  ['co dien (mep)', 'Điện nước (MEP)'],
  ['co dien', 'Điện nước (MEP)'],
  ['mep', 'Điện nước (MEP)'],
  ['an toan', 'An toàn lao động (HSE)'],
  ['vat tu', 'Vật tư'],
  ['thiet bi', 'Thiết bị / Máy móc'],
  ['may moc', 'Thiết bị / Máy móc'],
  ['tien do', 'Tiến độ / Thời tiết'],
  ['thoi tiet', 'Tiến độ / Thời tiết'],
  // English values stored by the old editor when the UI was in English.
  ['piling', 'Xây thô'],
  ['concrete', 'Xây thô'],
  ['mason', 'Xây thô'],
  ['blockwork & render', 'Xây hoàn thiện'],
  ['electrical & plumbing', 'Điện nước (MEP)'],
  ['materials', 'Vật tư'],
  ['safety', 'An toàn lao động (HSE)'],
  ['other', 'Khác']
];

const EXACT = new Map<string, DiaryCategory>(DIARY_CATEGORIES.map((c) => [fold(c), c]));
for (const c of DIARY_CATEGORIES) EXACT.set(fold(EN[c]), c);
for (const [k, v] of LEGACY) if (!EXACT.has(k)) EXACT.set(k, v);

/** Any stored or AI-returned value -> one of DIARY_CATEGORIES. Never throws. */
export function normalizeDiaryCategory(raw: unknown): DiaryCategory {
  if (typeof raw !== 'string') return DIARY_CATEGORY_FALLBACK;
  const f = fold(raw);
  if (!f) return DIARY_CATEGORY_FALLBACK;
  const exact = EXACT.get(f);
  if (exact) return exact;
  // The AI sometimes echoes "A / B" or adds words; take the first known part.
  for (const [k, v] of LEGACY) if (f.includes(k)) return v;
  return DIARY_CATEGORY_FALLBACK;
}

/** The prompt line: one category, from the list, with what each covers. */
export function diaryCategoryPromptLines(): string {
  return DIARY_CATEGORIES.map((c) => `- "${c}": ${DIARY_CATEGORY_HINTS[c]}`).join('\n');
}
