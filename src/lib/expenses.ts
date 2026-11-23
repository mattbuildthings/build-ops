import { supabase } from './supabase';
// Re-exported at the bottom of this file too; `export ... from` does not bind
// the name locally, so the audit descriptions need their own import.
import { formatVnd } from './expenseMath';
import {
  sanitizeCategory,
  sanitizePaymentMethod,
  type ExpenseCategory,
  type InvoiceImageType,
  type PaymentMethod
} from './expenseTypes';

/**
 * Data access for the expense side of the app.
 *
 * Everything here is project-scoped and goes through Supabase. The
 * predecessor kept expenses in localStorage with an optional cloud sync, so
 * the ledger differed per device, the audit log was erasable by the person it
 * audited, and budgets and opening balances existed only on whichever phone
 * last touched them. Supabase is now the source of truth.
 *
 * Two things to know before changing anything here:
 *
 * 1. RLS does the authorisation, not this file. Every query is already
 *    limited to projects the signed-in user belongs to, writes to
 *    capital_transactions / category_budgets / project_finance are
 *    manager-only, and hard DELETE is admin-only. Do not add client-side
 *    permission checks and assume they are the boundary -- they are a UI
 *    nicety. See supabase/migrations/20261117b_expense_tables.sql.
 *
 * 2. `project_id` is required on every row. There is no "current project"
 *    fallback and no global ledger. A caller without an active project should
 *    not be calling these at all.
 */

// ---------------------------------------------------------------------------
// Row types. camelCase in the app, snake_case in Postgres; mapped in one place
// so a column rename does not leak into every component.
// ---------------------------------------------------------------------------

export type ExpenseStatus = 'đã_xác_minh' | 'cần_kiểm_tra';

export interface Expense {
  id: string;
  projectId: string;
  date: string; // YYYY-MM-DD
  amount: number;
  quantity?: number;
  unit?: string;
  unitCost?: number;
  category: ExpenseCategory;
  subCategory?: string;
  merchant: string;
  note: string;
  manDays?: number;
  paymentMethod: PaymentMethod;
  /** Storage path inside the private diary-assets bucket, never a URL. */
  imagePath?: string;
  imageType?: InvoiceImageType;
  status: ExpenseStatus;
  confidenceScore?: number;
  aiReasoning?: string;
  createdBy?: string;
  createdAt: string;
  updatedAt: string;
  deletedAt?: string;
}

export interface VendorQuotation {
  id: string;
  projectId: string;
  vendorName: string;
  title: string;
  category: ExpenseCategory;
  subCategory?: string;
  amount: number;
  status: 'signed' | 'draft';
  date: string;
  note?: string;
  createdAt: string;
}

export type CapitalTransactionType = 'deposit' | 'cash_deposit' | 'withdrawal';

export interface CapitalTransaction {
  id: string;
  projectId: string;
  date: string;
  amount: number;
  /** deposit = nạp vốn vào ngân hàng; cash_deposit = nạp vốn tiền mặt; withdrawal = rút ngân hàng nhập quỹ tiền mặt */
  type: CapitalTransactionType;
  note: string;
  createdAt: string;
}

export type CategoryBudgets = Partial<Record<ExpenseCategory, number>>;

export interface ProjectFinance {
  projectId: string;
  initialBankFunds: number;
  initialCashFunds: number;
}

export interface AuditEntry {
  id: string;
  projectId: string;
  expenseId?: string;
  action: 'CREATE' | 'UPDATE' | 'DELETE' | 'RESTORE';
  snapshot?: unknown;
  description: string;
  actor?: string;
  createdAt: string;
}

// ---------------------------------------------------------------------------
// Mapping
// ---------------------------------------------------------------------------

const n = (v: unknown): number | undefined => {
  if (v === null || v === undefined) return undefined;
  const parsed = Number(v);
  return Number.isFinite(parsed) ? parsed : undefined;
};

function toExpense(row: Record<string, any>): Expense {
  return {
    id: row.id,
    projectId: row.project_id,
    date: row.date,
    amount: Number(row.amount) || 0,
    quantity: n(row.quantity),
    unit: row.unit ?? undefined,
    unitCost: n(row.unit_cost),
    category: sanitizeCategory(row.category),
    subCategory: row.sub_category ?? undefined,
    merchant: row.merchant ?? '',
    note: row.note ?? '',
    manDays: n(row.man_days),
    paymentMethod: sanitizePaymentMethod(row.payment_method),
    imagePath: row.image_path ?? undefined,
    imageType: row.image_type ?? undefined,
    status: row.status,
    confidenceScore: n(row.confidence_score),
    aiReasoning: row.ai_reasoning ?? undefined,
    createdBy: row.created_by ?? undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    deletedAt: row.deleted_at ?? undefined
  };
}

