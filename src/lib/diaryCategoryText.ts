import { diaryCategoryLabel, normalizeDiaryCategory } from './diaryCategories';
import { getLanguage } from './i18n';

/** A stored diary category, mapped onto the fixed list, in the UI language. */
export function diaryCategoryText(raw: unknown): string {
  return diaryCategoryLabel(normalizeDiaryCategory(raw), getLanguage() === 'en' ? 'en' : 'vi');
}
