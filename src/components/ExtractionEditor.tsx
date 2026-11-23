import React from 'react';
import { Check, Flag, Plus, Trash2 } from 'lucide-react';
import type { ExtractedData } from '../lib/types';
import { Button } from './ui/Button';
import { CollapsibleSection } from './CollapsibleSection';
import { t } from '../lib/i18n';
import { DIARY_CATEGORIES, normalizeDiaryCategory } from '../lib/diaryCategories';
import { diaryCategoryText } from '../lib/diaryCategoryText';

/**
 * Editor for an entry's AI-extracted content: category, materials, labour,
 * the six daily-log content fields, and the attention flag.
 *
 * Shared by the capture review step (CaptureRoute) and editing a saved entry
 * (DiaryRoute), so a correction looks and works the same before and after
 * saving. Controlled: the caller owns the ExtractedData and hands in a
 * React-style setter.
 */


interface RowField {
  key: string;
  placeholder: string;
  span: number; // out of a 6-column grid
  type?: 'text' | 'number';
}

/** Compact multi-field row editor shared by the six content-field sections below. */
const ArrayRowsEditor: React.FC<{
  items: Array<Record<string, any>>;
  fields: RowField[];
  emptyLabel: string;
  onAdd: () => void;
  onUpdate: (idx: number, field: string, value: string) => void;
  onRemove: (idx: number) => void;
}> = ({ items, fields, emptyLabel, onAdd, onUpdate, onRemove }) => (
  <div className="space-y-2">
    {items.length === 0 ? (
      <p className="text-sm text-ink-soft">{emptyLabel}</p>
    ) : (
      items.map((item, idx) => (
        <div key={idx} className="flex items-start gap-2">
          <div className="flex-1 grid grid-cols-6 gap-1.5">
            {fields.map((f) => (
              <input
                key={f.key}
                type={f.type === 'number' ? 'number' : 'text'}
                value={item[f.key] ?? ''}
                onChange={(e) => onUpdate(idx, f.key, e.target.value)}
                placeholder={f.placeholder}
                style={{ gridColumn: `span ${f.span} / span ${f.span}` }}
                className="field px-2.5 py-2 text-sm"
              />
            ))}
          </div>
          <button
            onClick={() => onRemove(idx)}
            className="icon-btn icon-btn-sm hover:text-danger shrink-0"
            aria-label={t('Xóa dòng')}
          >
            <Trash2 className="w-4 h-4" />
          </button>
        </div>
      ))
    )}
    <Button variant="secondary" size="sm" onClick={onAdd} icon={<Plus className="w-4 h-4" />}>{t('Thêm')}</Button>
  </div>
);

/**
 * "Does this need someone to act on it?" -- asked as an explicit yes/no at the
 * TOP of the review and edit screens.
 *
 * It used to be a toggle button at the very bottom of this editor, below every
 * collapsible section, and entries describing real problems ("AC leaking in the
 * master bedroom") were saved unflagged -- which keeps them out of the Báo Cáo
 * inbox, since a diary entry reaches "Cần xử lý" by being flagged.
 */
export const FlagQuestion: React.FC<{
  flagged: boolean;
  onChange: (flagged: boolean) => void;
}> = ({ flagged, onChange }) => (
  <div
    className={`rounded-card border-2 p-3.5 space-y-2.5 ${
      flagged ? 'border-danger bg-danger-soft' : 'border-border-strong bg-card'
    }`}
  >
    <p className="text-sm font-bold text-ink flex items-center gap-2">
      <Flag className={`w-4 h-4 shrink-0 ${flagged ? 'text-danger fill-current' : 'text-ink-soft'}`} />
      {t('Có vấn đề cần người xử lý không?')}
    </p>
    <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label={t('Gắn cờ Cần Chú Ý')}>
      <button
        type="button"
        role="radio"
        aria-checked={flagged}
        onClick={() => onChange(true)}
        className={`min-h-[44px] px-2 py-2 rounded-[10px] border text-xs sm:text-sm font-bold leading-tight text-center flex items-center justify-center gap-1.5 transition cursor-pointer ${
          flagged ? 'bg-danger text-white border-danger' : 'bg-paper text-ink-soft border-border-subtle hover:border-danger'
        }`}
      >
        <Flag className="w-4 h-4 shrink-0" /><span>{t('Có — gắn cờ')}</span>
      </button>
      <button
        type="button"
        role="radio"
        aria-checked={!flagged}
        onClick={() => onChange(false)}
        className={`min-h-[44px] px-2 py-2 rounded-[10px] border text-xs sm:text-sm font-bold leading-tight text-center flex items-center justify-center gap-1.5 transition cursor-pointer ${
          !flagged ? 'bg-accent text-accent-ink border-accent' : 'bg-paper text-ink-soft border-border-subtle hover:border-accent'
        }`}
      >
        <Check className="w-4 h-4 shrink-0" /><span>{t('Không')}</span>
      </button>
    </div>
    <p className="text-xs text-ink-soft">
      {t('Mục gắn cờ sẽ vào danh sách "Cần xử lý" ở Báo Cáo, để giao người và theo dõi đến khi xong.')}
    </p>
  </div>
);

