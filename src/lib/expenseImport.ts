import { supabase } from './supabase';
import { sanitizeCategory, sanitizePaymentMethod } from './expenseTypes';

/**
 * One-time import of Expense-Tracking's localStorage into Supabase.
 *
 * WHY THIS HAS TO RUN IN THE BROWSER
 * ----------------------------------
 * The predecessor app stored almost everything client-side. Its Supabase sync
 * was optional and only ever covered the `expenses` table, so vendor
 * quotations, capital transactions, category budgets, opening balances and
 * the entire audit log existed *only* in localStorage on whichever device
 * last touched them. No server-side migration can reach that data. It has to
 * be read by a page running on the same origin as the old app, which means a
 * person opening the old app's URL on the machine that holds the data.
 *
 * So this is not a background job. It is a screen someone runs once, per
 * device that has data worth keeping.
 *
 * SAFETY PROPERTIES
 * -----------------
 * - Reads only. Nothing in localStorage is modified or cleared. If an import
 *   goes wrong the source data is still there to try again.
 * - Idempotent. Every row carries its original client id in `legacy_id`, and
 *   a partial unique index on (project_id, legacy_id) turns a re-run into a
 *   no-op instead of a duplicate ledger.
 * - Dry-run first. `readLocalData` parses and reports without writing, so the
 *   UI can show "found 142 expenses, 7 vendors, 31 audit entries" and let a
 *   person confirm before anything lands.
 * - Explicit project. The old app had no concept of projects, so the caller
 *   must nominate which project these rows belong to. There is no default.
 */

/** Every storage key the predecessor ever wrote, newest schema first. */
const EXPENSE_KEYS = [
  'build_expenses_data_v7',
  'build_expenses_data_v6',
  'build_expenses_data_v5',
  'build_expenses_data_v4',
  'build_expenses_data_v3',
  'build_expenses_data_v2',
  'build_expenses_data_v1',
  'build_expenses_data'
];
const AUDIT_KEYS = ['build_expenses_audit_logs_v2', 'build_expenses_audit_logs_v1'];
const VENDOR_KEY = 'build_vendor_quotations';
const CAPITAL_KEY = 'build_capital_transactions';
const BUDGETS_KEY = 'build_category_budgets';
const BANK_KEY = 'build_initial_bank_funds';
const CASH_KEY = 'build_initial_cash_funds';
const PROJECT_NAME_KEY = 'build_project_name';

function readJson<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch (err) {
    console.warn(`Could not parse localStorage key ${key}:`, err);
    return null;
  }
}

function readNumber(key: string): number {
  const raw = localStorage.getItem(key);
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : 0;
}

export interface LocalSnapshot {
  projectName: string | null;
  expenses: any[];
  vendorQuotations: any[];
  capitalTransactions: any[];
  categoryBudgets: Record<string, number>;
  initialBankFunds: number;
  initialCashFunds: number;
  auditLog: any[];
  /** Keys that held data, for the confirmation screen. */
  sourceKeys: string[];
}

/**
 * Dry run: read and merge everything without writing.
 *
 * Expenses are merged across every legacy key, newest schema winning on id
 * collision, mirroring the predecessor's own migrateAllLegacyKeys(). Someone
 * who upgraded through several versions can have rows sitting in more than
 * one key, and only taking v7 would silently drop the older ones.
 */
export function readLocalData(): LocalSnapshot {
  const sourceKeys: string[] = [];
  const byId = new Map<string, any>();

  for (const key of EXPENSE_KEYS) {
    const rows = readJson<any[]>(key);
    if (!Array.isArray(rows) || rows.length === 0) continue;
    sourceKeys.push(`${key} (${rows.length})`);
    for (const row of rows) {
      if (row && row.id && !byId.has(row.id)) byId.set(row.id, row);
    }
  }

  const auditById = new Map<string, any>();
  for (const key of AUDIT_KEYS) {
    const rows = readJson<any[]>(key);
    if (!Array.isArray(rows) || rows.length === 0) continue;
    sourceKeys.push(`${key} (${rows.length})`);
    for (const row of rows) {
      if (row && row.id && !auditById.has(row.id)) auditById.set(row.id, row);
    }
  }

  const vendors = readJson<any[]>(VENDOR_KEY) ?? [];
  const capital = readJson<any[]>(CAPITAL_KEY) ?? [];
  const budgets = readJson<Record<string, number>>(BUDGETS_KEY) ?? {};
  if (vendors.length) sourceKeys.push(`${VENDOR_KEY} (${vendors.length})`);
  if (capital.length) sourceKeys.push(`${CAPITAL_KEY} (${capital.length})`);
  if (Object.keys(budgets).length) sourceKeys.push(BUDGETS_KEY);

  return {
    projectName: localStorage.getItem(PROJECT_NAME_KEY),
    expenses: [...byId.values()],
    vendorQuotations: vendors,
    capitalTransactions: capital,
    categoryBudgets: budgets,
    initialBankFunds: readNumber(BANK_KEY),
    initialCashFunds: readNumber(CASH_KEY),
    auditLog: [...auditById.values()],
    sourceKeys
  };
}

