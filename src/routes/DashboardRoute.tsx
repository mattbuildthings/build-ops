import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  Download,
  FileSpreadsheet,
  Flag,
  GripVertical,
  Image as ImageIcon,
  PieChart,
  Printer,
  Undo2
} from 'lucide-react';
import type { DiaryEntry, Project, ProjectContact, TodoItem, UserProfile } from '../lib/types';
import type { RouteId } from '../components/Navbar';
import type { FinanceTab } from './ExpensesRoute';
import {
  cashPosition,
  committedUnpaid,
  fetchCapitalTransactions,
  fetchCategoryBudgets,
  fetchExpenses,
  fetchProjectFinance,
  fetchVendorQuotations,
  formatVnd,
  formatVndCompact,
  totalsByCategory,
  type CapitalTransaction,
  type CategoryBudgets,
  type Expense,
  type ProjectFinance,
  type VendorQuotation
} from '../lib/expenses';
import {
  buildBvaSheet,
  buildLedgerSheet,
  buildVendorSheet,
  copyAsTsv,
  exportDelimited,
  exportXlsx,
  printSheets
} from '../lib/expenseExport';
import { buildInbox, entryDate, isFlagged, runway, statesFromOrder, togglePriority, type InboxItem, type InboxState } from '../lib/inbox';
import {
  ensureTodosForFlagged,
  fetchContacts,
  fetchInboxStates,
  fetchTodosForEntries,
  saveContact,
  saveInboxStates,
  updateTodo
} from '../lib/inboxData';
import { recentVendorActivity } from '../lib/vendors';
import { displayName } from '../lib/session';
import { useSignedDiaryMedia } from '../lib/diaryMedia';
import { Button } from '../components/ui/Button';
import { Dialog } from '../components/ui/Dialog';
import { WeeklyReportPanel } from '../components/WeeklyReportPanel';
import { dateLocale, getLanguage, t } from '../lib/i18n';

/**
 * Báo Cáo — the project dashboard (designed in the 2026-11-20 preview).
 *
 * Left:  Cần xử lý (the to-do inbox, the main item) and a Tài chính snapshot.
 * Right: the last 5 diary entries and the last 5 invoices / quotations.
 *
 * The inbox is computed (lib/inbox.ts): open to-dos from flagged diary
 * entries, invoices still "cần kiểm tra", and diary drafts left unfiled. Each
 * clears itself when the underlying thing is fixed. People can tick Ưu tiên
 * (pins to the top) and drag to reorder; that order is shared by the team
 * (inbox_item_state). To-dos can be edited: text, who, due date.
 */

interface DashboardRouteProps {
  activeProject: Project | null;
  projects: Project[];
  onSelectProject: (id: string | null) => void;
  profile: UserProfile | null;
  profiles: Record<string, UserProfile>;
  /** All diary entries the user can see (App loads them); scoped here. */
  entries: DiaryEntry[];
  onGoToProjects: () => void;
  onNavigate: (route: RouteId) => void;
  onOpenEntry: (entryId: string) => void;
  onOpenExpense: (expenseId: string) => void;
  onOpenFinance: (tab: FinanceTab) => void;
}

type Filter = 'all' | 'todo' | 'inv' | 'draft';

const kindLabel = (kind: InboxItem['kind']): string =>
  ({
    todo: t('Sự cố'),
    inv: t('Hóa đơn'),
    draft: t('Nhật ký nháp')
  })[kind];
const KIND_STYLE: Record<InboxItem['kind'], { chip: string; edge: string }> = {
  todo: { chip: 'bg-danger-soft text-danger', edge: 'border-l-danger' },
  inv: { chip: 'bg-warning-soft text-warning', edge: 'border-l-warning' },
  draft: { chip: 'bg-info-soft text-info', edge: 'border-l-info' }
};

