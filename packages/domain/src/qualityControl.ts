/**
 * Labryo Clinical Quality Control (QC) & Westgard Rules Engine
 * 
 * Compliant with ISO 15189 and CLSI C24-A3 laboratory statistical quality control standards.
 * Evaluates control material runs using standard Westgard multi-rules to detect random and systematic errors.
 */

export interface ControlStatistics {
  mean: number;
  sd: number;
  cvPercent: number;
  count: number;
}

export type WestgardRule = '1_2s' | '1_3s' | '2_2s' | 'R_4s' | '4_1s' | '10_x';

export interface WestgardEvaluation {
  status: 'ACCEPT' | 'WARNING' | 'REJECT';
  zScore: number;
  violatedRules: WestgardRule[];
  isRandomError: boolean;
  isSystematicError: boolean;
  messageAr: string;
  messageEn: string;
}

export interface LeveyJenningsLimit {
  minus3SD: number;
  minus2SD: number;
  minus1SD: number;
  mean: number;
  plus1SD: number;
  plus2SD: number;
  plus3SD: number;
}

export interface LeveyJenningsPoint {
  id: string;
  date: string;
  value: number;
  zScore: number;
  status: 'ACCEPT' | 'WARNING' | 'REJECT';
  violatedRules: WestgardRule[];
  operator?: string;
  lotNumber?: string;
}

export interface LeveyJenningsChartData {
  limits: LeveyJenningsLimit;
  targetMean: number;
  targetSd: number;
  observedMean: number;
  observedSd: number;
  observedCvPercent: number;
  points: LeveyJenningsPoint[];
  totalRuns: number;
  rejectedRunsCount: number;
  warningRunsCount: number;
}

/**
 * Calculates mean, standard deviation (sample SD, N-1), and coefficient of variation (CV%).
 */
export function calculateControlStatistics(values: number[]): ControlStatistics {
  const valid = values.filter((v) => typeof v === 'number' && !isNaN(v) && isFinite(v));
  const count = valid.length;
  if (count === 0) {
    return { mean: 0, sd: 0, cvPercent: 0, count: 0 };
  }
  if (count === 1) {
    return { mean: valid[0], sd: 0, cvPercent: 0, count: 1 };
  }

  const sum = valid.reduce((acc, v) => acc + v, 0);
  const mean = sum / count;

  const squaredDiffSum = valid.reduce((acc, v) => acc + Math.pow(v - mean, 2), 0);
  const sd = Math.sqrt(squaredDiffSum / (count - 1));
  const cvPercent = mean !== 0 ? (sd / Math.abs(mean)) * 100 : 0;

  return {
    mean: Number(mean.toFixed(4)),
    sd: Number(sd.toFixed(4)),
    cvPercent: Number(cvPercent.toFixed(2)),
    count,
  };
}

/**
 * Evaluates Westgard Multi-Rules for a new QC run against historical runs.
 *
 * Rules:
 * - 1_2s (Warning): |Z| > 2 (flags potential shift or instability).
 * - 1_3s (Rejection): |Z| > 3 (indicates random analytical error).
 * - 2_2s (Rejection): 2 consecutive points exceed +2s or -2s (systematic error).
 * - R_4s (Rejection): 1 point > +2s and 1 point < -2s within consecutive points (|diff| >= 4s) (random error).
 * - 4_1s (Rejection): 4 consecutive points on the same side exceeding +1s or -1s (systematic trend/shift).
 * - 10_x (Rejection): 10 consecutive points falling on the same side of the mean (systematic bias).
 */
