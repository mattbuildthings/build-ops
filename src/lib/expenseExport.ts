import type { Expense, VendorQuotation } from './expenses';
import type { CategoryTotal } from './expenseMath';
import { CATEGORY_LABELS } from './expenseLabels';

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
    name: 'Chi Phí',
    headers: [
      'Ngày',
      'Nhà cung cấp',
      'Hạng mục',
      'Hạng mục phụ',
      'Số tiền (VND)',
      'Số lượng',
      'Đơn vị',
      'Đơn giá',
      'Công',
      'Thanh toán',
      'Trạng thái',
      'Ghi chú'
    ],
    rows: expenses
      .filter((e) => !e.deletedAt)
      .map((e) => [
        e.date,
        e.merchant,
        CATEGORY_LABELS[e.category],
        e.subCategory ?? '',
        money(e.amount),
        e.quantity != null ? String(e.quantity) : '',
        e.unit ?? '',
        e.unitCost != null ? money(e.unitCost) : '',
        e.manDays != null ? String(e.manDays) : '',
        e.paymentMethod === 'tiền_mặt' ? 'Tiền mặt' : 'Chuyển khoản',
        e.status === 'đã_xác_minh' ? 'Đã xác minh' : 'Cần kiểm tra',
        e.note
      ])
  };
}

export function buildBvaSheet(totals: CategoryTotal[]): Sheet {
  return {
    name: 'BVA',
    headers: ['Hạng mục', 'Dự toán (VND)', 'Thực chi (VND)', 'Còn lại (VND)', '% Đã dùng', 'Số khoản'],
    rows: totals.map((t) => [
      CATEGORY_LABELS[t.category],
      money(t.budget),
      money(t.total),
      money(t.remaining),
      t.usedPct == null ? '' : t.usedPct.toFixed(1),
      String(t.count)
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
    name: 'Nhà Cung Cấp',
    headers: ['Nhà cung cấp', 'Hợp đồng (VND)', 'Đã trả (VND)', 'Còn lại (VND)', 'Số khoản'],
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
export async function copyAsTsv(sheet: Sheet): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(sheetToDelimited(sheet, 'tsv'));
    return true;
  } catch {
    return false;
  }
}
