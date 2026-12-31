/**
 * ReportFooterBuilder: Unified Bottom Contact Bar + Lab Owner/Director Signature & Specialty Block
 * Single source of truth for Preview, Sample Print, PDF Export, WhatsApp PNGs, and Blank Forms.
 * Strictly preserves legacy footer output when a pre-existing lab has not enabled the new footer blocks.
 */

import { isArchitecturalTemplate } from '@lab-manager/domain';
import { generateBarcodePatternSvg, sanitizeCssColor, escapeHtml } from './PrintHeader';
import { expandHexColor6, renderFlexibleSupervisorsHtml } from '../../../../../lib/appearanceThemePack';

function sanitizeImgUrl(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed || /[\r\n"'<>\\]/.test(trimmed)) return '';
  if (
    /^data:image\/(png|jpeg|jpg|gif|webp|bmp|svg\+xml);base64,[a-z0-9+/=\s]+$/i.test(trimmed) ||
    /^https?:\/\/[^\s"'<>\\]+$/i.test(trimmed) ||
    /^\/[^\s"'<>\\]+$/.test(trimmed)
  ) {
    return trimmed;
  }
  return '';
}

const ICONS = {
  pin: (c: string, sz = 13) => `<svg width="${sz}" height="${sz}" viewBox="0 0 24 24" fill="none" stroke="${c}" stroke-width="2.4"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/></svg>`,
  phone: (c: string, sz = 13) => `<svg width="${sz}" height="${sz}" viewBox="0 0 24 24" fill="none" stroke="${c}" stroke-width="2.4"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"/></svg>`,
  wa: (c: string, sz = 13) => `<svg width="${sz}" height="${sz}" viewBox="0 0 24 24" fill="none" stroke="${c}" stroke-width="2.4"><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/></svg>`,
  clock: (c: string, sz = 13) => `<svg width="${sz}" height="${sz}" viewBox="0 0 24 24" fill="none" stroke="${c}" stroke-width="2.4"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>`,
};

function resolveCrispFooterBorder(raw: string, fallback = '#475569'): string {
  const sanitized = sanitizeCssColor(raw, fallback);
  const lower = sanitized.toLowerCase();
  if (lower === '#e2e8f0' || lower === '#cbd5e1' || lower === '#f1f5f9') {
    return '#475569';
  }
  return sanitized;
}

function renderStampVisual(settings: any, primary: string, secondary: string, size: number): string {
  const customStamp = sanitizeImgUrl(settings?.customStampUrl);
  if (customStamp) {
    return `<img src="${customStamp}" alt="Stamp" style="width:${size}px; height:${size}px; object-fit:contain; flex-shrink:0;" />`;
  }
  const safeLab = escapeHtml(String(settings?.labName || 'VERIFIED LAB').slice(0, 22));
  return `
    <svg width="${size}" height="${size}" viewBox="0 0 80 80" fill="none" style="flex-shrink:0; opacity:1;">
      <circle cx="40" cy="40" r="35" stroke="${primary}" stroke-width="2.4" stroke-dasharray="4 2.5"/>
      <circle cx="40" cy="40" r="29" stroke="${secondary}" stroke-width="1.5"/>
      <path d="M24 40h32" stroke="${primary}" stroke-width="1.1" stroke-opacity="0.7"/>
      <text x="40" y="34" text-anchor="middle" font-size="7.8" font-weight="900" fill="${primary}">VERIFIED</text>
      <text x="40" y="49" text-anchor="middle" font-size="6.8" font-weight="800" fill="${secondary}">${safeLab}</text>
      <circle cx="40" cy="18" r="2.2" fill="${secondary}"/><circle cx="40" cy="62" r="2.2" fill="${secondary}"/>
    </svg>`;
}

export interface UnifiedFooterParams {
  settings: any;
  template: string;
  paperSize: 'A4' | 'A5';
  isPreprinted: boolean;
  showFooter: boolean;
  showFooterSignature: boolean;
  showLabName: boolean;
  showContactInfo: boolean;
  showDoctorInfo: boolean;
  qrEnabled: boolean;
  qrPosition: string;
  showBarcode: boolean;
  barcodePosition: string;
  sampleNumber: string;
  qrSvgHtml: string;
  primaryCol: string;
  borderColor: string;
  safeFooter: string;
  safeLabName: string;
  safeAddress: string;
  safePhone: string;
  supervisors: Array<{ name: string; title: string }>;
  safeDocName: string;
  safeDocTitle: string;
}

/**
 * Determines whether the new bottom Contact/Owner footer system should activate.
 * Returns `false` for all pre-existing legacy labs unless they explicitly select
 * a new architectural template or set `contactPlacement`/`ownerPlacement`.
 */
export function hasModernBottomFooterEnabled(settings: any, template: string): boolean {
  if (settings?.contactPlacement || settings?.ownerPlacement) return true;
  if (isArchitecturalTemplate(settings?.headerStyle) || isArchitecturalTemplate(template)) return true;
  return false;
}

export function renderUnifiedReportFooter(params: UnifiedFooterParams): string {
  const {
    settings,
    template,
    paperSize,
    isPreprinted,
    showFooter,
    showFooterSignature,
    showLabName,
    showContactInfo,
    showDoctorInfo,
    qrEnabled,
    qrPosition,
    showBarcode,
    barcodePosition,
    sampleNumber,
    qrSvgHtml,
    primaryCol,
    borderColor,
    safeFooter,
    safeLabName,
    safeAddress,
    safePhone,
    supervisors,
    safeDocName,
    safeDocTitle,
  } = params;

  const isA5 = paperSize === 'A5';
  const showFooterQr = qrEnabled && String(qrPosition || 'HEADER').toUpperCase() === 'FOOTER';
  const showFooterBarcode = showBarcode && String(barcodePosition || 'HEADER').toUpperCase() === 'FOOTER';
  const footerBarcodeHtml = showFooterBarcode
    ? generateBarcodePatternSvg(String(sampleNumber || `${new Date().getFullYear()}-1001`), {
        compact: isA5,
        maxWidth: isA5 ? '115px' : '145px',
        lightBg: true,
      })
    : '';

  // 100% Legacy Backward Compatibility Path (Zero Drift for existing 27-template labs!)
  if (!hasModernBottomFooterEnabled(settings, template)) {
    if (!showFooter) {
      if (!showFooterQr && !showFooterBarcode) return '';
      return `
        <div style="margin-top: 8px; padding-top: 6px; display: flex; justify-content: flex-end; align-items: center; gap: 12px; position: relative; z-index: 1;" dir="ltr">
          ${footerBarcodeHtml}
          ${showFooterQr ? `<div style="text-align: center;">${qrSvgHtml}</div>` : ''}
        </div>
      `;
    }
    const crispBorder = resolveCrispFooterBorder(borderColor, '#475569');
    return `
      <div style="margin-top: 10px; border-top: 1.5px dashed ${crispBorder}; padding-top: 8px; display: flex; justify-content: space-between; align-items: center; gap: 10px; font-size: ${isA5 ? '10.5px' : '12px'}; line-height: 1.4; font-weight: 700; color: #0f172a; position: relative; z-index: 1;" dir="ltr">
        <div>
          <div dir="auto" style="color: #0f172a; font-weight: 700;">${safeFooter}</div>
          ${isPreprinted || !showLabName ? '' : `<div style="margin-top: 2px; font-size: ${isA5 ? '9.5px' : '11px'}; font-weight: 700; color: #1e293b;">${safeLabName} • Accredited Clinical Diagnostics</div>`}
        </div>
        <div style="display: flex; align-items: center; gap: 12px; flex-shrink: 0;">
          ${footerBarcodeHtml}
          ${showFooterQr ? `<div style="text-align: center;">${qrSvgHtml}<div style="font-size: ${isA5 ? '9.5px' : '10.5px'}; font-weight: 700; color: #0f172a; margin-top: 2px;">Scan to Verify</div></div>` : ''}
          ${showFooterSignature ? `
            <div style="font-weight: 800; color: #0f172a; text-align: left;" dir="ltr">
              <div style="font-size: ${isA5 ? '10.5px' : '12px'};">Approved by Clinical Pathologist</div>
              <div style="font-size: ${isA5 ? '9.5px' : '10.5px'}; font-weight: 700; color: #1e293b;">Clinically Validated &amp; Approved</div>
            </div>
          ` : ''}
        </div>
      </div>
    `;
  }

  // Modern Atelier Pro Bottom Stack (Lab Owner/Director Specialty Card + Bottom Contact Bar + QR/Barcode)
  const p = sanitizeCssColor(primaryCol || settings?.primaryColor, '#1d4b8f');
  const s = sanitizeCssColor(settings?.secondaryColor, '#3b82f6');
  const bCol = resolveCrispFooterBorder(borderColor, '#475569');

  const isArch = isArchitecturalTemplate(settings?.headerStyle) || isArchitecturalTemplate(template);
  const contactPlacement = String(settings?.contactPlacement || (isArch ? 'footer' : 'header')).toLowerCase();
  const ownerPlacement = String(settings?.ownerPlacement || 'header').toLowerCase();

  const showOwnerFtr =
    showDoctorInfo && (ownerPlacement === 'footer' || ownerPlacement === 'both');
  const showContactFtr =
    showContactInfo && (contactPlacement === 'footer' || contactPlacement === 'both');

  const ownersList =
    Array.isArray(supervisors) && supervisors.length > 0
      ? supervisors.filter((o) => o.name || o.title)
      : safeDocName || safeDocTitle
        ? [{ name: safeDocName, title: safeDocTitle }]
        : [];

  let ownerHtml = '';
  if (showOwnerFtr && ownersList.length > 0) {
    const align = String(settings?.ownerAlign || 'right').toLowerCase();
    const justify =
      align === 'center' ? 'center' : align === 'left' ? 'flex-end' : 'flex-start';
    const cardStyle = String(settings?.ownerCardStyle || 'editorial_clean');
    const showSignLine = showFooterSignature && settings?.showSignLine !== false;
    const showStamp = showFooterSignature && settings?.showStamp !== false;

    const pHex = expandHexColor6(p, '#1e3a8a');
    const flexibleFooterOwners = renderFlexibleSupervisorsHtml(ownersList, settings, {
      paperSize,
      nameColor: p,
      titleColor: '#0f172a',
      dividerColor: `${pHex}55`,
      cardBorderColor: cardStyle === 'classic_clean' ? undefined : `${pHex}45`,
      cardBg: cardStyle === 'signature_card' ? `${pHex}0c` : '#ffffff',
      showSignLine,
      isFooter: true,
    });

    const cards = flexibleFooterOwners
      ? flexibleFooterOwners
      : ownersList
      .map((o) => {
        let wrapCss = `padding:${isA5 ? '5px 9px' : '7px 13px'}; min-width:${isA5 ? '138px' : '195px'}; display:flex; align-items:center; justify-content:space-between; gap:10px;`;
        if (cardStyle === 'editorial_clean') {
          wrapCss += ` background:#ffffff; border-right:3px solid ${p}; border-bottom:1.5px solid ${pHex}55;`;
        } else if (cardStyle === 'signature_card') {
          wrapCss += ` background:${pHex}0c; border:1.5px solid ${pHex}55; border-top:3px solid ${p}; border-radius:8px;`;
        } else if (cardStyle === 'double_frame') {
          wrapCss += ` background:#ffffff; border:2px double ${p}; outline:1px solid ${expandHexColor6(s, '#3b82f6')}75; outline-offset:2px; border-radius:4px;`;
        } else {
          wrapCss += ` border-bottom:1.5px solid ${pHex}75;`;
        }

        const stampSize = isA5 ? 36 : 46;
        return `
          <div style="${wrapCss}">
            <div style="text-align:${align === 'center' ? 'center' : 'right'}; flex:1;">
              ${o.name ? `<div style="font-size:${isA5 ? 11 : 13}px; font-weight:900; color:${p}; line-height:1.25;">${o.name}</div>` : ''}
              ${o.title ? `<div style="font-size:${isA5 ? 9.5 : 11}px; font-weight:700; color:#0f172a; margin-top:2px; line-height:1.3;">${o.title}</div>` : ''}
              ${showSignLine ? `<div style="margin-top:${isA5 ? 7 : 10}px; border-bottom:1.5px dashed #334155; width:${isA5 ? 85 : 112}px; ${align === 'center' ? 'margin-left:auto; margin-right:auto;' : ''}"></div><div style="font-size:${isA5 ? 8.8 : 9.8}px; font-weight:700; color:#1e293b; margin-top:2px;">التوقيع والاعتماد / Signature</div>` : ''}
            </div>
            ${showStamp ? renderStampVisual(settings, p, s, stampSize) : ''}
          </div>`;
      })
      .join('');

    const stampSizeFlex = isA5 ? 36 : 46;
    const cardsContainer = flexibleFooterOwners
      ? `<div data-supervisors-fullrow="1" style="flex:1; min-width:0; width:100%; box-sizing:border-box; display:flex; align-items:center; gap:10px;"><div style="flex:1; min-width:0;">${flexibleFooterOwners}</div>${showStamp ? renderStampVisual(settings, p, s, stampSizeFlex) : ''}</div>`
      : `<div style="display:flex; flex-wrap:wrap; gap:8px; flex:1; justify-content:${justify};">${cards}</div>`;

    ownerHtml = `
      <div dir="rtl" style="display:flex; justify-content:space-between; align-items:flex-end; gap:12px; margin-bottom:${isA5 ? 5 : 8}px; position:relative; z-index:2;">
        ${cardsContainer}
        ${showFooterQr || showFooterBarcode ? `
          <div style="display:flex; align-items:center; gap:7px; flex-shrink:0;" dir="ltr">
            ${footerBarcodeHtml}
            ${showFooterQr ? `<div style="text-align:center; background:#fff; border:1px solid #64748b; border-radius:6px; padding:3px;">${qrSvgHtml}<div style="font-size:${isA5 ? 8 : 9}px; color:#0f172a; font-weight:800; margin-top:2px;">Verify</div></div>` : ''}
          </div>` : ''}
      </div>`;
  } else if (showFooterQr || showFooterBarcode) {
    ownerHtml = `
      <div style="display:flex; justify-content:flex-end; align-items:center; gap:8px; margin-bottom:6px; position:relative; z-index:2;" dir="ltr">
        ${footerBarcodeHtml}
        ${showFooterQr ? `<div style="text-align:center; background:#fff; border:1px solid #64748b; border-radius:6px; padding:3px;">${qrSvgHtml}</div>` : ''}
      </div>`;
  }

  // Bottom Contact & Address Bar
  const safeWhatsapp = escapeHtml(String(settings?.whatsappNumber || ''));
  const safeHours = escapeHtml(String(settings?.workingHours || ''));
  const cItems: Array<{ icon: keyof typeof ICONS; text: string; ltr?: boolean }> = [];
  if (settings?.showAddress !== false && safeAddress) cItems.push({ icon: 'pin', text: safeAddress });
  if (settings?.showPhone !== false && safePhone) cItems.push({ icon: 'phone', text: safePhone, ltr: true });
  if (settings?.showWhatsapp !== false && safeWhatsapp) cItems.push({ icon: 'wa', text: safeWhatsapp, ltr: true });
  if (settings?.showWorkingHours !== false && safeHours) cItems.push({ icon: 'clock', text: safeHours });

  let contactHtml = '';
  if (showContactFtr && cItems.length > 0) {
    const rawSz = Number(settings?.contactFontSize);
    const hasExplicitContactSz = Number.isFinite(rawSz) && rawSz > 0;
    const cSz = isA5
      ? Math.max(9.2, (hasExplicitContactSz ? Math.min(16, rawSz) : 11.5) - 1.2)
      : hasExplicitContactSz
        ? Math.max(9, Math.min(16, rawSz))
        : 11.5;
    const iconSz = Math.round(Math.max(12, Math.min(16, cSz + 0.5)));
    const fStyle = String(settings?.footerContactStyle || 'editorial_sweep');
    const isRibbon = fStyle === 'ribbon';
    const icCol = isRibbon ? '#ffffff' : p;
    const sepHtml = isRibbon
      ? '<span style="opacity:0.75; font-weight:800;">|</span>'
      : '<span style="color:#475569; font-weight:800;">|</span>';

    const itemsHtml = cItems
      .map(
        (it) =>
          `<span style="display:inline-flex; align-items:center; gap:4px;">${ICONS[it.icon](icCol, iconSz)}<span ${it.ltr ? 'dir="ltr" style="font-weight:800;"' : ''}>${it.text}</span></span>`
      )
      .join(sepHtml);

    let barCss = `display:flex; flex-wrap:wrap; align-items:center; justify-content:center; gap:4px 11px; font-size:${cSz}px; line-height:1.35; font-weight:800; position:relative; z-index:2;`;
    if (fStyle === 'ribbon') {
      barCss += ` background:linear-gradient(90deg, ${p}, ${s}); color:#ffffff; padding:${isA5 ? '5.5px 9px' : '7px 13px'}; border-radius:7px;`;
    } else if (fStyle === 'framed') {
      barCss += ` background:${p}10; color:#0f172a; border:1.5px solid ${p}66; padding:${isA5 ? '5px 9px' : '6.5px 12px'}; border-radius:7px;`;
    } else if (fStyle === 'editorial_sweep') {
      barCss += ` background:rgba(255,255,255,0.96); color:#0f172a; border-top:2px solid ${p}; border-bottom:1.5px solid ${p}66; padding:${isA5 ? '5px 9px' : '6.5px 11px'};`;
    } else {
      barCss += ` background:rgba(255,255,255,0.96); color:#0f172a; border-top:1.5px solid ${bCol}; padding:${isA5 ? '5px 6px 2px' : '6px 6px 2px'};`;
    }

    contactHtml = `<div dir="rtl" style="${barCss}">${itemsHtml}</div>`;
  }

  const noteHtml =
    showFooter && safeFooter
      ? `<div dir="auto" style="text-align:center; font-size:${isA5 ? 10 : 11.5}px; line-height:1.45; font-weight:700; color:#0f172a; background:rgba(255,255,255,0.94); padding:${isA5 ? '2px 6px' : '3px 8px'}; border-radius:4px; margin-top:${isA5 ? 4 : 5}px; position:relative; z-index:2;">${safeFooter}</div>`
      : '';

  if (!ownerHtml && !contactHtml && !noteHtml) return '';
  return `<div style="margin-top:${isA5 ? 4 : 8}px; position:relative; z-index:2;">${ownerHtml}${contactHtml}${noteHtml}</div>`;
}