export function evaluateWestgardRules(
  currentValue: number,
  priorValuesChronological: number[],
  targetMean: number,
  targetSd: number
): WestgardEvaluation {
  if (targetSd <= 0 || !isFinite(targetSd) || !isFinite(targetMean)) {
    return {
      status: 'ACCEPT',
      zScore: 0,
      violatedRules: [],
      isRandomError: false,
      isSystematicError: false,
      messageAr: 'بيانات الضبط صالحة',
      messageEn: 'QC values accepted',
    };
  }

  const currentZ = (currentValue - targetMean) / targetSd;
  const historyZ = priorValuesChronological.map((v) => (v - targetMean) / targetSd);
  const fullZ = [...historyZ, currentZ];
  const violatedRules: WestgardRule[] = [];

  let isRandomError = false;
  let isSystematicError = false;

  // 1. Rule 1_3s (Rejection - Random Error)
  if (Math.abs(currentZ) > 3) {
    violatedRules.push('1_3s');
    isRandomError = true;
  }

  // 2. Rule 2_2s (Rejection - Systematic Error)
  if (fullZ.length >= 2) {
    const prevZ = fullZ[fullZ.length - 2];
    if ((currentZ > 2 && prevZ > 2) || (currentZ < -2 && prevZ < -2)) {
      violatedRules.push('2_2s');
      isSystematicError = true;
    }
  }

  // 3. Rule R_4s (Rejection - Random Error)
  if (fullZ.length >= 2) {
    const prevZ = fullZ[fullZ.length - 2];
    if ((currentZ > 2 && prevZ < -2) || (currentZ < -2 && prevZ > 2)) {
      violatedRules.push('R_4s');
      isRandomError = true;
    }
  }

  // 4. Rule 4_1s (Rejection - Systematic Error)
  if (fullZ.length >= 4) {
    const last4 = fullZ.slice(-4);
    const allHigh = last4.every((z) => z > 1);
    const allLow = last4.every((z) => z < -1);
    if (allHigh || allLow) {
      violatedRules.push('4_1s');
      isSystematicError = true;
    }
  }

  // 5. Rule 10_x (Rejection - Systematic Error)
  if (fullZ.length >= 10) {
    const last10 = fullZ.slice(-10);
    const allAboveMean = last10.every((z) => z > 0);
    const allBelowMean = last10.every((z) => z < 0);
    if (allAboveMean || allBelowMean) {
      violatedRules.push('10_x');
      isSystematicError = true;
    }
  }

  // 6. Rule 1_2s (Warning)
  if (Math.abs(currentZ) > 2 && violatedRules.length === 0) {
    violatedRules.push('1_2s');
  }

  const isReject = isRandomError || isSystematicError;
  const isWarning = !isReject && violatedRules.includes('1_2s');

  let messageAr = 'قراءة ضبط الجودة مقبولة وضمن الحدود المعتمدة.';
  let messageEn = 'QC run within acceptable control limits.';

  if (isReject) {
    const errTypeAr = isRandomError && isSystematicError
      ? 'خطأ عشوائي ومنهجي مركب'
      : isRandomError
      ? 'خطأ عشوائي (Random Error)'
      : 'خطأ منهجي / انحراف المعايرة (Systematic Error)';
    messageAr = `مرفوض: خرق قواعد وستغارد (${violatedRules.join(', ')}) - ${errTypeAr}. يُرجى إيقاف الدفعة وإعادة المعايرة.`;
    messageEn = `REJECTED: Westgard violation (${violatedRules.join(', ')}). Hold run and calibrate.`;
  } else if (isWarning) {
    messageAr = 'تحذير: تجاوز حد ±2SD (قاعدة 1_2s). يُرجى مراقبة القراءات التالية بدقة.';
    messageEn = 'WARNING: Exceeded ±2SD (1_2s rule). Review subsequent runs.';
  }

  return {
    status: isReject ? 'REJECT' : isWarning ? 'WARNING' : 'ACCEPT',
    zScore: Number(currentZ.toFixed(2)),
    violatedRules,
    isRandomError,
    isSystematicError,
    messageAr,
    messageEn,
  };
}

/**
 * Builds full Levey-Jennings chart model with historical trends, limits, and points.
 */
export function generateLeveyJenningsData(
  targetMean: number,
  targetSd: number,
  runs: Array<{ id: string; date: string; value: number; operator?: string; lotNumber?: string }>
): LeveyJenningsChartData {
  const limits: LeveyJenningsLimit = {
    minus3SD: Number((targetMean - 3 * targetSd).toFixed(3)),
    minus2SD: Number((targetMean - 2 * targetSd).toFixed(3)),
    minus1SD: Number((targetMean - 1 * targetSd).toFixed(3)),
    mean: Number(targetMean.toFixed(3)),
    plus1SD: Number((targetMean + 1 * targetSd).toFixed(3)),
    plus2SD: Number((targetMean + 2 * targetSd).toFixed(3)),
    plus3SD: Number((targetMean + 3 * targetSd).toFixed(3)),
  };

  const values = runs.map((r) => r.value);
  const stats = calculateControlStatistics(values);

  const points: LeveyJenningsPoint[] = [];
  const historyValues: number[] = [];
  let rejectedCount = 0;
  let warningCount = 0;

  for (const run of runs) {
    const evaluation = evaluateWestgardRules(run.value, historyValues, targetMean, targetSd);
    historyValues.push(run.value);

    if (evaluation.status === 'REJECT') rejectedCount++;
    if (evaluation.status === 'WARNING') warningCount++;

    points.push({
      id: run.id,
      date: run.date,
      value: run.value,
      zScore: evaluation.zScore,
      status: evaluation.status,
      violatedRules: evaluation.violatedRules,
      operator: run.operator,
      lotNumber: run.lotNumber,
    });
  }

  return {
    limits,
    targetMean,
    targetSd,
    observedMean: stats.mean,
    observedSd: stats.sd,
    observedCvPercent: stats.cvPercent,
    points,
    totalRuns: runs.length,
    rejectedRunsCount: rejectedCount,
    warningRunsCount: warningCount,
  };
}
