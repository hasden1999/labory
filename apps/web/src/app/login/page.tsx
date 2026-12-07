'use client';

import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { apiRequest, setAuthToken } from '../../lib/api';
import { notifyAuthStateChanged } from '../../lib/adminAuth';
import { useToast } from '../../components/Toast';
import LabryoLogo from '../../components/LabryoLogo';
import {
  Lock,
  User,
  KeyRound,
  Eye,
  EyeOff,
  Check,
  Delete,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';

type LoginTab = 'credentials' | 'pin';

export default function LoginPage() {
  const router = useRouter();
  const toast = useToast();

  const [activeTab, setActiveTab] = useState<LoginTab>('credentials');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [pin, setPin] = useState('');
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const completeLoginSuccess = (res: any) => {
    // AUD-05: Session is carried exclusively via HttpOnly `labryo_session` cookie; clear legacy tokens & invalidate cache
    setAuthToken();
    if (res && res.user) {
      localStorage.setItem('lab_user', JSON.stringify(res.user));
      localStorage.setItem('user_role', res.user.role);
      localStorage.setItem('user_profile', JSON.stringify(res.user));
      if (res.user.role === 'OWNER') {
        localStorage.setItem('admin_user', JSON.stringify(res.user));
      }
      notifyAuthStateChanged(res.user);
      toast.success(`مرحباً بك ${res.user.name}`, 'تم تسجيل الدخول بنجاح');

      if (res.user.role === 'TECHNICIAN') {
        router.push('/results');
      } else if (res.user.role === 'ACCOUNTANT') {
        router.push('/financials');
      } else {
        router.push('/');
      }
    }
  };

  const handleCredentialsLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);

    if (!username.trim() || !password) {
      const msg = 'يرجى إدخال اسم المستخدم وكلمة المرور';
      setErrorMessage(msg);
      toast.warning(msg, 'بيانات ناقصة');
      return;
    }

    try {
      setLoading(true);
      const res = await apiRequest('/auth/login', 'POST', {
        username: username.trim(),
        password,
      });

      if (res && res.authenticated && res.user) {
        completeLoginSuccess(res);
      } else {
        throw new Error('تعذر استلام بيانات الجلسة من الخادم');
      }
    } catch (err: any) {
      const msg = err?.message || 'اسم المستخدم أو كلمة المرور غير صحيحة';
      setErrorMessage(msg);
      toast.error(msg, 'فشل تسجيل الدخول');
    } finally {
      setLoading(false);
    }
  };

  const submitPin = async (pinValue: string) => {
    setErrorMessage(null);
    const trimmed = pinValue.trim();
    if (!/^\d{4,6}$/.test(trimmed)) {
      const msg = 'يرجى إدخال رمز PIN مكوّن من 4 إلى 6 أرقام';
      setErrorMessage(msg);
      toast.warning(msg, 'رمز غير مكتمل');
      return;
    }

    try {
      setLoading(true);
      const res = await apiRequest('/auth/login', 'POST', { pin: trimmed });
      if (res && res.authenticated && res.user) {
        completeLoginSuccess(res);
      } else {
        throw new Error('تعذر التحقق من رمز PIN');
      }
    } catch (err: any) {
      const msg = err?.message || 'رمز الدخول السريع (PIN) غير صحيح';
      setErrorMessage(msg);
      setPin('');
      toast.error(msg, 'فشل تسجيل الدخول');
    } finally {
      setLoading(false);
    }
  };

  const handlePinSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await submitPin(pin);
  };

  const appendPinDigit = (digit: string) => {
    if (loading) return;
    setErrorMessage(null);
    setPin((prev) => (prev.length < 6 ? prev + digit : prev));
  };

  const backspacePin = () => {
    if (loading) return;
    setErrorMessage(null);
    setPin((prev) => prev.slice(0, -1));
  };

  const clearPin = () => {
    if (loading) return;
    setErrorMessage(null);
    setPin('');
  };

  // Allow keyboard numeric entry on the PIN tab
  useEffect(() => {
    if (activeTab !== 'pin') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (loading) return;
      if (/^\d$/.test(e.key)) {
        e.preventDefault();
        setErrorMessage(null);
        setPin((prev) => (prev.length < 6 ? prev + e.key : prev));
      } else if (e.key === 'Backspace') {
        e.preventDefault();
        setPin((prev) => prev.slice(0, -1));
      } else if (e.key === 'Escape') {
        e.preventDefault();
        setPin('');
      } else if (e.key === 'Enter' && pin.length >= 4) {
        e.preventDefault();
        void submitPin(pin);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeTab, loading, pin]);

  const keypadDigits = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];

  return (
    <div
      dir="rtl"
      style={{
        minHeight: '100vh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: 'var(--bg-primary)',
        padding: '16px',
      }}
    >
      <div
        className="glass-card"
        style={{
          maxWidth: '430px',
          width: '100%',
          padding: '28px 24px',
          boxShadow: '0 20px 45px rgba(0, 0, 0, 0.28)',
          borderRadius: '16px',
          border: '1px solid var(--border-color)',
          backgroundColor: 'var(--bg-card)',
        }}
      >
        {/* Brand Header */}
        <div style={{ textAlign: 'center', marginBottom: '20px' }}>
          <div style={{ marginBottom: '10px', display: 'flex', justifyContent: 'center' }}>
            <LabryoLogo
              size={42}
              showText={true}
              subtitle="نظام إدارة المختبرات الطبية والتشخيص الذكي"
            />
          </div>
          <h1
            style={{
              fontSize: '18px',
              fontWeight: 900,
              color: 'var(--text-main)',
              margin: '0 0 4px 0',
            }}
          >
            تسجيل الدخول للنظام
          </h1>
          <p style={{ fontSize: '12px', color: 'var(--text-muted)', margin: 0 }}>
            مصادقة موظفي المختبر عبر جلسة آمنة ومشفرة
          </p>
        </div>

        {/* Mode Switch Tabs */}
        <div
          role="tablist"
          aria-label="طريقة تسجيل الدخول"
          style={{
            display: 'grid',
            gridTemplateColumns: '1fr 1fr',
            gap: '6px',
            padding: '4px',
            borderRadius: '10px',
            backgroundColor: 'var(--bg-input)',
            border: '1px solid var(--border-color)',
            marginBottom: '18px',
          }}
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'credentials'}
            onClick={() => {
              setActiveTab('credentials');
              setErrorMessage(null);
            }}
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '6px',
              padding: '9px 10px',
              borderRadius: '8px',
              border: 'none',
              cursor: 'pointer',
              fontSize: '12px',
              fontWeight: 800,
              backgroundColor: activeTab === 'credentials' ? '#0f766e' : 'transparent',
              color: activeTab === 'credentials' ? '#ffffff' : 'var(--text-muted)',
              transition: 'all 0.15s ease',
            }}
          >
            <User size={14} />
            <span>اسم المستخدم وكلمة المرور</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'pin'}
            onClick={() => {
              setActiveTab('pin');
              setErrorMessage(null);
            }}
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '6px',
              padding: '9px 10px',
              borderRadius: '8px',
              border: 'none',
              cursor: 'pointer',
              fontSize: '12px',
              fontWeight: 800,
              backgroundColor: activeTab === 'pin' ? '#0f766e' : 'transparent',
              color: activeTab === 'pin' ? '#ffffff' : 'var(--text-muted)',
              transition: 'all 0.15s ease',
            }}
          >
            <KeyRound size={14} />
            <span>الدخول السريع برمز PIN</span>
          </button>
        </div>

        {/* Inline Error Alert */}
        {errorMessage && (
          <div
            role="alert"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              padding: '10px 12px',
              borderRadius: '10px',
              marginBottom: '14px',
              backgroundColor: 'rgba(239, 68, 68, 0.12)',
              border: '1px solid rgba(239, 68, 68, 0.35)',
              color: '#ef4444',
              fontSize: '12px',
              fontWeight: 700,
            }}
          >
            <ShieldAlert size={16} style={{ flexShrink: 0 }} />
            <span>{errorMessage}</span>
          </div>
        )}

        {/* Tab 1: Username & Password */}
        {activeTab === 'credentials' ? (
          <form
            onSubmit={handleCredentialsLogin}
            style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}
          >
            <div>
              <label className="input-label">اسم المستخدم</label>
              <div style={{ position: 'relative' }}>
                <User
                  size={15}
                  style={{
                    position: 'absolute',
                    right: '11px',
                    top: '50%',
                    transform: 'translateY(-50%)',
                    color: 'var(--text-muted)',
                  }}
                />
                <input
                  type="text"
                  autoComplete="username"
                  placeholder="أدخل اسم المستخدم الخاص بك"
                  className="input-control"
                  style={{ paddingRight: '34px' }}
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  required
                  autoFocus
                />
              </div>
            </div>

            <div>
              <label className="input-label">كلمة المرور</label>
              <div style={{ position: 'relative' }}>
                <Lock
                  size={15}
                  style={{
                    position: 'absolute',
                    right: '11px',
                    top: '50%',
                    transform: 'translateY(-50%)',
                    color: 'var(--text-muted)',
                  }}
                />
                <input
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  placeholder="أدخل كلمة المرور"
                  className="input-control"
                  style={{ paddingRight: '34px', paddingLeft: '36px' }}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}
                  style={{
                    position: 'absolute',
                    left: '10px',
                    top: '50%',
                    transform: 'translateY(-50%)',
                    background: 'transparent',
                    border: 'none',
                    color: 'var(--text-muted)',
                    cursor: 'pointer',
                    display: 'flex',
                    padding: '2px',
                  }}
                >
                  {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="btn-primary"
              style={{
                width: '100%',
                marginTop: '4px',
                minHeight: '40px',
                fontSize: '13.5px',
                fontWeight: 800,
              }}
            >
              {loading ? (
                'جارٍ التحقق من الجلسة...'
              ) : (
                <span
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '6px',
                  }}
                >
                  <span>تسجيل الدخول</span>
                  <Check size={12} />
                </span>
              )}
            </button>
          </form>
        ) : (
          /* Tab 2: Quick 4-6 Digit PIN Numeric Keypad */
          <form onSubmit={handlePinSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
            <div style={{ textAlign: 'center' }}>
              <div style={{ fontSize: '12px', color: 'var(--text-muted)', marginBottom: '10px' }}>
                أدخل رمز الدخول السريع المكوّن من 4 إلى 6 أرقام
              </div>

              {/* Masked PIN Dots */}
              <div
                dir="ltr"
                aria-label="رمز PIN المدخل"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '10px',
                  padding: '12px',
                  borderRadius: '12px',
                  backgroundColor: 'var(--bg-input)',
                  border: '1px solid var(--border-color)',
                  minHeight: '48px',
                }}
              >
                {[0, 1, 2, 3, 4, 5].map((idx) => {
                  const filled = idx < pin.length;
                  const requiredSlot = idx < 4;
                  return (
                    <span
                      key={idx}
                      style={{
                        width: '14px',
                        height: '14px',
                        borderRadius: '999px',
                        backgroundColor: filled ? '#0f766e' : 'transparent',
                        border: filled
                          ? '2px solid #0f766e'
                          : requiredSlot
                          ? '2px solid var(--border-color)'
                          : '1.5px dashed var(--border-color)',
                        transition: 'all 0.12s ease',
                      }}
                    />
                  );
                })}
              </div>
            </div>

            {/* Numeric Keypad */}
            <div
              dir="ltr"
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(3, 1fr)',
                gap: '8px',
              }}
            >
              {keypadDigits.map((digit) => (
                <button
                  key={digit}
                  type="button"
                  disabled={loading || pin.length >= 6}
                  onClick={() => appendPinDigit(digit)}
                  style={{
                    height: '46px',
                    borderRadius: '10px',
                    border: '1px solid var(--border-color)',
                    backgroundColor: 'var(--bg-input)',
                    color: 'var(--text-main)',
                    fontSize: '18px',
                    fontWeight: 800,
                    cursor: loading ? 'not-allowed' : 'pointer',
                  }}
                >
                  {digit}
                </button>
              ))}

              <button
                type="button"
                disabled={loading || pin.length === 0}
                onClick={clearPin}
                style={{
                  height: '46px',
                  borderRadius: '10px',
                  border: '1px solid var(--border-color)',
                  backgroundColor: 'var(--bg-input)',
                  color: 'var(--text-muted)',
                  fontSize: '12px',
                  fontWeight: 800,
                  cursor: loading || pin.length === 0 ? 'not-allowed' : 'pointer',
                }}
              >
                مسح
              </button>

              <button
                type="button"
                disabled={loading || pin.length >= 6}
                onClick={() => appendPinDigit('0')}
                style={{
                  height: '46px',
                  borderRadius: '10px',
                  border: '1px solid var(--border-color)',
                  backgroundColor: 'var(--bg-input)',
                  color: 'var(--text-main)',
                  fontSize: '18px',
                  fontWeight: 800,
                  cursor: loading ? 'not-allowed' : 'pointer',
                }}
              >
                0
              </button>

              <button
                type="button"
                disabled={loading || pin.length === 0}
                onClick={backspacePin}
                aria-label="حذف آخر رقم"
                style={{
                  height: '46px',
                  borderRadius: '10px',
                  border: '1px solid var(--border-color)',
                  backgroundColor: 'var(--bg-input)',
                  color: 'var(--text-muted)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  cursor: loading || pin.length === 0 ? 'not-allowed' : 'pointer',
                }}
              >
                <Delete size={18} />
              </button>
            </div>

            <button
              type="submit"
              disabled={loading || pin.length < 4}
              className="btn-primary"
              style={{
                width: '100%',
                minHeight: '40px',
                fontSize: '13.5px',
                fontWeight: 800,
                opacity: loading || pin.length < 4 ? 0.65 : 1,
              }}
            >
              {loading ? (
                'جارٍ التحقق من رمز PIN...'
              ) : (
                <span
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '6px',
                  }}
                >
                  <span>دخول برمز PIN</span>
                  <Check size={12} />
                </span>
              )}
            </button>
          </form>
        )}

        {/* Footer Security Note & Admin Link */}
        <div
          style={{
            marginTop: '18px',
            paddingTop: '14px',
            borderTop: '1px solid var(--border-subtle)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            fontSize: '11.5px',
            color: 'var(--text-muted)',
          }}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
            <ShieldCheck size={13} color="#0f766e" />
            <span>جلسة محمية ومرتبطة بسجل التدقيق</span>
          </span>
          <Link
            href="/admin/login"
            style={{
              color: 'var(--accent-cyan)',
              textDecoration: 'none',
              fontWeight: 700,
            }}
          >
            دخول الإدارة
          </Link>
        </div>
      </div>
    </div>
  );
}
