'use client';

import React, { useMemo, useState } from 'react';
import {
  ARCHITECTURAL_HEADER_OPTIONS,
  REPORT_HEADER_OPTIONS,
  type ReportHeaderOption,
} from '@lab/domain';

interface ArchitecturalPresetsGalleryProps {
  activeHeaderStyle: string;
  onSelectArchitectural: (opt: ReportHeaderOption) => void;
  onSelectLegacy: (opt: ReportHeaderOption) => void;
}

function buildMiniArchitectureSvg(opt: ReportHeaderOption): string {
  const p = opt.recommendedPrimary || '#1d4b8f';
  const s = opt.recommendedSecondary || '#3b82f6';
  const id = opt.id;
  let art = '';
  if (id === 'sana_editorial_sweep') {
    art = `<path d="M0,0 L48,0 C34,14 20,24 0,34 Z" fill="${s}" fill-opacity="0.32"/><path d="M0,0 L30,0 C20,10 10,18 0,24 Z" fill="${p}"/><rect x="86" y="10" width="44" height="5" rx="1.5" fill="${p}"/><line x1="135" y1="8" x2="135" y2="24" stroke="${p}" stroke-width="1"/><circle cx="146" cy="16" r="7" stroke="${p}" stroke-width="1.3" fill="none"/><path d="M160,78 L112,78 C130,70 146,66 160,60 Z" fill="${p}" fill-opacity="0.82"/>`;
  } else if (id === 'swiss_vertical_spine') {
    art = `<rect x="0" y="0" width="9" height="78" fill="${p}"/><rect x="0" y="54" width="9" height="24" fill="${s}"/><rect x="136" y="9" width="14" height="14" rx="3" fill="${p}"/><rect x="84" y="10" width="46" height="4.5" rx="1" fill="${p}"/><line x1="14" y1="27" x2="152" y2="27" stroke="${p}" stroke-width="1.4"/>`;
  } else if (id === 'royal_guilloche_crest') {
    art = `<rect x="5" y="5" width="150" height="68" fill="none" stroke="${p}" stroke-width="1.6"/><rect x="8" y="8" width="144" height="62" fill="none" stroke="${s}" stroke-width="0.8"/><path d="M80,10 L90,15 L90,23 C90,28 85,32 80,34 C75,32 70,28 70,23 L70,15 Z" fill="#fff" stroke="${s}" stroke-width="1.2"/><rect x="102" y="14" width="42" height="4" rx="1" fill="${p}"/><rect x="16" y="14" width="42" height="4" rx="1" fill="${p}"/>`;
  } else if (id === 'bio_hex_molecular') {
    art = `<polygon points="0,0 56,0 44,24 0,24" fill="${p}"/><polygon points="56,0 63,0 51,24 44,24" fill="${s}"/><rect x="132" y="8" width="16" height="16" rx="3" fill="#fff" stroke="${p}" stroke-width="1.3"/><rect x="82" y="11" width="44" height="4.5" rx="1" fill="${p}"/><rect x="0" y="74" width="160" height="4" fill="${p}"/>`;
  } else if (id === 'organic_liquid_wave') {
    art = `<path d="M0,0 L160,0 L160,20 C125,34 85,10 45,24 C22,30 10,22 0,18 Z" fill="${p}"/><circle cx="134" cy="22" r="8" fill="#fff" stroke="${p}" stroke-width="1.6"/><rect x="78" y="22" width="40" height="3.5" rx="1.5" fill="${p}"/><path d="M0,78 L0,68 C50,62 105,76 160,65 L160,78 Z" fill="${p}"/>`;
  } else if (id === 'diplomatic_bilingual') {
    art = `<rect x="0" y="0" width="80" height="4" fill="${s}"/><rect x="80" y="0" width="80" height="4" fill="${p}"/><circle cx="80" cy="18" r="8" fill="${p}" fill-opacity="0.14" stroke="${p}" stroke-width="1.4"/><rect x="102" y="14" width="46" height="3.5" rx="1" fill="${p}"/><rect x="12" y="14" width="46" height="3.5" rx="1" fill="${p}"/><rect x="0" y="74" width="80" height="4" fill="${p}"/><rect x="80" y="74" width="80" height="4" fill="${s}"/>`;
  } else if (id === 'cardio_ecg_horizon') {
    art = `<rect x="0" y="0" width="160" height="3" fill="${p}"/><rect x="96" y="7" width="52" height="4" rx="1.5" fill="${p}"/><circle cx="140" cy="22" r="7" fill="#fff" stroke="${p}" stroke-width="1.5"/><path d="M10,22 L62,22 L68,16 L73,27 L79,10 L85,30 L90,20 L95,22 L131,22" fill="none" stroke="${p}" stroke-width="1.6"/>`;
  } else if (id === 'architect_diagonal_fold') {
    art = `<polygon points="160,0 56,0 74,28 160,28" fill="${p}"/><polygon points="50,0 56,0 74,28 68,28" fill="${s}"/><rect x="92" y="10" width="54" height="4" rx="1.5" fill="#fff"/><rect x="12" y="11" width="34" height="3" rx="1" fill="${p}"/><polygon points="0,78 54,78 46,69 0,69" fill="${p}"/>`;
  } else if (id === 'mayo_hospital_journal') {
    art = `<rect x="0" y="0" width="160" height="3" fill="${p}"/><circle cx="140" cy="16" r="7" stroke="${s}" stroke-width="1.4" fill="none"/><rect x="84" y="11" width="44" height="4" rx="1" fill="${p}"/><line x1="10" y1="26" x2="150" y2="26" stroke="${p}" stroke-width="1.5"/>`;
  } else if (id === 'floating_glass_canopy') {
    art = `<rect x="0" y="0" width="160" height="20" fill="${p}"/><rect x="10" y="9" width="140" height="20" rx="4" fill="#fff" stroke="#cbd5e1" stroke-width="1"/><rect x="128" y="13" width="13" height="13" rx="3" fill="${s}" fill-opacity="0.25"/><rect x="74" y="15" width="46" height="3.5" rx="1" fill="${p}"/>`;
  } else if (id === 'corner_arc_minimal') {
    art = `<circle cx="160" cy="0" r="32" fill="${s}" fill-opacity="0.22"/><circle cx="160" cy="0" r="22" fill="${p}"/><rect x="76" y="11" width="48" height="4" rx="1.5" fill="${p}"/><circle cx="0" cy="78" r="16" fill="${p}"/>`;
  } else {
    art = `<rect x="0" y="0" width="160" height="4" fill="#0f172a"/><rect x="132" y="9" width="14" height="14" stroke="#0f172a" stroke-width="1.5" fill="none"/><rect x="84" y="11" width="42" height="4" fill="#0f172a"/><line x1="10" y1="26" x2="150" y2="26" stroke="#0f172a" stroke-width="1.6"/><rect x="0" y="74" width="160" height="4" fill="#0f172a"/>`;
  }
  return `<svg viewBox="0 0 160 78" width="100%" height="100%" style="display:block;">${art}<rect x="14" y="37" width="132" height="5" rx="1.5" fill="${p}" fill-opacity="0.16"/><rect x="14" y="46" width="110" height="2.5" rx="1" fill="#cbd5e1"/><rect x="14" y="52" width="96" height="2.5" rx="1" fill="#e2e8f0"/><rect x="108" y="59" width="38" height="4" rx="1.5" fill="${s}" fill-opacity="0.45"/></svg>`;
}

