import React, { useState } from 'react';
import { Check, Copy, Link2, Shield, Eye, UserCheck, Share2 } from 'lucide-react';
import type { Project, UserRole } from '../lib/types';
import { buildInviteUrl, createInvite, type UserInvite } from '../lib/invites';
import { Dialog } from './ui/Dialog';
import { Button } from './ui/Button';
import { t } from '../lib/i18n';

type InviteRole = Extract<UserRole, 'guest' | 'user' | 'admin'>;

interface InviteUserModalProps {
  projects: Project[];
  activeProjectId?: string | null;
  onClose: () => void;
  onCreated: (invite: UserInvite) => void;
}

/**
 * Copy-link invite generator.
 *
 * Role selection is mandatory before a link can be generated: nothing defaults
 * silently, so an admin always chooses explicitly between Guest (view-only),
 * User (assigned sites), and Admin (full rights).
 */
export const InviteUserModal: React.FC<InviteUserModalProps> = ({
  projects,
  activeProjectId,
  onClose,
  onCreated
}) => {
  const [role, setRole] = useState<InviteRole | null>(null);
  const [selectedProjects, setSelectedProjects] = useState<string[]>(() =>
    activeProjectId ? [activeProjectId] : []
  );
  const [note, setNote] = useState('');
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<UserInvite | null>(null);
  const [copied, setCopied] = useState(false);

  const toggleProject = (id: string) => {
    setSelectedProjects((prev) =>
      prev.includes(id) ? prev.filter((p) => p !== id) : [...prev, id]
    );
  };

  const canGenerate =
    role !== null && (role === 'admin' || projects.length === 0 || selectedProjects.length > 0);

  const handleGenerate = async () => {
    if (!role) return;
    setCreating(true);
    setError(null);
    try {
      const invite = await createInvite({
        role,
        projectIds: role === 'admin' ? [] : selectedProjects,
        note
      });
      setCreated(invite);
      onCreated(invite);
    } catch (err: any) {
      setError(err?.message || t('Không tạo được link mời.'));
    } finally {
      setCreating(false);
    }
  };

  const inviteUrl = created ? buildInviteUrl(created.token) : '';

  const copyLink = async () => {
    if (!inviteUrl) return;
    try {
      await navigator.clipboard.writeText(inviteUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      /* fallback: input is selectable */
    }
  };

  const shareLink = async () => {
    if (!inviteUrl || !navigator.share) return;
    try {
      await navigator.share({
        title: 'Build Ops',
        text: t('Lời mời tham gia Build Ops'),
        url: inviteUrl
      });
    } catch {
      /* user cancelled */
    }
  };

  const roleOptions: Array<{
    id: InviteRole;
    title: string;
    desc: string;
    icon: React.ReactNode;
  }> = [
    {
      id: 'guest',
      title: t('Khách'),
      desc: t('Chỉ xem nhật ký & báo cáo của công trình được chọn.'),
      icon: <Eye className="w-4 h-4 shrink-0" />
    },
    {
      id: 'user',
      title: t('Người dùng'),
      desc: t('Ghi nhật ký, chụp hóa đơn & cập nhật trên công trình được chọn.'),
      icon: <UserCheck className="w-4 h-4 shrink-0" />
    },
    {
      id: 'admin',
      title: t('Quản trị'),
      desc: t('Toàn quyền mọi công trình, tài chính, mở khóa & phân quyền.'),
      icon: <Shield className="w-4 h-4 shrink-0" />
    }
  ];

  return (
    <Dialog
      title={t('Mời người dùng mới')}
      onClose={onClose}
      size="md"
      footer={
        created ? (
          <Button variant="primary" onClick={onClose}>
            {t('Xong')}
          </Button>
        ) : (
          <>
            <Button variant="ghost" onClick={onClose} disabled={creating}>
              {t('Hủy')}
            </Button>
            <Button
              variant="primary"
              onClick={handleGenerate}
              disabled={!canGenerate || creating}
              icon={<Link2 className="w-4 h-4" />}
            >
              {creating ? t('Đang tạo…') : t('Tạo link mời')}
            </Button>
          </>
        )
      }
    >
      {created ? (
        <div className="space-y-4 py-1">
          <div className="p-3.5 rounded-[12px] bg-positive/10 border border-positive/30 text-sm text-ink space-y-1">
            <p className="font-bold text-positive">{t('Đã tạo link mời thành công!')}</p>
            <p className="text-xs text-ink-soft">
              {t('Link dùng 1 lần, có hiệu lực 7 ngày. Gửi link này qua Zalo/WhatsApp để người được mời tạo tài khoản với đúng quyền đã chọn.')}
            </p>
          </div>

          <div className="space-y-2">
            <label className="block text-xs font-bold text-ink-soft uppercase tracking-wider">
              {t('Link mời')}
            </label>
            <input
              type="text"
              readOnly
              value={inviteUrl}
              onFocus={(e) => e.currentTarget.select()}
              className="field w-full px-3 py-2.5 text-xs font-mono select-all"
            />
            <div className="flex flex-wrap gap-2">
              <Button
                variant="primary"
                size="sm"
                onClick={copyLink}
                icon={copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
              >
                {copied ? t('Đã chép link') : t('Chép link mời')}
              </Button>
              {typeof navigator !== 'undefined' && typeof navigator.share === 'function' && (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={shareLink}
                  icon={<Share2 className="w-4 h-4" />}
                >
                  {t('Chia sẻ')}
                </Button>
              )}
            </div>
          </div>
        </div>
      ) : (
        <div className="space-y-4 py-1">
          {/* Step 1: Role (Mandatory) */}
          <div className="space-y-2">
            <p className="text-xs font-bold text-ink uppercase tracking-wider">
              1. {t('Chọn quyền trước khi tạo link')} *
            </p>
            <div className="grid gap-2">
              {roleOptions.map((opt) => {
                const active = role === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setRole(opt.id)}
                    aria-pressed={active}
                    className={`w-full text-left p-3 rounded-[12px] border transition cursor-pointer flex items-start gap-2.5 ${
                      active
                        ? 'bg-accent text-accent-ink border-accent shadow-sm'
                        : 'bg-paper text-ink border-border-subtle hover:border-border-strong'
                    }`}
                  >
                    <span className="mt-0.5">{opt.icon}</span>
                    <span className="min-w-0">
                      <span className="block text-sm font-bold">{opt.title}</span>
                      <span className={`block text-xs mt-0.5 ${active ? 'opacity-90' : 'text-ink-faint'}`}>
                        {opt.desc}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Step 2: Sites (required for Guest & User when projects exist) */}
          {role && role !== 'admin' && projects.length > 0 && (
            <div className="space-y-2">
              <p className="text-xs font-bold text-ink uppercase tracking-wider">
                2. {t('Chọn công trình được truy cập')} *
              </p>
              <div className="grid gap-1.5 max-h-44 overflow-y-auto">
                {projects.map((p) => {
                  const checked = selectedProjects.includes(p.id);
                  return (
                    <label
                      key={p.id}
                      className={`flex items-center justify-between gap-2 p-2.5 rounded-[10px] border cursor-pointer transition ${
                        checked
                          ? 'bg-accent-soft border-accent/40 text-ink'
                          : 'bg-paper border-border text-ink-soft'
                      }`}
                    >
                      <span className="text-sm font-semibold truncate">
                        {p.code ? `${p.code} · ` : ''}
                        {p.name}
                      </span>
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleProject(p.id)}
                        className="w-4 h-4 accent-[var(--color-accent)] shrink-0 cursor-pointer"
                      />
                    </label>
                  );
                })}
              </div>
              {selectedProjects.length === 0 && (
                <p className="text-xs text-warning">{t('Chọn ít nhất 1 công trình cho tài khoản này.')}</p>
              )}
            </div>
          )}

          {role === 'admin' && (
            <p className="text-xs text-ink-faint bg-card-alt rounded-[10px] p-2.5">
              {t('Quản trị viên tự động có quyền trên tất cả công trình.')}
            </p>
          )}

          {/* Optional label */}
          <div>
            <label htmlFor="invite-note" className="block text-xs font-bold text-ink-soft mb-1">
              {t('Ghi chú (tùy chọn)')}
            </label>
            <input
              id="invite-note"
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder={t('VD: Anh Nam — kỹ sư hiện trường')}
              className="field w-full px-3 py-2 text-sm"
            />
          </div>

          {error && <p className="text-xs text-danger font-medium">{error}</p>}
        </div>
      )}
    </Dialog>
  );
};