/** App shape -> column shape. Undefined is dropped so Postgres defaults win. */
function fromExpense(e: Partial<Expense>): Record<string, any> {
  const row: Record<string, any> = {};
  const put = (k: string, v: unknown) => {
    if (v !== undefined) row[k] = v;
  };
  put('project_id', e.projectId);
  put('date', e.date);
  put('amount', e.amount);
  put('quantity', e.quantity ?? null);
  put('unit', e.unit ?? null);
  put('unit_cost', e.unitCost ?? null);
  put('category', e.category);
  put('sub_category', e.subCategory ?? null);
  put('merchant', e.merchant);
  put('note', e.note);
  put('man_days', e.manDays ?? null);
  put('payment_method', e.paymentMethod);
  put('image_path', e.imagePath ?? null);
  put('image_type', e.imageType ?? null);
  put('status', e.status);
  put('confidence_score', e.confidenceScore ?? null);
  put('ai_reasoning', e.aiReasoning ?? null);
  // updated_at is set by the expenses_touch_updated_at trigger. Do not send
  // it: a device with a wrong clock would otherwise corrupt sort order and
  // last-write-wins comparisons.
  return row;
}

// ---------------------------------------------------------------------------
// Expenses
// ---------------------------------------------------------------------------

/**
 * The ledger for one project, newest first.
 *
 * Soft-deleted rows are excluded. Pass `includeDeleted` only for the bin /
 * restore view -- never for totals, or deleted spend reappears in the BVA.
 */
export async function fetchExpenses(
  projectId: string,
  opts: { includeDeleted?: boolean } = {}
): Promise<Expense[]> {
  let q = supabase.from('expenses').select('*').eq('project_id', projectId);
  if (!opts.includeDeleted) q = q.is('deleted_at', null);

  const { data, error } = await q
    .order('date', { ascending: false })
    .order('created_at', { ascending: false });

  if (error) {
    console.warn('Could not load expenses:', error);
    return [];
  }
  return (data || []).map(toExpense);
}

export async function createExpense(
  projectId: string,
  input: Omit<Expense, 'id' | 'projectId' | 'createdAt' | 'updatedAt' | 'status'> &
    Partial<Pick<Expense, 'status'>>
): Promise<Expense | null> {
  const { data: session } = await supabase.auth.getSession();
  const userId = session?.session?.user?.id;

  const row = fromExpense({ ...input, projectId });
  if (userId) row.created_by = userId;
  // Deliberately NOT derived from confidenceScore. The predecessor filed
  // anything scoring >= 90 as verified, which is how a fabricated 95 entered
  // the ledger marked verified. A person verifies.
  row.status = input.status ?? 'cần_kiểm_tra';

  const { data, error } = await supabase.from('expenses').insert(row).select().single();
  if (error) {
    console.error('Could not create expense:', error);
    return null;
  }

  const created = toExpense(data);
  void writeAudit(projectId, 'CREATE', created, `Thêm chi phí ${created.merchant}`);
  return created;
}

export async function updateExpense(
  id: string,
  projectId: string,
  patch: Partial<Expense>
): Promise<Expense | null> {
  const { data, error } = await supabase
    .from('expenses')
    .update(fromExpense(patch))
    .eq('id', id)
    .select()
    .single();

  if (error) {
    console.error('Could not update expense:', error);
    return null;
  }

  const updated = toExpense(data);
  void writeAudit(projectId, 'UPDATE', updated, `Sửa chi phí ${updated.merchant}`);
  return updated;
}

/**
 * Soft delete. This is what the bin button does.
 *
 * A hard DELETE is admin-only at the RLS level and intentionally not exposed
 * here: these are financial records, and removing one should not be a
 * one-tap action on a phone. Restoring is just clearing deleted_at.
 */
