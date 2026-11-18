import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  buildBvaSheet,
  buildLedgerSheet,
  buildVendorSheet,
  sheetToDelimited,
  type Sheet
} from './expenseExport';
import type { CategoryTotal } from './expenseMath';
import type { Expense, VendorQuotation } from './expenses';

/**
 * Export is where bad escaping does its damage quietly: the file opens, the
 * columns look plausible, and one row is wrong. The predecessor's export
 * joined raw values with commas, so a vendor named "CTY CP SẮT, THÉP" shifted
 * every column after it by one. These tests exist to keep that fixed.
 */

const expense = (o: Partial<Expense> = {}): Expense => ({
  id: 'e1',
  projectId: 'p1',
  date: '2026-11-01',
  amount: 0,
  category: 'chi_phí_khác',
  merchant: 'X',
  note: '',
  paymentMethod: 'tiền_mặt',
  status: 'cần_kiểm_tra',
  createdAt: '2026-11-01T00:00:00Z',
  updatedAt: '2026-11-01T00:00:00Z',
  ...o
});

const quote = (o: Partial<VendorQuotation>): VendorQuotation => ({
  id: 'q1',
  projectId: 'p1',
  vendorName: 'V',
  title: 'Hợp đồng',
  category: 'phần_thô_vật_tư',
  amount: 0,
  status: 'signed',
  date: '2026-11-01',
  createdAt: '2026-11-01T00:00:00Z',
  ...o
});

const sheet = (rows: string[][], headers = ['a', 'b']): Sheet => ({ name: 's', headers, rows });
const body = (text: string) => text.split('\n').slice(1);

describe('sheetToDelimited — CSV', () => {
  it('quotes a value containing a comma', () => {
    expect(body(sheetToDelimited(sheet([['CTY CP SẮT, THÉP', '1000']]), 'csv'))[0]).toBe(
      '"CTY CP SẮT, THÉP",1000'
    );
  });

  it('doubles embedded quotes, per RFC 4180', () => {
    expect(body(sheetToDelimited(sheet([['say "hi"']], ['a']), 'csv'))[0]).toBe('"say ""hi"""');
  });

  it('keeps a value with a newline as one record', () => {
    const out = sheetToDelimited(sheet([['line1\nline2', '9']]), 'csv');
    expect(out).toContain('"line1\nline2",9');
    // Header + the two physical lines of a single logical record.
    expect(out.split('\n')).toHaveLength(3);
  });

  it('leaves a plain value unquoted', () => {
    expect(body(sheetToDelimited(sheet([['plain']], ['a']), 'csv'))[0]).toBe('plain');
  });

  it('emits the header row first', () => {
    expect(sheetToDelimited(sheet([['1', '2']]), 'csv').split('\n')[0]).toBe('a,b');
  });
});

describe('sheetToDelimited — TSV', () => {
  it('replaces tabs rather than quoting them, since TSV cannot escape a tab', () => {
    expect(body(sheetToDelimited(sheet([['has\ttab', '2']]), 'tsv'))[0]).toBe('has tab\t2');
  });

  it('flattens newlines so a record stays on one line', () => {
    const out = sheetToDelimited(sheet([['line1\nline2', '2']]), 'tsv');
    expect(out.split('\n')).toHaveLength(2);
  });
});

describe('buildLedgerSheet', () => {
  const ledger = buildLedgerSheet([
    expense({ amount: 1_610_000, merchant: 'A', quantity: 30, unit: 'bao', unitCost: 50_000 }),
    expense({ amount: 99, merchant: 'gone', deletedAt: '2026-11-02' })
  ]);

  it('excludes soft-deleted rows', () => {
    expect(ledger.rows).toHaveLength(1);
    expect(ledger.rows[0][1]).toBe('A');
  });

  it('writes the amount as a bare integer a spreadsheet will parse as a number', () => {
    expect(ledger.rows[0][4]).toBe('1610000');
  });

  it('keeps every row the same width as the header', () => {
    for (const row of ledger.rows) expect(row).toHaveLength(ledger.headers.length);
  });

  it('leaves optional numeric fields blank rather than writing 0', () => {
    const bare = buildLedgerSheet([expense({ amount: 1 })]);
    expect(bare.rows[0][5]).toBe(''); // quantity
    expect(bare.rows[0][7]).toBe(''); // unit cost
    expect(bare.rows[0][8]).toBe(''); // man-days
  });
});

