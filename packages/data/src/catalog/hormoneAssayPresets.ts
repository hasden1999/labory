/**
 * Labryo Hormone & Endocrine Immunoassay Analyzer Reference Presets (IFU-Aligned)
 *
 * Allows laboratories to apply manufacturer-specific decimal reference intervals
 * (CLSI EP28-A3c compliant — Roche Cobas Elecsys, Siemens Atellica/Centaur,
 * Abbott Architect/Alinity, Beckman Access/DxI, Mindray CL-Series, Snibe MAGLUMI)
 * in one click inside ReferenceRangesEditor without ever auto-overwriting
 * existing user-edited catalog rows.
 */

export interface HormonePresetRangeRow {
  label: string;
  sex: 'any' | 'M' | 'F';
  ageMin: number | null;
  ageMax: number | null;
  ageUnit: 'years' | 'months' | 'days';
  low: number | null;
  high: number | null;
  text: string;
  unit: string;
  note: string | null;
}

export interface HormoneAssayPreset {
  id: string;
  analyzerName: string;
  methodBadge: string;
  sourceLabel: string;
  unit: string;
  ranges: HormonePresetRangeRow[];
}

export type HormonePresetAnalyteKey =
  | 'FSH'
  | 'LH'
  | 'E2'
  | 'PRG'
  | 'PRL'
  | 'TSH'
  | 'CORTISOL'
  | 'TESTO'
  | '17OHP';

const cond = (group: string, code: string) =>
  `[COND:${JSON.stringify({ kind: 'CONDITION', group, code })}]`;

