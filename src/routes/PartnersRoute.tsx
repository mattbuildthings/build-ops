import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ChevronDown, ExternalLink, FilePlus, HardHat, Pencil, Phone, Search, Trash2, UserPlus, Users } from 'lucide-react';
import type { Project, ProjectContact, UserProfile } from '../lib/types';
import { fetchExpenses, fetchVendorQuotations, formatVnd, formatVndCompact, type Expense, type VendorQuotation } from '../lib/expenses';
import { buildVendors, linkLabel, safeLink, vendorMatches, VENDOR_GROUPS, type VendorGroup } from '../lib/vendors';
import { PartnerFormModal } from '../components/PartnerFormModal';
import { deleteContact, fetchContacts } from '../lib/inboxData';
import { categoryLabel } from '../lib/expenseLabels';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { StatTile } from '../components/ui/StatTile';
import { QuotationFormModal } from '../components/QuotationFormModal';
import { getLanguage, t } from '../lib/i18n';

/**
 * Đối Tác — everyone the project deals with, in one list.
 *
 * A partner card comes from any of three places, merged by exact name: an
 * invoice merchant, a quotation vendor, or a partner record added by hand
 * ("Thêm đối tác", project_contacts). The hand-added record supplies what
 * invoices cannot: a note on what they sell ("Bob Vu (Paint)"), a type, a
 * phone number and a link. Search covers name, note and phone. Grouped into
 * the old app's four types, which map onto the nine budget categories
 * (lib/vendors.ts), so Đối Tác and Tài Chính always reconcile.
 */

interface PartnersRouteProps {
  activeProject: Project | null;
  profile: UserProfile | null;
  onGoToProjects: () => void;
  onOpenExpense?: (expenseId: string) => void;
}

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase())
    .join('') || '?';

