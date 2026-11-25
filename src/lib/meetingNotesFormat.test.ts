import { describe, expect, it } from 'vitest';
import {
  formatClock,
  formatMeetingMinutesForCopy,
  stitchMeetingSegments
} from './meetingNotesFormat';

describe('meetingNotesFormat', () => {
  it('formats durations below and above 1 hour cleanly', () => {
    expect(formatClock(0)).toBe('00:00');
    expect(formatClock(305)).toBe('05:05');
    expect(formatClock(3600)).toBe('01:00:00');
    expect(formatClock(5400)).toBe('01:30:00');
  });

  it('stitches non-empty segments with timestamps and skips blank segments', () => {
    const out = stitchMeetingSegments([
      { startSec: 0, text: 'Opening discussion on slab pour.' },
      { startSec: 300, text: '   ' },
      { startSec: 3660, text: 'Final schedule sign-off.' }
    ]);
    expect(out).toBe('[00:00]\nOpening discussion on slab pour.\n\n[01:01:00]\nFinal schedule sign-off.');
  });

  it('formats meeting minutes cleanly for chat sharing', () => {
    const text = formatMeetingMinutesForCopy(
      {
        title: 'Weekly Owner Sync',
        duration_minutes: 75,
        attendees: ['Matt', 'Nam'],
        key_points: ['MEP coordination complete'],
        decisions: ['Approve steel order'],
        action_items: [{ task: 'Issue PO', owner: 'Nam', due: 'Thu' }],
        open_questions: ['Tile lead time?']
      },
      { projectName: 'Site A', workDate: '2026-11-24', summary: 'Aligned on Week 6 schedule.' }
    );
    expect(text).toContain('Weekly Owner Sync');
    expect(text).toContain('Site A · 2026-11-24');
    expect(text).toContain('- [ ] Issue PO (Nam · Thu)');
    expect(text).toContain('- Tile lead time?');
  });
});