export async function softDeleteExpense(id: string, projectId: string): Promise<boolean> {
  const { data, error } = await supabase
    .from('expenses')
    .update({ deleted_at: new Date().toISOString() })
    .eq('id', id)
    .select()
    .single();

  if (error) {
    console.error('Could not delete expense:', error);
    return false;
  }
  void writeAudit(projectId, 'DELETE', toExpense(data), `Xóa chi phí ${data.merchant}`);
  return true;
}

export async function restoreExpense(id: string, projectId: string): Promise<boolean> {
  const { data, error } = await supabase
    .from('expenses')
    .update({ deleted_at: null })
    .eq('id', id)
    .select()
    .single();

  if (error) {
    console.error('Could not restore expense:', error);
    return false;
  }
  void writeAudit(projectId, 'RESTORE', toExpense(data), `Khôi phục ${data.merchant}`);
  return true;
}

// ---------------------------------------------------------------------------
// Vendor quotations / contracts
// ---------------------------------------------------------------------------

export async function fetchVendorQuotations(projectId: string): Promise<VendorQuotation[]> {
  const { data, error } = await supabase
    .from('vendor_quotations')
    .select('*')
    .eq('project_id', projectId)
    .order('date', { ascending: false });

  if (error) {
    console.warn('Could not load vendor quotations:', error);
    return [];
  }
  return (data || []).map((r: any) => ({
    id: r.id,
    projectId: r.project_id,
    vendorName: r.vendor_name,
    title: r.title ?? '',
    category: sanitizeCategory(r.category),
    subCategory: r.sub_category ?? undefined,
    amount: Number(r.amount) || 0,
    status: r.status,
    date: r.date,
    note: r.note ?? undefined,
    createdAt: r.created_at
  }));
}

export async function saveVendorQuotation(
  projectId: string,
  q: Omit<VendorQuotation, 'id' | 'projectId' | 'createdAt'>
): Promise<boolean> {
  const { error } = await supabase.from('vendor_quotations').insert({
    project_id: projectId,
    vendor_name: q.vendorName,
    title: q.title,
    category: q.category,
    sub_category: q.subCategory ?? null,
    amount: q.amount,
    status: q.status,
    date: q.date,
    note: q.note ?? null
  });
  if (error) console.error('Could not save quotation:', error);
  return !error;
}

/**
 * Correct a contract.
 *
 * Needed because the vendor view reconciles `vendor_quotations.vendor_name`
 * against `expenses.merchant` by exact string, so a contract entered at the
 * wrong value -- or against a name that turns out not to match -- skews that
 * vendor's balance for the life of the job, with nothing looking broken.
 */
export async function updateVendorQuotation(
  id: string,
  projectId: string,
  q: Omit<VendorQuotation, 'id' | 'projectId' | 'createdAt'>
): Promise<boolean> {
  const { error } = await supabase
    .from('vendor_quotations')
    .update({
      vendor_name: q.vendorName,
      title: q.title,
      category: q.category,
      sub_category: q.subCategory ?? null,
      amount: q.amount,
      status: q.status,
      date: q.date,
      note: q.note ?? null
    })
    .eq('id', id);

  if (error) {
    console.error('Could not update quotation:', error);
    return false;
  }
  await writeRecordAudit(projectId, 'UPDATE', q, `Sửa hợp đồng ${q.vendorName} · ${formatVnd(q.amount)}`);
  return true;
}

/**
 * Remove a contract. HARD delete, unlike an expense.
 *
 * `vendor_quotations` has no `deleted_at` and the schema gives it a real
 * DELETE policy, so this is the shape it was built for. The audit row carries
 * the whole record as its snapshot, which is exactly why
 * `expense_audit_log.expense_id` is not a foreign key -- the log has to
 * outlive the row it describes.
 */
export async function deleteVendorQuotation(q: VendorQuotation): Promise<boolean> {
  const { error } = await supabase.from('vendor_quotations').delete().eq('id', q.id);
  if (error) {
    console.error('Could not delete quotation:', error);
    return false;
  }
  await writeRecordAudit(q.projectId, 'DELETE', q, `Xóa hợp đồng ${q.vendorName} · ${formatVnd(q.amount)}`);
  return true;
}

// ---------------------------------------------------------------------------
// Cash flow
// ---------------------------------------------------------------------------

