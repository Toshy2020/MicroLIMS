import type { TFunction } from "i18next";
import { i18n } from "../../../../i18n";
import { normalizeEquipmentTypeValue } from "../equipmentWizard/equipmentFormModel";
import {
  CDS_SOFTWARE_OPTIONS,
  EQUIPMENT_TYPES,
  FP_ONLY_EQUIPMENT_TYPES,
  MICRO_EQUIPMENT_TYPES
} from "../equipmentWizard/equipmentOptions";

export {
  CDS_SOFTWARE_OPTIONS,
  EQUIPMENT_TYPES,
  FP_ONLY_EQUIPMENT_TYPES,
  MICRO_EQUIPMENT_TYPES,
  normalizeEquipmentTypeValue
};

export const FP_INSTRUMENT_TYPES: readonly { value: string; label: string }[] = [
  { value: "Hplc", label: "HPLC" },
  { value: "IcpOes", label: "ICP-OES" },
  { value: "PhMeter", label: "pH Meter" },
  { value: "Balance", label: "Balance" },
  { value: "UvVis", label: "UV-Vis" },
  { value: "DissolutionTester", label: "Dissolution tester" },
  { value: "DisintegrationTester", label: "Disintegration tester" },
  { value: "KarlFischer", label: "Karl Fischer" },
  { value: "Titrator", label: "Titrator" },
  { value: "Viscometer", label: "Viscometer" },
  { value: "Refractometer", label: "Refractometer" },
  { value: "Polarimeter", label: "Polarimeter" },
  { value: "ConductivityMeter", label: "Conductivity meter" },
  { value: "MeltingPoint", label: "Melting point" },
  { value: "Oven", label: "Oven" },
  { value: "Furnace", label: "Furnace" },
  { value: "Gc", label: "GC" },
  { value: "Aas", label: "AAS" },
  { value: "DigestionMicrowave", label: "Digestion microwave" },
  { value: "Caliper", label: "Caliper" }
];

const FP_TYPE_SET = new Set(FP_INSTRUMENT_TYPES.map((t) => t.value));
const MICRO_TYPE_SET = new Set(MICRO_EQUIPMENT_TYPES.map((t) => t.value));

export const ALL_EQUIPMENT_TYPES: readonly { value: string; label: string }[] = (() => {
  const seen = new Set<string>();
  const out: { value: string; label: string }[] = [];
  for (const item of [...MICRO_EQUIPMENT_TYPES, ...FP_INSTRUMENT_TYPES, ...EQUIPMENT_TYPES]) {
    if (seen.has(item.value)) continue;
    seen.add(item.value);
    out.push(item);
  }
  return out;
})();

export const isChemistryEquipmentType = (type: string | number): boolean => {
  const normalized = normalizeEquipmentTypeValue(type);
  return FP_TYPE_SET.has(normalized) && !MICRO_TYPE_SET.has(normalized);
};

export const isMicrobiologyEquipmentType = (type: string | number): boolean =>
  MICRO_TYPE_SET.has(normalizeEquipmentTypeValue(type));

export const isChemistrySectionCode = (code: string | null | undefined): boolean =>
  (code ?? "").toUpperCase() === "FP";

const defaultT = (): TFunction => i18n.getFixedT("en", "masterData");

export const formatEquipmentType = (type: string | number, t: TFunction = defaultT()): string => {
  const normalized = normalizeEquipmentTypeValue(type);
  if (EQUIPMENT_TYPES.some((item) => item.value === normalized)) {
    return t(`equipmentTypes.${normalized}`, { defaultValue: normalized });
  }
  const fp = FP_INSTRUMENT_TYPES.find((item) => item.value === normalized);
  if (fp) {
    return t(`equipmentSettings.types.${fp.value}`, { defaultValue: fp.label });
  }
  return normalized;
};

export const formatCdsSoftware = (cds?: string | number | null, t: TFunction = defaultT()): string => {
  if (!cds && cds !== 0) return t("common.dash");
  const map: Record<string, string> = {
    ShimadzuLabSolutions: "Shimadzu LabSolutions",
    "0": "Shimadzu LabSolutions",
    AgilentOpenLab: "Agilent OpenLab",
    "1": "Agilent OpenLab",
    WatersEmpower3: "Waters Empower 3",
    "2": "Waters Empower 3",
    PerkinElmerSyngistix: "PerkinElmer Syngistix",
    "3": "PerkinElmer Syngistix"
  };
  return map[String(cds)] ?? String(cds);
};

export const inferChemistryTypeFromText = (text: string | null | undefined): string | null => {
  if (!text) return null;
  const lower = text.toLowerCase();
  if (lower.includes("aas") || lower.includes("atomic absorption")) return "Aas";
  if (lower.includes("icp")) return "IcpOes";
  if (lower.includes("hplc")) return "Hplc";
  if (lower.includes("gc")) return "Gc";
  if (lower.includes("ph")) return "PhMeter";
  if (lower.includes("balance")) return "Balance";
  if (lower.includes("uv")) return "UvVis";
  return null;
};

export const inferMicroTypeFromText = (text: string | null | undefined): string => {
  const lower = (text ?? "").toLowerCase();
  if (lower.includes("incubator")) return "Incubator";
  if (lower.includes("autoclave")) return "Autoclave";
  if (lower.includes("cabinet")) return "LafCabinet";
  if (lower.includes("water bath") || lower.includes("waterbath")) return "WaterBath";
  return "Other";
};