export default function ArchitecturalPresetsGallery({
  activeHeaderStyle,
  onSelectArchitectural,
  onSelectLegacy,
}: ArchitecturalPresetsGalleryProps) {
  const [collectionTab, setCollectionTab] = useState<'architectural' | 'legacy'>('architectural');
  const [catFilter, setCatFilter] = useState<string>('all');

  const legacyOptions = useMemo(
    () => REPORT_HEADER_OPTIONS.filter((o) => o.group !== 'architectural'),
    []
  );

  const filteredArch = useMemo(
    () =>
      catFilter === 'all'
        ? ARCHITECTURAL_HEADER_OPTIONS
        : ARCHITECTURAL_HEADER_OPTIONS.filter((o) => o.category === catFilter),
    [catFilter]
  );

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
      {/* Collection Switcher: 12 Architectural Pro vs 27 Classic Legacy */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '6px' }}>
        <button
          type="button"
          onClick={() => setCollectionTab('architectural')}
          style={{
            padding: '8px 10px',
            borderRadius: '9px',
            border: collectionTab === 'architectural' ? '2px solid #10b981' : '1px solid var(--border-color)',
            background: collectionTab === 'architectural' ? 'rgba(16,185,129,0.14)' : 'var(--bg-card)',
            color: collectionTab === 'architectural' ? '#10b981' : 'var(--text-main)',
            fontSize: '11px',
            fontWeight: 800,
            cursor: 'pointer',
          }}
        >
          🏛️ المدارس المعمارية الجديدة (12) — مطبعية كاملة
        </button>
        <button
          type="button"
          onClick={() => setCollectionTab('legacy')}
          style={{
            padding: '8px 10px',
            borderRadius: '9px',
            border: collectionTab === 'legacy' ? '2px solid var(--accent-cyan)' : '1px solid var(--border-color)',
            background: collectionTab === 'legacy' ? 'rgba(6,182,212,0.14)' : 'var(--bg-card)',
            color: collectionTab === 'legacy' ? 'var(--accent-cyan)' : 'var(--text-main)',
            fontSize: '11px',
            fontWeight: 800,
            cursor: 'pointer',
          }}
        >
          📁 التصاميم المعتمدة السابقة (27) — متوافقة 100%
        </button>
      </div>

      {collectionTab === 'architectural' ? (
        <>
          <div style={{ display: 'flex', gap: '5px', flexWrap: 'wrap' }}>
            {[
              ['all', 'الكل (12)'],
              ['editorial', 'مطبعي راقٍ'],
              ['architect', 'هندسي ومعماري'],
              ['royal', 'ملكي ودبلوماسي'],
              ['clinical', 'تخصصي وطبي'],
              ['minimal', 'أكاديمي وليزر'],
            ].map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setCatFilter(id)}
                style={{
                  padding: '3.5px 9px',
                  borderRadius: '999px',
                  border: catFilter === id ? '1.5px solid var(--accent-cyan)' : '1px solid var(--border-color)',
                  background: catFilter === id ? 'rgba(6,182,212,0.16)' : 'var(--bg-input)',
                  color: catFilter === id ? 'var(--accent-cyan)' : 'var(--text-muted)',
                  fontSize: '10px',
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                {label}
              </button>
            ))}
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(195px, 1fr))', gap: '8px' }}>
            {filteredArch.map((opt) => {
              const active = activeHeaderStyle === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onSelectArchitectural(opt)}
                  style={{
                    padding: '8px',
                    borderRadius: '10px',
                    border: active ? '2px solid #10b981' : '1px solid var(--border-color)',
                    background: active ? 'rgba(16,185,129,0.1)' : 'var(--bg-card)',
                    cursor: 'pointer',
                    textAlign: 'right',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '5px',
                  }}
                >
                  <div
                    style={{
                      width: '100%',
                      height: '72px',
                      background: '#ffffff',
                      borderRadius: '6px',
                      overflow: 'hidden',
                      border: '1px solid #cbd5e1',
                    }}
                    dangerouslySetInnerHTML={{ __html: buildMiniArchitectureSvg(opt) }}
                  />
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '4px' }}>
                    <span style={{ fontSize: '10.8px', fontWeight: 900, color: active ? '#10b981' : 'var(--text-main)' }}>
                      {opt.titleAr}
                    </span>
                    <span
                      style={{
                        fontSize: '8.8px',
                        padding: '1.5px 6px',
                        borderRadius: '999px',
                        background: 'rgba(6,182,212,0.14)',
                        color: 'var(--accent-cyan)',
                        fontWeight: 800,
                        flexShrink: 0,
                      }}
                    >
                      {opt.badge}
                    </span>
                  </div>
                  {opt.subtitleAr && (
                    <span style={{ fontSize: '9.3px', color: 'var(--text-muted)' }}>{opt.subtitleAr}</span>
                  )}
                </button>
              );
            })}
          </div>
        </>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(210px, 1fr))', gap: '6px' }}>
          {legacyOptions.map((hs) => {
            const active = activeHeaderStyle === hs.id;
            return (
              <button
                key={hs.id}
                type="button"
                onClick={() => onSelectLegacy(hs)}
                style={{
                  padding: '8px 10px',
                  borderRadius: '7px',
                  border: active ? '2px solid var(--accent-cyan)' : '1px solid var(--border-color)',
                  background: active ? 'rgba(6, 182, 212, 0.16)' : 'var(--bg-card)',
                  color: active ? 'var(--accent-cyan)' : 'var(--text-main)',
                  fontSize: '10.5px',
                  fontWeight: 700,
                  cursor: 'pointer',
                  textAlign: 'right',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: '6px',
                }}
              >
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {hs.titleAr}
                </span>
                <span
                  style={{
                    fontSize: '9px',
                    padding: '1px 5px',
                    borderRadius: '4px',
                    background: 'rgba(15,23,42,0.08)',
                    color: 'var(--text-muted)',
                    flexShrink: 0,
                  }}
                >
                  {hs.badge}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