const ddmm = (d?: string | null) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}` : '');

export const DashboardRoute: React.FC<DashboardRouteProps> = ({
  activeProject,
  projects,
  onSelectProject,
  profile,
  profiles,
  entries,
  onGoToProjects,
  onNavigate,
  onOpenEntry,
  onOpenExpense,
  onOpenFinance
}) => {
  const projectId = activeProject?.id ?? null;
  const canWrite = profile?.role === 'admin' || profile?.role === 'user';

  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [quotes, setQuotes] = useState<VendorQuotation[]>([]);
  const [budgets, setBudgets] = useState<CategoryBudgets>({});
  const [capital, setCapital] = useState<CapitalTransaction[]>([]);
  const [finance, setFinance] = useState<ProjectFinance | null>(null);
  const [contacts, setContacts] = useState<ProjectContact[]>([]);
  const [todos, setTodos] = useState<TodoItem[]>([]);
  const [states, setStates] = useState<InboxState[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadedAt, setLoadedAt] = useState<Date | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [filter, setFilter] = useState<Filter>('all');
  const [editing, setEditing] = useState<string | null>(null);
  const [toast, setToast] = useState<{ msg: string; undo?: () => void } | null>(null);
  const [showWeekly, setShowWeekly] = useState(false);
  const [showExport, setShowExport] = useState(false);
  const [copied, setCopied] = useState(false);

  const projectEntries = useMemo(
    () => (projectId ? entries.filter((e) => e.entry_meta?.project_id === projectId) : []),
    [entries, projectId]
  );
  // Only the ids matter for loading to-dos; a stable string avoids refetching
  // on every parent render.
  const entryIdKey = projectEntries.map((e) => e.id).join(',');

  const load = useCallback(async () => {
    if (!projectId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    const ids = entryIdKey ? entryIdKey.split(',') : [];
    const [e, q, b, c, f, ct, st, td] = await Promise.all([
      fetchExpenses(projectId),
      fetchVendorQuotations(projectId),
      fetchCategoryBudgets(projectId),
      fetchCapitalTransactions(projectId),
      fetchProjectFinance(projectId),
      fetchContacts(projectId),
      fetchInboxStates(projectId),
      fetchTodosForEntries(ids)
    ]);
    // Flagged entries become to-dos here too, not only when someone opens
    // the daily digest -- same row, same unique key, so they cannot double.
    let allTodos = td;
    if (canWrite) {
      const flagged = projectEntries.filter(isFlagged);
      const created = await ensureTodosForFlagged(flagged, td);
      allTodos = [...td, ...created];
    }
    setExpenses(e);
    setQuotes(q);
    setBudgets(b);
    setCapital(c);
    setFinance(f);
    setContacts(ct);
    setStates(st);
    setTodos(allTodos);
    setLoadedAt(new Date());
    setLoading(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, entryIdKey, canWrite]);

  useEffect(() => {
    void load();
  }, [load]);

  const inbox = useMemo(
    () => buildInbox({ entries: projectEntries, todos, expenses, states }),
    [projectEntries, todos, expenses, states]
  );
  const counts = useMemo(
    () => ({
      all: inbox.length,
      todo: inbox.filter((i) => i.kind === 'todo').length,
      inv: inbox.filter((i) => i.kind === 'inv').length,
      draft: inbox.filter((i) => i.kind === 'draft').length
    }),
    [inbox]
  );
  const shown = filter === 'all' ? inbox : inbox.filter((i) => i.kind === filter);

  // --- inbox writes ---------------------------------------------------------
  const persistStates = async (next: InboxState[]) => {
    if (!projectId) return;
    // Optimistic: replace the touched keys locally, then save.
    setStates((prev) => {
      const map = new Map(prev.map((s) => [s.item_key, s]));
      next.forEach((s) => map.set(s.item_key, s));
      return [...map.values()];
    });
    try {
      await saveInboxStates(projectId, next);
    } catch (err: any) {
      setError(t('Không lưu được thứ tự: ') + (err.message || ''));
      void load();
    }
  };

  const setPriority = (item: InboxItem, on: boolean) => {
    void persistStates(togglePriority(inbox, item.key, on));
    if (item.todo) void updateTodo(item.todo.id, { priority: on ? 'high' : 'normal' }).catch(() => {});
  };

  const markDone = async (item: InboxItem) => {
    if (!item.todo) return;
    const id = item.todo.id;
    setTodos((prev) => prev.map((x) => (x.id === id ? { ...x, is_done: true } : x)));
    try {
      await updateTodo(id, { is_done: true });
      setToast({
        msg: `${t('Đã xong')}: ${item.todo.text}`,
        undo: async () => {
          setTodos((prev) => prev.map((x) => (x.id === id ? { ...x, is_done: false } : x)));
          await updateTodo(id, { is_done: false }).catch(() => {});
        }
      });
    } catch (err: any) {
      setTodos((prev) => prev.map((x) => (x.id === id ? { ...x, is_done: false } : x)));
      setError(t('Không lưu được: ') + (err.message || ''));
    }
  };

  // --- drag and drop (pointer events: mouse and touch) ---------------------
  const [dragOrder, setDragOrder] = useState<{ pri: string[]; rest: string[] } | null>(null);
  const dragKey = useRef<string | null>(null);
  const canDrag = canWrite && filter === 'all' && !editing;

  const groups = dragOrder ?? {
    pri: shown.filter((i) => i.priority).map((i) => i.key),
    rest: shown.filter((i) => !i.priority).map((i) => i.key)
  };
  const byKey = useMemo(() => new Map(inbox.map((i) => [i.key, i])), [inbox]);

  const onHandleDown = (key: string) => (e: React.PointerEvent) => {
    if (!canDrag) return;
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    dragKey.current = key;
    setDragOrder({
      pri: inbox.filter((i) => i.priority).map((i) => i.key),
      rest: inbox.filter((i) => !i.priority).map((i) => i.key)
    });
  };

  useEffect(() => {
    if (!dragOrder) return;
    const move = (e: PointerEvent) => {
      const key = dragKey.current;
      if (!key) return;
      const el = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null;
      const list = el?.closest('[data-inbox-group]') as HTMLElement | null;
      if (!list) return;
      const group = list.dataset.inboxGroup as 'pri' | 'rest';
      const over = el?.closest('[data-key]') as HTMLElement | null;
      setDragOrder((cur) => {
        if (!cur) return cur;
        const next = { pri: cur.pri.filter((k) => k !== key), rest: cur.rest.filter((k) => k !== key) };
        const target = next[group];
        if (!over || over.dataset.key === key) {
          if (!over) target.push(key);
          else return cur;
        } else {
          const r = over.getBoundingClientRect();
          const idx = target.indexOf(over.dataset.key!);
          target.splice(e.clientY < r.top + r.height / 2 ? idx : idx + 1, 0, key);
        }
        return next;
      });
    };
    const up = () => {
      setDragOrder((cur) => {
        if (cur) void persistStates(statesFromOrder(cur.pri, cur.rest));
        return null;
      });
      dragKey.current = null;
      document.body.classList.remove('select-none');
    };
    document.body.classList.add('select-none');
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dragOrder !== null]);

  // --- money snapshot ------------------------------------------------------
  const live = expenses.filter((e) => !e.deletedAt);
  const totals = useMemo(() => totalsByCategory(live, budgets), [live, budgets]);
  const budgetTotal = Object.values(budgets).reduce((s, v) => s + (v || 0), 0);
  const spent = live.reduce((s, e) => s + e.amount, 0);
  const position = finance ? cashPosition(live, capital, finance) : null;
  const available = position ? position.bank + position.cash : 0;
  const burn = runway(live, available);
  const owed = committedUnpaid(live, quotes);
  const lang = getLanguage();

  // --- right column --------------------------------------------------------
  const recentEntries = useMemo(
    () => [...projectEntries].sort((a, b) => (a.created_at < b.created_at ? 1 : -1)).slice(0, 5),
    [projectEntries]
  );
  const thumbs = recentEntries.map((e) => e.entry_photos?.[0]?.photo_url || e.photo_url || null);
  const media = useSignedDiaryMedia(thumbs);
  const vendorActivity = useMemo(() => recentVendorActivity(live, quotes, 5), [live, quotes]);

  const teamOptions = Object.values(profiles).filter((p) => p.role === 'admin' || p.role === 'user');

  if (!activeProject) {
    return (
      <div className="px-4 py-10 text-center">
        <PieChart className="w-10 h-10 mx-auto text-ink-faint" />
        <h2 className="font-display text-xl uppercase tracking-wide text-ink mt-3">{t('Chưa chọn công trình')}</h2>
        <Button variant="primary" size="sm" className="mt-4" onClick={onGoToProjects}>{t('Chọn công trình')}</Button>
      </div>
    );
  }

  const projectName = activeProject.name;

  const renderItem = (item: InboxItem) => {
    const st = KIND_STYLE[item.kind];
    const todo = item.todo;
    const assignee = todo?.assignee_contact_id
      ? contacts.find((c) => c.id === todo.assignee_contact_id)?.name
      : todo?.assignee_id
        ? displayName(profiles[todo.assignee_id])
        : null;
    let title = '';
    let meta: React.ReactNode = null;
    if (item.kind === 'todo' && todo) {
      title = todo.text;
      meta = (
        <>
          {item.entry && <span>{t('Nhật ký')} {item.entry.entry_meta?.log_number || ''} · {ddmm(entryDate(item.entry))}</span>}
          <span>{t('Phụ trách')}: {assignee || <em>{t('chưa giao')}</em>}</span>
          {todo.due_date && <span>{t('Hạn')}: {ddmm(todo.due_date)}</span>}
        </>
      );
    } else if (item.kind === 'inv' && item.expense) {
      const x = item.expense;
      title = `${x.merchant || t('Chưa rõ nhà cung cấp')} — ${formatVnd(x.amount)}`;
      meta = (
        <span>
          {t('Hóa đơn')} {ddmm(x.date)} · {t('cần kiểm tra')}
          {x.confidenceScore != null && x.confidenceScore < 90 ? ` · ${t('AI đọc độ tin cậy thấp')}` : ''}
        </span>
      );
    } else if (item.kind === 'draft' && item.entry) {
      const days = Math.floor((Date.now() - new Date(`${entryDate(item.entry)}T00:00:00`).getTime()) / 86_400_000);
      title = `${t('Nhật ký')} ${item.entry.entry_meta?.log_number || ''} ${t('chưa lưu kho & khóa')}`;
      meta = <span>{t('Nháp từ')} {ddmm(entryDate(item.entry))} · {days} {t('ngày')}</span>;
    }

    return (
      <li
        key={item.key}
        data-key={item.key}
        className={`grid grid-cols-[28px_minmax(0,1fr)] lg:grid-cols-[28px_minmax(0,1fr)_auto] gap-x-3 gap-y-2 py-3 pr-3.5 border-b border-border last:border-b-0 ${
          dragKey.current === item.key ? 'bg-accent-soft opacity-70' : ''
        }`}
      >
        <span
          onPointerDown={onHandleDown(item.key)}
          className={`row-span-2 lg:row-span-1 border-l-4 ${item.priority ? 'border-l-danger' : st.edge} flex items-start justify-center pt-1 text-ink-faint ${
            canDrag ? 'cursor-grab touch-none' : ''
          }`}
          aria-label={canDrag ? t('Kéo để sắp xếp') : undefined}
          title={canDrag ? t('Kéo để sắp xếp') : undefined}
        >
          {canDrag && <GripVertical className="w-4 h-4" />}
        </span>
        <div className="min-w-0">
          <span className={`inline-block text-[10.5px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full ${st.chip}`}>
            {kindLabel(item.kind)}
          </span>
          <p className="font-semibold text-ink mt-1 break-words">{title}</p>
          <p className="text-xs text-ink-faint mt-0.5 flex flex-wrap gap-x-3 gap-y-0.5">{meta}</p>
        </div>
        <div className="flex flex-wrap gap-1.5 items-start lg:justify-end">
          {canWrite && (
            <label
              className={`inline-flex items-center gap-1.5 text-xs font-semibold border rounded-[7px] px-2 py-1 cursor-pointer whitespace-nowrap ${
                item.priority ? 'border-danger text-danger bg-danger-soft' : 'border-border-subtle text-ink-soft bg-card'
              }`}
            >
              <input
                type="checkbox"
                checked={item.priority}
                onChange={(e) => setPriority(item, e.target.checked)}
                className="w-3.5 h-3.5 accent-[var(--color-danger)]"
              />
              {t('Ưu tiên')}
            </label>
          )}
          {item.kind === 'todo' && canWrite && (
            <>
              <Button variant="secondary" size="sm" onClick={() => setEditing(editing === item.key ? null : item.key)}>{t('Sửa')}</Button>
              <Button variant="primary" size="sm" onClick={() => void markDone(item)} icon={<Check className="w-3.5 h-3.5" />}>{t('Xong')}</Button>
            </>
          )}
          {item.kind === 'todo' && item.entry && (
            <Button variant="ghost" size="sm" onClick={() => onOpenEntry(item.entry!.id)}>{t('Mở nhật ký')}</Button>
          )}
          {item.kind === 'inv' && item.expense && (
            <Button variant="primary" size="sm" onClick={() => onOpenExpense(item.expense!.id)}>{t('Kiểm tra')}</Button>
          )}
          {item.kind === 'draft' && item.entry && (
            <Button variant="primary" size="sm" onClick={() => onOpenEntry(item.entry!.id)}>{t('Mở & khóa')}</Button>
          )}
        </div>
        {editing === item.key && todo && (
          <TodoEditor
            todo={todo}
            priority={item.priority}
            team={teamOptions}
            contacts={contacts}
            onCancel={() => setEditing(null)}
            onAddContact={async (name, role) => {
              const c = await saveContact(activeProject.id, { name, role });
              setContacts((prev) => [...prev, c].sort((a, b) => a.name.localeCompare(b.name)));
              return c;
            }}
            onSave={async (patch, pri) => {
              setTodos((prev) => prev.map((x) => (x.id === todo.id ? { ...x, ...patch } : x)));
              setEditing(null);
              try {
                await updateTodo(todo.id, { ...patch, priority: pri ? 'high' : 'normal' });
                if (pri !== item.priority) void persistStates(togglePriority(inbox, item.key, pri));
              } catch (err: any) {
                setError(t('Không lưu được: ') + (err.message || ''));
                void load();
              }
            }}
          />
        )}
      </li>
    );
  };

  const group = (id: 'pri' | 'rest', keys: string[]) => (
    <ul data-inbox-group={id} className={keys.length === 0 ? 'min-h-[44px]' : ''}>
      {keys.map((k) => byKey.get(k)).filter(Boolean).map((i) => renderItem(i!))}
      {keys.length === 0 && (
        <li className="px-3.5 py-3 text-xs text-ink-faint">
          {id === 'pri' ? t('Tích ô Ưu tiên hoặc kéo việc vào đây để đưa lên đầu.') : t('Không còn việc nào khác.')}
        </li>
      )}
    </ul>
  );

  return (
    <div className="w-full max-w-lg mx-auto px-4 pt-3 pb-24 lg:max-w-[1180px] lg:mx-0 lg:px-5 lg:pt-5 lg:pb-10 space-y-4">
      {/* Header: project switcher built in, plus the two report actions. */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-ink tracking-tight">{t('Báo Cáo')}</h1>
          <p className="text-sm text-ink-faint mt-0.5">
            {t('Tổng quan công trình')}
            {loadedAt && ` · ${t('cập nhật lúc')} ${loadedAt.toLocaleTimeString(dateLocale(), { hour: '2-digit', minute: '2-digit' })}`}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor="dash-project" className="text-xs font-semibold text-ink-faint">{t('Công trình')}</label>
          <select
            id="dash-project"
            value={activeProject.id}
            onChange={(e) => onSelectProject(e.target.value || null)}
            className="field px-3 py-2 text-sm font-bold max-w-[220px]"
          >
            {projects.map((p) => (
              <option key={p.id} value={p.id}>{p.code ? `${p.code} · ` : ''}{p.name}</option>
            ))}
          </select>
          <Button variant="secondary" size="sm" onClick={() => setShowWeekly(true)}>{t('Báo cáo tuần')}</Button>
          <Button variant="secondary" size="sm" onClick={() => setShowExport(true)} icon={<Download className="w-4 h-4" />}>{t('Xuất dữ liệu')}</Button>
        </div>
      </div>

      {error && (
        <p className="text-sm text-danger flex items-center gap-2">
          <AlertTriangle className="w-4 h-4" />{error}
          <button className="underline" onClick={() => setError(null)}>{t('Đóng')}</button>
        </p>
      )}

      <div className="grid lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)] gap-4 items-start">
        <div className="space-y-4 min-w-0">
          {/* Cần xử lý ------------------------------------------------------- */}
          <section className="bg-card border border-border-subtle rounded-[12px] shadow-sm" aria-labelledby="inbox-h">
            <div className="flex items-center justify-between gap-2 px-3.5 py-3 border-b border-border">
              <h2 id="inbox-h" className="font-display uppercase tracking-wide text-lg text-ink">{t('Cần xử lý')}</h2>
              <span className={`text-xs font-bold rounded-full px-2.5 py-0.5 ${counts.all ? 'bg-warning text-paper' : 'bg-card-alt text-ink-faint'}`}>
                {counts.all} {t('việc')}
              </span>
            </div>
            <div className="flex flex-wrap gap-1.5 px-3.5 py-2.5 border-b border-border" role="group" aria-label={t('Lọc việc')}>
              {([
                ['all', t('Tất cả'), counts.all],
                ['todo', t('Sự cố công trình'), counts.todo],
                ['inv', t('Hóa đơn'), counts.inv],
                ['draft', t('Nhật ký nháp'), counts.draft]
              ] as Array<[Filter, string, number]>).map(([id, label, n]) => (
                <button
                  key={id}
                  aria-pressed={filter === id}
                  onClick={() => setFilter(id)}
                  className={`rounded-full border px-3 py-1 text-xs font-semibold transition ${
                    filter === id ? 'bg-accent border-accent text-accent-ink' : 'bg-card border-border-subtle text-ink-soft hover:border-border-strong'
                  }`}
                >
                  {label} <span className="opacity-75">{n}</span>
                </button>
              ))}
            </div>

            {loading ? (
              <p className="text-sm text-ink-faint py-8 text-center">{t('Đang tải…')}</p>
            ) : inbox.length === 0 ? (
              <div className="py-10 text-center">
                <Check className="w-8 h-8 mx-auto text-positive" />
                <p className="text-sm text-ink-soft mt-2">{t('Không còn việc nào cần xử lý.')}</p>
              </div>
            ) : (
              <>
                <div className="px-3.5 py-1.5 text-[11px] font-bold uppercase tracking-wider bg-danger-soft text-danger flex items-center gap-1.5">
                  <Flag className="w-3 h-3" />{t('Ưu tiên')}
                </div>
                {group('pri', groups.pri)}
                <div className="px-3.5 py-1.5 text-[11px] font-bold uppercase tracking-wider bg-card-alt text-ink-faint border-y border-border">
                  {t('Còn lại')}
                </div>
                {group('rest', groups.rest)}
              </>
            )}
            <p className="px-3.5 py-2.5 text-xs text-ink-faint bg-card-alt border-t border-border rounded-b-[12px]">
              {canWrite
                ? filter === 'all'
                  ? t('Kéo ⠿ để sắp xếp, hoặc kéo giữa hai nhóm. Việc tự tạo từ dữ liệu và tự biến mất khi được xử lý.')
                  : t('Chọn "Tất cả" để kéo sắp xếp.')
                : t('Bạn đang ở chế độ chỉ xem.')}
            </p>
          </section>

          {/* Tài chính snapshot ---------------------------------------------- */}
          <section className="bg-card border border-border-subtle rounded-[12px] shadow-sm" aria-labelledby="fin-h">
            <div className="flex items-center justify-between gap-2 px-3.5 py-3 border-b border-border">
              <h2 id="fin-h" className="font-display uppercase tracking-wide text-lg text-ink">{t('Tài chính')}</h2>
              <button className="text-sm font-semibold text-accent hover:underline" onClick={() => onOpenFinance('budget')}>{t('Mở Tài Chính')} →</button>
            </div>
            <div className="p-3.5 space-y-2">
              <p className="text-xs font-bold text-ink-soft">{t('Ngân sách')}</p>
              <div className="grid grid-cols-2 lg:grid-cols-3 gap-2">
                <MiniKpi label={t('Tổng ngân sách')} value={budgetTotal > 0 ? formatVndCompact(budgetTotal, lang) : '—'} sub={budgetTotal > 0 ? `${totals.filter((x) => x.budget > 0).length} ${t('hạng mục')}` : t('Chưa đặt ngân sách')} />
                <MiniKpi label={t('Đã chi đến nay')} value={formatVndCompact(spent, lang)} sub={budgetTotal > 0 ? `${((spent / budgetTotal) * 100).toFixed(1).replace('.', ',')}% ${t('ngân sách')}` : `${live.length} ${t('giao dịch')}`} />
                <MiniKpi
                  className="col-span-2 lg:col-span-1"
                  label={t('Còn lại')}
                  value={budgetTotal > 0 ? formatVndCompact(budgetTotal - spent, lang) : '—'}
                  tone={budgetTotal <= 0 ? 'neutral' : spent > budgetTotal ? 'crit' : 'good'}
                  sub={budgetTotal <= 0 ? undefined : spent > budgetTotal ? t('Vượt ngân sách') : `✓ ${t('Trong ngân sách')}`}
                />
              </div>
              {budgetTotal > 0 && (
                <div className="h-1.5 rounded-full bg-card-alt overflow-hidden">
                  <span className={`block h-full rounded-full ${spent > budgetTotal ? 'bg-danger' : 'bg-positive'}`} style={{ width: `${Math.min(100, (spent / budgetTotal) * 100)}%` }} />
                </div>
              )}
            </div>
            <div className="p-3.5 pt-3 space-y-2 border-t border-border">
              <p className="text-xs font-bold text-ink-soft">{t('Tiền mặt & ngân hàng')}</p>
              {position ? (
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
                  <MiniKpi label={t('Số dư ngân hàng')} value={formatVndCompact(position.bank, lang)} tone={position.bank < 0 ? 'crit' : 'neutral'} sub={`${t('đã chuyển khoản')} ${formatVndCompact(position.spentBank, lang)}`} />
                  <MiniKpi label={t('Tiền mặt')} value={formatVndCompact(position.cash, lang)} tone={position.cash < 0 ? 'crit' : 'neutral'} sub={`${t('đã chi tiền mặt')} ${formatVndCompact(position.spentCash, lang)}`} />
                  <MiniKpi label={t('Tổng khả dụng')} value={formatVndCompact(available, lang)} tone={available < 0 ? 'crit' : 'good'} sub={owed.amount > 0 ? `${t('còn nợ HĐ')} ${formatVndCompact(owed.amount, lang)}` : undefined} />
                  <MiniKpi
                    label={t('Đủ chi trong')}
                    value={burn.weeks === null ? '—' : `≈ ${burn.weeks} ${t('tuần')}`}
                    tone="info"
                    sub={burn.weeks === null ? t('Chưa đủ dữ liệu') : `${t('chi TB')} ${formatVndCompact(burn.perWeek, lang)}/${t('tuần')} (4 ${t('tuần qua')})`}
                  />
                </div>
              ) : (
                <p className="text-sm text-ink-faint">{t('Chưa có số dư đầu kỳ.')}</p>
              )}
            </div>
          </section>
        </div>

        <div className="space-y-4 min-w-0">
          {/* Hoạt động công trình -------------------------------------------- */}
          <section className="bg-card border border-border-subtle rounded-[12px] shadow-sm" aria-labelledby="site-h">
            <div className="flex items-center justify-between gap-2 px-3.5 py-3 border-b border-border">
              <h2 id="site-h" className="font-display uppercase tracking-wide text-lg text-ink">{t('Hoạt động công trình')}</h2>
              <button className="text-sm font-semibold text-accent hover:underline whitespace-nowrap" onClick={() => onNavigate('diary')}>{t('Xem tất cả')} →</button>
            </div>
            {recentEntries.length === 0 ? (
              <p className="text-sm text-ink-faint p-4">{t('Chưa có nhật ký nào.')}</p>
            ) : (
              <ul>
                {recentEntries.map((e, i) => {
                  const src = thumbs[i] ? media[thumbs[i]!] : undefined;
                  return (
                    <li key={e.id} className="border-b border-border last:border-b-0">
                      <button onClick={() => onOpenEntry(e.id)} className="w-full text-left flex gap-2.5 items-center px-3.5 py-2.5 hover:bg-card-alt transition">
                        <span className="w-10 h-10 rounded-[7px] bg-card-alt shrink-0 overflow-hidden grid place-items-center text-ink-faint">
                          {src ? <img src={src} alt="" className="w-full h-full object-cover" /> : <ImageIcon className="w-4 h-4" />}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="flex items-center gap-1.5 text-xs text-ink-faint">
                            {e.entry_meta?.log_number && (
                              <span className="font-mono font-bold text-accent bg-accent-soft px-1 rounded">{e.entry_meta.log_number}</span>
                            )}
                            {new Date(e.created_at).toLocaleString(dateLocale(), { weekday: 'short', hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' })}
                            {isFlagged(e) && <span className="text-danger font-bold flex items-center gap-0.5"><Flag className="w-3 h-3" />{t('Cần chú ý')}</span>}
                          </span>
                          <span className="block text-sm text-ink truncate">{e.extracted_data?.summary_vi || e.transcription || t('Chưa có ghi chép văn bản.')}</span>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          {/* Đối tác gần đây --------------------------------------------------- */}
          <section className="bg-card border border-border-subtle rounded-[12px] shadow-sm" aria-labelledby="ven-h">
            <div className="flex items-center justify-between gap-2 px-3.5 py-3 border-b border-border">
              <h2 id="ven-h" className="font-display uppercase tracking-wide text-lg text-ink">{t('Đối tác gần đây')}</h2>
              <button className="text-sm font-semibold text-accent hover:underline whitespace-nowrap" onClick={() => onNavigate('partners')}>{t('Xem tất cả')} →</button>
            </div>
            {vendorActivity.length === 0 ? (
              <p className="text-sm text-ink-faint p-4">{t('Chưa có hóa đơn hay báo giá nào.')}</p>
            ) : (
              <ul>
                {vendorActivity.map((a) => (
                  <li key={a.kind === 'invoice' ? a.expense.id : a.quote.id} className="border-b border-border last:border-b-0">
                    <button
                      onClick={() => (a.kind === 'invoice' ? onOpenExpense(a.expense.id) : onNavigate('partners'))}
                      className="w-full text-left flex items-center gap-2 px-3.5 py-2.5 hover:bg-card-alt transition"
                    >
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-1.5 text-xs text-ink-faint">
                          <span className={`font-bold px-1.5 rounded-full ${a.kind === 'invoice' ? 'bg-info-soft text-info' : 'bg-accent-soft text-accent'}`}>
                            {a.kind === 'invoice' ? t('Hóa đơn') : t('Báo giá')}
                          </span>
                          {ddmm(a.date)}
                          {a.kind === 'quote' && ` · ${a.quote.status === 'signed' ? t('đã ký') : t('nháp')}`}
                          {a.kind === 'invoice' && a.expense.status === 'cần_kiểm_tra' && ` · ${t('cần kiểm tra')}`}
                        </span>
                        <span className="block text-sm text-ink truncate">{a.vendor}</span>
                      </span>
                      <span className="font-mono text-sm font-bold tabular-nums shrink-0">{formatVnd(a.amount)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>

      {toast && (
        <div role="status" className="fixed left-1/2 -translate-x-1/2 bottom-24 lg:bottom-6 z-50 bg-ink text-paper rounded-[10px] px-4 py-2.5 text-sm flex items-center gap-3 shadow-lg max-w-[calc(100%-32px)]">
          <span className="truncate">{toast.msg}</span>
          {toast.undo && (
            <button
              className="font-bold text-cta flex items-center gap-1 shrink-0"
              onClick={() => {
                void toast.undo!();
                setToast(null);
              }}
            >
              <Undo2 className="w-4 h-4" />{t('Hoàn tác')}
            </button>
          )}
          <ToastTimer onDone={() => setToast(null)} key={toast.msg} />
        </div>
      )}

      {showWeekly && (
        <Dialog title={t('Báo cáo tuần')} onClose={() => setShowWeekly(false)} size="lg">
          <WeeklyReportPanel expenses={live} budgets={budgets} projectName={projectName} />
        </Dialog>
      )}

      {showExport && (
        <Dialog title={t('Xuất dữ liệu')} onClose={() => setShowExport(false)} size="sm">
          <div className="grid gap-2">
            <Button
              variant="secondary"
              onClick={async () => {
                if (await copyAsTsv(buildLedgerSheet(live))) {
                  setCopied(true);
                  setTimeout(() => setCopied(false), 2000);
                }
              }}
              icon={copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
            >
              {copied ? t('Đã chép') : t('Chép cho Google Sheets')}
            </Button>
            <Button variant="secondary" onClick={() => exportDelimited(buildLedgerSheet(live), 'csv', projectName)} icon={<Download className="w-4 h-4" />}>CSV</Button>
            <Button
              variant="secondary"
              onClick={() => void exportXlsx([buildLedgerSheet(live), buildBvaSheet(totals), buildVendorSheet(live, quotes)], projectName)}
              icon={<FileSpreadsheet className="w-4 h-4" />}
            >
              Excel
            </Button>
            <Button
              variant="secondary"
              onClick={() => printSheets([buildLedgerSheet(live), buildBvaSheet(totals), buildVendorSheet(live, quotes)], projectName)}
              icon={<Printer className="w-4 h-4" />}
            >
              {t('In / PDF')}
            </Button>
            <p className="text-xs text-ink-faint">{t('Excel gồm 3 trang: Chi Phí, BVA, Nhà Cung Cấp.')}</p>
          </div>
        </Dialog>
      )}
    </div>
  );
};

/** Compact figure tile for the dashboard snapshot (smaller than StatTile). */
const MiniKpi: React.FC<{ label: string; value: string; sub?: string; tone?: 'neutral' | 'good' | 'crit' | 'info'; className?: string }> = ({
  label,
  value,
  sub,
  tone = 'neutral',
  className = ''
}) => (
  <div
    className={`border border-border-subtle border-l-[3px] rounded-[9px] px-2.5 py-2 min-w-0 bg-card ${
      tone === 'good' ? 'border-l-positive' : tone === 'crit' ? 'border-l-danger' : tone === 'info' ? 'border-l-info' : 'border-l-accent'
    } ${className}`}
  >
    <p className="text-[10.5px] uppercase tracking-[0.05em] text-ink-faint font-semibold truncate">{label}</p>
    <p className={`font-mono font-bold text-[15px] mt-0.5 whitespace-nowrap ${tone === 'good' ? 'text-positive' : tone === 'crit' ? 'text-danger' : 'text-ink'}`}>{value}</p>
    {sub && <p className={`text-[11.5px] mt-0.5 ${tone === 'good' && sub.startsWith('✓') ? 'text-positive' : 'text-ink-faint'}`}>{sub}</p>}
  </div>
);

const ToastTimer: React.FC<{ onDone: () => void }> = ({ onDone }) => {
  useEffect(() => {
    const id = setTimeout(onDone, 5000);
    return () => clearTimeout(id);
  }, [onDone]);
  return null;
};

/** Inline editor for a to-do: text, who, due date, priority. "Who" lists the
 *  project team (app users) and Đối Tác people & crews, and can add a new
 *  person to Đối Tác on the spot. */
const TodoEditor: React.FC<{
  todo: TodoItem;
  priority: boolean;
  team: UserProfile[];
  contacts: ProjectContact[];
  onCancel: () => void;
  onAddContact: (name: string, role: string) => Promise<ProjectContact>;
  onSave: (patch: Partial<TodoItem>, priority: boolean) => void;
}> = ({ todo, priority, team, contacts, onCancel, onAddContact, onSave }) => {
  const [text, setText] = useState(todo.text);
  const [who, setWho] = useState(
    todo.assignee_contact_id ? `c:${todo.assignee_contact_id}` : todo.assignee_id ? `u:${todo.assignee_id}` : ''
  );
  const [due, setDue] = useState(todo.due_date || '');
  const [pri, setPri] = useState(priority);
  const [adding, setAdding] = useState(false);
  const [newName, setNewName] = useState('');
  const [newRole, setNewRole] = useState('');
  const [busy, setBusy] = useState(false);

  const save = () => {
    onSave(
      {
        text: text.trim() || todo.text,
        due_date: due || null,
        assignee_id: who.startsWith('u:') ? who.slice(2) : null,
        assignee_contact_id: who.startsWith('c:') ? who.slice(2) : null
      },
      pri
    );
  };

  return (
    <div className="col-span-2 lg:col-span-3 lg:col-start-2 grid lg:grid-cols-[minmax(0,1fr)_200px_150px_auto] gap-2 items-end bg-card-alt rounded-[10px] p-2.5">
      <label className="text-xs font-semibold text-ink-faint flex flex-col gap-1 min-w-0">
        {t('Nội dung')}
        <input id={`todo-text-${todo.id}`} value={text} onChange={(e) => setText(e.target.value)} className="field px-2.5 py-2 text-sm text-ink font-normal" />
      </label>
      <label className="text-xs font-semibold text-ink-faint flex flex-col gap-1 min-w-0">
        {t('Người phụ trách')}
        <select
          id={`todo-who-${todo.id}`}
          value={adding ? '__new' : who}
          onChange={(e) => {
            if (e.target.value === '__new') setAdding(true);
            else {
              setAdding(false);
              setWho(e.target.value);
            }
          }}
          className="field px-2.5 py-2 text-sm text-ink font-normal"
        >
          <option value="">{t('— Chưa giao —')}</option>
          <optgroup label={t('Nhóm dự án (có tài khoản)')}>
            {team.map((p) => (
              <option key={p.user_id} value={`u:${p.user_id}`}>{displayName(p)}</option>
            ))}
          </optgroup>
          <optgroup label={t('Đối tác: người & đội')}>
            {contacts.map((c) => (
              <option key={c.id} value={`c:${c.id}`}>{c.name}{c.role ? ` (${c.role})` : ''}</option>
            ))}
          </optgroup>
          <option value="__new">{t('+ Thêm người mới…')}</option>
        </select>
      </label>
      <label className="text-xs font-semibold text-ink-faint flex flex-col gap-1">
        {t('Hạn')}
        <input id={`todo-due-${todo.id}`} type="date" value={due} onChange={(e) => setDue(e.target.value)} className="field px-2.5 py-2 text-sm text-ink font-normal" />
      </label>
      <label className="flex items-center gap-2 text-sm text-ink pb-2 cursor-pointer">
        <input type="checkbox" checked={pri} onChange={(e) => setPri(e.target.checked)} className="w-4 h-4 accent-[var(--color-danger)]" />
        {t('Ưu tiên')}
      </label>
      {adding && (
        <div className="lg:col-span-4 grid lg:grid-cols-[1fr_1fr_auto] gap-2 p-2.5 border border-dashed border-border-strong rounded-[8px] bg-card">
          <p className="lg:col-span-3 text-xs text-ink-faint">{t('Người này sẽ được lưu vào tab Đối Tác (Người & đội), không cần tài khoản.')}</p>
          <input id={`new-name-${todo.id}`} value={newName} onChange={(e) => setNewName(e.target.value)} placeholder={t('Họ tên / tên đội')} aria-label={t('Họ tên / tên đội')} className="field px-2.5 py-2 text-sm" />
          <input id={`new-role-${todo.id}`} value={newRole} onChange={(e) => setNewRole(e.target.value)} placeholder={t('Vai trò, VD: Đội cốp pha')} aria-label={t('Vai trò')} className="field px-2.5 py-2 text-sm" />
          <Button
            variant="primary"
            size="sm"
            disabled={!newName.trim() || busy}
            onClick={async () => {
              setBusy(true);
              try {
                const c = await onAddContact(newName.trim(), newRole.trim());
                setWho(`c:${c.id}`);
                setAdding(false);
                setNewName('');
                setNewRole('');
              } finally {
                setBusy(false);
              }
            }}
          >
            {t('Thêm')}
          </Button>
        </div>
      )}
      <div className="lg:col-span-4 flex justify-end gap-2">
        <Button variant="ghost" size="sm" onClick={onCancel}>{t('Hủy')}</Button>
        <Button variant="primary" size="sm" onClick={save}>{t('Lưu')}</Button>
      </div>
    </div>
  );
};
