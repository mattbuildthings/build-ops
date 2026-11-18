import React, { useMemo, useState } from 'react';
import { ArrowDownToLine, ArrowRightLeft, Plus, Wallet } from 'lucide-react';
import {
  cashPosition,
  deleteCapitalTransaction,
  formatVnd,
  saveCapitalTransaction,
  saveProjectFinance,
  updateCapitalTransaction,
  type CapitalTransaction,
  type Expense,
  type ProjectFinance
} from '../lib/expenses';
import { Badge } from './ui/Badge';
import { Button } from './ui/Button';
import { Card } from './ui/Card';
import { Dialog } from './ui/Dialog';
import { Input } from './ui/Input';
import { Select } from './ui/Select';

/**
 * Dòng Tiền — where money comes from, not just where it went.
 *
 * `cashPosition()` has always consumed capital transactions and opening
 * balances, but nothing could write either, so the bank and cash figures
 * could only ever fall: opening balance minus spend, forever. There was no
 * way to record a client payment landing, or the trip to the bank that funds
 * a week of cash wages.
 *
 * A `withdrawal` is ONE row, not two. It moves bank -> cash and conserves the
 * total, which is what a site manager actually does; recording it as a
 * payment out of the bank plus a payment into the box invites them to
 * disagree.
 */

interface CashFlowPanelProps {
  projectId: string;
  expenses: Expense[];
  capital: CapitalTransaction[];
  finance: ProjectFinance | null;
  /** True when the signed-in person may write. Managers only, matching RLS. */
  canEdit: boolean;
  onChanged: () => void;
}

const today = () => new Date().toISOString().split('T')[0];

/** Accepts "1.610.000", "1,610,000" and "1610000" alike. */
function parseVnd(raw: string): number | null {
  const digits = raw.replace(/[^\d]/g, '');
  if (!digits) return null;
  const n = Number(digits);
  return Number.isFinite(n) ? n : null;
}

const vnDate = (ymd: string) => {
  const [y, m, d] = ymd.split('-');
  return `${d}/${m}/${y}`;
};

