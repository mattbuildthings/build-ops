import type { Expense, VendorQuotation } from './expenses';
import type { CategoryTotal } from './expenseMath';
import { categoryLabel } from './expenseLabels';
import { getLanguage, t } from './i18n';

/**
 * Export the ledger and the BVA as tabular data.
 *
 * This is what replaced Google Drive sync. The predecessor pushed a
 * spreadsheet to Drive through a service account, which meant a server-side
 * credential, a googleapis dependency and a silent failure mode when the
 * token expired. Generating the file in the browser removes all three: the
 * person gets the file immediately, there is no credential to leak, and a
 * failure is visible because no download happens.
 *
 * Row building is kept pure and separate from file writing so the shape of
 * an export can be tested without a DOM.
 */

export type ExportFormat = 'csv' | 'tsv' | 'xlsx';

/** Every value is pre-stringified so CSV, TSV and XLSX all agree. */
export interface Sheet {
  name: string;
  headers: string[];
  rows: string[][];
}

const ymd = (d: Date) => d.toISOString().split('T')[0];

/** Plain integer, no grouping separators -- a spreadsheet must parse it as a number. */
const money = (n: number) => String(Math.round(n));

export function buildLedgerSheet(expenses: Expense[]): Sheet {
  return {
    name: t('Chi Phí'),
    headers: [
      t('Ngày'),
      t('Nhà cung cấp'),
      t('Hạng mục'),
      t('Hạng mục phụ'),
      t('Số tiền (VND)'),
      t('Số lượng'),
      t('Đơn vị'),
      t('Đơn giá'),
      t('Công'),
      t('Thanh toán'),
      t('Trạng thái'),
      t('Ghi chú')
    ],
    rows: expenses
      .filter((e) => !e.deletedAt)
      .map((e) => [
        e.date,
        e.merchant,
        categoryLabel(e.category),
        e.subCategory ?? '',
        money(e.amount),
        e.quantity != null ? String(e.quantity) : '',
        e.unit ?? '',
        e.unitCost != null ? money(e.unitCost) : '',
        e.manDays != null ? String(e.manDays) : '',
        e.paymentMethod === 'tiền_mặt' ? t('Tiền mặt') : t('Chuyển khoản'),
        e.status === 'đã_xác_minh' ? t('Đã xác minh') : t('Cần kiểm tra'),
        e.note
      ])
  };
}

export function buildBvaSheet(totals: CategoryTotal[]): Sheet {
  return {
    name: 'BVA',
    headers: [
      t('Hạng mục'),
      t('Dự toán (VND)'),
      t('Thực chi (VND)'),
      t('Còn lại (VND)'),
      t('% Đã dùng'),
      t('Số khoản')
    ],
    rows: totals.map((row) => [
      categoryLabel(row.category),
      money(row.budget),
      money(row.total),
      money(row.remaining),
      row.usedPct == null ? '' : row.usedPct.toFixed(1),
      String(row.count)
    ])
  };
}

export function buildVendorSheet(expenses: Expense[], quotes: VendorQuotation[]): Sheet {
  const paid = new Map<string, { total: number; count: number }>();
  for (const e of expenses) {
    if (e.deletedAt) continue;
    const cur = paid.get(e.merchant) ?? { total: 0, count: 0 };
    cur.total += e.amount;
    cur.count += 1;
    paid.set(e.merchant, cur);
  }

  const contracted = new Map<string, number>();
  for (const q of quotes) {
    if (q.status !== 'signed') continue;
    contracted.set(q.vendorName, (contracted.get(q.vendorName) ?? 0) + q.amount);
  }

  // Union of both sides: a vendor with a signed contract but no payments yet
  // is exactly the row a site manager is looking for.
  const names = [...new Set([...paid.keys(), ...contracted.keys()])];

  return {
    name: t('Nhà Cung Cấp'),
    headers: [
      t('Nhà cung cấp'),
      t('Hợp đồng (VND)'),
      t('Đã trả (VND)'),
      t('Còn lại (VND)'),
      t('Số khoản')
    ],
    rows: names
      .map((name) => {
        const p = paid.get(name) ?? { total: 0, count: 0 };
        const c = contracted.get(name) ?? 0;
        return { name, c, p };
      })
      .sort((a, b) => b.p.total - a.p.total)
      .map(({ name, c, p }) => [
        name,
        money(c),
        money(p.total),
        money(c - p.total),
        String(p.count)
      ])
  };
}

