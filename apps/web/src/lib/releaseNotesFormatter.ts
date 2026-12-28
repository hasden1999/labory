export interface FormattedReleaseNotes {
  intro: string | null;
  items: string[];
}

const DEFAULT_FALLBACK_ITEM = 'تحسينات عامة على سرعة وأداء واستقرار البرنامج.';

const TECHNICAL_NOISE_LINE_PATTERNS: RegExp[] = [
  /sha-?256|sha-?512|بصمة التحقق الرقمية/i,
  /قناة الأجهزة القديمة|Universal\s+LTS/i,
  /التحقق الشامل|الاختبارات والتحقق|الاختبارات والتوثيق/i,
  /npm\s+run\s+verify|typecheck|lint:boundaries|test:unit|test:security|test:domain|test:golden|test:upgrade|test:acceptance/i,
  /Next\.js\s+\d|Middleware\s+\d|صفحة ثابتة/i,
  /^\s*[-_=*]{3,}\s*$/,
];

const DUPLICATE_HEADER_PATTERNS: RegExp[] = [
  /^تحديث نظام المختبرات الطبية(?:\s*\([^)]*\))?\s*:?$/,
  /^ما الجديد في الإصدار.*$/,
  /^ملخص التحديث(?:\s+للمختبر)?\s*:?$/,
];

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;|&#x27;/gi, "'")
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = Number(dec);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    });
}

function stripInlineTechnicalNoise(line: string): string {
  let out = line;
  // Remove parenthesized file paths / test filenames like `(apps/web/src/..., tests/unit/...)`
  out = out.replace(
    /\([^)]*(?:apps\/|packages\/|tests\/|tools\/|docs\/|\.tsx?|\.jsx?|\.mjs|\.ps1|\.db|\.json)[^)]*\)/gi,
    ''
  );
  // Remove bare trailing date suffixes like `— 2026-12-28`
  out = out.replace(/\s*[—–-]\s*20\d{2}-\d{2}-\d{2}\s*$/g, '');
  // Remove markdown emphasis/code ticks
  out = out.replace(/[*_`~]+/g, '');
  // Collapse whitespace
  out = out.replace(/\s{2,}/g, ' ').trim();
  // Strip dangling colons or punctuation left after removing technical parentheses
  out = out.replace(/\s*:\s*$/, '').replace(/\s+([،.؟!])/g, '$1').trim();
  return out;
}

/**
 * Converts raw release notes (HTML returned by electron-updater from GitHub Releases,
 * Markdown from CHANGELOG/latest.json, or plain text) into short, clean, human-readable
 * Arabic bullet points suitable for end users in the "ما الجديد؟" modal.
 */
export function formatUserFriendlyReleaseNotes(raw: string | null | undefined): FormattedReleaseNotes {
  const input = String(raw || '').trim();
  if (!input) {
    return { intro: null, items: [DEFAULT_FALLBACK_ITEM] };
  }

  let text = input;
  // Remove collapsible technical blocks and comments
  text = text.replace(/<details[\s\S]*?<\/details>/gi, '\n');
  text = text.replace(/<!--[\s\S]*?-->/g, '\n');
  // Preserve structural breaks before stripping tags
  text = text
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:li|p|div|h[1-6]|tr|blockquote)>/gi, '\n')
    .replace(/<hr\s*\/?>/gi, '\n')
    .replace(/<li[^>]*>/gi, '\n- ')
    .replace(/<[^>]+>/g, '');

  text = decodeHtmlEntities(text).replace(/\r\n?/g, '\n');

  const rawLines = text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

  const items: string[] = [];
  const seen = new Set<string>();

  for (const rawLine of rawLines) {
    if (TECHNICAL_NOISE_LINE_PATTERNS.some((re) => re.test(rawLine))) {
      continue;
    }

    // Remove leading markdown heading/bullet markers
    let cleaned = rawLine
      .replace(/^#{1,6}\s+/, '')
      .replace(/^[-*•✓✔✅⚡🔹🔸]+\s+/, '')
      .replace(/^\d+[.)]\s+/, '');

    cleaned = stripInlineTechnicalNoise(cleaned);
    if (!cleaned || cleaned.length < 4) continue;

    if (DUPLICATE_HEADER_PATTERNS.some((re) => re.test(cleaned))) {
      continue;
    }

    if (TECHNICAL_NOISE_LINE_PATTERNS.some((re) => re.test(cleaned))) {
      continue;
    }

    // Keep each item concise so overly verbose legacy developer paragraphs stay readable
    if (cleaned.length > 260) {
      const sentenceCut = cleaned.slice(0, 260);
      const lastStop = Math.max(sentenceCut.lastIndexOf('؛'), sentenceCut.lastIndexOf('.'), sentenceCut.lastIndexOf('،'));
      cleaned = (lastStop > 90 ? sentenceCut.slice(0, lastStop) : sentenceCut).trim() + '…';
    }

    const dedupeKey = cleaned.toLowerCase();
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    items.push(cleaned);

    if (items.length >= 10) break;
  }

  if (items.length === 0) {
    return { intro: null, items: [DEFAULT_FALLBACK_ITEM] };
  }

  return {
    intro: null,
    items,
  };
}
