import React, { useEffect, useState, useCallback } from 'react';
import {
  Building2,
  Plus,
  MapPin,
  Crosshair,
  RefreshCw,
  X,
  Users,
  ChevronRight,
  CheckCircle2,
  Archive,
  Clock,
  UserPlus,
  Copy,
  Check,
  Trash2
} from 'lucide-react';
import { ASSIGNABLE_ROLES, Project, roleLabel, UserProfile, UserRole } from '../lib/types';
import { supabase } from '../lib/supabase';
import { Toast } from '../components/Toast';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { Dialog } from '../components/ui/Dialog';
import { InviteUserModal } from '../components/InviteUserModal';
import { buildInviteUrl, fetchInvites, revokeInvite, type UserInvite } from '../lib/invites';
import {
  fetchProjectMemberIds,
  isAdmin,
  isManager,
  markUserReviewed,
  setProjectMembership,
  setUserRole
} from '../lib/session';
import { t } from '../lib/i18n';

interface ProjectsRouteProps {
  projects: Project[];
  profile: UserProfile | null;
  profiles: Record<string, UserProfile>;
  activeProject: Project | null;
  onSelectProject: (projectId: string | null) => void;
  onProjectsChanged: () => void;
}

const BLANK = {
  name: '',
  code: '',
  address: '',
  client_name: '',
  latitude: '',
  longitude: ''
};

