import type { MeetingNotes } from './types';
import { t } from './i18n';

/** Formats elapsed seconds as MM:SS below 1 hour and HH:MM:SS at 1 hour+. */
export function formatClock(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  const mm = String(mins).padStart(2, '0');
  const ss = String(secs).padStart(2, '0');
  if (hrs > 0) {
    return `${String(hrs).padStart(2, '0')}:${mm}:${ss}`;
  }
  return `${mm}:${ss}`;
}

/** Joins transcribed 5-minute meeting segments with readable timestamps. */
export function stitchMeetingSegments(
  segments: Array<{ startSec: number; text: string }>
): string {
  return segments
    .map((s) => {
      const clean = s.text.trim();
      if (!clean) return '';
      return `[${formatClock(s.startSec)}]\n${clean}`;
    })
    .filter(Boolean)
    .join('\n\n');
}

/** Formats structured meeting minutes as clean plain text for Zalo / WhatsApp / Email. */
export function formatMeetingMinutesForCopy(
  notes: MeetingNotes,
  opts?: { summary?: string; projectName?: string; workDate?: string }
): string {
  const lines: string[] = [];
  const title = notes.title?.trim() || t('Biên bản cuộc họp');
  lines.push(title);

  const meta: string[] = [];
  if (opts?.projectName) meta.push(opts.projectName);
  if (opts?.workDate) meta.push(opts.workDate);
  if (notes.duration_minutes) meta.push(`~${notes.duration_minutes} ${t('phút')}`);
  if (meta.length > 0) lines.push(meta.join(' · '));

  if (opts?.summary?.trim()) {
    lines.push('', opts.summary.trim());
  }

  if (notes.attendees && notes.attendees.length > 0) {
    lines.push('', `${t('Thành phần tham dự')}: ${notes.attendees.join(', ')}`);
  }

  if (notes.key_points && notes.key_points.length > 0) {
    lines.push('', `${t('Nội dung chính')}:`);
    notes.key_points.forEach((p) => lines.push(`- ${p}`));
  }

  if (notes.decisions && notes.decisions.length > 0) {
    lines.push('', `${t('Quyết định đã chốt')}:`);
    notes.decisions.forEach((d) => lines.push(`- ${d}`));
  }

  if (notes.action_items && notes.action_items.length > 0) {
    lines.push('', `${t('Đầu việc cần làm')}:`);
    notes.action_items.forEach((a) => {
      const suffix = [a.owner, a.due].filter(Boolean).join(' · ');
      lines.push(`- [ ] ${a.task}${suffix ? ` (${suffix})` : ''}`);
    });
  }

  if (notes.open_questions && notes.open_questions.length > 0) {
    lines.push('', `${t('Vấn đề cần làm rõ / rủi ro')}:`);
    notes.open_questions.forEach((q) => lines.push(`- ${q}`));
  }

  return lines.join('\n');
}
