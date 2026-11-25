import type { DiaryEntry, ExtractedData, Project, UserProfile } from './types';
import { displayName, isEntryLocked } from './session';
import { resolveDiaryMedia } from './diaryMedia';
import { diaryCategoryText } from './diaryCategoryText';
import { dateLocale, getLanguage, t } from './i18n';

export type DiaryExportMode = 'internal' | 'client';

const esc = (v: string) =>
  v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const ymd = (d: Date) => d.toISOString().split('T')[0];

function formatWorkDate(entry: DiaryEntry): string {
  const raw = entry.entry_meta?.work_date || entry.created_at;
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return raw;
  return d.toLocaleDateString(dateLocale(), { day: '2-digit', month: '2-digit', year: 'numeric' });
}

/**
 * Render filtered site diary entries into a clean standalone printable HTML
 * document and open the browser's Print / Save as PDF dialog via a hidden
 * iframe (same popup-blocker-safe pattern as expenseExport.ts).
 */
export async function printDiaryReport(
  entries: DiaryEntry[],
  opts: {
    project: Project | null;
    profiles: Record<string, UserProfile>;
    mode: DiaryExportMode;
    dateRangeLabel?: string;
  }
): Promise<void> {
  const { project, profiles, mode, dateRangeLabel } = opts;

  // Pre-resolve signed photo URLs so images render inside the print iframe.
  const photoMap = new Map<string, Array<{ url: string; caption?: string }>>();
  await Promise.all(
    entries.map(async (entry) => {
      const photos = entry.entry_photos || [];
      if (photos.length === 0) return;
      const resolved = await Promise.all(
        photos.slice(0, 6).map(async (p) => {
          const url = await resolveDiaryMedia(p.photo_url);
          return url ? { url, caption: p.caption || undefined } : null;
        })
      );
      const valid = resolved.filter((x): x is { url: string; caption: string | undefined } => x !== null);
      if (valid.length > 0) photoMap.set(entry.id, valid);
    })
  );

  const visibleEntries =
    mode === 'client' ? entries.filter((e) => (e.transcription || '').trim() || (e.entry_photos?.length ?? 0) > 0) : entries;

  const entryBlocks = visibleEntries
    .map((entry) => {
      const ext: Partial<ExtractedData> = entry.extracted_data ?? {};
      const locked = isEntryLocked(entry);
      const flagged = Boolean(entry.entry_flags?.some((f) => f.is_flagged));
      const logNo = entry.entry_meta?.log_number || '';
      const author = displayName(profiles[entry.created_by || '']);
      const category = diaryCategoryText(ext.category);
      const photos = photoMap.get(entry.id) || [];

      const sections: string[] = [];

      if (ext.meeting_notes) {
        const mn = ext.meeting_notes;
        const mnTitle = mn.title
          ? `<p class="summary">${esc(mn.title)}${mn.duration_minutes ? ` (~${mn.duration_minutes} ${esc(t('phút'))})` : ''}</p>`
          : '';
        if (mnTitle) sections.push(mnTitle);
        if (mn.attendees && mn.attendees.length > 0) {
          sections.push(
            `<div class="sub"><h4>${esc(t('Thành phần tham dự'))}</h4><p class="notes">${esc(mn.attendees.join(', '))}</p></div>`
          );
        }
        if (mn.key_points && mn.key_points.length > 0) {
          sections.push(
            `<div class="sub"><h4>${esc(t('Nội dung chính'))}</h4><ul>${mn.key_points.map((p) => `<li>${esc(p)}</li>`).join('')}</ul></div>`
          );
        }
        if (mn.decisions && mn.decisions.length > 0) {
          sections.push(
            `<div class="sub"><h4>${esc(t('Quyết định đã chốt'))}</h4><ul>${mn.decisions.map((d) => `<li>${esc(d)}</li>`).join('')}</ul></div>`
          );
        }
        if (mn.action_items && mn.action_items.length > 0) {
          const items = mn.action_items
            .map((a) => {
              const suffix = [a.owner, a.due].filter(Boolean).join(' · ');
              return `<li><strong>${esc(a.task)}</strong>${suffix ? ` (${esc(suffix)})` : ''}</li>`;
            })
            .join('');
          sections.push(`<div class="sub"><h4>${esc(t('Đầu việc cần làm'))}</h4><ul>${items}</ul></div>`);
        }
        if (mode === 'internal' && mn.open_questions && mn.open_questions.length > 0) {
          sections.push(
            `<div class="sub warn"><h4>${esc(t('Vấn đề cần làm rõ / rủi ro'))}</h4><ul>${mn.open_questions.map((q) => `<li>${esc(q)}</li>`).join('')}</ul></div>`
          );
        }
      }

      if (ext.summary_vi || ext.summary_bullet) {
        sections.push(`<p class="summary">${esc(ext.summary_vi || ext.summary_bullet || '')}</p>`);
      }

      if (entry.transcription?.trim()) {
        sections.push(`<p class="notes">${esc(entry.transcription.trim()).replace(/\n/g, '<br/>')}</p>`);
      }

      if (Array.isArray(ext.labor) && ext.labor.length > 0) {
        const items = ext.labor
          .map((l) => `<li><strong>${esc(l.role || '')}</strong>${l.count ? ` × ${l.count}` : ''}${l.hours ? ` (${esc(l.hours)})` : ''}${l.note ? ` — ${esc(l.note)}` : ''}</li>`)
          .join('');
        sections.push(`<div class="sub"><h4>${esc(t('Nhân công'))}</h4><ul>${items}</ul></div>`);
      }

      if (Array.isArray(ext.materials) && ext.materials.length > 0) {
        const items = ext.materials
          .map((m) => `<li><strong>${esc(m.item || '')}</strong>${m.quantity ? `: ${esc(String(m.quantity))}${m.unit ? ' ' + esc(m.unit) : ''}` : ''}${m.note ? ` — ${esc(m.note)}` : ''}</li>`)
          .join('');
        sections.push(`<div class="sub"><h4>${esc(t('Vật tư'))}</h4><ul>${items}</ul></div>`);
      }

      if (Array.isArray(ext.quantities) && ext.quantities.length > 0) {
        const items = ext.quantities
          .map((q) => `<li><strong>${esc(q.item || '')}</strong>: ${esc(q.installed || '0')}${q.planned ? ` / ${esc(q.planned)}` : ''}${q.unit ? ` ${esc(q.unit)}` : ''}</li>`)
          .join('');
        sections.push(`<div class="sub"><h4>${esc(t('Khối lượng thi công'))}</h4><ul>${items}</ul></div>`);
      }

      if (mode === 'internal') {
        if (Array.isArray(ext.delays) && ext.delays.length > 0) {
          const items = ext.delays
            .map((d) => `<li><strong>${esc(d.cause || '')}</strong>${d.duration ? ` (${esc(d.duration)})` : ''}${d.note ? ` — ${esc(d.note)}` : ''}</li>`)
            .join('');
          sections.push(`<div class="sub warn"><h4>${esc(t('Chậm trễ / sự cố'))}</h4><ul>${items}</ul></div>`);
        }

        if (Array.isArray(ext.deliveries) && ext.deliveries.length > 0) {
          const items = ext.deliveries
            .map((d) => `<li><strong>${esc(d.item || '')}</strong>${d.quantity ? `: ${esc(d.quantity)}` : ''}${d.supplier ? ` · ${esc(d.supplier)}` : ''}</li>`)
            .join('');
          sections.push(`<div class="sub"><h4>${esc(t('Nhập vật tư'))}</h4><ul>${items}</ul></div>`);
        }

        if (Array.isArray(ext.equipment) && ext.equipment.length > 0) {
          const items = ext.equipment
            .map((eq) => `<li><strong>${esc(eq.name || '')}</strong>${eq.hours_used ? ` · ${esc(eq.hours_used)}` : ''}${eq.note ? ` — ${esc(eq.note)}` : ''}</li>`)
            .join('');
          sections.push(`<div class="sub"><h4>${esc(t('Máy móc thiết bị'))}</h4><ul>${items}</ul></div>`);
        }

        if (Array.isArray(ext.visitors) && ext.visitors.length > 0) {
          const items = ext.visitors
            .map((v) => `<li><strong>${esc(v.name || '')}</strong>${v.role ? ` (${esc(v.role)})` : ''}${v.purpose ? ` — ${esc(v.purpose)}` : ''}</li>`)
            .join('');
          sections.push(`<div class="sub"><h4>${esc(t('Khách đến công trình'))}</h4><ul>${items}</ul></div>`);
        }

        const safety = ext.safety;
        if (safety && (safety.toolbox_talk || safety.observations || safety.incidents)) {
          const lines = [
            safety.toolbox_talk ? `<li><strong>${esc(t('Họp an toàn'))}:</strong> ${esc(safety.toolbox_talk)}</li>` : '',
            safety.observations ? `<li><strong>${esc(t('Quan sát an toàn'))}:</strong> ${esc(safety.observations)}</li>` : '',
            safety.incidents ? `<li><strong>${esc(t('Sự cố an toàn'))}:</strong> ${esc(safety.incidents)}</li>` : ''
          ].filter(Boolean).join('');
          if (lines) sections.push(`<div class="sub"><h4>${esc(t('An toàn lao động'))}</h4><ul>${lines}</ul></div>`);
        }
      }

      if (photos.length > 0) {
        const imgs = photos
          .map(
            (p) =>
              `<figure><img src="${esc(p.url)}" alt="" />${p.caption ? `<figcaption>${esc(p.caption)}</figcaption>` : ''}</figure>`
          )
          .join('');
        sections.push(`<div class="photos">${imgs}</div>`);
      }

      const badges: string[] = [];
      if (logNo) badges.push(`<span class="badge code">${esc(logNo)}</span>`);
      if (category) badges.push(`<span class="badge">${esc(category)}</span>`);
      if (locked) badges.push(`<span class="badge locked">${esc(t('Đã lưu hồ sơ'))}</span>`);
      if (mode === 'internal' && flagged) badges.push(`<span class="badge flag">${esc(t('Cần chú ý'))}</span>`);

      const signOff =
        locked && entry.entry_meta?.signed_off_name
          ? `<div class="signoff">${esc(t('Xác nhận'))}: <strong>${esc(entry.entry_meta.signed_off_name)}</strong>${
              entry.entry_meta.signed_off_at
                ? ` · ${esc(new Date(entry.entry_meta.signed_off_at).toLocaleString(dateLocale()))}`
                : ''
            }</div>`
          : '';

      return `<article class="entry">
        <header class="entry-head">
          <div class="badges">${badges.join('')}</div>
          <div class="entry-meta">${esc(formatWorkDate(entry))} · ${esc(author)}</div>
        </header>
        ${sections.join('')}
        ${signOff}
      </article>`;
    })
    .join('');

  const title = project ? `${project.code ? `${project.code} — ` : ''}${project.name}` : t('Nhật Ký Công Trình');
  const modeLabel = mode === 'client' ? t('Báo cáo gửi chủ đầu tư') : t('Báo cáo nội bộ đầy đủ');

  const html = `<!doctype html>
<html lang="${getLanguage()}"><head><meta charset="utf-8">
<title>${esc(title)} — ${ymd(new Date())}</title>
<style>
  @page { margin: 14mm; }
  body { font: 11px/1.5 system-ui, -apple-system, sans-serif; color: #0f2440; margin: 0; }
  .doc-head { border-bottom: 2px solid #0f2440; padding-bottom: 10px; margin-bottom: 14px; }
  h1 { font-size: 18px; margin: 0 0 3px; }
  .meta { font-size: 10px; color: #475569; }
  .entry { border: 1px solid #cbd5e1; border-radius: 8px; padding: 10px 12px; margin-bottom: 12px; page-break-inside: avoid; }
  .entry-head { display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap; border-bottom: 1px solid #e2e8f0; padding-bottom: 6px; margin-bottom: 8px; }
  .badges { display: flex; gap: 5px; flex-wrap: wrap; align-items: center; }
  .badge { font-size: 9px; font-weight: 700; padding: 2px 6px; border-radius: 4px; background: #eff6ff; color: #1d4ed8; border: 1px solid #bfdbfe; }
  .badge.code { font-family: ui-monospace, monospace; background: #0f2440; color: #fff; border-color: #0f2440; }
  .badge.locked { background: #ecfdf5; color: #047857; border-color: #a7f3d0; }
  .badge.flag { background: #fffbeb; color: #b45309; border-color: #fde68a; }
  .entry-meta { font-size: 10px; color: #475569; font-weight: 600; }
  .summary { font-weight: 700; margin: 0 0 6px; font-size: 11.5px; }
  .notes { margin: 0 0 8px; color: #1e293b; }
  .sub { margin-top: 6px; }
  .sub h4 { font-size: 9.5px; text-transform: uppercase; letter-spacing: .05em; color: #475569; margin: 0 0 3px; }
  .sub.warn h4 { color: #b45309; }
  .sub ul { margin: 0; padding-left: 16px; }
  .sub li { margin-bottom: 2px; }
  .photos { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; margin-top: 8px; }
  .photos figure { margin: 0; }
  .photos img { width: 100%; height: 110px; object-fit: cover; border-radius: 6px; border: 1px solid #cbd5e1; }
  .photos figcaption { font-size: 9px; color: #64748b; margin-top: 2px; }
  .signoff { margin-top: 8px; padding-top: 6px; border-top: 1px dashed #cbd5e1; font-size: 9.5px; color: #047857; }
</style></head>
<body>
  <div class="doc-head">
    <h1>${esc(title)}</h1>
    <div class="meta">
      ${esc(modeLabel)} · ${visibleEntries.length} ${esc(t('nhật ký'))}${dateRangeLabel ? ` · ${esc(dateRangeLabel)}` : ''} · ${esc(t('Xuất ngày'))} ${ymd(new Date())} · Build Ops
    </div>
    ${project?.address ? `<div class="meta">${esc(project.address)}${project.client_name ? ` · ${esc(t('Chủ đầu tư'))}: ${esc(project.client_name)}` : ''}</div>` : ''}
  </div>
  ${entryBlocks || `<p>${esc(t('Không có nhật ký nào để xuất.'))}</p>`}
</body></html>`;

  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;';
  document.body.appendChild(frame);

  const doc = frame.contentDocument;
  if (!doc) {
    frame.remove();
    return;
  }
  doc.open();
  doc.write(html);
  doc.close();

  const win = frame.contentWindow;
  if (!win) {
    frame.remove();
    return;
  }
  // Allow remote signed images a brief moment to paint before triggering Print.
  setTimeout(() => {
    win.focus();
    win.print();
    setTimeout(() => frame.remove(), 60_000);
  }, 450);
}