describe('buildVendorSheet', () => {
  const vendors = buildVendorSheet(
    [
      expense({ merchant: 'Holcim', amount: 3_000_000 }),
      expense({ merchant: 'Holcim', amount: 1_000_000 }),
      expense({ merchant: 'Holcim', amount: 500_000, deletedAt: '2026-11-02' })
    ],
    [
      quote({ vendorName: 'Holcim', amount: 10_000_000, status: 'signed' }),
      quote({ vendorName: 'Draft Co', amount: 5_000_000, status: 'draft' }),
      quote({ vendorName: 'NoPay Ltd', amount: 2_000_000, status: 'signed' })
    ]
  );
  const holcim = vendors.rows.find((r) => r[0] === 'Holcim')!;

  it('sums payments per vendor, ignoring deleted rows', () => {
    expect(holcim[2]).toBe('4000000');
  });

  it('reports contract minus paid', () => {
    expect(holcim[1]).toBe('10000000');
    expect(holcim[3]).toBe('6000000');
  });

  it('lists a signed vendor with no payments yet', () => {
    // Exactly the row a site manager is looking for.
    const unpaid = vendors.rows.find((r) => r[0] === 'NoPay Ltd');
    expect(unpaid).toBeDefined();
    expect(unpaid![2]).toBe('0');
  });

  it('excludes a draft quotation from the contract total', () => {
    expect(vendors.rows.find((r) => r[0] === 'Draft Co')).toBeUndefined();
  });

  it('reconciles by exact string, so a case difference is a different vendor', () => {
    // Deliberate: there is no vendor table and no id, because invoices arrive
    // by OCR with whatever the receipt header says. The quotation form warns
    // on a near-miss precisely because this does not fuzzy-match.
    const split = buildVendorSheet(
      [expense({ merchant: 'HOLCIM', amount: 1_000_000 })],
      [quote({ vendorName: 'Holcim', amount: 9_000_000 })]
    );
    expect(split.rows.map((r) => r[0]).sort()).toEqual(['HOLCIM', 'Holcim']);
  });
});

describe('buildBvaSheet', () => {
  const line = (o: Partial<CategoryTotal>): CategoryTotal => ({
    category: 'pháp_lý',
    total: 0,
    count: 0,
    budget: 0,
    remaining: 0,
    usedPct: null,
    ...o
  });

  it('preserves a negative remaining for an over-budget category', () => {
    const out = buildBvaSheet([
      line({ total: 5_000_000, count: 2, budget: 4_000_000, remaining: -1_000_000, usedPct: 125 })
    ]);
    expect(out.rows[0][3]).toBe('-1000000');
  });

  it('writes percent used to one decimal place', () => {
    expect(buildBvaSheet([line({ usedPct: 125 })]).rows[0][4]).toBe('125.0');
  });

  it('leaves percent used blank where there is no budget', () => {
    expect(buildBvaSheet([line({ total: 1, count: 1, remaining: -1 })]).rows[0][4]).toBe('');
  });
});

describe('xlsx stays write-only', () => {
  /**
   * `npm audit` reports two unfixable highs against xlsx@0.18.5 — SheetJS
   * left the npm registry, so npm's copy is frozen while the fixes landed on
   * the vendor's own CDN. Both advisories are in the PARSING path
   * (GHSA-4r6h-8v6p-xvw6 is AV:L/UI:R, a crafted workbook somebody opens;
   * GHSA-5pgg-2g8v-p4x9 is a ReDoS on hostile input), and this app only ever
   * writes workbooks from rows it generated itself.
   *
   * That makes the mitigation a constraint rather than a version, which is
   * exactly the kind of thing that gets undone by a later well-meaning
   * change. So it is asserted rather than left in a comment: the day someone
   * adds "import an xlsx of last month's expenses", this test fails and the
   * library has to be upgraded or replaced first.
   */
  const source = readFileSync(new URL('./expenseExport.ts', import.meta.url), 'utf8');

  it.each(['XLSX.read', 'readFile', 'read_file', 'XLSX.stream'])(
    'does not call %s',
    (api) => {
      // Strip comments first: this very constraint is described in them.
      const code = source
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/(^|[^:])\/\/.*$/gm, '$1');
      expect(code).not.toContain(api);
    }
  );

  it('imports xlsx only as a dynamic import, keeping it out of the main bundle', () => {
    expect(source).toContain("await import('xlsx')");
    expect(source).not.toMatch(/^import .* from 'xlsx'/m);
  });
});