export async function fetchCapitalTransactions(projectId: string): Promise<CapitalTransaction[]> {
  const { data, error } = await supabase
    .from('capital_transactions')
    .select('*')
    .eq('project_id', projectId)
    .order('date', { ascending: false });

  if (error) {
    console.warn('Could not load capital transactions:', error);
    return [];
  }
  return (data || []).map((r: any) => ({
    id: r.id,
    projectId: r.project_id,
    date: r.date,
    amount: Number(r.amount) || 0,
    type: r.type,
    note: r.note ?? '',
    createdAt: r.created_at
  }));
}

export async function fetchProjectFinance(projectId: string): Promise<ProjectFinance> {
  const { data, error } = await supabase
    .from('project_finance')
    .select('*')
    .eq('project_id', projectId)
    .maybeSingle();

  if (error) console.warn('Could not load project finance:', error);

  return {
    projectId,
    initialBankFunds: Number(data?.initial_bank_funds) || 0,
    initialCashFunds: Number(data?.initial_cash_funds) || 0
  };
}

// ---------------------------------------------------------------------------
// Budgets
// ---------------------------------------------------------------------------

export async function fetchCategoryBudgets(projectId: string): Promise<CategoryBudgets> {
  const { data, error } = await supabase
    .from('category_budgets')
    .select('category, amount')
    .eq('project_id', projectId);

  if (error) {
    console.warn('Could not load category budgets:', error);
    return {};
  }

  const out: CategoryBudgets = {};
  for (const row of data || []) {
    out[sanitizeCategory(row.category)] = Number(row.amount) || 0;
  }
  return out;
}

/** Manager-only at the RLS level; a non-manager's call fails rather than silently no-ops. */
export async function setCategoryBudget(
  projectId: string,
  category: ExpenseCategory,
  amount: number
): Promise<boolean> {
  const { error } = await supabase
    .from('category_budgets')
    .upsert(
      // No updated_at here: category_budgets_touch_updated_at sets it
      // server-side (20261118 migration). A client clock that is off by a day
      // would otherwise write a timestamp that sorts wrongly.
      { project_id: projectId, category, amount },
      { onConflict: 'project_id,category' }
    );
  if (error) console.error('Could not set budget:', error);
  return !error;
}

/**
 * Record money moving into the project, or out of the bank into the cash box.
 *
 * Without this the cash position could only ever fall: opening balances minus
 * spend, with no way to top up and no way to account for the trip to the bank
 * that funds a week of cash wages. `cashPosition()` has always consumed these
 * rows; nothing could write one.
 *
 * `deposit` adds to the bank. `cash_deposit` adds directly to cash on hand.
 * `withdrawal` moves bank -> cash and conserves the total, which is why it is
 * one row and not two.
 */
export async function saveCapitalTransaction(
  projectId: string,
  input: { date: string; amount: number; type: CapitalTransactionType; note?: string }
): Promise<boolean> {
  const { data: userData } = await supabase.auth.getUser();
  const { error } = await supabase.from('capital_transactions').insert({
    project_id: projectId,
    date: input.date,
    amount: Math.round(input.amount),
    type: input.type,
    note: input.note?.trim() || '',
    created_by: userData?.user?.id ?? null
  });
  if (error) console.error('Could not save capital transaction:', error);
  return !error;
}

/**
 * The opening balances every other cash figure is measured from.
 *
 * One row per project, so this upserts. Manager-only at the RLS level; a
 * non-manager's call fails rather than silently doing nothing.
 */
export async function saveProjectFinance(
  projectId: string,
  input: { initialBankFunds: number; initialCashFunds: number }
): Promise<boolean> {
  const { error } = await supabase.from('project_finance').upsert(
    {
      project_id: projectId,
      initial_bank_funds: Math.round(input.initialBankFunds),
      initial_cash_funds: Math.round(input.initialCashFunds)
      // updated_at is set by project_finance_touch_updated_at, not here.
    },
    { onConflict: 'project_id' }
  );
  if (error) console.error('Could not save project finance:', error);
  return !error;
}

const capitalLabel = (t: CapitalTransactionType) =>
  t === 'deposit'
    ? 'nạp vốn vào ngân hàng'
    : t === 'cash_deposit'
      ? 'nạp vốn tiền mặt'
      : 'rút ngân hàng sang tiền mặt';

/**
 * Correct a capital transaction.
 *
 * Every cash figure in the app is opening balance, plus deposits, minus
 * withdrawals, minus spend. A deposit keyed with an extra zero therefore
 * misstates the bank position on every screen until it is fixed, and until
 * now there was no way to fix it.
 */