export const HORMONE_ASSAY_PRESETS: Record<HormonePresetAnalyteKey, HormoneAssayPreset[]> = {
  FSH: [
    {
      id: 'fsh-roche',
      analyzerName: 'Roche Cobas Elecsys (ECLIA)',
      methodBadge: 'ECLIA',
      sourceLabel: 'Roche Elecsys FSH IFU',
      unit: 'mIU/mL',
      ranges: [
        { label: 'Pediatric (< 11y)', sex: 'any', ageMin: 0, ageMax: 10, ageUnit: 'years', low: 0.3, high: 4.0, text: '0.3 - 4.0', unit: 'mIU/mL', note: null },
        { label: 'Follicular phase', sex: 'F', ageMin: 11, ageMax: null, ageUnit: 'years', low: 3.5, high: 12.5, text: '3.5 - 12.5', unit: 'mIU/mL', note: cond('MENSTRUAL_PHASE', 'FOLLICULAR') },
        { label: 'Midcycle', sex: 'F', ageMin: 11, ageMax: null, ageUnit: 'years', low: 4.7, high: 21.5, text: '4.7 - 21.5', unit: 'mIU/mL', note: cond('MENSTRUAL_PHASE', 'MIDCYCLE') },
        { label: 'Luteal phase', sex: 'F', ageMin: 11, ageMax: null, ageUnit: 'years', low: 1.7, high: 7.7, text: '1.7 - 7.7', unit: 'mIU/mL', note: cond('MENSTRUAL_PHASE', 'LUTEAL') },
        { label: 'P. menopausal', sex: 'F', ageMin: 11, ageMax: null, ageUnit: 'years', low: 25.8, high: 134.8, text: '25.8 - 134.8', unit: 'mIU/mL', note: cond('MENSTRUAL_PHASE', 'POSTMENOPAUSAL') },
        { label: 'Men', sex: 'M', ageMin: 11, ageMax: null, ageUnit: 'years', low: 1.5, high: 12.4, text: '1.5 - 12.4', unit: 'mIU/mL', note: null },
      ],
    },
    {
      id: 'fsh-siemens',
      analyzerName: 'Siemens Atellica / ADVIA Centaur',
      methodBadge: 'CLIA',
      sourceLabel: 'Siemens FSH IFU / Mayo Clinic',
      unit: 'mIU/mL',
      ranges: [
        { label: 'Pediatric (< 11y)', sex: 'any', ageMin: 0, ageMax: 10, ageUnit: 'years', low: 0.3, high: 4.0, text: '0.3 - 4.0', unit: 'mIU/mL', note: null },
        { label: 'Follicular phase', sex: 'F', ageMin: 11, ageMax: null, ageUnit: 'years', low: 2.5, high: 10.2, text: '2.5 - 10.2', unit: 'mIU/mL', note: cond('MENSTRUAL_PHASE', 'FOLLICULAR') },
        { label: 'Midcycle', sex: 'F', ageMin: 11, ageMax: null, ageUnit: 'years', low: 3.4, high: 33.4, text: '3.4 - 33.4', unit: 'mIU/mL', note: cond('MENSTRUAL_PHASE', 'MIDCYCLE') },
        { label: 'Luteal phase', sex: 'F', ageMin: 11, ageMax: null, ageUnit: 'years', low: 1.5, high: 9.1, text: '1.5 - 9.1', unit: 'mIU/mL', note: cond('MENSTRUAL_PHASE', 'LUTEAL') },
        { label: 'P. menopausal', sex: 'F', ageMin: 11, ageMax: null, ageUnit: 'years', low: 23.0, high: 116.3, text: '23.0 - 116.3', unit: 'mIU/mL', note: cond('MENSTRUAL_PHASE', 'POSTMENOPAUSAL') },
        { label: 'Men', sex: 'M', ageMin: 11, ageMax: null, ageUnit: 'years', low: 1.4, high: 18.1, text: '1.4 - 18.1', unit: 'mIU/mL', note: null },
      ],
    },
    {
      id: 'fsh-abbott',
      analyzerName: 'Abbott Architect / Alinity',
      methodBadge: 'CMIA',
      sourceLabel: 'Abbott Architect FSH IFU',
      unit: 'mIU/mL',
      ranges: [
        { label: 'Pediatric (< 11y)', sex: 'any', ageMin: 0, ageMax: 10, ageUnit: 'years', low: 0.3, high: 4.0, text: '0.3 - 4.0', unit: 'mIU/mL', note: null },
        { label: 'Follicular phase', sex: 'F', ageMin: 11, ageMax: null, ageUnit: 'years', low: 3.03, high: 8.08, text: '3.03 - 8.08', unit: 'mIU/mL', note: cond('MENSTRUAL_PHASE', 'FOLLICULAR') },
        { label: 'Midcycle', sex: 'F', ageMin: 11, ageMax: null, ageUnit: 'years', low: 2.55, high: 16.69, text: '2.55 - 16.69', unit: 'mIU/mL', note: cond('MENSTRUAL_PHASE', 'MIDCYCLE') },
        { label: 'Luteal phase', sex: 'F', ageMin: 11, ageMax: null, ageUnit: 'years', low: 1.38, high: 5.47, text: '1.38 - 5.47', unit: 'mIU/mL', note: cond('MENSTRUAL_PHASE', 'LUTEAL') },
        { label: 'P. menopausal', sex: 'F', ageMin: 11, ageMax: null, ageUnit: 'years', low: 26.72, high: 133.41, text: '26.72 - 133.41', unit: 'mIU/mL', note: cond('MENSTRUAL_PHASE', 'POSTMENOPAUSAL') },
        { label: 'Men', sex: 'M', ageMin: 11, ageMax: null, ageUnit: 'years', low: 0.95, high: 11.95, text: '0.95 - 11.95', unit: 'mIU/mL', note: null },
      ],
    },
    {
      id: 'fsh-beckman',
      analyzerName: 'Beckman Access / DxI • Mindray CL / Snibe MAGLUMI',
      methodBadge: 'CLIA',
      sourceLabel: 'Beckman Access / CLIA Standard IFU',
      unit: 'mIU/mL',
      ranges: [
        { label: 'Pediatric (< 11y)', sex: 'any', ageMin: 0, ageMax: 10, ageUnit: 'years', low: 0.3, high: 4.0, text: '0.3 - 4.0', unit: 'mIU/mL', note: null },
        { label: 'Follicular phase', sex: 'F', ageMin: 11, ageMax: null, ageUnit: 'years', low: 3.85, high: 8.78, text: '3.85 - 8.78', unit: 'mIU/mL', note: cond('MENSTRUAL_PHASE', 'FOLLICULAR') },
        { label: 'Midcycle', sex: 'F', ageMin: 11, ageMax: null, ageUnit: 'years', low: 4.54, high: 22.51, text: '4.54 - 22.51', unit: 'mIU/mL', note: cond('MENSTRUAL_PHASE', 'MIDCYCLE') },
        { label: 'Luteal phase', sex: 'F', ageMin: 11, ageMax: null, ageUnit: 'years', low: 1.79, high: 5.12, text: '1.79 - 5.12', unit: 'mIU/mL', note: cond('MENSTRUAL_PHASE', 'LUTEAL') },
        { label: 'P. menopausal', sex: 'F', ageMin: 11, ageMax: null, ageUnit: 'years', low: 16.74, high: 113.59, text: '16.74 - 113.59', unit: 'mIU/mL', note: cond('MENSTRUAL_PHASE', 'POSTMENOPAUSAL') },
        { label: 'Men', sex: 'M', ageMin: 11, ageMax: null, ageUnit: 'years', low: 1.27, high: 19.26, text: '1.27 - 19.26', unit: 'mIU/mL', note: null },
      ],
    },
  ],
  LH: [
    {
      id: 'lh-roche',
      analyzerName: 'Roche Cobas Elecsys (ECLIA)',
      methodBadge: 'ECLIA',
      sourceLabel: 'Roche Elecsys LH IFU',
      unit: 'mIU/mL',
      ranges: [
        { label: 'Pediatric (< 11y)', sex: 'any', ageMin: 0, ageMax: 10, ageUnit: 'years', low: 0.1, high: 3.0, text: '0.1 - 3.0', unit: 'mIU/mL', note: null },
        { label: 'Follicular phase', sex: 'F', ageMin: 11, ageMax: null, ageUnit: 'years', low: 2.4, high: 12.6, text: '2.4 - 12.6', unit: 'mIU/mL', note: cond('MENSTRUAL_PHASE', 'FOLLICULAR') },
        { label: 'Ovulatory phase', sex: 'F', ageMin: 11, ageMax: null, ageUnit: 'years', low: 14.0, high: 95.6, text: '14.0 - 95.6', unit: 'mIU/mL', note: cond('MENSTRUAL_PHASE', 'MIDCYCLE') },
        { label: 'Luteal phase', sex: 'F', ageMin: 11, ageMax: null, ageUnit: 'years', low: 1.0, high: 11.4, text: '1.0 - 11.4', unit: 'mIU/mL', note: cond('MENSTRUAL_PHASE', 'LUTEAL') },
        { label: 'P. menopausal', sex: 'F', ageMin: 11, ageMax: null, ageUnit: 'years', low: 7.7, high: 58.5, text: '7.7 - 58.5', unit: 'mIU/mL', note: cond('MENSTRUAL_PHASE', 'POSTMENOPAUSAL') },
        { label: 'Men', sex: 'M', ageMin: 11, ageMax: null, ageUnit: 'years', low: 1.7, high: 8.6, text: '1.7 - 8.6', unit: 'mIU/mL', note: null },
      ],
    },
    {
      id: 'lh-siemens',
      analyzerName: 'Siemens Atellica / ADVIA Centaur',
      methodBadge: 'CLIA',
      sourceLabel: 'Siemens LH IFU',
      unit: 'mIU/mL',
      ranges: [
        { label: 'Pediatric (< 11y)', sex: 'any', ageMin: 0, ageMax: 10, ageUnit: 'years', low: 0.1, high: 3.0, text: '0.1 - 3.0', unit: 'mIU/mL', note: null },
        { label: 'Follicular phase', sex: 'F', ageMin: 11, ageMax: null, ageUnit: 'years', low: 1.9, high: 12.5, text: '1.9 - 12.5', unit: 'mIU/mL', note: cond('MENSTRUAL_PHASE', 'FOLLICULAR') },
        { label: 'Ovulatory phase', sex: 'F', ageMin: 11, ageMax: null, ageUnit: 'years', low: 8.7, high: 76.3, text: '8.7 - 76.3', unit: 'mIU/mL', note: cond('MENSTRUAL_PHASE', 'MIDCYCLE') },
        { label: 'Luteal phase', sex: 'F', ageMin: 11, ageMax: null, ageUnit: 'years', low: 0.5, high: 16.9, text: '0.5 - 16.9', unit: 'mIU/mL', note: cond('MENSTRUAL_PHASE', 'LUTEAL') },
        { label: 'P. menopausal', sex: 'F', ageMin: 11, ageMax: null, ageUnit: 'years', low: 15.9, high: 54.0, text: '15.9 - 54.0', unit: 'mIU/mL', note: cond('MENSTRUAL_PHASE', 'POSTMENOPAUSAL') },
        { label: 'Men', sex: 'M', ageMin: 11, ageMax: null, ageUnit: 'years', low: 1.5, high: 9.3, text: '1.5 - 9.3', unit: 'mIU/mL', note: null },
      ],
    },
    {
      id: 'lh-abbott',
      analyzerName: 'Abbott Architect / Alinity • Mindray CL / Snibe',
      methodBadge: 'CMIA / CLIA',
      sourceLabel: 'Abbott Architect LH IFU',
      unit: 'mIU/mL',
      ranges: [
        { label: 'Pediatric (< 11y)', sex: 'any', ageMin: 0, ageMax: 10, ageUnit: 'years', low: 0.1, high: 3.0, text: '0.1 - 3.0', unit: 'mIU/mL', note: null },
        { label: 'Follicular phase', sex: 'F', ageMin: 11, ageMax: null, ageUnit: 'years', low: 1.8, high: 11.78, text: '1.8 - 11.78', unit: 'mIU/mL', note: cond('MENSTRUAL_PHASE', 'FOLLICULAR') },
        { label: 'Ovulatory phase', sex: 'F', ageMin: 11, ageMax: null, ageUnit: 'years', low: 7.59, high: 89.08, text: '7.59 - 89.08', unit: 'mIU/mL', note: cond('MENSTRUAL_PHASE', 'MIDCYCLE') },
        { label: 'Luteal phase', sex: 'F', ageMin: 11, ageMax: null, ageUnit: 'years', low: 0.56, high: 14.0, text: '0.56 - 14.0', unit: 'mIU/mL', note: cond('MENSTRUAL_PHASE', 'LUTEAL') },
        { label: 'P. menopausal', sex: 'F', ageMin: 11, ageMax: null, ageUnit: 'years', low: 5.16, high: 61.99, text: '5.16 - 61.99', unit: 'mIU/mL', note: cond('MENSTRUAL_PHASE', 'POSTMENOPAUSAL') },
        { label: 'Men', sex: 'M', ageMin: 11, ageMax: null, ageUnit: 'years', low: 0.57, high: 12.07, text: '0.57 - 12.07', unit: 'mIU/mL', note: null },
      ],
    },
  ],
  E2: [
    {
      id: 'e2-roche',
      analyzerName: 'Roche Cobas Elecsys Estradiol III (ECLIA)',
      methodBadge: 'ECLIA',
      sourceLabel: 'Roche Elecsys Estradiol III IFU',
      unit: 'pg/mL',
      ranges: [
        { label: 'Pediatric (< 11y)', sex: 'any', ageMin: 0, ageMax: 10, ageUnit: 'years', low: null, high: 20.0, text: '< 20.0', unit: 'pg/mL', note: null },
        { label: 'Men', sex: 'M', ageMin: 11, ageMax: null, ageUnit: 'years', low: 11.3, high: 43.2, text: '11.3 - 43.2', unit: 'pg/mL', note: null },
        { label: 'Follicular phase', sex: 'F', ageMin: 11, ageMax: null, ageUnit: 'years', low: 12.4, high: 233.0, text: '12.4 - 233.0', unit: 'pg/mL', note: cond('MENSTRUAL_PHASE', 'FOLLICULAR') },
        { label: 'Ovulatory phase', sex: 'F', ageMin: 11, ageMax: null, ageUnit: 'years', low: 41.0, high: 398.0, text: '41.0 - 398.0', unit: 'pg/mL', note: cond('MENSTRUAL_PHASE', 'MIDCYCLE') },
        { label: 'Luteal phase', sex: 'F', ageMin: 11, ageMax: null, ageUnit: 'years', low: 22.3, high: 341.0, text: '22.3 - 341.0', unit: 'pg/mL', note: cond('MENSTRUAL_PHASE', 'LUTEAL') },
        { label: 'Postmenopausal', sex: 'F', ageMin: 11, ageMax: null, ageUnit: 'years', low: null, high: 138.0, text: '< 138.0', unit: 'pg/mL', note: cond('MENSTRUAL_PHASE', 'POSTMENOPAUSAL') },
      ],
    },
    {
      id: 'e2-siemens-abbott',
      analyzerName: 'Siemens Atellica / Abbott Architect / CLIA',
      methodBadge: 'CLIA / CMIA',
      sourceLabel: 'Siemens / Abbott Estradiol IFU',
      unit: 'pg/mL',
      ranges: [
        { label: 'Pediatric (< 11y)', sex: 'any', ageMin: 0, ageMax: 10, ageUnit: 'years', low: null, high: 20.0, text: '< 20.0', unit: 'pg/mL', note: null },
        { label: 'Men', sex: 'M', ageMin: 11, ageMax: null, ageUnit: 'years', low: 11.0, high: 44.0, text: '11.0 - 44.0', unit: 'pg/mL', note: null },
        { label: 'Follicular phase', sex: 'F', ageMin: 11, ageMax: null, ageUnit: 'years', low: 21.0, high: 251.0, text: '21.0 - 251.0', unit: 'pg/mL', note: cond('MENSTRUAL_PHASE', 'FOLLICULAR') },
        { label: 'Ovulatory phase', sex: 'F', ageMin: 11, ageMax: null, ageUnit: 'years', low: 38.0, high: 649.0, text: '38.0 - 649.0', unit: 'pg/mL', note: cond('MENSTRUAL_PHASE', 'MIDCYCLE') },
        { label: 'Luteal phase', sex: 'F', ageMin: 11, ageMax: null, ageUnit: 'years', low: 21.0, high: 312.0, text: '21.0 - 312.0', unit: 'pg/mL', note: cond('MENSTRUAL_PHASE', 'LUTEAL') },
        { label: 'Postmenopausal', sex: 'F', ageMin: 11, ageMax: null, ageUnit: 'years', low: null, high: 28.0, text: '< 28.0', unit: 'pg/mL', note: cond('MENSTRUAL_PHASE', 'POSTMENOPAUSAL') },
      ],
    },
  ],
  PRG: [
    {
      id: 'prg-roche',
      analyzerName: 'Roche Cobas Elecsys Progesterone III (ECLIA)',
      methodBadge: 'ECLIA',
      sourceLabel: 'Roche Elecsys Progesterone III IFU',
      unit: 'ng/mL',
      ranges: [
        { label: 'Pediatric (< 11y)', sex: 'any', ageMin: 0, ageMax: 10, ageUnit: 'years', low: null, high: 0.4, text: '< 0.40', unit: 'ng/mL', note: null },
        { label: 'Men', sex: 'M', ageMin: 11, ageMax: null, ageUnit: 'years', low: null, high: 0.15, text: '< 0.15', unit: 'ng/mL', note: null },
        { label: 'Follicular phase', sex: 'F', ageMin: 11, ageMax: null, ageUnit: 'years', low: 0.057, high: 0.893, text: '0.06 - 0.89', unit: 'ng/mL', note: cond('MENSTRUAL_PHASE', 'FOLLICULAR') },
        { label: 'Ovulatory phase', sex: 'F', ageMin: 11, ageMax: null, ageUnit: 'years', low: 0.121, high: 12.0, text: '0.12 - 12.0', unit: 'ng/mL', note: cond('MENSTRUAL_PHASE', 'MIDCYCLE') },
        { label: 'Luteal phase', sex: 'F', ageMin: 11, ageMax: null, ageUnit: 'years', low: 1.83, high: 23.9, text: '1.83 - 23.9', unit: 'ng/mL', note: cond('MENSTRUAL_PHASE', 'LUTEAL') },
        { label: 'Postmenopausal', sex: 'F', ageMin: 11, ageMax: null, ageUnit: 'years', low: null, high: 0.126, text: '< 0.13', unit: 'ng/mL', note: cond('MENSTRUAL_PHASE', 'POSTMENOPAUSAL') },
        { label: '1st Trimester', sex: 'F', ageMin: 12, ageMax: 55, ageUnit: 'years', low: 11.0, high: 44.3, text: '11.0 - 44.3', unit: 'ng/mL', note: cond('PREGNANCY', 'TRIMESTER_1') },
        { label: '2nd Trimester', sex: 'F', ageMin: 12, ageMax: 55, ageUnit: 'years', low: 25.4, high: 83.3, text: '25.4 - 83.3', unit: 'ng/mL', note: cond('PREGNANCY', 'TRIMESTER_2') },
        { label: '3rd Trimester', sex: 'F', ageMin: 12, ageMax: 55, ageUnit: 'years', low: 58.7, high: 214.0, text: '58.7 - 214.0', unit: 'ng/mL', note: cond('PREGNANCY', 'TRIMESTER_3') },
      ],
    },
  ],
  PRL: [
    {
      id: 'prl-roche',
      analyzerName: 'Roche Cobas Elecsys Prolactin II (ECLIA)',
      methodBadge: 'ECLIA',
      sourceLabel: 'Roche Elecsys Prolactin II IFU',
      unit: 'ng/mL',
      ranges: [
        { label: 'Men', sex: 'M', ageMin: 0, ageMax: null, ageUnit: 'years', low: 4.04, high: 15.2, text: '4.04 - 15.2', unit: 'ng/mL', note: null },
        { label: 'Women (Non-pregnant)', sex: 'F', ageMin: 0, ageMax: 49, ageUnit: 'years', low: 4.79, high: 23.3, text: '4.79 - 23.3', unit: 'ng/mL', note: cond('PREGNANCY', 'NON_PREGNANT') },
        { label: 'Women (Postmenopausal)', sex: 'F', ageMin: 50, ageMax: null, ageUnit: 'years', low: 2.8, high: 20.0, text: '2.8 - 20.0', unit: 'ng/mL', note: null },
        { label: 'Pregnant', sex: 'F', ageMin: 12, ageMax: 55, ageUnit: 'years', low: 10.0, high: 209.0, text: '10.0 - 209.0', unit: 'ng/mL', note: cond('PREGNANCY', 'PREGNANT_ANY') },
      ],
    },
  ],
  TSH: [
    {
      id: 'tsh-roche-ata',
      analyzerName: 'Roche Cobas Elecsys + ATA Pregnancy Cutoffs',
      methodBadge: 'ECLIA / ATA',
      sourceLabel: 'Roche Elecsys TSH IFU & ATA Guidelines',
      unit: 'uIU/mL',
      ranges: [
        { label: 'Newborns (0 - 5 days)', sex: 'any', ageMin: 0, ageMax: 5, ageUnit: 'days', low: 0.7, high: 15.2, text: '0.7 - 15.2', unit: 'uIU/mL', note: null },
        { label: 'Newborns (6 - 30 days)', sex: 'any', ageMin: 6, ageMax: 30, ageUnit: 'days', low: 0.7, high: 11.0, text: '0.7 - 11.0', unit: 'uIU/mL', note: null },
        { label: 'Infants (1 - 11 months)', sex: 'any', ageMin: 1, ageMax: 11, ageUnit: 'months', low: 0.7, high: 8.4, text: '0.7 - 8.4', unit: 'uIU/mL', note: null },
        { label: 'Children (1 - 19 years)', sex: 'any', ageMin: 1, ageMax: 19, ageUnit: 'years', low: 0.5, high: 4.8, text: '0.5 - 4.8', unit: 'uIU/mL', note: null },
        { label: 'Adults (Non-pregnant)', sex: 'any', ageMin: 20, ageMax: null, ageUnit: 'years', low: 0.27, high: 4.2, text: '0.27 - 4.20', unit: 'uIU/mL', note: cond('PREGNANCY', 'NON_PREGNANT') },
        { label: '1st Trimester Pregnancy', sex: 'F', ageMin: 12, ageMax: 55, ageUnit: 'years', low: 0.1, high: 2.5, text: '0.10 - 2.50', unit: 'uIU/mL', note: cond('PREGNANCY', 'TRIMESTER_1') },
        { label: '2nd / 3rd Trimester', sex: 'F', ageMin: 12, ageMax: 55, ageUnit: 'years', low: 0.2, high: 3.0, text: '0.20 - 3.00', unit: 'uIU/mL', note: cond('PREGNANCY', 'TRIMESTER_2_3') },
      ],
    },
  ],
  CORTISOL: [
    {
      id: 'cort-roche',
      analyzerName: 'Roche Cobas Elecsys Cortisol II (AM / PM)',
      methodBadge: 'ECLIA',
      sourceLabel: 'Roche Elecsys Cortisol II IFU',
      unit: 'ug/dL',
      ranges: [
        { label: 'Newborns (0 - 1 month)', sex: 'any', ageMin: 0, ageMax: 30, ageUnit: 'days', low: 1.1, high: 19.0, text: '1.1 - 19.0', unit: 'ug/dL', note: null },
        { label: 'Children (1m - 17y)', sex: 'any', ageMin: 1, ageMax: 215, ageUnit: 'months', low: 2.2, high: 15.0, text: '2.2 - 15.0', unit: 'ug/dL', note: null },
        { label: 'Morning (6 - 10 AM)', sex: 'any', ageMin: 18, ageMax: null, ageUnit: 'years', low: 4.82, high: 19.5, text: '4.82 - 19.5', unit: 'ug/dL', note: cond('SAMPLING_TIME', 'AM') },
        { label: 'Afternoon / Evening (4 - 8 PM)', sex: 'any', ageMin: 18, ageMax: null, ageUnit: 'years', low: 2.47, high: 11.9, text: '2.47 - 11.9', unit: 'ug/dL', note: cond('SAMPLING_TIME', 'PM') },
      ],
    },
  ],
  TESTO: [
    {
      id: 'testo-roche',
      analyzerName: 'Roche Cobas Elecsys Testosterone II',
      methodBadge: 'ECLIA',
      sourceLabel: 'Roche Elecsys Testosterone II IFU',
      unit: 'ng/mL',
      ranges: [
        { label: 'Children (< 19y)', sex: 'any', ageMin: 0, ageMax: 18, ageUnit: 'years', low: null, high: 0.2, text: '< 0.20', unit: 'ng/mL', note: null },
        { label: 'Men (19 - 49 years)', sex: 'M', ageMin: 19, ageMax: 49, ageUnit: 'years', low: 2.49, high: 8.36, text: '2.49 - 8.36', unit: 'ng/mL', note: null },
        { label: 'Men (>= 50 years)', sex: 'M', ageMin: 50, ageMax: null, ageUnit: 'years', low: 1.93, high: 7.4, text: '1.93 - 7.40', unit: 'ng/mL', note: null },
        { label: 'Women (Premenopausal 19 - 49y)', sex: 'F', ageMin: 19, ageMax: 49, ageUnit: 'years', low: 0.084, high: 0.481, text: '0.08 - 0.48', unit: 'ng/mL', note: null },
        { label: 'Women (Postmenopausal >= 50y)', sex: 'F', ageMin: 50, ageMax: null, ageUnit: 'years', low: 0.029, high: 0.408, text: '0.03 - 0.41', unit: 'ng/mL', note: null },
      ],
    },
  ],
  '17OHP': [
    {
      id: '17ohp-std',
      analyzerName: 'Standard Immunoassay / LC-MS/MS Reference',
      methodBadge: 'ELISA / LC-MS',
      sourceLabel: 'Mayo Clinic / Endocrine Society',
      unit: 'ng/mL',
      ranges: [
        { label: 'Children (0 - 17 years)', sex: 'any', ageMin: 0, ageMax: 17, ageUnit: 'years', low: null, high: 1.0, text: '< 1.00', unit: 'ng/mL', note: null },
        { label: 'Men (>= 18 years)', sex: 'M', ageMin: 18, ageMax: null, ageUnit: 'years', low: 0.27, high: 2.2, text: '0.27 - 2.20', unit: 'ng/mL', note: null },
        { label: 'Follicular phase', sex: 'F', ageMin: 18, ageMax: null, ageUnit: 'years', low: 0.15, high: 0.8, text: '0.15 - 0.80', unit: 'ng/mL', note: cond('MENSTRUAL_PHASE', 'FOLLICULAR') },
        { label: 'Luteal phase', sex: 'F', ageMin: 18, ageMax: null, ageUnit: 'years', low: 0.6, high: 2.85, text: '0.60 - 2.85', unit: 'ng/mL', note: cond('MENSTRUAL_PHASE', 'LUTEAL') },
        { label: 'Postmenopausal', sex: 'F', ageMin: 18, ageMax: null, ageUnit: 'years', low: null, high: 0.51, text: '< 0.51', unit: 'ng/mL', note: cond('MENSTRUAL_PHASE', 'POSTMENOPAUSAL') },
      ],
    },
  ],
};

export function detectHormonePresetKey(testName?: string | null): HormonePresetAnalyteKey | null {
  const s = String(testName || '').toUpperCase();
  if (!s) return null;
  if (/\bFSH\b|FOLLICLE\s+STIMULATING/.test(s)) return 'FSH';
  if (/\bLH\b|LUTEINIZING/.test(s)) return 'LH';
  if (/\bE2\b|ESTRADIOL/.test(s)) return 'E2';
  if (/17[\s-]*OH[\s-]*P|17-HYDROXYPROGESTERONE/.test(s)) return '17OHP';
  if (/\bPRG\b|\bPROG\b|PROGESTERONE/.test(s)) return 'PRG';
  if (/\bPRL\b|PROLACTIN/.test(s)) return 'PRL';
  if (/\bTSH\b|THYROID\s+STIMULATING/.test(s)) return 'TSH';
  if (/CORTISOL/.test(s) && !/URIN|24/.test(s)) return 'CORTISOL';
  if (/TESTOSTERONE/.test(s) && !/FREE|BIO/.test(s)) return 'TESTO';
  return null;
}