export const CashFlowPanel: React.FC<CashFlowPanelProps> = ({
  projectId,
  expenses,
  capital,
  finance,
  canEdit,
  onChanged
}) => {
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<CapitalTransaction | null>(null);
  const [editingOpening, setEditingOpening] = useState(false);

  const position = useMemo(
    () =>
      cashPosition(expenses, capital, finance ?? { projectId, initialBankFunds: 0, initialCashFunds: 0 }),
    [expenses, capital, finance, projectId]
  );

  const deposits = capital.filter((c) => c.type === 'deposit').reduce((s, c) => s + c.amount, 0);
  const withdrawals = capital.filter((c) => c.type === 'withdrawal').reduce((s, c) => s + c.amount, 0);

  return (
    <div className="mt-3 space-y-3">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
        <Card padding="p-3">
          <span className="label-micro">🏦 Ngân hàng</span>
          <p
            className={`font-mono text-base mt-1 tabular-nums ${
              position.bank < 0 ? 'text-danger' : 'text-ink'
            }`}
          >
            {formatVnd(position.bank)}
          </p>
        </Card>
        <Card padding="p-3">
          <span className="label-micro">💵 Tiền mặt</span>
          <p
            className={`font-mono text-base mt-1 tabular-nums ${
              position.cash < 0 ? 'text-danger' : 'text-ink'
            }`}
          >
            {formatVnd(position.cash)}
          </p>
        </Card>
        <Card padding="p-3">
          <span className="label-micro">Đã nạp vốn</span>
          <p className="font-mono text-base mt-1 tabular-nums text-ink">{formatVnd(deposits)}</p>
        </Card>
        <Card padding="p-3">
          <span className="label-micro">Tổng khả dụng</span>
          <p className="font-mono text-base mt-1 tabular-nums text-ink">
            {formatVnd(position.bank + position.cash)}
          </p>
        </Card>
      </div>

      <Card padding="p-3">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <span className="label-micro">Số dư đầu kỳ</span>
            <p className="text-sm text-ink-soft mt-1">
              Ngân hàng{' '}
              <span className="font-mono text-ink">{formatVnd(finance?.initialBankFunds ?? 0)}</span>
              {' · '}Tiền mặt{' '}
              <span className="font-mono text-ink">{formatVnd(finance?.initialCashFunds ?? 0)}</span>
            </p>
            <p className="text-xs text-ink-faint mt-1">
              Mọi con số dòng tiền đều tính từ đây. Đã rút {formatVnd(withdrawals)} từ ngân hàng
              sang tiền mặt.
            </p>
          </div>
          {canEdit && (
            <Button variant="secondary" size="sm" onClick={() => setEditingOpening(true)}>
              Sửa
            </Button>
          )}
        </div>
      </Card>

      <div className="flex items-center justify-between gap-2">
        <span className="label-micro">Nạp / rút vốn ({capital.length})</span>
        {canEdit && (
          <Button size="sm" onClick={() => setAdding(true)} icon={<Plus className="w-4 h-4" />}>
            Thêm
          </Button>
        )}
      </div>

      {capital.length === 0 ? (
        <p className="text-sm text-ink-soft py-6 text-center">
          Chưa có giao dịch vốn nào.
          {canEdit ? ' Thêm lần nạp vốn đầu tiên để theo dõi dòng tiền.' : ''}
        </p>
      ) : (
        <ul className="grid gap-2">
          {capital.map((c) => (
            <li key={c.id}>
              <Card
                padding="p-0"
                className={canEdit ? 'hover:border-border-strong transition' : undefined}
              >
                <button
                  type="button"
                  disabled={!canEdit}
                  onClick={() => setEditing(c)}
                  className="w-full text-left p-3 disabled:cursor-default"
                  aria-label={canEdit ? `Sửa giao dịch ${formatVnd(c.amount)}` : undefined}
                >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      {c.type === 'deposit' ? (
                        <ArrowDownToLine className="w-4 h-4 text-positive shrink-0" />
                      ) : (
                        <ArrowRightLeft className="w-4 h-4 text-info shrink-0" />
                      )}
                      <span className="text-sm font-semibold text-ink">
                        {c.type === 'deposit' ? 'Nạp vốn vào ngân hàng' : 'Rút ngân hàng → tiền mặt'}
                      </span>
                    </div>
                    <p className="font-mono text-xs text-ink-faint mt-1">{vnDate(c.date)}</p>
                    {c.note && <p className="text-sm text-ink-soft mt-1">{c.note}</p>}
                  </div>
                  <span className="font-mono text-sm text-ink tabular-nums shrink-0">
                    {formatVnd(c.amount)}
                  </span>
                </div>
                </button>
              </Card>
            </li>
          ))}
        </ul>
      )}

      {adding && (
        <CapitalFormModal
          projectId={projectId}
          onClose={() => setAdding(false)}
          onSaved={onChanged}
        />
      )}
      {editing && (
        <CapitalFormModal
          projectId={projectId}
          existing={editing}
          onClose={() => setEditing(null)}
          onSaved={onChanged}
        />
      )}
      {editingOpening && (
        <OpeningBalanceModal
          projectId={projectId}
          finance={finance}
          onClose={() => setEditingOpening(false)}
          onSaved={onChanged}
        />
      )}
    </div>
  );
};