export const ProjectsRoute: React.FC<ProjectsRouteProps> = ({
  projects,
  profile,
  profiles,
  activeProject,
  onSelectProject,
  onProjectsChanged
}) => {
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<Project | null>(null);
  const [form, setForm] = useState({ ...BLANK });
  const [saving, setSaving] = useState(false);
  const [locating, setLocating] = useState(false);
  const [showTeam, setShowTeam] = useState(true);
  const [showInviteModal, setShowInviteModal] = useState(false);
  const [invites, setInvites] = useState<UserInvite[]>([]);
  const [copiedInviteId, setCopiedInviteId] = useState<string | null>(null);
  const [savingRole, setSavingRole] = useState<string | null>(null);
  const [membersFor, setMembersFor] = useState<string | null>(null);
  const [memberIds, setMemberIds] = useState<string[]>([]);
  const [loadingMembers, setLoadingMembers] = useState(false);
  const [savingMember, setSavingMember] = useState<string | null>(null);
  const [confirmDeleteProject, setConfirmDeleteProject] = useState<Project | null>(null);
  const [deletingProject, setDeletingProject] = useState(false);

  const [toast, setToast] = useState<{ message: string; type: 'success' | 'error' | 'info'; open: boolean }>({
    message: '',
    type: 'success',
    open: false
  });

  const showToast = (message: string, type: 'success' | 'error' | 'info') =>
    setToast({ message, type, open: true });

  const manager = isManager(profile);
  const admin = isAdmin(profile);

  const loadInvites = useCallback(async () => {
    if (!admin) return;
    setInvites(await fetchInvites());
  }, [admin]);

  useEffect(() => {
    void loadInvites();
  }, [loadInvites]);

  const handleCopyInvite = async (inv: UserInvite) => {
    try {
      await navigator.clipboard.writeText(buildInviteUrl(inv.token));
      setCopiedInviteId(inv.id);
      showToast(t('Đã chép link mời.'), 'success');
      setTimeout(() => setCopiedInviteId((cur) => (cur === inv.id ? null : cur)), 2000);
    } catch {
      showToast(t('Không chép được link.'), 'error');
    }
  };

  const handleRevokeInvite = async (inv: UserInvite) => {
    try {
      await revokeInvite(inv.id);
      setInvites((prev) => prev.filter((x) => x.id !== inv.id));
      showToast(t('Đã thu hồi link mời.'), 'info');
    } catch (err: any) {
      showToast(t('Lỗi: ') + (err?.message || t('Thử lại')), 'error');
    }
  };

  const openCreate = () => {
    setEditing(null);
    setForm({ ...BLANK });
    setShowForm(true);
  };

  const openEdit = (p: Project) => {
    setEditing(p);
    setForm({
      name: p.name,
      code: p.code || '',
      address: p.address || '',
      client_name: p.client_name || '',
      latitude: p.latitude != null ? String(p.latitude) : '',
      longitude: p.longitude != null ? String(p.longitude) : ''
    });
    setShowForm(true);
  };

  /** Standing on the site is the easiest way to get its coordinates. */
  const useCurrentLocation = () => {
    if (!navigator.geolocation) {
      showToast(t('Thiết bị không hỗ trợ định vị.'), 'error');
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setForm((f) => ({
          ...f,
          latitude: pos.coords.latitude.toFixed(5),
          longitude: pos.coords.longitude.toFixed(5)
        }));
        setLocating(false);
        showToast(t('Đã lấy toạ độ hiện tại.'), 'success');
      },
      (err) => {
        setLocating(false);
        showToast(t('Không lấy được vị trí: ') + err.message, 'error');
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  };

  const handleSave = async () => {
    if (!form.name.trim()) {
      showToast(t('Vui lòng nhập tên công trình.'), 'info');
      return;
    }

    setSaving(true);
    try {
      const payload = {
        name: form.name.trim(),
        code: form.code.trim().toUpperCase() || null,
        address: form.address.trim() || null,
        client_name: form.client_name.trim() || null,
        latitude: form.latitude ? parseFloat(form.latitude) : null,
        longitude: form.longitude ? parseFloat(form.longitude) : null
      };

      if (editing) {
        const { error } = await supabase.from('projects').update(payload).eq('id', editing.id);
        if (error) throw error;
        showToast(t('Đã cập nhật công trình.'), 'success');
      } else {
        const { data: userData } = await supabase.auth.getUser();
        const { data, error } = await supabase
          .from('projects')
          .insert({ ...payload, created_by: userData?.user?.id || null, is_active: true })
          .select()
          .single();
        if (error) throw error;

        // The creator is a member, otherwise a non-manager could create a site
        // and immediately lose sight of it under the membership policy.
        if (data && userData?.user?.id) {
          await supabase
            .from('project_members')
            .insert({ project_id: (data as Project).id, user_id: userData.user.id });
        }

        showToast(t('Đã tạo công trình.'), 'success');
        if (data) onSelectProject((data as Project).id);
      }

      setShowForm(false);
      onProjectsChanged();
    } catch (err: any) {
      showToast(t('Lỗi khi lưu công trình: ') + (err.message || t('Thử lại')), 'error');
    } finally {
      setSaving(false);
    }
  };

  const toggleActive = async (p: Project) => {
    try {
      const { error } = await supabase.from('projects').update({ is_active: !p.is_active }).eq('id', p.id);
      if (error) throw error;
      showToast(p.is_active ? t('Đã đóng công trình.') : t('Đã mở lại công trình.'), 'success');
      onProjectsChanged();
    } catch (err: any) {
      showToast(t('Lỗi: ') + (err.message || t('Thử lại')), 'error');
    }
  };

  const handleDeleteProject = async () => {
    if (!confirmDeleteProject) return;
    const target = confirmDeleteProject;
    setDeletingProject(true);
    try {
      const { error } = await supabase.from('projects').delete().eq('id', target.id);
      if (error) throw error;
      if (membersFor === target.id) setMembersFor(null);
      if (activeProject?.id === target.id) {
        const next = projects.find((x) => x.id !== target.id) || null;
        onSelectProject(next ? next.id : null);
      }
      setConfirmDeleteProject(null);
      showToast(t('Đã xóa công trình.'), 'success');
      onProjectsChanged();
    } catch (err: any) {
      showToast(t('Lỗi khi xóa công trình: ') + (err.message || t('Thử lại')), 'error');
    } finally {
      setDeletingProject(false);
    }
  };

  // Goes through siteop_set_user_role() rather than an UPDATE: the role
  // column's UPDATE privilege is revoked from clients, so a direct write no
  // longer works from anywhere -- including a browser console, which is exactly
  // how a user used to be able to make themselves an admin. The function also
  // refuses to remove the last admin, and that refusal surfaces here as a toast
  // rather than an unexplained failure.
  const changeRole = async (userId: string, role: UserRole) => {
    setSavingRole(userId);
    try {
      await setUserRole(userId, role);
      showToast(t('Đã đổi vai trò.'), 'success');
      onProjectsChanged();
    } catch (err: any) {
      showToast(t('Lỗi đổi vai trò: ') + (err.message || t('Thử lại')), 'error');
    } finally {
      setSavingRole(null);
    }
  };

  const approveUser = async (userId: string, role: UserRole) => {
    setSavingRole(userId);
    try {
      await setUserRole(userId, role);
      showToast(t('Đã cấp quyền. Nhớ phân công vào công trình.'), 'success');
      onProjectsChanged();
    } catch (err: any) {
      showToast(t('Lỗi cấp quyền: ') + (err.message || t('Thử lại')), 'error');
    } finally {
      setSavingRole(null);
    }
  };

  // Leaves the account exactly as it is -- a read-only guest on the demo
  // project -- and just takes it off this list.
  const keepAsGuest = async (userId: string) => {
    setSavingRole(userId);
    try {
      await markUserReviewed(userId);
      showToast(t('Giữ làm khách. Đã bỏ khỏi danh sách tài khoản mới.'), 'success');
      onProjectsChanged();
    } catch (err: any) {
      showToast(t('Lỗi: ') + (err.message || t('Thử lại')), 'error');
    } finally {
      setSavingRole(null);
    }
  };

  // Membership for the project whose panel is open. Loaded on demand rather
  // than up front: it is admin-only UI and one site at a time is all that is
  // ever shown.
  const openMembers = async (projectId: string) => {
    if (membersFor === projectId) {
      setMembersFor(null);
      return;
    }
    setMembersFor(projectId);
    setLoadingMembers(true);
    try {
      setMemberIds(await fetchProjectMemberIds(projectId));
    } finally {
      setLoadingMembers(false);
    }
  };

  const toggleMembership = async (projectId: string, userId: string, isMember: boolean) => {
    setSavingMember(userId);
    try {
      await setProjectMembership(projectId, userId, isMember);
      setMemberIds((prev) => (isMember ? [...prev, userId] : prev.filter((id) => id !== userId)));
      showToast(isMember ? t('Đã thêm vào công trình.') : t('Đã gỡ khỏi công trình.'), 'success');
    } catch (err: any) {
      showToast(t('Lỗi phân công: ') + (err.message || t('Thử lại')), 'error');
    } finally {
      setSavingMember(null);
    }
  };

  // New signups get their own section: an account nobody has looked at is a
  // task, not a row to scroll past. They still appear in the team list below --
  // they are already working guests, not applicants.
  const allProfiles = Object.values(profiles);
  const newAccounts = allProfiles.filter((u) => !u.reviewed_at);
  const teamList = allProfiles;

  // Admins already see every project, so offering to "assign" one is noise.
  const assignableUsers = teamList.filter((u) => u.role !== 'admin');

  return (
    <div className="w-full max-w-md lg:max-w-4xl mx-auto px-5 pt-5 pb-28 lg:pb-10 space-y-4">
      <Toast
        message={toast.message}
        type={toast.type}
        isOpen={toast.open}
        onClose={() => setToast((prev) => ({ ...prev, open: false }))}
      />

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <h2 className="hidden lg:block text-xl font-bold text-ink tracking-tight">{t('Công Trình')}</h2>
          <p className="text-sm text-ink-soft">{projects.length} {t('công trình bạn có quyền xem')}</p>
        </div>

        {manager && (
          <div className="flex flex-wrap gap-2">
            {admin && (
              <Button variant="secondary" size="sm" onClick={() => setShowInviteModal(true)} icon={<UserPlus className="w-4 h-4" />}>
                {t('Mời người dùng')}
              </Button>
            )}
            <Button variant="secondary" size="sm" onClick={openCreate} icon={<Plus className="w-4 h-4" />}>
              {t('Thêm')}
            </Button>
          </div>
        )}
      </div>

      {projects.length === 0 ? (
        <div className="card p-8 text-center space-y-3">
          <Building2 className="w-10 h-10 text-ink-faint mx-auto" />
          <p className="text-base font-bold text-ink">{t('Chưa có công trình nào')}</p>
          <p className="text-sm text-ink-soft">
            {manager
              ? t('Tạo công trình đầu tiên. Mỗi nhật ký, báo cáo ngày và số hiệu đều gắn với một công trình.')
              : t('Bạn chưa được thêm vào công trình nào. Liên hệ quản trị viên để được cấp quyền.')}
          </p>
          {manager && (
            <button onClick={openCreate} className="btn-block">
              <Plus className="w-5 h-5" />
              <span>{t('Tạo công trình')}</span>
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          {projects.map((p) => {
            const isActive = activeProject?.id === p.id;
            return (
              <div
                key={p.id}
                className={`card p-4 space-y-3 transition ${isActive ? 'border-accent' : ''}`}
              >
                <button
                  onClick={() => onSelectProject(p.id)}
                  className="w-full flex items-start justify-between gap-2 text-left cursor-pointer"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      {p.code && (
                        <span className="font-mono text-sm font-bold text-accent bg-accent/12 px-2 py-0.5 rounded-[6px] border border-accent/30">
                          {p.code}
                        </span>
                      )}
                      <span className="text-base font-bold text-ink">{p.name}</span>
                      {!p.is_active && (
                        <Badge tone="neutral" className="!h-auto !px-2 !py-0.5 !normal-case !tracking-normal">{t('Đã đóng')}</Badge>
                      )}
                      {/* So an admin can tell at a glance where new signups
                          land -- otherwise the only way to know is the database. */}
                      {p.is_guest_default && (
                        <Badge tone="info" className="!h-auto !px-2 !py-0.5 !normal-case !tracking-normal">{t('Khách mới vào đây')}</Badge>
                      )}
                    </div>

                    {p.address && (
                      <p className="text-sm text-ink-soft flex items-center gap-1.5">
                        <MapPin className="w-4 h-4 shrink-0" />
                        <span className="truncate">{p.address}</span>
                      </p>
                    )}
                    {p.client_name && <p className="text-sm text-ink-soft">{t('Chủ đầu tư')}: {p.client_name}</p>}
                  </div>

                  {isActive ? (
                    <CheckCircle2 className="w-5 h-5 text-accent shrink-0 mt-1" />
                  ) : (
                    <ChevronRight className="w-5 h-5 text-ink-faint shrink-0 mt-1" />
                  )}
                </button>

                {manager && (
                  <div className="flex items-center gap-2 pt-2 border-t border-border flex-wrap">
                    <Button variant="secondary" size="sm" onClick={() => openEdit(p)}>{t('Sửa')}</Button>
                    <Button variant="secondary" size="sm" onClick={() => toggleActive(p)} icon={<Archive className="w-4 h-4" />}>
                      {p.is_active ? t('Đóng') : t('Mở lại')}
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => openMembers(p.id)}
                      icon={<Users className="w-4 h-4" />}
                    >{t('Nhân sự')}</Button>
                    {admin && (
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => setConfirmDeleteProject(p)}
                        icon={<Trash2 className="w-4 h-4" />}
                        className="ml-auto text-danger border-danger/30 hover:bg-danger-soft"
                      >{t('Xóa')}</Button>
                    )}
                  </div>
                )}

                {/* Who can see this site. Admin-only, and the database agrees:
                    project_members writes are restricted to admins by the
                    siteop_members_write policy, so this panel cannot be used to
                    grant access the caller does not have. A user sees only the
                    sites listed here for them and cannot switch to another. */}
                {manager && membersFor === p.id && (
                  <div className="pt-2 border-t border-border space-y-2">
                    {loadingMembers ? (
                      <p className="text-xs text-ink-soft">{t('Đang tải nhân sự...')}</p>
                    ) : assignableUsers.length === 0 ? (
                      <p className="text-xs text-ink-soft">{t('Chưa có người dùng nào để phân công. Duyệt tài khoản mới ở mục "Chờ duyệt".')}</p>
                    ) : (
                      assignableUsers.map((u) => {
                        const isMember = memberIds.includes(u.user_id);
                        return (
                          <label
                            key={u.user_id}
                            className="flex items-center justify-between gap-2 p-2.5 rounded-[12px] bg-card-alt border border-border cursor-pointer"
                          >
                            <span className="min-w-0">
                              <span className="block text-sm font-bold text-ink truncate">
                                {u.display_name || t('Không tên')}
                              </span>
                              <span className="block text-xs text-ink-soft">{roleLabel(u.role)}</span>
                            </span>

                            <input
                              type="checkbox"
                              checked={isMember}
                              disabled={savingMember === u.user_id}
                              onChange={(e) => toggleMembership(p.id, u.user_id, e.target.checked)}
                              className="w-5 h-5 accent-[var(--accent)] shrink-0 cursor-pointer"
                            />
                          </label>
                        );
                      })
                    )}

                    <p className="text-xs text-ink-soft">{t('Chỉ quản trị viên phân công được. Người dùng và khách chỉ thấy công trình họ được phân công.')}</p>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* New signups. Above the team panel and always expanded -- it is the one
          thing on this screen with someone waiting at the other end. They are
          not blocked while they wait: they can already read the demo project. */}
      {admin && newAccounts.length > 0 && (
        <div className="card p-4 space-y-3 border-accent/40">
          <span className="flex items-center gap-2 text-sm font-bold text-ink">
            <Clock className="w-4 h-4 text-accent" />
            {t('Tài khoản mới')} ({newAccounts.length})
          </span>

          <div className="space-y-2">
            {newAccounts.map((u) => (
              <div key={u.user_id} className="p-2.5 rounded-[12px] bg-card-alt border border-border space-y-2">
                <div className="min-w-0">
                  <p className="text-sm font-bold text-ink truncate">{u.display_name || t('Không tên')}</p>
                  <p className="text-xs text-ink-soft truncate">
                    {roleLabel(u.role)}
                    {u.company ? ` · ${u.company}` : ''}
                  </p>
                </div>

                <div className="flex flex-wrap gap-2">
                  {ASSIGNABLE_ROLES.filter((r) => r !== 'guest').map((r) => (
                    <button
                      key={r}
                      disabled={savingRole === u.user_id}
                      onClick={() => approveUser(u.user_id, r)}
                      className="px-3 py-2 rounded-[12px] border border-border text-xs font-bold text-ink hover:border-border-strong transition disabled:opacity-50"
                    >
                      {t('Cấp quyền')} · {roleLabel(r)}
                    </button>
                  ))}

                  <button
                    disabled={savingRole === u.user_id}
                    onClick={() => keepAsGuest(u.user_id)}
                    className="px-3 py-2 rounded-[12px] border border-border text-xs font-bold text-ink-soft hover:text-ink hover:border-border-strong transition disabled:opacity-50"
                  >{t('Giữ làm khách')}</button>
                </div>
              </div>
            ))}
          </div>

          <p className="text-xs text-ink-soft">{t('Tài khoản mới tự vào công trình demo với quyền khách (chỉ xem). Cấp quyền "Người dùng" để họ ghi được nhật ký, rồi phân công vào công trình của họ — người dùng chỉ thấy công trình được phân công.')}</p>
        </div>
      )}

      {/* Team & roles — admin only */}
      {admin && (
        <div className="card p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setShowTeam((v) => !v)}
              className="flex items-center gap-2 text-sm font-bold text-ink cursor-pointer"
            >
              <Users className="w-4 h-4 text-accent" />
              <span>{t('Nhân sự & phân quyền')} ({teamList.length})</span>
              <ChevronRight className={`w-4 h-4 text-ink-soft transition ${showTeam ? 'rotate-90' : ''}`} />
            </button>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setShowInviteModal(true)}
              icon={<UserPlus className="w-4 h-4" />}
            >
              {t('Tạo link mời')}
            </Button>
          </div>

          {showTeam && (
            <div className="space-y-3 pt-2 border-t border-border">
              {invites.length > 0 && (
                <div className="space-y-1.5">
                  <p className="text-xs font-bold uppercase tracking-wider text-ink-faint">
                    {t('Link mời đang chờ')} ({invites.length})
                  </p>
                  {invites.map((inv) => {
                    const siteNames =
                      inv.role === 'admin'
                        ? t('Mọi công trình')
                        : inv.project_ids
                            .map((id) => {
                              const prj = projects.find((p) => p.id === id);
                              return prj ? prj.code || prj.name : null;
                            })
                            .filter(Boolean)
                            .join(', ') || '—';
                    return (
                      <div
                        key={inv.id}
                        className="flex items-center justify-between gap-2 p-2.5 rounded-[12px] bg-paper border border-border"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <Badge tone={inv.role === 'admin' ? 'danger' : inv.role === 'user' ? 'primary' : 'neutral'}>
                              {roleLabel(inv.role)}
                            </Badge>
                            {inv.note && <span className="text-xs font-bold text-ink truncate">{inv.note}</span>}
                          </div>
                          <p className="text-xs text-ink-faint truncate mt-1">{siteNames}</p>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => void handleCopyInvite(inv)}
                            className="icon-btn icon-btn-sm border border-border bg-card hover:text-accent"
                            title={t('Chép link mời')}
                            aria-label={t('Chép link mời')}
                          >
                            {copiedInviteId === inv.id ? <Check className="w-4 h-4 text-positive" /> : <Copy className="w-4 h-4" />}
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleRevokeInvite(inv)}
                            className="icon-btn icon-btn-sm border border-border bg-card hover:text-danger"
                            title={t('Thu hồi')}
                            aria-label={t('Thu hồi')}
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              <div className="space-y-2">
                {teamList.map((u) => (
                  <div
                    key={u.user_id}
                    className="flex items-center justify-between gap-2 p-2.5 rounded-[12px] bg-card-alt border border-border"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-ink truncate">{u.display_name || t('Không tên')}</p>
                      {u.company && <p className="text-xs text-ink-soft truncate">{u.company}</p>}
                    </div>

                    <select
                      value={u.role}
                      disabled={savingRole === u.user_id}
                      onChange={(e) => changeRole(u.user_id, e.target.value as UserRole)}
                      className="field px-2.5 py-2 text-sm font-bold cursor-pointer shrink-0"
                    >
                      {ASSIGNABLE_ROLES.map((r) => (
                        <option key={r} value={r}>
                          {roleLabel(r)}
                        </option>
                      ))}
                    </select>
                  </div>
                ))}
              </div>
              <p className="text-xs text-ink-soft">{t('Khách chỉ xem, không ghi được nhật ký. Người dùng ghi nhật ký trên công trình được phân công. Quản trị xem được mọi công trình, quản lý công trình/nhân sự, và mở khóa được nhật ký đã lưu kho.')}</p>
            </div>
          )}
        </div>
      )}

      {showInviteModal && admin && (
        <InviteUserModal
          projects={projects}
          activeProjectId={activeProject?.id}
          onClose={() => setShowInviteModal(false)}
          onCreated={(inv) => setInvites((prev) => [inv, ...prev])}
        />
      )}


      {/* Create / edit form */}
      {showForm && (
        <div className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center p-0 sm:p-4 scrim animate-fade-in">
          <div className="w-full max-w-md max-h-[88vh] overflow-y-auto bg-card border border-border rounded-t-[20px] sm:rounded-[20px] p-5 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between border-b border-border pb-3">
              <h3 className="text-base font-bold text-ink">
                {editing ? t('Sửa công trình') : t('Công trình mới')}
              </h3>
              <button onClick={() => setShowForm(false)} className="icon-btn" aria-label={t('Đóng')}>
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label htmlFor="p-name" className="block text-sm font-bold text-ink mb-1">{t('Tên công trình *')}</label>
                <input
                  id="p-name"
                  value={form.name}
                  onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                  placeholder={t('Nhà phố Vĩnh Hội')}
                  className="field w-full px-3 py-2.5 text-sm"
                />
              </div>

              <div>
                <label htmlFor="p-code" className="block text-sm font-bold text-ink mb-1">{t('Mã công trình')}</label>
                <input
                  id="p-code"
                  value={form.code}
                  onChange={(e) => setForm((f) => ({ ...f, code: e.target.value }))}
                  placeholder="VH"
                  maxLength={8}
                  className="field w-full px-3 py-2.5 text-sm font-mono uppercase"
                />
                <p className="text-xs text-ink-soft mt-1">{t('Số hiệu nhật ký đánh theo từng công trình: VH-001, VH-002...')}</p>
              </div>

              <div>
                <label htmlFor="p-addr" className="block text-sm font-bold text-ink mb-1">{t('Địa chỉ')}</label>
                <input
                  id="p-addr"
                  value={form.address}
                  onChange={(e) => setForm((f) => ({ ...f, address: e.target.value }))}
                  className="field w-full px-3 py-2.5 text-sm"
                />
              </div>

              <div>
                <label htmlFor="p-client" className="block text-sm font-bold text-ink mb-1">{t('Chủ đầu tư')}</label>
                <input
                  id="p-client"
                  value={form.client_name}
                  onChange={(e) => setForm((f) => ({ ...f, client_name: e.target.value }))}
                  className="field w-full px-3 py-2.5 text-sm"
                />
              </div>

              <div className="space-y-2 p-3 rounded-card bg-card-alt border border-border">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-sm font-bold text-ink">{t('Toạ độ công trình')}</span>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={useCurrentLocation}
                    disabled={locating}
                    className="shrink-0"
                    icon={locating ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Crosshair className="w-4 h-4" />}
                  >{t('Vị trí hiện tại')}</Button>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <input
                    value={form.latitude}
                    onChange={(e) => setForm((f) => ({ ...f, latitude: e.target.value }))}
                    placeholder={t('Vĩ độ')}
                    inputMode="decimal"
                    className="field w-full px-3 py-2.5 text-sm font-mono"
                  />
                  <input
                    value={form.longitude}
                    onChange={(e) => setForm((f) => ({ ...f, longitude: e.target.value }))}
                    placeholder={t('Kinh độ')}
                    inputMode="decimal"
                    className="field w-full px-3 py-2.5 text-sm font-mono"
                  />
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2 pt-3 border-t border-border">
              <Button variant="secondary" size="lg" onClick={() => setShowForm(false)} className="flex-1">{t('Hủy')}</Button>
              <button onClick={handleSave} disabled={saving} className="btn-block flex-1">
                {saving ? <RefreshCw className="w-5 h-5 animate-spin" /> : <CheckCircle2 className="w-5 h-5" />}
                <span>{saving ? t('Đang lưu...') : t('Lưu')}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {confirmDeleteProject && (
        <Dialog
          title={t('Xóa công trình?')}
          onClose={() => !deletingProject && setConfirmDeleteProject(null)}
          footer={
            <>
              <Button
                variant="ghost"
                onClick={() => setConfirmDeleteProject(null)}
                disabled={deletingProject}
              >{t('Hủy')}</Button>
              <Button
                variant="danger"
                onClick={handleDeleteProject}
                disabled={deletingProject}
                icon={<Trash2 className="w-4 h-4" />}
              >{deletingProject ? t('Đang xóa…') : t('Xóa hẳn')}</Button>
            </>
          }
        >
          <div className="space-y-3 pb-1">
            <div className="flex items-center gap-2 flex-wrap">
              {confirmDeleteProject.code && (
                <span className="font-mono text-xs font-bold text-accent bg-accent/12 px-2 py-0.5 rounded-[6px] border border-accent/30">
                  {confirmDeleteProject.code}
                </span>
              )}
              <span className="text-sm font-bold text-ink">{confirmDeleteProject.name}</span>
            </div>

            <div className="rounded-[10px] bg-danger-soft border border-danger/25 p-3 space-y-1.5">
              <p className="text-xs text-ink leading-relaxed">
                {t('Hành động này không thể hoàn tác. Mọi chi phí, ngân sách, dòng tiền, hợp đồng và nhân sự thuộc công trình này sẽ bị xóa vĩnh viễn.')}
              </p>
              {confirmDeleteProject.is_guest_default && (
                <p className="text-xs font-semibold text-danger">
                  {t('Lưu ý: Đây là công trình mẫu dành cho tài khoản khách mới đăng ký.')}
                </p>
              )}
            </div>
          </div>
        </Dialog>
      )}
    </div>
  );
};