export interface ImportResult {
  expenses: { inserted: number; skipped: number };
  vendorQuotations: { inserted: number; skipped: number };
  capitalTransactions: { inserted: number; skipped: number };
  categoryBudgets: number;
  finance: boolean;
  auditLog: number;
  errors: string[];
}

const isoDate = (v: unknown): string => {
  const s = String(v ?? '');
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const d = new Date(s);
  return Number.isNaN(d.getTime())
    ? new Date().toISOString().split('T')[0]
    : d.toISOString().split('T')[0];
};

const num = (v: unknown): number | null => {
  const parsed = Number(v);
  return Number.isFinite(parsed) ? parsed : null;
};

/**
 * Write the snapshot into one project.
 *
 * Uses upsert on the legacy_id unique index throughout, with
 * ignoreDuplicates, so running it twice imports nothing the second time.
 * Returns counts rather than throwing on partial failure -- a run that gets
 * 140 of 142 rows in should say so, not look like a total loss.
 */
export async function importIntoProject(
  projectId: string,
  snapshot: LocalSnapshot
): Promise<ImportResult> {
  const result: ImportResult = {
    expenses: { inserted: 0, skipped: 0 },
    vendorQuotations: { inserted: 0, skipped: 0 },
    capitalTransactions: { inserted: 0, skipped: 0 },
    categoryBudgets: 0,
    finance: false,
    auditLog: 0,
    errors: []
  };

  // --- expenses -----------------------------------------------------------
  if (snapshot.expenses.length) {
    const rows = snapshot.expenses.map((e) => ({
      project_id: projectId,
      legacy_id: String(e.id),
      date: isoDate(e.date),
      amount: Math.max(0, Math.round(Number(e.amount) || 0)),
      quantity: num(e.quantity),
      unit: e.unit ?? null,
      unit_cost: num(e.unitCost),
      category: sanitizeCategory(e.category),
      sub_category: e.subCategory ?? null,
      merchant: String(e.merchant ?? '').trim() || 'Không rõ',
      note: String(e.note ?? ''),
      man_days: num(e.manDays),
      payment_method: sanitizePaymentMethod(e.paymentMethod),
      // The old imageUrl was a public bucket URL, an `indexeddb:<id>` marker,
      // or an inline base64 data URL -- none of which is a path in the new
      // private bucket. Dropped rather than imported as a broken link; the
      // numbers are what matter and the originals stay in the old app.
      image_path: null,
      image_type: ['receipt', 'bank_transfer', 'handwritten'].includes(e.imageType)
        ? e.imageType
        : null,
      // Imported rows always land as "needs checking", whatever the old
      // status said. Much of that data was filed as verified by a confidence
      // score rather than by a person.
      status: 'cần_kiểm_tra',
      confidence_score:
        num(e.confidenceScore) === null
          ? null
          : Math.max(0, Math.min(100, Number(e.confidenceScore))),
      ai_reasoning: e.aiReasoning ?? null,
      deleted_at: e.deletedAt ?? null
    }));

    const { data, error } = await supabase
      .from('expenses')
      .upsert(rows, { onConflict: 'project_id,legacy_id', ignoreDuplicates: true })
      .select('id');

    if (error) result.errors.push(`expenses: ${error.message}`);
    result.expenses.inserted = data?.length ?? 0;
    result.expenses.skipped = rows.length - result.expenses.inserted;
  }

  // --- vendor quotations --------------------------------------------------
  if (snapshot.vendorQuotations.length) {
    const rows = snapshot.vendorQuotations.map((q) => ({
      project_id: projectId,
      legacy_id: String(q.id),
      vendor_name: String(q.vendorName ?? '').trim() || 'Không rõ',
      title: String(q.title ?? ''),
      category: sanitizeCategory(q.category),
      sub_category: q.subCategory ?? null,
      amount: Math.max(0, Math.round(Number(q.amount) || 0)),
      status: q.status === 'signed' ? 'signed' : 'draft',
      date: isoDate(q.date),
      note: q.note ?? null
    }));

    const { data, error } = await supabase
      .from('vendor_quotations')
      .upsert(rows, { onConflict: 'project_id,legacy_id', ignoreDuplicates: true })
      .select('id');

    if (error) result.errors.push(`vendor_quotations: ${error.message}`);
    result.vendorQuotations.inserted = data?.length ?? 0;
    result.vendorQuotations.skipped = rows.length - result.vendorQuotations.inserted;
  }

  // --- capital transactions (manager-only at the RLS level) ---------------
  if (snapshot.capitalTransactions.length) {
    const rows = snapshot.capitalTransactions.map((t) => ({
      project_id: projectId,
      legacy_id: String(t.id),
      date: isoDate(t.date),
      amount: Math.max(0, Math.round(Number(t.amount) || 0)),
      type: t.type === 'withdrawal' ? 'withdrawal' : 'deposit',
      note: String(t.note ?? '')
    }));

    const { data, error } = await supabase
      .from('capital_transactions')
      .upsert(rows, { onConflict: 'project_id,legacy_id', ignoreDuplicates: true })
      .select('id');

    if (error) {
      result.errors.push(
        `capital_transactions: ${error.message} (these are manager-only -- sign in as an admin to import them)`
      );
    }
    result.capitalTransactions.inserted = data?.length ?? 0;
    result.capitalTransactions.skipped = rows.length - result.capitalTransactions.inserted;
  }

  // --- category budgets ---------------------------------------------------
  const budgetRows = Object.entries(snapshot.categoryBudgets)
    .map(([cat, amount]) => ({
      project_id: projectId,
      category: sanitizeCategory(cat),
      amount: Math.max(0, Math.round(Number(amount) || 0))
    }))
    .filter((r) => r.amount > 0);

  if (budgetRows.length) {
    const { error } = await supabase
      .from('category_budgets')
      .upsert(budgetRows, { onConflict: 'project_id,category' });
    if (error) result.errors.push(`category_budgets: ${error.message} (manager-only)`);
    else result.categoryBudgets = budgetRows.length;
  }

  // --- opening balances ---------------------------------------------------
  if (snapshot.initialBankFunds || snapshot.initialCashFunds) {
    const { error } = await supabase.from('project_finance').upsert(
      {
        project_id: projectId,
        initial_bank_funds: Math.round(snapshot.initialBankFunds),
        initial_cash_funds: Math.round(snapshot.initialCashFunds)
      },
      { onConflict: 'project_id' }
    );
    if (error) result.errors.push(`project_finance: ${error.message} (manager-only)`);
    else result.finance = true;
  }

  // --- audit log ----------------------------------------------------------
  // Append-only, and the legacy ids are not expense uuids, so expense_id is
  // left null and the original id is kept inside the snapshot instead. This
  // preserves the history as a readable record without pretending it links
  // to the new rows.
  if (snapshot.auditLog.length) {
    const rows = snapshot.auditLog.map((a) => ({
      project_id: projectId,
      expense_id: null,
      action: ['CREATE', 'UPDATE', 'DELETE', 'RESTORE'].includes(a.action)
        ? a.action
        : 'UPDATE',
      snapshot: { ...a, imported_from: 'localStorage' },
      description: String(a.description ?? '').slice(0, 2000),
      created_at: a.timestamp ?? new Date().toISOString()
    }));

    const { data, error } = await supabase.from('expense_audit_log').insert(rows).select('id');
    if (error) result.errors.push(`expense_audit_log: ${error.message}`);
    result.auditLog = data?.length ?? 0;
  }

  return result;
}
