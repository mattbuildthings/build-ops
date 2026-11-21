import { describe, expect, it } from 'vitest';
import { buildVendors, contactDisplayName, groupForCategory, linkLabel, recentVendorActivity, safeLink, vendorMatches } from './vendors';
import type { ProjectContact } from './types';
import type { Expense, VendorQuotation } from './expenses';

const ex = (merchant: string, category: any, amount: number, date: string, extra: Partial<Expense> = {}): Expense =>
  ({ id: `${merchant}-${date}-${amount}`, projectId: 'p', date, amount, category, merchant, note: '', paymentMethod: 'tiền_mặt',
     status: 'đã_xác_minh', createdAt: `${date}T01:00:00Z`, updatedAt: '', ...extra }) as Expense;
const q = (vendorName: string, category: any, amount: number, status: 'signed' | 'draft', date: string): VendorQuotation =>
  ({ id: `${vendorName}-${date}`, projectId: 'p', vendorName, title: '', category, amount, status, date, createdAt: `${date}T02:00:00Z` }) as VendorQuotation;

describe('groupForCategory', () => {
  it('maps labour, materials, fixtures and everything else', () => {
    expect(groupForCategory('phần_thô_nhân_công')).toBe('crew');
    expect(groupForCategory('hoàn_thiện_vật_tư')).toBe('materials');
    expect(groupForCategory('nội_thất_thiết_bị')).toBe('ffe');
    expect(groupForCategory('pháp_lý')).toBe('other');
  });
});

describe('buildVendors', () => {
  const vendors = buildVendors(
    [
      ex('Phú Thịnh', 'phần_thô_nhân_công', 300, '2026-11-10', { manDays: 14 }),
      ex('Phú Thịnh', 'phần_thô_nhân_công', 200, '2026-11-12', { manDays: 9 }),
      ex('Phú Thịnh', 'pháp_lý', 1, '2026-11-13'),
      ex('Deleted Co', 'pháp_lý', 50, '2026-11-14', { deletedAt: '2026-11-15' })
    ],
    [q('Phú Thịnh', 'phần_thô_nhân_công', 400, 'signed', '2026-11-01'), q('An Phát', 'phần_thô_vật_tư', 210, 'draft', '2026-11-16')]
  );

  it('derives one vendor per exact name, ignoring deleted invoices', () => {
    expect(vendors.map((v) => v.name)).toEqual(['An Phát', 'Phú Thịnh']);
  });

  it('totals paid, signed contracts, drafts, man-days and flags overpayment', () => {
    const pt = vendors.find((v) => v.name === 'Phú Thịnh')!;
    expect(pt).toMatchObject({ group: 'crew', paid: 501, invoiceCount: 3, contracted: 400, remaining: -101, overContract: true, manDays: 23 });
    const ap = vendors.find((v) => v.name === 'An Phát')!;
    expect(ap).toMatchObject({ group: 'materials', paid: 0, contracted: 0, quoted: 210, overContract: false });
  });
});

describe('recentVendorActivity', () => {
  it('mixes invoices and quotations, newest first, limited', () => {
    const out = recentVendorActivity(
      [ex('A', 'pháp_lý', 1, '2026-11-10'), ex('B', 'pháp_lý', 2, '2026-11-18')],
      [q('C', 'pháp_lý', 3, 'draft', '2026-11-15')],
      2
    );
    expect(out.map((x) => `${x.kind}:${x.vendor}`)).toEqual(['invoice:B', 'quote:C']);
  });
});

const contact = (name: string, extra: Partial<ProjectContact> = {}): ProjectContact =>
  ({ id: `c-${name}`, project_id: 'p', name, created_at: '2026-11-21T00:00:00Z', ...extra }) as ProjectContact;

describe('partners (project_contacts) in the vendor list', () => {
  it('shows the note after the name', () => {
    expect(contactDisplayName({ name: 'Bob Vu', role: 'Paint' })).toBe('Bob Vu (Paint)');
    expect(contactDisplayName({ name: 'Bob Vu', role: '  ' })).toBe('Bob Vu');
  });

  it('merges a partner with invoices under the same exact name, and lists one with none', () => {
    const vs = buildVendors(
      [ex('Bob Vu', 'hoàn_thiện_nhân_công', 500, '2026-11-10')],
      [],
      [contact('Bob Vu', { role: 'Paint', kind: 'materials' }), contact('Sơn Hà', { kind: 'materials', role: 'Sơn nước' })]
    );
    const bob = vs.find((v) => v.name === 'Bob Vu')!;
    expect(bob).toMatchObject({ displayName: 'Bob Vu (Paint)', group: 'materials', paid: 500, invoiceCount: 1 });
    expect(vs.find((v) => v.name === 'Sơn Hà')).toMatchObject({ paid: 0, invoiceCount: 0, group: 'materials' });
  });

  it('searches name, note and phone, ignoring accents and spaces', () => {
    const [son] = buildVendors([], [], [contact('Sơn Hà', { role: 'Sơn nước', phone: '0903 123 456' })]);
    expect(vendorMatches(son, 'son ha')).toBe(true);
    expect(vendorMatches(son, 'nuoc')).toBe(true);
    expect(vendorMatches(son, '0903123')).toBe(true);
    expect(vendorMatches(son, 'paint')).toBe(false);
  });
});

describe('safeLink', () => {
  it('accepts web links, adds https to a bare domain, rejects anything else', () => {
    expect(safeLink('https://facebook.com/bobvu')).toBe('https://facebook.com/bobvu');
    expect(safeLink('shopee.vn/son-ha')).toBe('https://shopee.vn/son-ha');
    expect(safeLink('javascript:alert(1)')).toBeNull();
    expect(safeLink('data:text/html,x')).toBeNull();
    expect(safeLink('not a link')).toBeNull();
    expect(linkLabel('https://www.facebook.com/bobvu')).toBe('facebook.com');
  });
});