const CapitalFormModal: React.FC<{
  projectId: string;
  /** Present when correcting a row rather than adding one. */
  existing?: CapitalTransaction;
  onClose: () => void;
  onSaved: () => void;
}> = ({ projectId, existing, onClose, onSaved }) => {
  const [type, setType] = useState<'deposit' | 'withdrawal'>(existing?.type ?? 'deposit');
  const [amountStr, setAmountStr] = useState(existing ? String(existing.amount) : '');
  const [date, setDate] = useState(existing?.date ?? today());
  const [note, setNote] = useState(existing?.note ?? '');
  const [saving, setSaving] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const amount = parseVnd(amountStr);
  const valid = amount !== null && amount > 0 && !!date;

  const handleSave = async () => {
    if (!valid || amount === null) return;
    setSaving(true);
    setError(null);
    const ok = existing
      ? await updateCapitalTransaction(existing.id, projectId, { date, amount, type, note })
      : await saveCapitalTransaction(projectId, { date, amount, type, note });
    setSaving(false);
    if (ok) {
      onSaved();
      onClose();
    } else {
      setError('Không lưu được. Chỉ quản lý mới ghi được giao dịch vốn.');
    }
  };

  const handleDelete = async () => {
    if (!existing) return;
    setSaving(true);
    setError(null);
    const ok = await deleteCapitalTransaction(existing);
    setSaving(false);
    if (ok) {
      onSaved();
      onClose();
    } else {
      setError('Không xóa được. Chỉ quản lý mới xóa được giao dịch vốn.');
    }
  };

  return (
    <Dialog
      title={existing ? 'Sửa giao dịch vốn' : 'Nạp / rút vốn'}
      onClose={onClose}
      footer={
        <>
          {existing && (
            <Button
              variant="danger"
              onClick={() => setConfirmingDelete(true)}
              disabled={saving}
              className="mr-auto"
            >
              Xóa
            </Button>
          )}
          <Button variant="ghost" onClick={onClose} disabled={saving}>
            Hủy
          </Button>
          <Button variant="primary" onClick={handleSave} disabled={!valid || saving}>
            {saving ? 'Đang lưu…' : 'Lưu'}
          </Button>
        </>
      }
    >
      <div className="grid gap-3 pb-1">
        <Select
          label="Loại giao dịch *"
          value={type}
          onChange={(e) => setType(e.target.value as 'deposit' | 'withdrawal')}
          options={[
            { value: 'deposit', label: 'Nạp vốn vào ngân hàng' },
            { value: 'withdrawal', label: 'Rút ngân hàng → quỹ tiền mặt' }
          ]}
        />

        <Input
          label="Số tiền (VND) *"
          inputMode="numeric"
          value={amountStr}
          onChange={(e) => setAmountStr(e.target.value)}
          placeholder="50.000.000"
          className="font-mono text-base"
        />
        {amount !== null && (
          <p className="text-xs text-ink-faint -mt-2 font-mono">{formatVnd(amount)}</p>
        )}

        <Input label="Ngày *" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        <Input
          label="Ghi chú"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Chủ đầu tư chuyển đợt 2"
        />

        <p className="text-xs text-ink-faint">
          {type === 'deposit'
            ? 'Cộng vào số dư ngân hàng.'
            : 'Chuyển từ ngân hàng sang quỹ tiền mặt — tổng không đổi.'}
        </p>
        {confirmingDelete && existing && (
          <div className="rounded-[8px] bg-danger-soft p-3 space-y-2">
            <p className="text-xs text-ink-soft">
              Xóa hẳn giao dịch này? Số dư ngân hàng và tiền mặt sẽ được tính lại ngay.
              Giao dịch không khôi phục được — chỉ còn trong Lịch sử.
            </p>
            <div className="flex gap-2">
              <Button variant="danger" size="sm" onClick={handleDelete} disabled={saving}>
                {saving ? 'Đang xóa…' : 'Xóa hẳn'}
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setConfirmingDelete(false)}>
                Giữ lại
              </Button>
            </div>
          </div>
        )}

        {error && <p className="text-xs text-danger">{error}</p>}
      </div>
    </Dialog>
  );
};

const OpeningBalanceModal: React.FC<{
  projectId: string;
  finance: ProjectFinance | null;
  onClose: () => void;
  onSaved: () => void;
}> = ({ projectId, finance, onClose, onSaved }) => {
  const [bank, setBank] = useState(String(finance?.initialBankFunds ?? ''));
  const [cash, setCash] = useState(String(finance?.initialCashFunds ?? ''));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const bankN = parseVnd(bank) ?? 0;
  const cashN = parseVnd(cash) ?? 0;

  const handleSave = async () => {
    setSaving(true);
    setError(null);
    const ok = await saveProjectFinance(projectId, {
      initialBankFunds: bankN,
      initialCashFunds: cashN
    });
    setSaving(false);
    if (ok) {
      onSaved();
      onClose();
    } else {
      setError('Không lưu được. Chỉ quản lý mới đặt được số dư đầu kỳ.');
    }
  };

  return (
    <Dialog
      title="Số dư đầu kỳ"
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={saving}>
            Hủy
          </Button>
          <Button variant="primary" onClick={handleSave} disabled={saving}>
            {saving ? 'Đang lưu…' : 'Lưu'}
          </Button>
        </>
      }
    >
      <div className="grid gap-3 pb-1">
        <Input
          label="Số dư ngân hàng đầu kỳ (VND)"
          inputMode="numeric"
          value={bank}
          onChange={(e) => setBank(e.target.value)}
          placeholder="1.000.000.000"
          className="font-mono text-base"
        />
        <Input
          label="Quỹ tiền mặt đầu kỳ (VND)"
          inputMode="numeric"
          value={cash}
          onChange={(e) => setCash(e.target.value)}
          placeholder="100.000.000"
          className="font-mono text-base"
        />
        <div className="flex items-start gap-2 rounded-[8px] bg-card-alt p-2.5">
          <Wallet className="w-4 h-4 text-accent shrink-0 mt-0.5" />
          <p className="text-xs text-ink-soft">
            Đây là điểm bắt đầu, không phải số dư hiện tại. Mọi khoản chi và giao dịch vốn đều
            được tính từ hai con số này:{' '}
            <span className="font-mono">{formatVnd(bankN + cashN)}</span> tổng vốn ban đầu.
          </p>
        </div>
        <Badge tone="warning" className="!h-auto !px-2 !py-1 !normal-case !tracking-normal">
          Sửa số dư đầu kỳ sẽ thay đổi mọi báo cáo dòng tiền
        </Badge>
        {error && <p className="text-xs text-danger">{error}</p>}
      </div>
    </Dialog>
  );
};
