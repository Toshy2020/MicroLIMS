import type {
  InstrumentEquipmentOption,
  ProvenanceSummaryDto,
  ValueProvenanceDto
} from "../../services/instrumentService";

export type CapturedKind = "Weight" | "Ph";

export function isMatchingEquipmentType(type: string | number | undefined, kind: CapturedKind): boolean {
  if (kind === "Weight") {
    return type === "Balance" || type === 8;
  }
  return type === "PhMeter" || type === 7;
}

export function hasActiveInstrumentFormat(eq: InstrumentEquipmentOption): boolean {
  if (eq.hasActiveFormat !== undefined) {
    return eq.hasActiveFormat;
  }
  return eq.instrumentFormatId != null;
}

export function filterConnectedEquipment(
  equipmentOptions: InstrumentEquipmentOption[],
  kind: CapturedKind
): InstrumentEquipmentOption[] {
  return equipmentOptions.filter(
    (eq) => isMatchingEquipmentType(eq.type, kind) && hasActiveInstrumentFormat(eq)
  );
}

const MASS_EXPONENT: Record<string, number> = {
  kg: 3,
  g: 0,
  mg: -3,
  ug: -6,
  µg: -6,
  μg: -6,
  mcg: -6
};

function normalizeMassUnit(unit?: string | null): string | null {
  if (!unit) return null;
  const trimmed = unit.trim().toLowerCase();
  return trimmed in MASS_EXPONENT ? trimmed : null;
}

/**
 * Exact base-10 decimal shift for mass units (g <-> mg <-> µg) without IEEE-754 multiplication noise.
 */
export function convertExactUnitValue(
  value: number,
  fromUnit?: string | null,
  toUnit?: string | null
): number {
  const from = normalizeMassUnit(fromUnit);
  const to = normalizeMassUnit(toUnit);
  if (!from || !to || from === to) {
    return value;
  }
  const shift = MASS_EXPONENT[from] - MASS_EXPONENT[to];
  if (shift === 0) return value;

  const str = String(value);
  if (/[eE]/.test(str)) {
    const scaled = Number(`${value}e${shift}`);
    return Number.isFinite(scaled) ? scaled : value;
  }

  const negative = str.startsWith("-");
  const unsigned = negative ? str.slice(1) : str;
  const [intPart = "0", fracPart = ""] = unsigned.split(".");
  const digits = `${intPart}${fracPart}`;
  const decimalPos = intPart.length + shift;

  let result: string;
  if (decimalPos <= 0) {
    result = `0.${"0".repeat(-decimalPos)}${digits}`;
  } else if (decimalPos >= digits.length) {
    result = `${digits}${"0".repeat(decimalPos - digits.length)}`;
  } else {
    result = `${digits.slice(0, decimalPos)}.${digits.slice(decimalPos)}`;
  }

  const parsed = Number(negative ? `-${result}` : result);
  return Number.isFinite(parsed) ? parsed : value;
}

export function isBalanceNotCheckedError(message?: string | null): boolean {
  if (!message) return false;
  return (
    message.includes("Instrument.BalanceNotCheckedToday") ||
    /has no passed check today/i.test(message) ||
    /لم يتم فحص الميزان/i.test(message)
  );
}

export function findReadingProvenances(
  provenanceSummary: ProvenanceSummaryDto | null | undefined,
  analysisType: string | undefined,
  reading: { stage?: number | null; index: number }
): ValueProvenanceDto[] {
  if (!provenanceSummary?.entries?.length) return [];
  const entries = provenanceSummary.entries;

  if (analysisType === "Titration") {
    const match = entries.find((e) => e.fieldKey === `Replicate[${reading.index}].Weight`);
    return match ? [match] : [];
  }

  if (analysisType === "WeightVariation") {
    const stg = reading.stage ?? 1;
    const keys = [
      `Stage${stg}.Unit[${reading.index}].WeightMg`,
      `Stage${stg}.Unit[${reading.index}].GrossMg`,
      `Stage${stg}.Unit[${reading.index}].ShellMg`
    ];
    return keys
      .map((k) => entries.find((e) => e.fieldKey === k))
      .filter((e): e is NonNullable<typeof e> => Boolean(e));
  }

  return [];
}

export function findStandardProvenances(
  provenanceSummary: ProvenanceSummaryDto | null | undefined
): ValueProvenanceDto[] {
  if (!provenanceSummary?.entries?.length) return [];
  return provenanceSummary.entries.filter((e) => e.fieldKey.startsWith("Standard"));
}