export const PartnersRoute: React.FC<PartnersRouteProps> = ({ activeProject, profile, onGoToProjects, onOpenExpense }) => {
  const projectId = activeProject?.id ?? null;
  const canWrite = profile?.role === 'admin' || profile?.role === 'user';
  const en = getLanguage() === 'en';

  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [quotes, setQuotes] = useState<VendorQuotation[]>([]);
  const [contacts, setContacts] = useState<ProjectContact[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [group, setGroup] = useState<VendorGroup | 'all'>('all');
  const [open, setOpen] = useState<string | null>(null);
  const [quoteForm, setQuoteForm] = useState<{ vendor?: string; existing?: VendorQuotation } | null>(null);
  const [partnerForm, setPartnerForm] = useState<{ existing?: ProjectContact; lockedName?: string; defaultKind?: VendorGroup } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!projectId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    const [e, q, c] = await Promise.all([fetchExpenses(projectId), fetchVendorQuotations(projectId), fetchContacts(projectId)]);
    setExpenses(e);
    setQuotes(q);
    setContacts(c);
    setLoading(false);
  }, [projectId]);

  useEffect(() => {
    void load();
  }, [load]);

  const vendors = useMemo(() => buildVendors(expenses, quotes, contacts), [expenses, quotes, contacts]);
  const visible = vendors.filter((v) => (group === 'all' || v.group === group) && vendorMatches(v, search));
  const totalPaid = vendors.reduce((s, v) => s + v.paid, 0);
  const overCount = vendors.filter((v) => v.overContract).length;
  const groupLabel = (g: VendorGroup) => {
    const x = VENDOR_GROUPS.find((y) => y.id === g)!;
    return en ? x.en : t(x.vi);
  };

  /** Removes the partner record only; their invoices and quotes stay. */
  const removeContact = async (c: ProjectContact) => {
    if (!window.confirm(`${t('Xóa thông tin đối tác')} ${c.name}? ${t('Hóa đơn và báo giá vẫn được giữ.')}`)) return;
    try {
      await deleteContact(c.id);
      void load();
    } catch (err: any) {
      setError(t('Không xóa được: ') + (err.message || ''));
    }
  };

  if (!activeProject) {
    return (
      <div className="px-4 py-10 text-center">
        <Users className="w-10 h-10 mx-auto text-ink-faint" />
        <h2 className="font-display text-xl uppercase tracking-wide text-ink mt-3">{t('Chưa chọn công trình')}</h2>
        <Button variant="primary" size="sm" className="mt-4" onClick={onGoToProjects}>{t('Chọn công trình')}</Button>
      </div>
    );
  }

  return (
    <div className="w-full max-w-lg mx-auto px-5 pt-5 pb-24 lg:max-w-[1180px] lg:mx-0 lg:px-5 lg:pt-5 lg:pb-10 space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="hidden lg:block">
          <h1 className="text-xl font-bold text-ink tracking-tight">{t('Đối Tác')}</h1>
          <p className="text-sm text-ink-faint mt-0.5">
            {activeProject.name} · {t('nhà cung cấp, thầu, thợ & đội thi công')}
          </p>
        </div>
        {canWrite && (
          <div className="flex gap-2 flex-wrap">
            <Button variant="secondary" size="sm" onClick={() => setQuoteForm({})} icon={<FilePlus className="w-4 h-4" />}>
              {t('Thêm báo giá / hợp đồng')}
            </Button>
            <Button variant="secondary" size="sm" onClick={() => setPartnerForm({})} icon={<UserPlus className="w-4 h-4" />}>
              {t('Thêm đối tác')}
            </Button>
          </div>
        )}
      </div>

      {error && <p className="text-sm text-danger">{error}</p>}

      {loading ? (
        <p className="text-sm text-ink-faint py-8 text-center">{t('Đang tải…')}</p>
      ) : (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-3 gap-2.5">
            <StatTile small label={t('Tổng đã trả')} value={formatVndCompact(totalPaid, en ? 'en' : 'vi')} sub={`${vendors.length} ${t('đối tác')}`} />
            <StatTile small label={t('Hợp đồng đã ký')} value={formatVndCompact(vendors.reduce((s, v) => s + v.contracted, 0), en ? 'en' : 'vi')} tone="info" />
            <StatTile small className="col-span-2 lg:col-span-1" label={t('Vượt hợp đồng')} value={`${overCount}`} tone={overCount > 0 ? 'crit' : 'neutral'} sub={t('đối tác')} />
          </div>

          <div className="bg-card border border-border rounded-[16px] p-3 space-y-3">
            <div className="relative">
              <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-ink-faint pointer-events-none" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={t('Tìm tên, sản phẩm, SĐT…')}
                aria-label={t('Tìm đối tác')}
                className="field w-full pl-9 pr-3 py-2.5 text-sm"
              />
            </div>
            <div className="flex flex-wrap gap-1.5">
              {([['all', `${t('Tất cả')} (${vendors.length})`]] as Array<[VendorGroup | 'all', string]>)
                .concat(VENDOR_GROUPS.map((g) => [g.id, `${groupLabel(g.id)} (${vendors.filter((v) => v.group === g.id).length})`]))
                .map(([id, label]) => (
                  <button
                    key={id}
                    onClick={() => setGroup(id)}
                    className={`rounded-full border px-3 py-1.5 text-xs font-semibold transition cursor-pointer ${
                      group === id ? 'bg-accent border-accent text-accent-ink' : 'bg-paper border-border-subtle text-ink-soft hover:border-border-strong'
                    }`}
                  >
                    {label}
                  </button>
                ))}
            </div>
          </div>

          {visible.length === 0 ? (
            <div className="bg-card border border-dashed border-border-subtle rounded-[12px] p-8 text-center text-sm text-ink-faint">
              {vendors.length === 0
                ? t('Chưa có đối tác nào. Bấm "Thêm đối tác", hoặc đối tác sẽ tự xuất hiện khi lưu hóa đơn / nhập báo giá.')
                : t('Không có đối tác nào khớp bộ lọc.')}
            </div>
          ) : (
            <ul className="grid grid-cols-1 lg:grid-cols-2 gap-2.5 items-start">
              {visible.map((v) => {
                const isOpen = open === v.name;
                const pct = v.contracted > 0 ? Math.min(100, (v.paid / v.contracted) * 100) : 0;
                return (
                  <li key={v.name} className={`min-w-0 bg-card border rounded-[12px] shadow-sm ${v.overContract ? 'border-danger' : 'border-border-subtle'}`}>
                    <div className="p-3.5">
                      <div className="flex items-center gap-3 mb-2.5">
                        <span className="w-9 h-9 rounded-[8px] bg-accent-soft text-accent font-bold text-sm grid place-items-center shrink-0">
                          {initials(v.name)}
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="font-bold text-ink truncate" title={v.displayName}>
                            {v.name}
                            {v.contact?.role?.trim() && <span className="font-semibold text-accent"> ({v.contact.role.trim()})</span>}
                          </p>
                          <p className="text-xs text-ink-faint">
                            {groupLabel(v.group)} · {v.invoiceCount} {t('hóa đơn')}
                            {v.quotes.length > 0 && ` · ${v.quotes.length} ${t('báo giá')}`}
                          </p>
                        </div>
                        {v.overContract && <Badge tone="danger">{t('Vượt HĐ')}</Badge>}
                        {canWrite && (
                          <div className="flex gap-1 shrink-0">
                            <button
                              className="icon-btn icon-btn-sm"
                              aria-label={v.contact ? t('Sửa đối tác') : t('Thêm thông tin đối tác')}
                              title={v.contact ? t('Sửa đối tác') : t('Thêm thông tin (ghi chú, loại, điện thoại, link)')}
                              onClick={() =>
                                setPartnerForm(
                                  v.contact
                                    ? { existing: v.contact }
                                    : { lockedName: v.name, defaultKind: v.group }
                                )
                              }
                            >
                              <Pencil className="w-4 h-4" />
                            </button>
                            {v.contact && (
                              <button className="icon-btn icon-btn-sm hover:text-danger" aria-label={t('Xóa thông tin đối tác')} onClick={() => removeContact(v.contact!)}>
                                <Trash2 className="w-4 h-4" />
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                      {(v.contact?.phone || safeLink(v.contact?.link)) && (
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 mb-2.5 text-sm">
                          {v.contact?.phone && (
                            <a
                              href={`tel:${v.contact.phone.replace(/[^\d+]/g, '')}`}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-accent-soft text-accent font-semibold text-xs hover:bg-accent hover:text-accent-ink transition"
                              title={t('Gọi điện')}
                            >
                              <Phone className="w-3.5 h-3.5 shrink-0" />
                              <span>{v.contact.phone}</span>
                            </a>
                          )}
                          {safeLink(v.contact?.link) && (
                            <a
                              href={safeLink(v.contact?.link)!}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="flex items-center gap-1.5 font-semibold text-accent hover:underline min-w-0 text-xs"
                            >
                              <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                              <span className="truncate">{linkLabel(safeLink(v.contact?.link)!)}</span>
                            </a>
                          )}
                        </div>
                      )}
                      <dl className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-0.5 text-sm">
                        <dt className="text-ink-faint">{t('Giá trị hợp đồng')}</dt>
                        <dd className="font-mono tabular-nums text-right">{v.contracted > 0 ? formatVnd(v.contracted) : '—'}</dd>
                        <dt className="text-ink-faint">{t('Đã trả')}</dt>
                        <dd className={`font-mono tabular-nums text-right font-bold ${v.overContract ? 'text-danger' : 'text-ink'}`}>{formatVnd(v.paid)}</dd>
                        {v.contracted > 0 && (
                          <>
                            <dt className="text-ink-faint">{t('Còn lại')}</dt>
                            <dd className={`font-mono tabular-nums text-right ${v.remaining < 0 ? 'text-danger' : 'text-ink'}`}>{formatVnd(v.remaining)}</dd>
                          </>
                        )}
                        {v.quoted > 0 && (
                          <>
                            <dt className="text-ink-faint">{t('Báo giá nháp')}</dt>
                            <dd className="font-mono tabular-nums text-right text-ink-soft">{formatVnd(v.quoted)}</dd>
                          </>
                        )}
                      </dl>
                      {v.contracted > 0 && (
                        <div className="h-1.5 rounded-full bg-card-alt overflow-hidden mt-2.5">
                          <span className={`block h-full rounded-full ${v.overContract ? 'bg-danger' : 'bg-accent'}`} style={{ width: `${pct}%` }} />
                        </div>
                      )}
                      <div className="flex items-center justify-between mt-2.5 gap-2">
                        <span className="text-xs text-ink-faint flex items-center gap-1">
                          {v.manDays > 0 && (<><HardHat className="w-3.5 h-3.5" />{v.manDays} {t('công')}</>)}
                        </span>
                        <Button variant="secondary" size="sm" onClick={() => setOpen(isOpen ? null : v.name)} icon={<ChevronDown className={`w-4 h-4 transition ${isOpen ? 'rotate-180' : ''}`} />}>
                          {isOpen ? t('Thu gọn') : t('Xem lịch sử')}
                        </Button>
                      </div>
                    </div>
                    {isOpen && (
                      <div className="border-t border-border bg-paper-soft p-3.5 space-y-3 rounded-b-[16px]">
                        <div>
                          <div className="flex items-center justify-between mb-1.5">
                            <p className="text-xs font-bold text-ink-soft uppercase tracking-wider">{t('Báo giá & hợp đồng')}</p>
                            {canWrite && (
                              <button className="text-xs font-semibold text-accent cursor-pointer" onClick={() => setQuoteForm({ vendor: v.name })}>+ {t('Thêm')}</button>
                            )}
                          </div>
                          {v.quotes.length === 0 ? (
                            <p className="text-sm text-ink-faint">—</p>
                          ) : (
                            <ul className="divide-y divide-border bg-paper border border-border rounded-[12px] overflow-hidden">
                              {v.quotes.map((q) => (
                                <li key={q.id}>
                                  <button
                                    disabled={!canWrite}
                                    onClick={() => setQuoteForm({ existing: q })}
                                    className="w-full text-left flex justify-between gap-2 px-3 py-2 text-sm hover:bg-card-alt disabled:cursor-default cursor-pointer transition"
                                  >
                                    <span className="min-w-0 truncate">
                                      <span className="font-mono text-xs text-ink-faint mr-2">{q.date}</span>
                                      {q.title || categoryLabel(q.category)}
                                    </span>
                                    <span className="shrink-0 flex items-center gap-2">
                                      <Badge tone={q.status === 'signed' ? 'success' : 'neutral'}>{q.status === 'signed' ? t('Đã ký') : t('Nháp')}</Badge>
                                      <span className="font-mono tabular-nums font-bold">{formatVnd(q.amount)}</span>
                                    </span>
                                  </button>
                                </li>
                              ))}
                            </ul>
                          )}
                        </div>
                        <div>
                          <p className="text-xs font-bold text-ink-soft uppercase tracking-wider mb-1.5">{t('Lịch sử thanh toán')}</p>
                          {v.expenses.length === 0 ? (
                            <p className="text-sm text-ink-faint">{t('Chưa có hóa đơn nào.')}</p>
                          ) : (
                            <ul className="divide-y divide-border bg-paper border border-border rounded-[12px] overflow-hidden">
                              {v.expenses.slice(0, 30).map((e) => (
                                <li key={e.id}>
                                  <button
                                    type="button"
                                    disabled={!onOpenExpense}
                                    onClick={() => onOpenExpense?.(e.id)}
                                    className="w-full text-left flex justify-between items-center gap-2 px-3 py-2 text-sm hover:bg-card-alt disabled:cursor-default cursor-pointer transition"
                                  >
                                    <span className="min-w-0 truncate">
                                      <span className="font-mono text-xs text-ink-faint mr-2">{e.date}</span>
                                      {e.note || categoryLabel(e.category)}
                                    </span>
                                    <span className="font-mono tabular-nums font-bold shrink-0">
                                      {formatVnd(e.amount)}{onOpenExpense ? ' ›' : ''}
                                    </span>
                                  </button>
                                </li>
                              ))}
                            </ul>
                          )}
                        </div>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}

      {partnerForm && projectId && (
        <PartnerFormModal
          projectId={projectId}
          existing={partnerForm.existing}
          lockedName={partnerForm.lockedName}
          defaultKind={partnerForm.defaultKind}
          takenNames={contacts.map((c) => c.name)}
          onClose={() => setPartnerForm(null)}
          onSaved={() => void load()}
        />
      )}

      {quoteForm && projectId && (
        <QuotationFormModal
          projectId={projectId}
          expenses={expenses}
          existing={quoteForm.existing}
          initialVendor={quoteForm.vendor}
          onClose={() => setQuoteForm(null)}
          onSaved={() => void load()}
        />
      )}
    </div>
  );
};
