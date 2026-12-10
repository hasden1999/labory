'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import {
  MessageSquare,
  Send,
  X,
  Users,
  Edit3,
  Check,
  Zap,
  Tag,
  ExternalLink,
  Loader2,
} from 'lucide-react';
import { apiRequest } from '../../../lib/api';
import { getWorkstationId } from '../../../lib/printHelper';
import {
  loadChatLastSeenTs,
  loadWorkstationChatLabel,
  playSoftChatPing,
  QUICK_LAB_PINGS,
  saveChatLastSeenTs,
  saveWorkstationChatLabel,
} from '../lib/chatHelpers';
import type {
  LanChatFeedResponse,
  LanChatMessageDto,
  OnlineLanDeviceDto,
} from '../model/types';

function formatChatTime(ts: number): string {
  try {
    return new Date(ts).toLocaleTimeString('en-US', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    });
  } catch {
    return '';
  }
}

export default function LanChatHub() {
  const router = useRouter();
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<LanChatMessageDto[]>([]);
  const [onlineDevices, setOnlineDevices] = useState<OnlineLanDeviceDto[]>([]);
  const [currentDevice, setCurrentDevice] = useState<{ id: string; name: string; isHost: boolean }>({
    id: 'host_server',
    name: 'حاسبة المختبر',
    isHost: true,
  });
  const [selectedTargetId, setSelectedTargetId] = useState<string>('ALL');
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [loading, setLoading] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const [urgentFlag, setUrgentFlag] = useState(false);
  const [wsLabel, setWsLabel] = useState<string>(() => loadWorkstationChatLabel());
  const [editingLabel, setEditingLabel] = useState(false);
  const [labelDraft, setLabelDraft] = useState<string>(() => loadWorkstationChatLabel());
  const [activeSampleCtx, setActiveSampleCtx] = useState<{
    id: string;
    sampleNumber?: number | string;
  } | null>(null);
  const [attachSample, setAttachSample] = useState(false);

  const openRef = useRef(open);
  openRef.current = open;
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const lastSeenTsRef = useRef<number>(loadChatLastSeenTs() || Date.now());

  const fetchFeed = useCallback(async (silent = true, playPingOnNew = false) => {
    if (!silent) setLoading(true);
    try {
      const data = (await apiRequest('/network/chat?limit=120', 'GET', undefined, {
        forceRevalidate: true,
      })) as LanChatFeedResponse;
      if (!data) return;
      const list = Array.isArray(data.messages) ? data.messages : [];
      setMessages(list);
      if (Array.isArray(data.onlineDevices)) {
        setOnlineDevices(data.onlineDevices);
      }
      if (data.currentDevice) {
        setCurrentDevice(data.currentDevice);
      }

      const localWsId = getWorkstationId();
      if (openRef.current) {
        const latestTs = list.length > 0 ? list[list.length - 1].createdAt : Date.now();
        lastSeenTsRef.current = Math.max(lastSeenTsRef.current, latestTs);
        saveChatLastSeenTs(lastSeenTsRef.current);
        setUnreadCount(0);
      } else {
        const unread = list.filter(
          (m) => m.createdAt > lastSeenTsRef.current && m.senderWorkstationId !== localWsId
        );
        setUnreadCount(unread.length);
        if (playPingOnNew && unread.length > 0) {
          const newest = unread[unread.length - 1];
          playSoftChatPing(Boolean(newest.urgent));
        }
      }
    } catch {
      // Quietly ignore transient network errors
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  // Track active sample in workspace so user can tag #sample in 1 click
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onSampleBound = (ev: Event) => {
      const sample = (ev as CustomEvent)?.detail?.sample;
      if (sample?.id) {
        setActiveSampleCtx({ id: String(sample.id), sampleNumber: sample.sampleNumber });
      }
    };
    window.addEventListener('labryo-sample-saved', onSampleBound);
    window.addEventListener('labryo-bind-saved-sample', onSampleBound);
    return () => {
      window.removeEventListener('labryo-sample-saved', onSampleBound);
      window.removeEventListener('labryo-bind-saved-sample', onSampleBound);
    };
  }, []);

  // Initial load + listen to Zero-PHI SSE chat pings
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const initTimer = setTimeout(() => {
      void fetchFeed(true, false);
    }, 1800);

    const onChatEvent = (ev: Event) => {
      const detail = (ev as CustomEvent)?.detail;
      const localWsId = getWorkstationId();
      const actorWsId = detail?.data?.actorWorkstationId;
      const isFromSelf = Boolean(actorWsId && actorWsId === localWsId);
      void fetchFeed(true, !isFromSelf);
    };
    const onDeviceUpdate = () => {
      if (openRef.current) {
        void fetchFeed(true, false);
      }
    };

    window.addEventListener('labryo:chat', onChatEvent);
    window.addEventListener('labryo:system', onDeviceUpdate);
    window.addEventListener('labryo:sync-reconnect', onDeviceUpdate);
    return () => {
      clearTimeout(initTimer);
      window.removeEventListener('labryo:chat', onChatEvent);
      window.removeEventListener('labryo:system', onDeviceUpdate);
      window.removeEventListener('labryo:sync-reconnect', onDeviceUpdate);
    };
  }, [fetchFeed]);

  // Mark messages read & scroll to bottom when opened or messages change
  useEffect(() => {
    if (!open) return;
    const latestTs = messages.length > 0 ? messages[messages.length - 1].createdAt : Date.now();
    lastSeenTsRef.current = Math.max(lastSeenTsRef.current, latestTs);
    saveChatLastSeenTs(lastSeenTsRef.current);
    setUnreadCount(0);
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [open, messages, selectedTargetId]);

  const filteredMessages = useMemo(() => {
    if (selectedTargetId === 'ALL') {
      return messages.filter((m) => !m.targetDeviceId || m.targetDeviceId === 'ALL');
    }
    return messages.filter(
      (m) =>
        (m.targetDeviceId === selectedTargetId && m.senderDeviceId === currentDevice.id) ||
        (m.senderDeviceId === selectedTargetId && m.targetDeviceId === currentDevice.id)
    );
  }, [messages, selectedTargetId, currentDevice.id]);

  const onlineCount = useMemo(
    () => onlineDevices.filter((d) => d.online).length,
    [onlineDevices]
  );

  const sendMessage = useCallback(
    async (textToSend: string, isUrgentOverride?: boolean) => {
      const clean = textToSend.trim();
      if (!clean || sending) return;
      setSending(true);
      try {
        const targetObj =
          selectedTargetId !== 'ALL'
            ? onlineDevices.find((d) => d.id === selectedTargetId)
            : undefined;
        const payload: Record<string, any> = {
          text: clean,
          targetDeviceId: selectedTargetId,
          targetName: targetObj?.name,
          senderLabel: wsLabel || undefined,
          urgent: isUrgentOverride !== undefined ? isUrgentOverride : urgentFlag,
        };
        if (attachSample && activeSampleCtx?.id) {
          payload.sampleId = activeSampleCtx.id;
          payload.sampleNumber = activeSampleCtx.sampleNumber;
        }
        const res = await apiRequest('/network/chat', 'POST', payload);
        if (res?.message) {
          setMessages((prev) => [...prev, res.message]);
          lastSeenTsRef.current = Math.max(lastSeenTsRef.current, res.message.createdAt || Date.now());
          saveChatLastSeenTs(lastSeenTsRef.current);
        }
        setDraft('');
        setUrgentFlag(false);
        setAttachSample(false);
      } catch {
        // Error toast not needed; keep draft intact for retry
      } finally {
        setSending(false);
      }
    },
    [sending, selectedTargetId, onlineDevices, wsLabel, urgentFlag, attachSample, activeSampleCtx]
  );

  const openTaggedSample = useCallback(
    (sampleId?: string) => {
      if (!sampleId) return;
      setOpen(false);
      try {
        if (pathname === '/') {
          window.dispatchEvent(
            new CustomEvent('labryo:open-sample-in-workspace', {
              detail: { sampleId },
            })
          );
        } else {
          sessionStorage.setItem('labryo_return_sample_id', sampleId);
          router.push('/');
        }
      } catch {}
    },
    [pathname, router]
  );

  const commitWsLabel = () => {
    saveWorkstationChatLabel(labelDraft);
    setWsLabel(labelDraft.trim().slice(0, 48));
    setEditingLabel(false);
  };

  const localWsId = typeof window !== 'undefined' ? getWorkstationId() : '';

  return (
    <div style={{ position: 'relative' }}>
      <button
        type="button"
        onClick={() => {
          const next = !open;
          setOpen(next);
          if (next) void fetchFeed(false, false);
        }}
        title="الدردشة والتواصل الداخلي بين حاسبات المختبر (LAN)"
        aria-label="الدردشة الداخلية بين الحاسبات"
        style={{
          width: '40px',
          height: '40px',
          borderRadius: '12px',
          border: `1px solid ${unreadCount > 0 ? '#0f766e' : 'var(--border-color)'}`,
          backgroundColor: open ? '#0f766e' : 'var(--bg-card)',
          color: open ? '#ffffff' : 'var(--text-main)',
          boxShadow: '0 6px 18px rgba(15, 23, 42, 0.2)',
          cursor: 'pointer',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          position: 'relative',
        }}
      >
        <MessageSquare size={18} />
        {unreadCount > 0 ? (
          <span
            style={{
              position: 'absolute',
              top: '-5px',
              right: '-5px',
              minWidth: '18px',
              height: '18px',
              padding: '0 4px',
              borderRadius: '999px',
              backgroundColor: '#059669',
              color: '#ffffff',
              fontSize: '10px',
              fontWeight: 900,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontFamily: 'monospace',
              boxShadow: '0 2px 6px rgba(5,150,105,0.5)',
            }}
          >
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        ) : (
          onlineCount > 1 && (
            <span
              title={`${onlineCount} حاسبات متصلة الآن`}
              style={{
                position: 'absolute',
                bottom: '4px',
                right: '4px',
                width: '8px',
                height: '8px',
                borderRadius: '50%',
                backgroundColor: '#10b981',
                border: '1.5px solid var(--bg-card)',
              }}
            />
          )
        )}
      </button>

      {open && (
        <div
          dir="rtl"
          style={{
            position: 'fixed',
            bottom: '122px',
            left: '14px',
            width: '390px',
            maxWidth: 'calc(100vw - 28px)',
            height: '520px',
            maxHeight: '76vh',
            backgroundColor: 'var(--bg-card)',
            border: '1px solid var(--border-color)',
            borderRadius: '14px',
            boxShadow: '0 22px 54px rgba(0, 0, 0, 0.38)',
            zIndex: 9320,
            display: 'flex',
            flexDirection: 'column',
            overflow: 'hidden',
          }}
        >
          {/* Header */}
          <div
            style={{
              padding: '10px 13px',
              borderBottom: '1px solid var(--border-color)',
              backgroundColor: 'var(--bg-card-subtle)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '8px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
              <MessageSquare size={16} color="#0f766e" style={{ flexShrink: 0 }} />
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: '13px', fontWeight: 900, color: 'var(--text-main)' }}>
                  تواصل حاسبات المختبر (LAN)
                </div>
                <div style={{ fontSize: '10.5px', color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: '5px' }}>
                  <span style={{ color: '#10b981', fontWeight: 900 }}>●</span>
                  <span>{onlineCount} جهاز متصل محلياً</span>
                </div>
              </div>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '5px' }}>
              <button
                type="button"
                onClick={() => {
                  setLabelDraft(wsLabel || currentDevice.name);
                  setEditingLabel((prev) => !prev);
                }}
                title="تسمية هذه الحاسبة (مثال: الاستقبال، سحب الدم)"
                style={{
                  height: '28px',
                  padding: '0 8px',
                  borderRadius: '7px',
                  border: '1px solid var(--border-color)',
                  backgroundColor: 'var(--bg-input)',
                  color: 'var(--text-main)',
                  fontSize: '11px',
                  fontWeight: 700,
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '4px',
                }}
              >
                <Edit3 size={12} />
                <span>{wsLabel || 'تسمية جهازي'}</span>
              </button>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="إغلاق الدردشة"
                style={{
                  width: '28px',
                  height: '28px',
                  borderRadius: '7px',
                  border: '1px solid var(--border-color)',
                  backgroundColor: 'var(--bg-input)',
                  color: 'var(--text-muted)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  cursor: 'pointer',
                }}
              >
                <X size={14} />
              </button>
            </div>
          </div>

          {/* Optional Workstation Name Editor */}
          {editingLabel && (
            <div
              style={{
                padding: '8px 12px',
                borderBottom: '1px solid var(--border-color)',
                backgroundColor: 'rgba(15, 118, 110, 0.08)',
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
              }}
            >
              <input
                type="text"
                value={labelDraft}
                onChange={(e) => setLabelDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') commitWsLabel();
                }}
                placeholder="مثال: حاسبة الاستقبال / سحب الدم / الكيمياء"
                style={{
                  flex: 1,
                  height: '30px',
                  padding: '0 8px',
                  borderRadius: '7px',
                  border: '1px solid var(--border-color)',
                  backgroundColor: 'var(--bg-input)',
                  color: 'var(--text-main)',
                  fontSize: '12px',
                  fontWeight: 700,
                }}
              />
              <button
                type="button"
                onClick={commitWsLabel}
                style={{
                  height: '30px',
                  padding: '0 10px',
                  borderRadius: '7px',
                  border: 'none',
                  backgroundColor: '#0f766e',
                  color: '#fff',
                  fontSize: '11.5px',
                  fontWeight: 800,
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '4px',
                }}
              >
                <Check size={13} />
                <span>حفظ</span>
              </button>
            </div>
          )}

          {/* Target Channel / Devices Selector */}
          <div
            style={{
              padding: '7px 10px',
              borderBottom: '1px solid var(--border-color)',
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              overflowX: 'auto',
              flexShrink: 0,
            }}
          >
            <button
              type="button"
              onClick={() => setSelectedTargetId('ALL')}
              style={{
                padding: '4px 10px',
                borderRadius: '999px',
                border: `1px solid ${selectedTargetId === 'ALL' ? '#0f766e' : 'var(--border-color)'}`,
                backgroundColor: selectedTargetId === 'ALL' ? 'rgba(15, 118, 110, 0.16)' : 'var(--bg-input)',
                color: selectedTargetId === 'ALL' ? '#0f766e' : 'var(--text-muted)',
                fontSize: '11px',
                fontWeight: 800,
                cursor: 'pointer',
                whiteSpace: 'nowrap',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '4px',
              }}
            >
              <Users size={11} />
              <span>الكل (عام)</span>
            </button>
            {onlineDevices
              .filter((d) => d.id !== currentDevice.id)
              .map((dev) => (
                <button
                  key={dev.id}
                  type="button"
                  onClick={() => setSelectedTargetId(dev.id)}
                  style={{
                    padding: '4px 10px',
                    borderRadius: '999px',
                    border: `1px solid ${selectedTargetId === dev.id ? '#0284c7' : 'var(--border-color)'}`,
                    backgroundColor: selectedTargetId === dev.id ? 'rgba(2, 132, 199, 0.15)' : 'var(--bg-input)',
                    color: selectedTargetId === dev.id ? '#0284c7' : 'var(--text-main)',
                    fontSize: '11px',
                    fontWeight: 700,
                    cursor: 'pointer',
                    whiteSpace: 'nowrap',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '5px',
                  }}
                >
                  <span style={{ color: dev.online ? '#10b981' : '#94a3b8', fontSize: '9px' }}>●</span>
                  <span>{dev.name}</span>
                </button>
              ))}
          </div>

          {/* Messages Stream */}
          <div
            ref={scrollRef}
            style={{
              flex: 1,
              overflowY: 'auto',
              padding: '10px',
              display: 'flex',
              flexDirection: 'column',
              gap: '8px',
            }}
          >
            {loading && messages.length === 0 ? (
              <div style={{ textAlign: 'center', padding: '30px', color: 'var(--text-muted)', fontSize: '12px' }}>
                <Loader2 size={18} className="animate-spin" style={{ margin: '0 auto 6px' }} />
                <span>جارٍ تحميل المحادثة...</span>
              </div>
            ) : filteredMessages.length === 0 ? (
              <div style={{ textAlign: 'center', padding: '26px 12px', color: 'var(--text-muted)', fontSize: '12px', lineHeight: 1.6 }}>
                لا توجد رسائل في هذه القناة بعد. يمكنك إرسال رسالة سريعة أو إشعار فوري لأي حاسبة متصلة داخل المختبر بدون إنترنت.
              </div>
            ) : (
              filteredMessages.map((msg) => {
                const isMine =
                  msg.senderWorkstationId === localWsId || msg.senderDeviceId === currentDevice.id;
                return (
                  <div
                    key={msg.id}
                    style={{
                      alignSelf: isMine ? 'flex-start' : 'flex-end',
                      maxWidth: '86%',
                      backgroundColor: msg.urgent
                        ? 'rgba(220, 38, 38, 0.13)'
                        : isMine
                          ? 'rgba(15, 118, 110, 0.14)'
                          : 'var(--bg-input)',
                      border: `1px solid ${msg.urgent ? 'rgba(220, 38, 38, 0.45)' : isMine ? 'rgba(15, 118, 110, 0.35)' : 'var(--border-color)'}`,
                      borderRadius: '11px',
                      padding: '7px 10px',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '3px',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
                      <span style={{ fontSize: '10.5px', fontWeight: 900, color: msg.urgent ? '#dc2626' : isMine ? '#0f766e' : '#0284c7' }}>
                        {msg.urgent ? '⚡ ' : ''}
                        {msg.senderName}
                      </span>
                      <span style={{ fontSize: '9.5px', color: 'var(--text-muted)', fontFamily: 'monospace' }}>
                        {formatChatTime(msg.createdAt)}
                      </span>
                    </div>
                    <div style={{ fontSize: '12.5px', color: 'var(--text-main)', lineHeight: 1.45, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
                      {msg.text}
                    </div>
                    {msg.sampleId && (
                      <button
                        type="button"
                        onClick={() => openTaggedSample(msg.sampleId)}
                        style={{
                          alignSelf: 'flex-start',
                          marginTop: '2px',
                          padding: '2px 8px',
                          borderRadius: '6px',
                          border: '1px solid rgba(2, 132, 199, 0.4)',
                          backgroundColor: 'rgba(2, 132, 199, 0.12)',
                          color: '#0284c7',
                          fontSize: '11px',
                          fontWeight: 800,
                          cursor: 'pointer',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '4px',
                        }}
                      >
                        <ExternalLink size={11} />
                        <span>فتح العينة #{msg.sampleNumber || msg.sampleId.slice(0, 6)}</span>
                      </button>
                    )}
                  </div>
                );
              })
            )}
          </div>

          {/* Quick Lab Pings */}
          <div
            style={{
              padding: '6px 10px',
              borderTop: '1px solid var(--border-color)',
              display: 'flex',
              gap: '5px',
              overflowX: 'auto',
              flexShrink: 0,
            }}
          >
            {QUICK_LAB_PINGS.map((ping) => (
              <button
                key={ping.id}
                type="button"
                disabled={sending}
                onClick={() => void sendMessage(ping.text, Boolean(ping.urgent))}
                style={{
                  padding: '3px 8px',
                  borderRadius: '7px',
                  border: '1px solid var(--border-color)',
                  backgroundColor: 'var(--bg-input)',
                  color: 'var(--text-main)',
                  fontSize: '10.5px',
                  fontWeight: 700,
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                }}
              >
                {ping.label}
              </button>
            ))}
          </div>

          {/* Composer */}
          <div
            style={{
              padding: '8px 10px',
              borderTop: '1px solid var(--border-color)',
              backgroundColor: 'var(--bg-card-subtle)',
              display: 'flex',
              flexDirection: 'column',
              gap: '6px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
              <button
                type="button"
                onClick={() => setUrgentFlag((p) => !p)}
                style={{
                  padding: '2px 8px',
                  borderRadius: '6px',
                  border: `1px solid ${urgentFlag ? '#dc2626' : 'var(--border-color)'}`,
                  backgroundColor: urgentFlag ? 'rgba(220, 38, 38, 0.14)' : 'var(--bg-input)',
                  color: urgentFlag ? '#dc2626' : 'var(--text-muted)',
                  fontSize: '10.5px',
                  fontWeight: 800,
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '3px',
                }}
              >
                <Zap size={11} />
                <span>عاجل</span>
              </button>

              {activeSampleCtx?.id && (
                <button
                  type="button"
                  onClick={() => setAttachSample((p) => !p)}
                  style={{
                    padding: '2px 8px',
                    borderRadius: '6px',
                    border: `1px solid ${attachSample ? '#0284c7' : 'var(--border-color)'}`,
                    backgroundColor: attachSample ? 'rgba(2, 132, 199, 0.14)' : 'var(--bg-input)',
                    color: attachSample ? '#0284c7' : 'var(--text-muted)',
                    fontSize: '10.5px',
                    fontWeight: 800,
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '3px',
                  }}
                >
                  <Tag size={11} />
                  <span>إرفاق العينة #{activeSampleCtx.sampleNumber || ''}</span>
                </button>
              )}
            </div>

            <div style={{ display: 'flex', gap: '6px' }}>
              <input
                type="text"
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    void sendMessage(draft);
                  }
                }}
                placeholder={
                  selectedTargetId === 'ALL'
                    ? 'اكتب رسالة لجميع حاسبات المختبر...'
                    : 'اكتب رسالة خاصة لهذه الحاسبة...'
                }
                style={{
                  flex: 1,
                  height: '36px',
                  padding: '0 10px',
                  borderRadius: '9px',
                  border: '1px solid var(--border-color)',
                  backgroundColor: 'var(--bg-input)',
                  color: 'var(--text-main)',
                  fontSize: '12.5px',
                  fontWeight: 600,
                }}
              />
              <button
                type="button"
                disabled={sending || !draft.trim()}
                onClick={() => void sendMessage(draft)}
                style={{
                  height: '36px',
                  padding: '0 12px',
                  borderRadius: '9px',
                  border: 'none',
                  backgroundColor: '#0f766e',
                  color: '#ffffff',
                  fontSize: '12px',
                  fontWeight: 800,
                  cursor: sending || !draft.trim() ? 'not-allowed' : 'pointer',
                  opacity: sending || !draft.trim() ? 0.6 : 1,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '5px',
                }}
              >
                {sending ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />}
                <span>إرسال</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