export const ExtractionEditor: React.FC<{
  value: ExtractedData;
  onChange: React.Dispatch<React.SetStateAction<ExtractedData>>;
  /** The flag is asked at the top of the screen with FlagQuestion instead. */
  hideFlag?: boolean;
}> = ({ value: extraction, onChange: setExtraction, hideFlag }) => {
  const updateMaterial = (idx: number, field: string, value: string) => {
    setExtraction((prev) => ({
      ...prev,
      materials: prev.materials.map((m, i) => (i === idx ? { ...m, [field]: value } : m))
    }));
  };

  const updateLabor = (idx: number, field: string, value: string) => {
    setExtraction((prev) => ({
      ...prev,
      labor: prev.labor.map((l, i) =>
        i === idx ? { ...l, [field]: field === 'count' ? Number(value) || 0 : value } : l
      )
    }));
  };

  // Generic row editing for the six daily-log content fields below. Each is a
  // loosely-typed array of small records, so one add/update/remove triple
  // covers all of them instead of six hand-written copies of the materials/
  // labor pattern above.
  type ArrayFieldKey = 'delays' | 'deliveries' | 'equipment' | 'visitors' | 'quantities';

  const addArrayRow = (key: ArrayFieldKey, blank: Record<string, string>) => {
    setExtraction((prev) => ({ ...prev, [key]: [...((prev[key] as any[]) || []), blank] }));
  };

  const updateArrayRow = (key: ArrayFieldKey, idx: number, field: string, value: string) => {
    setExtraction((prev) => ({
      ...prev,
      [key]: ((prev[key] as any[]) || []).map((row, i) => (i === idx ? { ...row, [field]: value } : row))
    }));
  };

  const removeArrayRow = (key: ArrayFieldKey, idx: number) => {
    setExtraction((prev) => ({ ...prev, [key]: ((prev[key] as any[]) || []).filter((_, i) => i !== idx) }));
  };

  const updateSafety = (field: 'toolbox_talk' | 'observations' | 'incidents', value: string) => {
    setExtraction((prev) => ({ ...prev, safety: { ...prev.safety, [field]: value } }));
  };

  return (
    <>
      <div>
        <label htmlFor="cat" className="block text-sm font-bold text-ink mb-1">{t('Hạng mục')}</label>
        <select
          id="cat"
          value={normalizeDiaryCategory(extraction.category)}
          onChange={(e) => setExtraction((p) => ({ ...p, category: e.target.value }))}
          className="field w-full px-3 py-2.5 text-sm font-bold cursor-pointer"
        >
          {DIARY_CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {diaryCategoryText(c)}
            </option>
          ))}
        </select>
      </div>

      {/* Materials */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <span className="label-micro">{t('Vật tư')} ({extraction.materials.length})</span>
          <Button
            variant="secondary"
            size="sm"
            onClick={() =>
              setExtraction((p) => ({ ...p, materials: [...p.materials, { item: '', quantity: '', unit: '' }] }))
            }
            icon={<Plus className="w-4 h-4" />}
          >{t('Thêm')}</Button>
        </div>

        {extraction.materials.length === 0 ? (
          <p className="text-sm text-ink-soft">{t('Không có vật tư nào được nhận diện.')}</p>
        ) : (
          extraction.materials.map((m, idx) => (
            <div key={idx} className="flex items-start gap-2">
              <div className="flex-1 grid grid-cols-6 gap-1.5">
                <input
                  value={m.item || ''}
                  onChange={(e) => updateMaterial(idx, 'item', e.target.value)}
                  placeholder={t('Vật tư')}
                  className="field col-span-3 px-2.5 py-2 text-sm"
                />
                <input
                  value={m.quantity || ''}
                  onChange={(e) => updateMaterial(idx, 'quantity', e.target.value)}
                  placeholder={t('SL')}
                  className="field col-span-2 px-2.5 py-2 text-sm"
                />
                <input
                  value={m.unit || ''}
                  onChange={(e) => updateMaterial(idx, 'unit', e.target.value)}
                  placeholder={t('ĐV')}
                  className="field col-span-1 px-2.5 py-2 text-sm"
                />
              </div>
              <button
                onClick={() =>
                  setExtraction((p) => ({ ...p, materials: p.materials.filter((_, i) => i !== idx) }))
                }
                className="icon-btn icon-btn-sm hover:text-danger shrink-0"
                aria-label={t('Xóa dòng vật tư')}
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          ))
        )}
      </div>

      {/* Labor */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <span className="label-micro">{t('Nhân công')} ({extraction.labor.length})</span>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => setExtraction((p) => ({ ...p, labor: [...p.labor, { role: '', count: 1, hours: '' }] }))}
            icon={<Plus className="w-4 h-4" />}
          >{t('Thêm')}</Button>
        </div>

        {extraction.labor.length === 0 ? (
          <p className="text-sm text-ink-soft">{t('Không có nhân công nào được nhận diện.')}</p>
        ) : (
          extraction.labor.map((l, idx) => (
            <div key={idx} className="flex items-start gap-2">
              <div className="flex-1 grid grid-cols-6 gap-1.5">
                <input
                  value={l.role || ''}
                  onChange={(e) => updateLabor(idx, 'role', e.target.value)}
                  placeholder={t('Vị trí thợ')}
                  className="field col-span-3 px-2.5 py-2 text-sm"
                />
                <input
                  type="number"
                  min={0}
                  value={l.count ?? ''}
                  onChange={(e) => updateLabor(idx, 'count', e.target.value)}
                  placeholder={t('Số')}
                  className="field col-span-1 px-2 py-2 text-sm"
                />
                <input
                  value={l.hours || ''}
                  onChange={(e) => updateLabor(idx, 'hours', e.target.value)}
                  placeholder={t('Giờ công')}
                  className="field col-span-2 px-2.5 py-2 text-sm"
                />
              </div>
              <button
                onClick={() => setExtraction((p) => ({ ...p, labor: p.labor.filter((_, i) => i !== idx) }))}
                className="icon-btn icon-btn-sm hover:text-danger shrink-0"
                aria-label={t('Xóa dòng nhân công')}
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          ))
        )}
      </div>

      {/* Content fields — collapsed by default; opens itself when the
          AI already found something so it isn't missed on review. */}
      <CollapsibleSection
        title={t('Chậm trễ / Sự cố')}
        count={extraction.delays?.length || 0}
        tone="danger"
        defaultOpen={(extraction.delays?.length || 0) > 0}
      >
        <ArrayRowsEditor
          items={extraction.delays || []}
          fields={[
            { key: 'cause', placeholder: t('Nguyên nhân chậm trễ / sự cố'), span: 4 },
            { key: 'duration', placeholder: t('Thời gian dừng'), span: 2 }
          ]}
          emptyLabel={t('Không có chậm trễ hoặc sự cố nào.')}
          onAdd={() => addArrayRow('delays', { cause: '', duration: '' })}
          onUpdate={(idx, f, v) => updateArrayRow('delays', idx, f, v)}
          onRemove={(idx) => removeArrayRow('delays', idx)}
        />
      </CollapsibleSection>

      <CollapsibleSection
        title={t('Vật tư nhận về')}
        count={extraction.deliveries?.length || 0}
        defaultOpen={(extraction.deliveries?.length || 0) > 0}
      >
        <ArrayRowsEditor
          items={extraction.deliveries || []}
          fields={[
            { key: 'item', placeholder: t('Vật tư nhận về'), span: 3 },
            { key: 'quantity', placeholder: t('Số lượng'), span: 2 },
            { key: 'supplier', placeholder: t('Nhà cung cấp'), span: 1 }
          ]}
          emptyLabel={t('Không có vật tư nào được giao trong ngày.')}
          onAdd={() => addArrayRow('deliveries', { item: '', quantity: '', supplier: '' })}
          onUpdate={(idx, f, v) => updateArrayRow('deliveries', idx, f, v)}
          onRemove={(idx) => removeArrayRow('deliveries', idx)}
        />
      </CollapsibleSection>

      <CollapsibleSection
        title={t('Thiết bị / Máy móc')}
        count={extraction.equipment?.length || 0}
        defaultOpen={(extraction.equipment?.length || 0) > 0}
      >
        <ArrayRowsEditor
          items={extraction.equipment || []}
          fields={[
            { key: 'name', placeholder: t('Tên thiết bị'), span: 3 },
            { key: 'hours_used', placeholder: t('Giờ hoạt động'), span: 2 },
            { key: 'idle_hours', placeholder: t('Giờ chờ'), span: 1 }
          ]}
          emptyLabel={t('Không có thiết bị nào được ghi nhận.')}
          onAdd={() => addArrayRow('equipment', { name: '', hours_used: '', idle_hours: '' })}
          onUpdate={(idx, f, v) => updateArrayRow('equipment', idx, f, v)}
          onRemove={(idx) => removeArrayRow('equipment', idx)}
        />
      </CollapsibleSection>

      <CollapsibleSection
        title={t('Khách đến công trình')}
        count={extraction.visitors?.length || 0}
        defaultOpen={(extraction.visitors?.length || 0) > 0}
      >
        <ArrayRowsEditor
          items={extraction.visitors || []}
          fields={[
            { key: 'name', placeholder: t('Tên khách'), span: 3 },
            { key: 'role', placeholder: t('Vai trò'), span: 1 },
            { key: 'purpose', placeholder: t('Mục đích đến'), span: 2 }
          ]}
          emptyLabel={t('Không có khách nào đến công trình.')}
          onAdd={() => addArrayRow('visitors', { name: '', role: '', purpose: '' })}
          onUpdate={(idx, f, v) => updateArrayRow('visitors', idx, f, v)}
          onRemove={(idx) => removeArrayRow('visitors', idx)}
        />
      </CollapsibleSection>

      <CollapsibleSection
        title={t('An toàn lao động')}
        defaultOpen={Boolean(
          extraction.safety?.toolbox_talk || extraction.safety?.observations || extraction.safety?.incidents
        )}
      >
        <div className="space-y-2">
          <div>
            <label className="block text-xs font-bold text-ink-soft mb-1">{t('Họp an toàn đầu giờ')}</label>
            <textarea
              value={extraction.safety?.toolbox_talk || ''}
              onChange={(e) => updateSafety('toolbox_talk', e.target.value)}
              rows={2}
              className="field w-full px-2.5 py-2 text-sm resize-y"
            />
          </div>
          <div>
            <label className="block text-xs font-bold text-ink-soft mb-1">{t('Quan sát an toàn')}</label>
            <textarea
              value={extraction.safety?.observations || ''}
              onChange={(e) => updateSafety('observations', e.target.value)}
              rows={2}
              className="field w-full px-2.5 py-2 text-sm resize-y"
            />
          </div>
          <div>
            <label className="block text-xs font-bold text-danger mb-1">{t('Sự cố / tai nạn')}</label>
            <textarea
              value={extraction.safety?.incidents || ''}
              onChange={(e) => updateSafety('incidents', e.target.value)}
              rows={2}
              className="field w-full px-2.5 py-2 text-sm resize-y"
            />
          </div>
        </div>
      </CollapsibleSection>

      <CollapsibleSection
        title={t('Khối lượng thi công (Kế hoạch / Thực tế)')}
        count={extraction.quantities?.length || 0}
        defaultOpen={(extraction.quantities?.length || 0) > 0}
      >
        <ArrayRowsEditor
          items={extraction.quantities || []}
          fields={[
            { key: 'item', placeholder: t('Hạng mục'), span: 3 },
            { key: 'planned', placeholder: t('Kế hoạch'), span: 1 },
            { key: 'installed', placeholder: t('Thực tế'), span: 1 },
            { key: 'unit', placeholder: t('ĐV'), span: 1 }
          ]}
          emptyLabel={t('Không có khối lượng thi công nào được ghi nhận.')}
          onAdd={() => addArrayRow('quantities', { item: '', planned: '', installed: '', unit: '' })}
          onUpdate={(idx, f, v) => updateArrayRow('quantities', idx, f, v)}
          onRemove={(idx) => removeArrayRow('quantities', idx)}
        />
      </CollapsibleSection>

      {!hideFlag && (
        <>
      {/* Flag */}
      <button
        onClick={() => setExtraction((p) => ({ ...p, is_flagged: !p.is_flagged }))}
        className={`w-full flex items-center gap-2.5 p-3 rounded-card border transition cursor-pointer ${
          extraction.is_flagged
            ? 'bg-warning/12 border-warning/50 text-warning'
            : 'bg-card-alt border-border text-ink-soft'
        }`}
      >
        <Flag className={`w-5 h-5 shrink-0 ${extraction.is_flagged ? 'fill-current' : ''}`} />
        <span className="text-sm font-bold text-left">
          {extraction.is_flagged ? t('Đã gắn cờ Cần Chú Ý') : t('Gắn cờ Cần Chú Ý')}
        </span>
      </button>
      <p className="text-xs text-ink-soft -mt-2">{t('Mục gắn cờ sẽ tự vào danh sách To-Do tuần và phần "Cần chú ý" của báo cáo ngày.')}</p>
        </>
      )}
    </>
  );
};
