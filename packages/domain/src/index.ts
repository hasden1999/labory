/**
 * @lab-manager/domain
 * Pure clinical and business domain rules (calculations, references, delta checks)
 */

export const MODULE_NAME = 'domain';

export * from './clinicalNumberParser';
export * from './clinicalIntelligence';
export * from './clinicalCalculations';
export * from './ageUtils';
export * from './clinicalContext';
export * from './rangeClassification';
export * from './qualitativeEvaluation';
export * from './grouping';
export {
  DETAILED_ENGLISH_SECTIONS,
  normalizeSectionToEnglish,
  type DetailedEnglishSection,
} from './grouping';
export * from './reportTemplates';
export * from './reportFonts';
export * from './vectorEmblems';
export * from './cbcDemographicRanges';
export * from './cbcDiagnostics';
export * from './semenDiagnostics';
export * from './qualityControl';
export * from './catalogVersion';
export * from './tubeCatalog';