// ---------------------------------------------------------------------------
// Serialisation
// ---------------------------------------------------------------------------

/**
 * RFC 4180 quoting. A Vietnamese vendor name containing a comma, or a note
 * containing a line break, silently corrupts every following column without
 * this -- and the predecessor's export did exactly that, because it joined
 * raw values with commas.
 */
function csvCell(v: string): string {
  return /[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

/** Tabs cannot be escaped, so they are replaced rather than quoted. */
function tsvCell(v: string): string {
  return v.replace(/[\t\r\n]+/g, ' ');
}

export function sheetToDelimited(sheet: Sheet, format: 'csv' | 'tsv'): string {
  const sep = format === 'csv' ? ',' : '\t';
  const cell = format === 'csv' ? csvCell : tsvCell;
  return [sheet.headers, ...sheet.rows].map((r) => r.map(cell).join(sep)).join('\n');
}

/**
 * Trigger a download in the browser.
 *
 * CSV gets a UTF-8 BOM. Without it Excel on Windows reads the file as the
 * system codepage and every Vietnamese diacritic turns to mojibake -- "Phần
 * Thô" becomes "Pháº§n ThÃ´". Numbers survive; the words do not. This matters
 * more here than in most apps because the whole ledger is Vietnamese.
 */
export function downloadFile(filename: string, content: BlobPart, mime: string): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  // Revoke on the next tick: revoking synchronously can cancel the download
  // in some browsers before it has started reading the blob.
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function exportDelimited(
  sheet: Sheet,
  format: 'csv' | 'tsv',
  projectName: string
): void {
  const text = sheetToDelimited(sheet, format);
  const slug = projectName.replace(/[^\p{L}\p{N}]+/gu, '_').slice(0, 40) || 'cong_trinh';
  if (format === 'csv') {
    downloadFile(
      `${slug}_${sheet.name}_${ymd(new Date())}.csv`,
      '﻿' + text, // BOM, see downloadFile
      'text/csv;charset=utf-8'
    );
  } else {
    downloadFile(
      `${slug}_${sheet.name}_${ymd(new Date())}.tsv`,
      text,
      'text/tab-separated-values;charset=utf-8'
    );
  }
}

/**
 * Multi-sheet .xlsx. Loaded on demand: the xlsx library is ~400KB, which is
 * most of a jobsite phone's patience on a 3G connection, and the ledger
 * itself must open fast. Nobody exports on first paint.
 *
 * THIS MODULE WRITES WORKBOOKS. IT MUST NEVER READ ONE.
 * -----------------------------------------------------
 * `npm audit` reports two unfixable highs against xlsx@0.18.5 and will keep
 * doing so: SheetJS left the npm registry, so npm's copy is frozen at the
 * 2022 release while the fixes landed in 0.19.3 and 0.20.2 on the vendor's
 * own CDN. That is why the report says "no fix available".
 *
 * Neither advisory is reachable from here, and the reason is the direction
 * of travel. Both are in the PARSING path:
 *
 *   GHSA-4r6h-8v6p-xvw6  prototype pollution  CVSS AV:L/AC:L/PR:N/UI:R/...
 *   GHSA-5pgg-2g8v-p4x9  ReDoS                CVSS AV:N/AC:L/PR:N/UI:N/A:H
 *
 * The first needs local access and user interaction -- somebody opening a
 * crafted workbook. The second is the familiar shape of a parser fed hostile
 * input. This file only ever calls book_new, aoa_to_sheet, book_append_sheet
 * and write, over rows this app generated from its own database, in the
 * user's browser, when they press Export.
 *
 * So the mitigation is a constraint, not a version bump: do not introduce a
 * SheetJS parse call here or anywhere else. The moment this app reads a
 * workbook somebody else supplied, both advisories become live and the
 * library has to move to the SheetJS CDN build (0.20.3+) or be replaced.
 * `expenseExport.test.ts` asserts the constraint so it cannot be
 * reintroduced quietly.
 */
export async function exportXlsx(sheets: Sheet[], projectName: string): Promise<void> {
  const XLSX = await import('xlsx');
  const wb = XLSX.utils.book_new();

  for (const sheet of sheets) {
    const ws = XLSX.utils.aoa_to_sheet([sheet.headers, ...sheet.rows]);
    // Sheet names are capped at 31 chars by the format itself.
    XLSX.utils.book_append_sheet(wb, ws, sheet.name.slice(0, 31));
  }

  const out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  const slug = projectName.replace(/[^\p{L}\p{N}]+/gu, '_').slice(0, 40) || 'cong_trinh';
  downloadFile(
    `${slug}_${ymd(new Date())}.xlsx`,
    out,
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  );
}

/** Clipboard TSV, for pasting straight into Google Sheets. */
/**
 * Print, or save as PDF via the browser's print dialog.
 *
 * The predecessor called `window.print()` on the live page, which prints the
 * app: nav bars, buttons, a ledger clipped to whatever was on screen. This
 * renders the same rows into a standalone document instead, so what comes out
 * is a table somebody can hand to an accountant.
 *
 * Uses a hidden iframe rather than window.open: a popup blocker will silently
 * swallow the window, and the failure looks like the button not working.
 *
 * Values are HTML-escaped. They come from OCR of whatever a receipt header
 * said, so a merchant name containing `<` would otherwise break the document.
 */
export function printSheets(sheets: Sheet[], projectName: string): void {
  const esc = (v: string) =>
    v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

  const tables = sheets
    .map(
      (sheet) => `
        <h2>${esc(sheet.name)}</h2>
        <table>
          <thead><tr>${sheet.headers.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead>
          <tbody>
            ${sheet.rows
              .map(
                (r) =>
                  `<tr>${r
                    .map((c, i) => {
                      // Right-align anything the header marks as money or a
                      // count, so columns line up on paper.
                      const numeric = /VND|\(₫\)|Số lượng|Số khoản|Quantity|Entries|Count|%/i.test(sheet.headers[i] ?? '');
                      return `<td${numeric ? ' class="n"' : ''}>${esc(c)}</td>`;
                    })
                    .join('')}</tr>`
              )
              .join('')}
          </tbody>
        </table>`
    )
    .join('');

  const html = `<!doctype html>
<html lang="${getLanguage()}"><head><meta charset="utf-8">
<title>${esc(projectName)} — ${ymd(new Date())}</title>
<style>
  @page { margin: 14mm; }
  body { font: 11px/1.45 system-ui, -apple-system, sans-serif; color: #1c1c1a; }
  h1 { font-size: 16px; margin: 0 0 2px; }
  .meta { font-size: 10px; color: #6b685f; margin-bottom: 14px; }
  h2 { font-size: 12px; margin: 16px 0 5px; text-transform: uppercase; letter-spacing: .06em; }
  table { width: 100%; border-collapse: collapse; page-break-inside: auto; }
  th { text-align: left; font-size: 9px; text-transform: uppercase; letter-spacing: .05em;
       color: #4c4a44; border-bottom: 1.5px solid #1c1c1a; padding: 4px 6px; }
  td { padding: 4px 6px; border-bottom: .5px solid #cfcabc; vertical-align: top; }
  td.n { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
  tr { page-break-inside: avoid; }
  thead { display: table-header-group; }
</style></head>
<body>
  <h1>${esc(projectName)}</h1>
  <div class="meta">${t('Xuất ngày')} ${ymd(new Date())} · Build Ops</div>
  ${tables}
</body></html>`;

  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;';
  document.body.appendChild(frame);

  const doc = frame.contentDocument;
  if (!doc) {
    frame.remove();
    console.warn('Could not open a print document.');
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
  // Give the document a tick to lay out before the dialog opens, then clean
  // up well after — removing the frame while the dialog is open cancels it.
  setTimeout(() => {
    win.focus();
    win.print();
    setTimeout(() => frame.remove(), 60_000);
  }, 150);
}

export async function copyAsTsv(sheet: Sheet): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(sheetToDelimited(sheet, 'tsv'));
    return true;
  } catch {
    return false;
  }
}
