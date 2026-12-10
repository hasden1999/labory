export interface LabSupervisor {
  name: string;
  title: string;
  phone?: string;
}

export interface LabSupervisorSource {
  doctorName?: string | null;
  doctorTitle?: string | null;
  supervisors?: Array<Partial<LabSupervisor> | null | undefined> | null;
}

export const DEFAULT_SUPERVISOR_TITLE = 'استشاري التحليلات المرضية والمناعة السريرية';

/**
 * Normalizes a raw array of supervisor objects by trimming whitespace
 * and removing completely empty entries.
 */
export function normalizeSupervisorsList(raw: unknown): LabSupervisor[] {
  if (!Array.isArray(raw)) return [];
  const normalized: LabSupervisor[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const name = String((item as any).name ?? '').trim();
    const title = String((item as any).title ?? '').trim();
    const phone = String((item as any).phone ?? '').trim();
    if (name.length > 0 || title.length > 0 || phone.length > 0) {
      normalized.push(phone ? { name, title, phone } : { name, title });
    }
  }
  return normalized;
}

/**
 * Resolves the authoritative ordered list of lab supervisors from settings,
 * falling back cleanly to the legacy single doctorName / doctorTitle fields.
 */
export function resolveLabSupervisors(source?: LabSupervisorSource | null): LabSupervisor[] {
  if (!source) return [];
  const fromArray = normalizeSupervisorsList(source.supervisors);
  if (fromArray.length > 0) {
    return fromArray;
  }
  const doctorName = String(source.doctorName ?? '').trim();
  const doctorTitle = String(source.doctorTitle ?? '').trim();
  if (doctorName || doctorTitle) {
    return [{ name: doctorName, title: doctorTitle }];
  }
  return [];
}

/**
 * Formats supervisors into a compact single-line summary string for status banners.
 */
export function formatSupervisorsInline(supervisors: LabSupervisor[], includeTitle = false): string {
  return supervisors
    .filter((s) => s.name || s.title)
    .map((s) => {
      if (includeTitle && s.name && s.title) return `${s.name} (${s.title})`;
      return s.name || s.title;
    })
    .filter(Boolean)
    .join(' ، ');
}

/**
 * Checks whether at least one supervisor has a non-empty name configured.
 */
export function hasConfiguredSupervisor(source?: LabSupervisorSource | null): boolean {
  return resolveLabSupervisors(source).some((s) => s.name.trim().length > 0);
}
