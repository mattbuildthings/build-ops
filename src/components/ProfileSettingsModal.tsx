import React, { useState } from 'react';
import { Check, Lock, User as UserIcon } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { UserProfile } from '../lib/types';
import { Dialog } from './ui/Dialog';
import { Button } from './ui/Button';
import { Input } from './ui/Input';
import { t } from '../lib/i18n';

interface ProfileSettingsModalProps {
  profile: UserProfile;
  userEmail?: string;
  /** True when opened via a Supabase PASSWORD_RECOVERY email link. */
  recoveryMode?: boolean;
  onClose: () => void;
  onProfileUpdated: () => void;
}

export const ProfileSettingsModal: React.FC<ProfileSettingsModalProps> = ({
  profile,
  userEmail,
  recoveryMode = false,
  onClose,
  onProfileUpdated
}) => {
  const [displayName, setDisplayName] = useState(profile.display_name || '');
  const [company, setCompany] = useState(profile.company || '');
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileNotice, setProfileNotice] = useState<string | null>(null);
  const [profileError, setProfileError] = useState<string | null>(null);

  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [savingPassword, setSavingPassword] = useState(false);
  const [passwordNotice, setPasswordNotice] = useState<string | null>(null);
  const [passwordError, setPasswordError] = useState<string | null>(null);

  const handleSaveProfile = async () => {
    const trimmedName = displayName.trim();
    if (!trimmedName) {
      setProfileError(t('Vui lòng nhập họ tên.'));
      return;
    }
    setSavingProfile(true);
    setProfileError(null);
    setProfileNotice(null);
    try {
      const { error } = await supabase
        .from('user_profiles')
        .update({
          display_name: trimmedName,
          company: company.trim() || null
        })
        .eq('user_id', profile.user_id);
      if (error) throw error;
      setProfileNotice(t('Đã cập nhật hồ sơ.'));
      onProfileUpdated();
    } catch (err: any) {
      setProfileError(err?.message || t('Không lưu được hồ sơ.'));
    } finally {
      setSavingProfile(false);
    }
  };

  const handleChangePassword = async () => {
    setPasswordError(null);
    setPasswordNotice(null);
    if (newPassword.length < 6) {
      setPasswordError(t('Mật khẩu mới cần ít nhất 6 ký tự.'));
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordError(t('Mật khẩu xác nhận không khớp.'));
      return;
    }
    setSavingPassword(true);
    try {
      const { error } = await supabase.auth.updateUser({ password: newPassword });
      if (error) throw error;
      setNewPassword('');
      setConfirmPassword('');
      setPasswordNotice(t('Đã đổi mật khẩu thành công.'));
    } catch (err: any) {
      setPasswordError(err?.message || t('Không đổi được mật khẩu.'));
    } finally {
      setSavingPassword(false);
    }
  };

  return (
    <Dialog
      title={recoveryMode ? t('Đặt lại mật khẩu') : t('Hồ sơ & Mật khẩu')}
      onClose={onClose}
      footer={
        <Button variant="secondary" onClick={onClose}>
          {t('Đóng')}
        </Button>
      }
    >
      <div className="space-y-5 pb-1">
        {!recoveryMode && (
          <section className="space-y-3">
            <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-ink-soft">
              <UserIcon className="w-4 h-4 text-accent" />
              <span>{t('Thông tin cá nhân')}</span>
            </div>

            {userEmail && (
              <p className="text-xs text-ink-faint font-mono">{userEmail}</p>
            )}

            <Input
              label={t('Họ tên')}
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder={t('auth.fullNamePlaceholder')}
            />
            <Input
              label={t('Công ty / Đơn vị')}
              value={company}
              onChange={(e) => setCompany(e.target.value)}
              placeholder={t('VD: Công ty Xây dựng ABC')}
            />

            {profileError && <p className="text-xs text-danger">{profileError}</p>}
            {profileNotice && (
              <p className="text-xs text-positive flex items-center gap-1">
                <Check className="w-3.5 h-3.5" />
                <span>{profileNotice}</span>
              </p>
            )}

            <Button
              variant="primary"
              size="sm"
              onClick={handleSaveProfile}
              disabled={savingProfile}
            >
              {savingProfile ? t('Đang lưu…') : t('Lưu hồ sơ')}
            </Button>
          </section>
        )}

        <section className={`space-y-3 ${!recoveryMode ? 'pt-4 border-t border-border' : ''}`}>
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-ink-soft">
            <Lock className="w-4 h-4 text-accent" />
            <span>{recoveryMode ? t('Nhập mật khẩu mới') : t('Đổi mật khẩu')}</span>
          </div>

          <Input
            label={t('Mật khẩu mới')}
            type="password"
            autoComplete="new-password"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            placeholder="••••••••"
          />
          <Input
            label={t('Xác nhận mật khẩu mới')}
            type="password"
            autoComplete="new-password"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            placeholder="••••••••"
          />

          {passwordError && <p className="text-xs text-danger">{passwordError}</p>}
          {passwordNotice && (
            <p className="text-xs text-positive flex items-center gap-1">
              <Check className="w-3.5 h-3.5" />
              <span>{passwordNotice}</span>
            </p>
          )}

          <Button
            variant="primary"
            size="sm"
            onClick={handleChangePassword}
            disabled={savingPassword || !newPassword}
          >
            {savingPassword ? t('Đang lưu…') : t('Cập nhật mật khẩu')}
          </Button>
        </section>
      </div>
    </Dialog>
  );
};