export async function updateCapitalTransaction(
  id: string,
  projectId: string,
  input: { date: string; amount: number; type: CapitalTransactionType; note?: string }
): Promise<boolean> {
  const { error } = await supabase
    .from('capital_transactions')
    .update({
      date: input.date,
      amount: Math.round(input.amount),
      type: input.type,
      note: input.note?.trim() || ''
    })
    .eq('id', id);

  if (error) {
    console.error('Could not update capital transaction:', error);
    return false;
  }
  await writeRecordAudit(
    projectId,
    'UPDATE',
    input,
    `Sửa ${capitalLabel(input.type)} · ${formatVnd(input.amount)}`
  );
  return true;
}

/** Hard delete, with the record kept in the audit snapshot. See deleteVendorQuotation. */
export async function deleteCapitalTransaction(tx: CapitalTransaction): Promise<boolean> {
  const { error } = await supabase.from('capital_transactions').delete().eq('id', tx.id);
  if (error) {
    console.error('Could not delete capital transaction:', error);
    return false;
  }
  await writeRecordAudit(
    tx.projectId,
    'DELETE',
    tx,
    `Xóa ${capitalLabel(tx.type)} · ${formatVnd(tx.amount)}`
  );
  return true;
}

// ---------------------------------------------------------------------------
// Audit log
// ---------------------------------------------------------------------------

export async function fetchAuditLog(projectId: string, limit = 200): Promise<AuditEntry[]> {
  const { data, error } = await supabase
    .from('expense_audit_log')
    .select('*')
    .eq('project_id', projectId)
    .order('created_at', { ascending: false })
    .limit(limit);

  if (error) {
    console.warn('Could not load audit log:', error);
    return [];
  }
  return (data || []).map((r: any) => ({
    id: r.id,
    projectId: r.project_id,
    expenseId: r.expense_id ?? undefined,
    action: r.action,
    snapshot: r.snapshot ?? undefined,
    description: r.description ?? '',
    actor: r.actor ?? undefined,
    createdAt: r.created_at
  }));
}

/**
 * Append one audit row. Best-effort and never throws: a failed audit write
 * must not roll back or block the user's actual edit, which has already
 * committed by the time this runs.
 *
 * The log is append-only in the database -- there is no UPDATE or DELETE
 * policy on it for any role, including admin.
 */
/**
 * Audit a record that is not an expense, so `expense_id` stays null.
 *
 * The table is named expense_audit_log but it is the project's log: contracts
 * and capital transactions move the same numbers an expense does, and a
 * corrected figure with no trail is how a ledger stops being trustworthy.
 *
 * Best-effort, like writeAudit: the change has already committed by the time
 * this runs, and a failed log must not look like a failed edit.
 */
async function writeRecordAudit(
  projectId: string,
  action: AuditEntry['action'],
  snapshot: unknown,
  description: string
): Promise<void> {
  try {
    const { data: session } = await supabase.auth.getSession();
    await supabase.from('expense_audit_log').insert({
      project_id: projectId,
      expense_id: null,
      action,
      snapshot,
      description,
      actor: session?.session?.user?.id ?? null
    });
  } catch (err) {
    console.warn('Audit log write failed (the edit itself succeeded):', err);
  }
}

async function writeAudit(
  projectId: string,
  action: AuditEntry['action'],
  snapshot: Expense,
  description: string
): Promise<void> {
  try {
    const { data: session } = await supabase.auth.getSession();
    await supabase.from('expense_audit_log').insert({
      project_id: projectId,
      expense_id: snapshot.id,
      action,
      snapshot,
      description,
      actor: session?.session?.user?.id ?? null
    });
  } catch (err) {
    console.warn('Audit log write failed (the edit itself succeeded):', err);
  }
}

// ---------------------------------------------------------------------------
// Derived figures live in expenseMath.ts -- pure, no Supabase import, so they
// can be unit-tested and reused without a client. Re-exported here so callers
// have a single import for "everything expenses".
// ---------------------------------------------------------------------------

export {
  totalsByCategory,
  cashPosition,
  formatVnd,
  formatVndCompact,
  budgetRows,
  committedUnpaid,
  type BudgetRow,
  type CategoryTotal
} from './expenseMath';
