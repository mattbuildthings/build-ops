import React, { useEffect, useState } from 'react';
import { Lock, Mail, AlertCircle, HardHat, User as UserIcon, UserPlus, Fingerprint, KeyRound, Delete } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { useLanguage } from '../lib/i18n';
import { captureInviteTokenFromUrl } from '../lib/invites';
import {
  hasLocalQuickPin,
  isPlatformPasskeySupported,
  signInWithPasskey,
  signInWithQuickPin
} from '../lib/passkeys';
import { Button } from './ui/Button';

interface AuthScreenProps {
  onSuccess: () => void;
}

/**
 * Full-screen sign-in gate.
 *
 * This used to be a dismissible modal because the app worked signed out --
 * every table was readable and writable by the `anon` role. Now that RLS scopes
 * records by project membership and role, there is nothing to show a visitor,
 * and every entry needs an author to be worth anything as a record.
 */
export const AuthScreen: React.FC<AuthScreenProps> = ({ onSuccess }) => {
  const { language, setLanguage, t } = useLanguage();
  const [hasInvite] = useState<boolean>(() => Boolean(captureInviteTokenFromUrl()));
  const [hasPin] = useState<boolean>(() => hasLocalQuickPin());
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [pinCode, setPinCode] = useState('');
  const [loading, setLoading] = useState(false);
  const [passkeySupported, setPasskeySupported] = useState(false);
  const [passkeyLoading, setPasskeyLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);
  const [mode, setMode] = useState<'login' | 'signup' | 'forgot' | 'pin'>(() =>
    hasInvite ? 'signup' : 'login'
  );

  useEffect(() => {
    void isPlatformPasskeySupported().then(setPasskeySupported);
  }, []);

  const handlePasskeyLogin = async () => {
    setPasskeyLoading(true);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      await signInWithPasskey();
      onSuccess();
    } catch (err: any) {
      if (err?.name === 'NotAllowedError') {
        setErrorMsg(t('Đã hủy xác thực sinh trắc học.'));
      } else {
        setErrorMsg(err?.message || t('Đăng nhập bằng vân tay / Face ID thất bại.'));
      }
    } finally {
      setPasskeyLoading(false);
    }
  };

  const submitPin = async (code: string) => {
    setLoading(true);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      await signInWithQuickPin(code);
      onSuccess();
    } catch (err: any) {
      setPinCode('');
      setErrorMsg(err?.message || t('Đăng nhập bằng mã PIN thất bại.'));
    } finally {
      setLoading(false);
    }
  };

  const handlePinDigit = (digit: string) => {
    if (loading || pinCode.length >= 4) return;
    const next = pinCode + digit;
    setPinCode(next);
    setErrorMsg(null);
    if (next.length === 4) {
      void submitPin(next);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setErrorMsg(null);
    setNoticeMsg(null);

    try {
      if (mode === 'forgot') {
        const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
          redirectTo: window.location.origin
        });
        if (error) throw error;
        setNoticeMsg(t('Đã gửi liên kết đặt lại mật khẩu vào email của bạn. Kiểm tra hộp thư (kể cả mục Spam).'));
        setMode('login');
      } else if (mode === 'login') {
        const { error } = await supabase.auth.signInWithPassword({ email, password });
        if (error) throw error;
        onSuccess();
      } else {
        const { data, error } = await supabase.auth.signUp({
          email,
          password,
          options: { data: { display_name: displayName.trim() || email.split('@')[0] } }
        });
        if (error) throw error;

        // With email confirmation switched on there is no session yet.
        if (!data.session) {
          setNoticeMsg(t('auth.signupConfirmNotice'));
          setMode('login');
        } else {
          onSuccess();
        }
      }
    } catch (err: any) {
      setErrorMsg(err.message || t('auth.genericError'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen w-full flex items-center justify-center p-4 header-wash">
      <div className="w-full max-w-sm bg-paper border border-border rounded-[20px] shadow-md p-6 space-y-5">
        <div className="flex justify-end">
          <div className="inline-flex rounded-full border border-border-strong bg-card overflow-hidden text-xs font-bold">
            <button
              type="button"
              onClick={() => setLanguage('en')}
              aria-pressed={language === 'en'}
              className={`px-3 py-1 transition cursor-pointer ${
                language === 'en' ? 'bg-accent text-accent-ink' : 'text-ink-soft hover:text-ink'
              }`}
            >
              EN
            </button>
            <button
              type="button"
              onClick={() => setLanguage('vi')}
              aria-pressed={language === 'vi'}
              className={`px-3 py-1 transition cursor-pointer ${
                language === 'vi' ? 'bg-accent text-accent-ink' : 'text-ink-soft hover:text-ink'
              }`}
            >
              VI
            </button>
          </div>
        </div>

        <div className="text-center space-y-2">
          <div className="w-14 h-14 rounded-[16px] bg-cta text-cta-ink flex items-center justify-center mx-auto shadow-sm">
            <HardHat className="w-7 h-7" />
          </div>
          <div className="text-2xl font-bold tracking-tight text-ink flex items-center justify-center">
            <span>{t('auth.brandTagline')}</span>
            <span className="text-accent text-3xl leading-none">.</span>
          </div>
          <h1 className="text-base font-bold text-ink">
            {mode === 'pin'
              ? t('Nhập mã PIN 4 số')
              : mode === 'forgot'
                ? t('Quên mật khẩu')
                : mode === 'login'
                  ? t('auth.loginTitle')
                  : t('auth.signupTitle')}
          </h1>
          <p className="text-sm text-ink-soft">
            {mode === 'pin'
              ? t('Chạm 4 chữ số để mở nhanh Build Ops trên thiết bị này.')
              : mode === 'forgot'
                ? t('Nhập email tài khoản để nhận liên kết đặt lại mật khẩu.')
                : t('auth.loginSubtitle')}
          </p>
        </div>

        {hasInvite && mode !== 'forgot' && mode !== 'pin' && (
          <div className="p-3 rounded-[12px] bg-accent-soft border border-accent/30 flex items-start gap-2.5 text-xs text-ink">
            <UserPlus className="w-4 h-4 text-accent shrink-0 mt-0.5" />
            <span>{t('Bạn được mời tham gia Build Ops. Tạo tài khoản (hoặc đăng nhập) để nhận quyền đã được phân công.')}</span>
          </div>
        )}

        {errorMsg && (
          <div className="p-3 rounded-[12px] bg-danger/12 border border-danger/40 flex items-start gap-2.5 text-sm text-danger">
            <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />
            <span>{errorMsg}</span>
          </div>
        )}

        {noticeMsg && (
          <div className="p-3 rounded-[12px] bg-info/12 border border-info/40 flex items-start gap-2.5 text-sm text-info">
            <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />
            <span>{noticeMsg}</span>
          </div>
        )}

        {mode === 'pin' ? (
          <div className="space-y-4">
            <div className="flex items-center justify-center gap-3 py-2" aria-label={t('Nhập mã PIN 4 số')}>
              {[0, 1, 2, 3].map((i) => (
                <span
                  key={i}
                  className={`w-4 h-4 rounded-full border-2 transition ${
                    i < pinCode.length
                      ? 'bg-accent border-accent scale-110'
                      : 'bg-card border-border-strong'
                  }`}
                />
              ))}
            </div>

            <div className="grid grid-cols-3 gap-2.5">
              {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => (
                <button
                  key={d}
                  type="button"
                  disabled={loading}
                  onClick={() => handlePinDigit(d)}
                  className="h-14 rounded-[14px] bg-card border border-border-strong text-xl font-bold text-ink hover:bg-card-alt active:scale-95 transition cursor-pointer disabled:opacity-50"
                >
                  {d}
                </button>
              ))}
              {passkeySupported ? (
                <button
                  type="button"
                  disabled={loading || passkeyLoading}
                  onClick={handlePasskeyLogin}
                  aria-label={t('Đăng nhập bằng vân tay / Face ID')}
                  title={t('Đăng nhập bằng vân tay / Face ID')}
                  className="h-14 rounded-[14px] bg-paper border border-border-strong text-accent flex items-center justify-center hover:bg-card-alt active:scale-95 transition cursor-pointer disabled:opacity-50"
                >
                  <Fingerprint className="w-6 h-6" />
                </button>
              ) : (
                <span />
              )}
              <button
                type="button"
                disabled={loading}
                onClick={() => handlePinDigit('0')}
                className="h-14 rounded-[14px] bg-card border border-border-strong text-xl font-bold text-ink hover:bg-card-alt active:scale-95 transition cursor-pointer disabled:opacity-50"
              >
                0
              </button>
              <button
                type="button"
                disabled={loading || pinCode.length === 0}
                onClick={() => setPinCode((p) => p.slice(0, -1))}
                aria-label={t('Xóa')}
                className="h-14 rounded-[14px] bg-paper border border-border-strong text-ink-soft flex items-center justify-center hover:bg-card-alt active:scale-95 transition cursor-pointer disabled:opacity-40"
              >
                <Delete className="w-5 h-5" />
              </button>
            </div>

            <div className="text-center">
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setPinCode('');
                  setErrorMsg(null);
                }}
                className="text-sm font-bold text-ink-soft underline underline-offset-2 hover:text-accent transition cursor-pointer py-2 px-3"
              >
                {t('Dùng email & mật khẩu')}
              </button>
            </div>
          </div>
        ) : (
          <>
            <form onSubmit={handleSubmit} className="space-y-4">
              {mode === 'signup' && (
                <div>
                  <label htmlFor="auth-name" className="block text-sm font-bold text-ink mb-1">
                    {t('auth.fullNameLabel')}
                  </label>
                  <div className="relative">
                    <UserIcon className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-ink-soft" />
                    <input
                      id="auth-name"
                      type="text"
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      placeholder={t('auth.fullNamePlaceholder')}
                      className="field w-full pl-9 pr-3 py-2.5 text-sm"
                    />
                  </div>
                  <p className="text-xs text-ink-soft mt-1">{t('auth.fullNameHint')}</p>
                </div>
              )}

              <div>
                <label htmlFor="auth-email" className="block text-sm font-bold text-ink mb-1">
                  {t('auth.emailLabel')}
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-ink-soft" />
                  <input
                    id="auth-email"
                    type="email"
                    required
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="name@example.com"
                    className="field w-full pl-9 pr-3 py-2.5 text-sm"
                  />
                </div>
              </div>

              {mode !== 'forgot' && (
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label htmlFor="auth-password" className="block text-sm font-bold text-ink">
                      {t('auth.passwordLabel')}
                    </label>
                    {mode === 'login' && (
                      <button
                        type="button"
                        onClick={() => {
                          setMode('forgot');
                          setErrorMsg(null);
                          setNoticeMsg(null);
                        }}
                        className="text-xs font-semibold text-accent hover:underline cursor-pointer"
                      >
                        {t('Quên mật khẩu?')}
                      </button>
                    )}
                  </div>
                  <div className="relative">
                    <Lock className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-ink-soft" />
                    <input
                      id="auth-password"
                      type="password"
                      required
                      autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="••••••••"
                      className="field w-full pl-9 pr-3 py-2.5 text-sm"
                    />
                  </div>
                </div>
              )}

              <Button
                type="submit"
                variant="accent"
                size="lg"
                disabled={loading || passkeyLoading}
                className="w-full"
                icon={loading ? <span className="inline-block w-5 h-5 border-2 border-current border-t-transparent rounded-full animate-spin" /> : undefined}
              >
                {loading
                  ? null
                  : mode === 'forgot'
                    ? t('Gửi liên kết đặt lại')
                    : mode === 'login'
                      ? t('auth.submitLogin')
                      : t('auth.submitSignup')}
              </Button>
            </form>

            {mode === 'login' && (passkeySupported || hasPin) && (
              <div className="space-y-2.5">
                <div className="flex items-center gap-2 text-xs text-ink-faint">
                  <span className="flex-1 h-px bg-border" />
                  <span>{t('hoặc')}</span>
                  <span className="flex-1 h-px bg-border" />
                </div>
                {passkeySupported && (
                  <Button
                    type="button"
                    variant="secondary"
                    size="lg"
                    disabled={loading || passkeyLoading}
                    onClick={handlePasskeyLogin}
                    className="w-full"
                    icon={
                      passkeyLoading ? (
                        <span className="inline-block w-5 h-5 border-2 border-accent border-t-transparent rounded-full animate-spin" />
                      ) : (
                        <Fingerprint className="w-5 h-5 text-accent" />
                      )
                    }
                  >
                    {passkeyLoading ? t('Đang xác thực…') : t('Đăng nhập bằng vân tay / Face ID')}
                  </Button>
                )}
                {hasPin && (
                  <Button
                    type="button"
                    variant="secondary"
                    size="lg"
                    disabled={loading || passkeyLoading}
                    onClick={() => {
                      setMode('pin');
                      setPinCode('');
                      setErrorMsg(null);
                    }}
                    className="w-full"
                    icon={<KeyRound className="w-5 h-5 text-accent" />}
                  >
                    {t('Đăng nhập bằng mã PIN 4 số')}
                  </Button>
                )}
              </div>
            )}

            <div className="text-center">
              <button
                type="button"
                onClick={() => {
                  setMode(mode === 'login' ? 'signup' : 'login');
                  setErrorMsg(null);
                }}
                className="text-sm font-bold text-ink-soft underline underline-offset-2 hover:text-accent transition cursor-pointer py-2 px-3"
              >
                {mode === 'login' ? t('auth.switchToSignup') : t('auth.switchToLogin')}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
