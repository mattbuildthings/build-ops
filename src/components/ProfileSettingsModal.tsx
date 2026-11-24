import React, { useEffect, useState } from 'react';
import { Check, Fingerprint, KeyRound, Lock, Trash2, User as UserIcon } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { UserProfile } from '../lib/types';
import {
  clearLocalQuickPin,
  deleteMyPasskey,
  deleteMyPinDevice,
  hasLocalQuickPin,
  isPlatformPasskeySupported,
  listMyPasskeys,
  listMyPinDevices,
  registerPasskey,
  setQuickPin,
  type UserPasskey,
  type UserPinDevice
} from '../lib/passkeys';
import { Dialog } from './ui/Dialog';
import { Button } from './ui/Button';
import { Input } from './ui/Input';
import { dateLocale, t } from '../lib/i18n';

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

  const [passkeySupported, setPasskeySupported] = useState(false);
  const [passkeys, setPasskeys] = useState<UserPasskey[]>([]);
  const [addingPasskey, setAddingPasskey] = useState(false);
  const [passkeyNotice, setPasskeyNotice] = useState<string | null>(null);
  const [passkeyError, setPasskeyError] = useState<string | null>(null);

  const [pinDevices, setPinDevices] = useState<UserPinDevice[]>([]);
  const [localPinActive, setLocalPinActive] = useState<boolean>(() => hasLocalQuickPin());
  const [pinInput, setPinInput] = useState('');
  const [pinConfirm, setPinConfirm] = useState('');
  const [savingPin, setSavingPin] = useState(false);
  const [pinNotice, setPinNotice] = useState<string | null>(null);
  const [pinError, setPinError] = useState<string | null>(null);

  useEffect(() => {
    if (recoveryMode) return;
    void isPlatformPasskeySupported().then(setPasskeySupported);
    void listMyPasskeys().then(setPasskeys);
    void listMyPinDevices().then(setPinDevices);
  }, [recoveryMode]);

  const handleSavePin = async () => {
    setPinError(null);
    setPinNotice(null);
    if (!/^\d{4}$/.test(pinInput)) {
      setPinError(t('Mã PIN phải gồm đúng 4 chữ số.'));
      return;
    }
    if (pinInput !== pinConfirm) {
      setPinError(t('Mã PIN xác nhận không khớp.'));
      return;
    }
    setSavingPin(true);
    try {
      await setQuickPin(pinInput);
      setPinInput('');
      setPinConfirm('');
      setLocalPinActive(true);
      setPinDevices(await listMyPinDevices());
      setPinNotice(t('Đã bật mã PIN 4 số cho thiết bị này.'));
    } catch (err: any) {
      setPinError(err?.message || t('Không lưu được mã PIN.'));
    } finally {
      setSavingPin(false);
    }
  };

  const handleRemovePinDevice = async (id: string) => {
    setPinError(null);
    setPinNotice(null);
    try {
      await deleteMyPinDevice(id);
      const remaining = pinDevices.filter((d) => d.id !== id);
      setPinDevices(remaining);
      if (remaining.length === 0) {
        clearLocalQuickPin();
        setLocalPinActive(false);
      }
    } catch (err: any) {
      setPinError(err?.message || t('Không xóa được thiết bị này.'));
    }
  };

  const handleAddPasskey = async () => {
    setAddingPasskey(true);
    setPasskeyError(null);
    setPasskeyNotice(null);
    try {
      await registerPasskey();
      setPasskeys(await listMyPasskeys());
      setPasskeyNotice(t('Đã bật đăng nhập bằng vân tay / Face ID cho thiết bị này.'));
    } catch (err: any) {
      if (err?.name === 'NotAllowedError') {
        setPasskeyError(t('Đã hủy xác thực sinh trắc học.'));
      } else {
        setPasskeyError(err?.message || t('Không đăng ký được vân tay / Face ID.'));
      }
    } finally {
      setAddingPasskey(false);
    }
  };

  const handleRemovePasskey = async (id: string) => {
    setPasskeyError(null);
    setPasskeyNotice(null);
    try {
      await deleteMyPasskey(id);
      setPasskeys((prev) => prev.filter((p) => p.id !== id));
    } catch (err: any) {
      setPasskeyError(err?.message || t('Không xóa được thiết bị này.'));
    }
  };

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

        {!recoveryMode && (
          <section className="space-y-3 pt-4 border-t border-border">
            <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-ink-soft">
              <Fingerprint className="w-4 h-4 text-accent" />
              <span>{t('Đăng nhập bằng vân tay / Face ID')}</span>
            </div>

            <p className="text-xs text-ink-soft">
              {t('Dùng vân tay hoặc Face ID của thiết bị để đăng nhập nhanh không cần nhập mật khẩu. Dữ liệu sinh trắc học luôn nằm an toàn trên thiết bị của bạn.')}
            </p>

            {passkeySupported ? (
              <Button
                variant="secondary"
                size="sm"
                onClick={handleAddPasskey}
                disabled={addingPasskey}
                icon={<Fingerprint className="w-4 h-4 text-accent" />}
              >
                {addingPasskey ? t('Đang xác thực…') : t('Bật vân tay / Face ID cho thiết bị này')}
              </Button>
            ) : (
              <p className="text-xs text-ink-faint">
                {t('Thiết bị hoặc trình duyệt này chưa hỗ trợ đăng nhập bằng vân tay / Face ID.')}
              </p>
            )}

            {passkeyError && <p className="text-xs text-danger">{passkeyError}</p>}
            {passkeyNotice && (
              <p className="text-xs text-positive flex items-center gap-1">
                <Check className="w-3.5 h-3.5" />
                <span>{passkeyNotice}</span>
              </p>
            )}

            {passkeys.length > 0 && (
              <div className="space-y-1.5">
                {passkeys.map((pk) => (
                  <div
                    key={pk.id}
                    className="flex items-center justify-between gap-2 px-3 py-2 rounded-[10px] bg-card-alt border border-border text-xs"
                  >
                    <div className="min-w-0">
                      <p className="font-bold text-ink truncate">{pk.device_name || t('Thiết bị đã đăng ký')}</p>
                      <p className="text-ink-faint">
                        {pk.last_used_at
                          ? `${t('Dùng gần nhất')}: ${new Date(pk.last_used_at).toLocaleDateString(dateLocale())}`
                          : `${t('Thêm ngày')}: ${new Date(pk.created_at).toLocaleDateString(dateLocale())}`}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleRemovePasskey(pk.id)}
                      className="p-1.5 rounded-[8px] text-ink-soft hover:text-danger hover:bg-danger-soft transition cursor-pointer shrink-0"
                      title={t('Xóa')}
                      aria-label={t('Xóa')}
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {!recoveryMode && (
          <section className="space-y-3 pt-4 border-t border-border">
            <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-ink-soft">
              <KeyRound className="w-4 h-4 text-accent" />
              <span>{t('Mã PIN 4 số (dự phòng khi tay bẩn)')}</span>
            </div>

            <p className="text-xs text-ink-soft">
              {t('Đăng nhập nhanh bằng 4 chữ số trên thiết bị này khi vân tay không nhận (tay ướt hoặc dính bụi công trình).')}
            </p>

            <div className="grid grid-cols-2 gap-2">
              <Input
                label={t('Mã PIN mới (4 số)')}
                type="password"
                inputMode="numeric"
                maxLength={4}
                value={pinInput}
                onChange={(e) => setPinInput(e.target.value.replace(/\D/g, '').slice(0, 4))}
                placeholder="••••"
                className="font-mono tracking-widest text-center"
              />
              <Input
                label={t('Nhập lại mã PIN')}
                type="password"
                inputMode="numeric"
                maxLength={4}
                value={pinConfirm}
                onChange={(e) => setPinConfirm(e.target.value.replace(/\D/g, '').slice(0, 4))}
                placeholder="••••"
                className="font-mono tracking-widest text-center"
              />
            </div>

            {pinError && <p className="text-xs text-danger">{pinError}</p>}
            {pinNotice && (
              <p className="text-xs text-positive flex items-center gap-1">
                <Check className="w-3.5 h-3.5" />
                <span>{pinNotice}</span>
              </p>
            )}

            <Button
              variant="secondary"
              size="sm"
              onClick={handleSavePin}
              disabled={savingPin || pinInput.length !== 4 || pinConfirm.length !== 4}
              icon={<KeyRound className="w-4 h-4 text-accent" />}
            >
              {savingPin
                ? t('Đang lưu…')
                : localPinActive
                  ? t('Đổi mã PIN 4 số cho thiết bị này')
                  : t('Bật mã PIN 4 số cho thiết bị này')}
            </Button>

            {pinDevices.length > 0 && (
              <div className="space-y-1.5">
                {pinDevices.map((d) => (
                  <div
                    key={d.id}
                    className="flex items-center justify-between gap-2 px-3 py-2 rounded-[10px] bg-card-alt border border-border text-xs"
                  >
                    <div className="min-w-0">
                      <p className="font-bold text-ink truncate">{d.device_name || t('Thiết bị đã đăng ký')}</p>
                      <p className="text-ink-faint">
                        {d.last_used_at
                          ? `${t('Dùng gần nhất')}: ${new Date(d.last_used_at).toLocaleDateString(dateLocale())}`
                          : `${t('Thêm ngày')}: ${new Date(d.created_at).toLocaleDateString(dateLocale())}`}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleRemovePinDevice(d.id)}
                      className="p-1.5 rounded-[8px] text-ink-soft hover:text-danger hover:bg-danger-soft transition cursor-pointer shrink-0"
                      title={t('Xóa')}
                      aria-label={t('Xóa')}
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
            )}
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
