import React, { useState } from 'react';
import {
  Check,
  CheckCircle2,
  ClipboardList,
  Copy,
  HelpCircle,
  ListChecks,
  Plus,
  Trash2,
  Users
} from 'lucide-react';
import type { MeetingActionItem, MeetingNotes } from '../lib/types';
import { formatMeetingMinutesForCopy } from '../lib/meetingNotesFormat';
import { Button } from './ui/Button';
import { Badge } from './ui/Badge';
import { t } from '../lib/i18n';

interface MeetingNotesViewProps {
  notes: MeetingNotes;
  summary?: string;
  projectName?: string;
  workDate?: string;
  editable?: boolean;
  onChange?: (next: MeetingNotes) => void;
}

export const MeetingNotesView: React.FC<MeetingNotesViewProps> = ({
  notes,
  summary,
  projectName,
  workDate,
  editable = false,
  onChange
}) => {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(
        formatMeetingMinutesForCopy(notes, { summary, projectName, workDate })
      );
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* ignore clipboard errors */
    }
  };

  const updateList = (key: 'attendees' | 'key_points' | 'decisions' | 'open_questions', next: string[]) => {
    onChange?.({ ...notes, [key]: next });
  };

  const updateAction = (idx: number, patch: Partial<MeetingActionItem>) => {
    const next = [...(notes.action_items || [])];
    next[idx] = { ...next[idx], ...patch };
    onChange?.({ ...notes, action_items: next });
  };

  const removeAction = (idx: number) => {
    const next = (notes.action_items || []).filter((_, i) => i !== idx);
    onChange?.({ ...notes, action_items: next });
  };

  const addAction = () => {
    onChange?.({
      ...notes,
      action_items: [...(notes.action_items || []), { task: '', owner: '', due: '' }]
    });
  };

  const renderEditableLines = (
    key: 'key_points' | 'decisions' | 'open_questions',
    label: string,
    icon: React.ReactNode,
    placeholder: string
  ) => {
    const items = notes[key] || [];
    return (
      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-bold text-ink flex items-center gap-1.5">
            {icon}
            <span>{label}</span>
          </span>
          <button
            type="button"
            onClick={() => updateList(key, [...items, ''])}
            className="inline-flex items-center gap-1 text-xs font-semibold text-accent hover:underline cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>{t('Thêm')}</span>
          </button>
        </div>
        {items.length === 0 ? (
          <p className="text-xs text-ink-faint">{t('Chưa có mục nào.')}</p>
        ) : (
          <div className="space-y-1.5">
            {items.map((val, idx) => (
              <div key={idx} className="flex items-center gap-1.5">
                <input
                  value={val}
                  onChange={(e) => {
                    const next = [...items];
                    next[idx] = e.target.value;
                    updateList(key, next);
                  }}
                  placeholder={placeholder}
                  className="field flex-1 px-2.5 py-1.5 text-sm"
                />
                <button
                  type="button"
                  onClick={() => updateList(key, items.filter((_, i) => i !== idx))}
                  className="p-1.5 text-ink-soft hover:text-danger cursor-pointer shrink-0"
                  aria-label={t('Xóa')}
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1 space-y-1">
          {editable ? (
            <input
              value={notes.title || ''}
              onChange={(e) => onChange?.({ ...notes, title: e.target.value })}
              placeholder={t('Tiêu đề cuộc họp')}
              className="field w-full px-3 py-2 text-sm font-bold"
            />
          ) : (
            <div className="flex items-center gap-2 flex-wrap">
              <h4 className="text-sm font-bold text-ink">
                {notes.title || t('Biên bản cuộc họp')}
              </h4>
              {notes.duration_minutes ? (
                <Badge tone="info" className="!h-auto !px-2 !py-0.5 !normal-case !tracking-normal">
                  ~{notes.duration_minutes} {t('phút')}
                </Badge>
              ) : null}
            </div>
          )}
        </div>

        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={handleCopy}
          icon={copied ? <Check className="w-3.5 h-3.5 text-positive" /> : <Copy className="w-3.5 h-3.5" />}
        >
          {copied ? t('Đã chép') : t('Chép biên bản')}
        </Button>
      </div>

      {/* Attendees */}
      {editable ? (
        <div className="space-y-1">
          <label className="text-xs font-bold text-ink flex items-center gap-1.5">
            <Users className="w-3.5 h-3.5 text-accent" />
            <span>{t('Thành phần tham dự')}</span>
          </label>
          <input
            value={(notes.attendees || []).join(', ')}
            onChange={(e) =>
              updateList(
                'attendees',
                e.target.value
                  .split(',')
                  .map((s) => s.trim())
                  .filter(Boolean)
              )
            }
            placeholder={t('VD: Anh Nam, Chủ đầu tư, Tư vấn giám sát')}
            className="field w-full px-3 py-2 text-sm"
          />
        </div>
      ) : (
        (notes.attendees?.length || 0) > 0 && (
          <div className="space-y-1">
            <span className="text-xs font-bold text-ink-soft flex items-center gap-1.5">
              <Users className="w-3.5 h-3.5 text-accent" />
              <span>{t('Thành phần tham dự')}</span>
            </span>
            <div className="flex flex-wrap gap-1.5">
              {notes.attendees!.map((a, idx) => (
                <span
                  key={idx}
                  className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-card-alt border border-border text-ink"
                >
                  {a}
                </span>
              ))}
            </div>
          </div>
        )
      )}

      {/* Key Points */}
      {editable
        ? renderEditableLines(
            'key_points',
            t('Nội dung chính'),
            <ClipboardList className="w-3.5 h-3.5 text-accent" />,
            t('Ý chính đã thảo luận...')
          )
        : (notes.key_points?.length || 0) > 0 && (
            <div className="text-sm space-y-1">
              <span className="font-bold text-ink flex items-center gap-1.5">
                <ClipboardList className="w-3.5 h-3.5 text-accent" />
                <span>{t('Nội dung chính')}:</span>
              </span>
              <ul className="list-disc pl-5 space-y-1 text-ink">
                {notes.key_points!.map((kp, idx) => (
                  <li key={idx}>{kp}</li>
                ))}
              </ul>
            </div>
          )}

      {/* Decisions */}
      {editable
        ? renderEditableLines(
            'decisions',
            t('Quyết định đã chốt'),
            <CheckCircle2 className="w-3.5 h-3.5 text-positive" />,
            t('Quyết định đã thống nhất...')
          )
        : (notes.decisions?.length || 0) > 0 && (
            <div className="text-sm space-y-1">
              <span className="font-bold text-positive flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>{t('Quyết định đã chốt')}:</span>
              </span>
              <ul className="list-disc pl-5 space-y-1 text-ink">
                {notes.decisions!.map((d, idx) => (
                  <li key={idx}>{d}</li>
                ))}
              </ul>
            </div>
          )}

      {/* Action Items */}
      {editable ? (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold text-ink flex items-center gap-1.5">
              <ListChecks className="w-3.5 h-3.5 text-accent" />
              <span>{t('Đầu việc cần làm')}</span>
            </span>
            <button
              type="button"
              onClick={addAction}
              className="inline-flex items-center gap-1 text-xs font-semibold text-accent hover:underline cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{t('Thêm')}</span>
            </button>
          </div>
          {(notes.action_items || []).length === 0 ? (
            <p className="text-xs text-ink-faint">{t('Chưa có mục nào.')}</p>
          ) : (
            <div className="space-y-2">
              {(notes.action_items || []).map((item, idx) => (
                <div key={idx} className="p-2.5 rounded-[10px] bg-card-alt border border-border space-y-1.5">
                  <div className="flex items-center gap-1.5">
                    <input
                      value={item.task}
                      onChange={(e) => updateAction(idx, { task: e.target.value })}
                      placeholder={t('Nội dung đầu việc...')}
                      className="field flex-1 px-2.5 py-1.5 text-sm"
                    />
                    <button
                      type="button"
                      onClick={() => removeAction(idx)}
                      className="p-1.5 text-ink-soft hover:text-danger cursor-pointer shrink-0"
                      aria-label={t('Xóa')}
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    <input
                      value={item.owner || ''}
                      onChange={(e) => updateAction(idx, { owner: e.target.value })}
                      placeholder={t('Người phụ trách')}
                      className="field px-2.5 py-1 text-xs"
                    />
                    <input
                      value={item.due || ''}
                      onChange={(e) => updateAction(idx, { due: e.target.value })}
                      placeholder={t('Hạn hoàn thành')}
                      className="field px-2.5 py-1 text-xs"
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        (notes.action_items?.length || 0) > 0 && (
          <div className="text-sm space-y-1.5">
            <span className="font-bold text-accent flex items-center gap-1.5">
              <ListChecks className="w-3.5 h-3.5" />
              <span>{t('Đầu việc cần làm')}:</span>
            </span>
            <ul className="space-y-1.5">
              {notes.action_items!.map((a, idx) => (
                <li
                  key={idx}
                  className="p-2.5 rounded-[10px] bg-card-alt border border-border text-sm text-ink"
                >
                  <p className="font-semibold">{a.task}</p>
                  {(a.owner || a.due) && (
                    <p className="text-xs text-ink-soft mt-0.5">
                      {[a.owner, a.due].filter(Boolean).join(' · ')}
                    </p>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )
      )}

      {/* Open Questions / Risks */}
      {editable
        ? renderEditableLines(
            'open_questions',
            t('Vấn đề cần làm rõ / rủi ro'),
            <HelpCircle className="w-3.5 h-3.5 text-warning" />,
            t('Câu hỏi mở hoặc rủi ro...')
          )
        : (notes.open_questions?.length || 0) > 0 && (
            <div className="text-sm space-y-1">
              <span className="font-bold text-warning flex items-center gap-1.5">
                <HelpCircle className="w-3.5 h-3.5" />
                <span>{t('Vấn đề cần làm rõ / rủi ro')}:</span>
              </span>
              <ul className="list-disc pl-5 space-y-1 text-ink">
                {notes.open_questions!.map((q, idx) => (
                  <li key={idx}>{q}</li>
                ))}
              </ul>
            </div>
          )}
    </div>
  );
};
