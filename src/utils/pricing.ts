/**
 * Shared roll cost calculation & export naming helpers for Spidey Jersey DTF Pro.
 */

export const DEFAULT_RATE_PER_39_INCHES_TK = 290;
export const PRICING_BASE_ROLL_INCHES = 39;

export function getRatePer39InchesTk(rate?: number): number {
  if (typeof rate === 'number' && Number.isFinite(rate) && rate >= 0) {
    return rate;
  }
  return DEFAULT_RATE_PER_39_INCHES_TK;
}

export function calculateRollCostTk(rollLengthInches: number, ratePer39InchesTk?: number): number {
  const safeInches = Math.max(0, Number.isFinite(rollLengthInches) ? rollLengthInches : 0);
  const safeRate = getRatePer39InchesTk(ratePer39InchesTk);
  return Math.round((safeInches * safeRate) / PRICING_BASE_ROLL_INCHES);
}

export function formatRollInchesForFilename(rollLengthInches: number): string {
  const safeInches = Math.max(0, Number.isFinite(rollLengthInches) ? rollLengthInches : 0);
  return parseFloat(safeInches.toFixed(2)).toString();
}

export function buildRollExportBaseFilename(rollLengthInches: number, costTk: number): string {
  const inchesLabel = formatRollInchesForFilename(rollLengthInches);
  const roundedCost = Math.round(costTk);
  return `Spidey Jersey - ${inchesLabel} Inch - ${roundedCost} Tk`;
}

export function formatFileSizeMB(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0.00 MB';
  const mb = bytes / (1024 * 1024);
  return `${mb >= 100 ? mb.toFixed(1) : mb.toFixed(2)} MB`;
}
