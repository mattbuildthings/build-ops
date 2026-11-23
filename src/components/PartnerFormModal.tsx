import React, { useState } from 'react';
import type { ProjectContact } from '../lib/types';
import { contactDisplayName, safeLink, VENDOR_GROUPS, type VendorGroup } from '../lib/vendors';
import { saveContact } from '../lib/inboxData';
import { Dialog } from './ui/Dialog';
import { Button } from './ui/Button';
import { getLanguage, t } from '../lib/i18n';

/**
 * "Thêm đối tác" / edit a partner.
 *
 *   Tên                 the real name -- invoices and quotes match on it, exactly
 *   Ghi chú / sản phẩm  shown after the name: "Bob Vu (Paint)"; searchable
 *   Loại đối tác        one of the four Đối Tác groups
 *   Số điện thoại       searchable
 *   Link                website / Facebook / Zalo / shop page; opens in a new tab
 */
export const PartnerFormModal: React.FC<{
  projectId: string;
  /** Editing an existing partner record. */
  existing?: ProjectContact;
  /** Adding details to a vendor known only from invoices: name is fixed. */
  lockedName?: string;
  defaultKind?: VendorGroup;
  /** Names already used by partner records, to stop duplicates. */
  takenNames: string[];
  onClose: () => void;
  onSaved: (c: ProjectContact) => void;
}> = ({ projectId, existing, lockedName, defaultKind, takenNames, onClose, onSaved }) => {
  const [name, setName] = useState(existing?.name ?? lockedName ?? '');
  const [note, setNote] = useState(existing?.role ?? '');
  const [kind, setKind] = useState<VendorGroup>(existing?.kind ?? defaultKind ?? 'materials');
  const [phone, setPhone] = useState(existing?.phone ?? '');
  const [link, setLink] = useState(existing?.link ?? '');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const en = getLanguage() === 'en';

  const nameLocked = Boolean(lockedName);
  const preview = name.trim() ? contactDisplayName({ name: name.trim(), role: note }) : '';

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = name.trim();
    if (!cleanName) return setError(t('Nhập tên đối tác.'));
    if (cleanName !== existing?.name && takenNames.includes(cleanName)) {
      return setError(t('Đã có đối tác với tên này.'));
    }
    let cleanLink: string | null = null;
    if (link.trim()) {
      cleanLink = safeLink(link);
      if (!cleanLink) return setError(t('Link không hợp lệ. Dán địa chỉ trang web, VD: facebook.com/ten-cua-hang'));
    }
    setSaving(true);
    try {
      const saved = await saveContact(projectId, {
        id: existing?.id,
        name: cleanName,
        role: note,
        phone,
        kind,
        link: cleanLink
      });
      onSaved(saved);
      onClose();
    } catch (err: any) {
      setError(t('Không lưu được: ') + (err.message || ''));
    } finally {
      setSaving(false);
    }
  };

  const field = 'field w-full px-3 py-2.5 text-sm';
  const label = 'block text-sm font-bold text-ink mb-1';

  return (
    <Dialog title={existing ? t('Sửa đối tác') : t('Thêm đối tác')} onClose={onClose} size="md">
      <form onSubmit={submit} className="space-y-3.5">
        <div>
          <label htmlFor="partner-name" className={label}>{t('Tên')} *</label>
          <input
            id="partner-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            readOnly={nameLocked}
            autoFocus={!nameLocked}
            placeholder="Bob Vu"
            className={`${field} ${nameLocked ? 'bg-card-alt text-ink-soft' : ''}`}
          />
          <p className="text-xs text-ink-faint mt-1">
            {nameLocked
              ? t('Giữ nguyên tên như trên hóa đơn để thanh toán vẫn khớp.')
              : t('Ghi đúng tên như trên hóa đơn / báo giá để thanh toán khớp với đối tác.')}
          </p>
        </div>

        <div>
          <label htmlFor="partner-note" className={label}>{t('Ghi chú / sản phẩm')}</label>
          <input
            id="partner-note"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            autoFocus={nameLocked}
            placeholder={t('Sơn nước')}
            maxLength={60}
            className={field}
          />
          {preview && (
            <p className="text-xs text-ink-faint mt-1">
              {t('Hiển thị là')}: <strong className="text-ink">{preview}</strong>
            </p>
          )}
        </div>

        <div>
          <label htmlFor="partner-kind" className={label}>{t('Loại đối tác')}</label>
          <select id="partner-kind" value={kind} onChange={(e) => setKind(e.target.value as VendorGroup)} className={`${field} font-semibold`}>
            {VENDOR_GROUPS.map((g) => (
              <option key={g.id} value={g.id}>{en ? g.en : t(g.vi)}</option>
            ))}
          </select>
        </div>

        <div className="grid sm:grid-cols-2 gap-3.5">
          <div>
            <label htmlFor="partner-phone" className={label}>{t('Số điện thoại')}</label>
            <input id="partner-phone" type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="0903 123 456" className={field} />
          </div>
          <div>
            <label htmlFor="partner-link" className={label}>{t('Link')} <span className="font-normal text-ink-faint">(web, Facebook, Zalo)</span></label>
            <input
              id="partner-link"
              type="url"
              inputMode="url"
              value={link}
              onChange={(e) => setLink(e.target.value)}
              placeholder="facebook.com/son-ha"
              className={field}
            />
          </div>
        </div>

        {error && <p className="text-sm text-danger">{error}</p>}

        <div className="flex justify-end gap-2 pt-1">
          <Button type="button" variant="ghost" onClick={onClose}>{t('Hủy')}</Button>
          <Button type="submit" variant="primary" disabled={saving}>{saving ? t('Đang lưu…') : t('Lưu')}</Button>
        </div>
      </form>
    </Dialog>
  );
};
