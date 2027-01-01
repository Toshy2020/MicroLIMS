import { Stack, Tooltip, Typography } from "@mui/material";
import { MetaBadge, StatusBadge } from "../../../../components/StatusBadge";
import { useTranslation } from "../../../../i18n";
import type { TestDefinitionOption } from "../../../../hooks/useTestDefinitions";
import { isBoth } from "../testMasterArea";
import { workflowTypeLabel } from "./testMasterRegisterHelpers";

export function TestStatusCell({ test }: { test: TestDefinitionOption }) {
  const { t } = useTranslation("masterData");
  return (
    <StatusBadge
      status={test.isActive ? "Active" : "Frozen"}
      label={test.isActive ? t("testMasterPage.statusActive") : t("testMasterPage.statusFrozen")}
    />
  );
}

export function TestTypeTags({ test }: { test: TestDefinitionOption }) {
  const { t } = useTranslation("masterData");
  const tags: React.ReactNode[] = [
    <MetaBadge key="wf" label={workflowTypeLabel(test.workflowType, t)} />
  ];

  if (test.workflowType === "HplcMethodAssay") {
    tags.push(<MetaBadge key="hplc" label={t("testMasterPage.badges.hplcAssay")} />);
  }
  if (test.workflowType === "IcpMethodAssay") {
    tags.push(<MetaBadge key="icp" label={t("testMasterPage.badges.icpAssay")} />);
  }
  if (test.workflowType === "Dissolution") {
    tags.push(<MetaBadge key="diss" label={t("testMasterPage.badges.dissolution")} />);
  }
  if (test.workflowType === "Disintegration") {
    tags.push(<MetaBadge key="disint" label={t("testMasterPage.badges.disintegration")} />);
  }
  if (test.workflowType === "WeightVariation") {
    tags.push(<MetaBadge key="wv" label={t("testMasterPage.badges.weightVariation")} />);
  }
  if (test.workflowType === "UvSpectrophotometry") {
    tags.push(
      <MetaBadge
        key="uv"
        label={
          test.uvCalculationMode
            ? t("testMasterPage.badges.uvWithMode", { mode: test.uvCalculationMode })
            : t("testMasterPage.badges.uv")
        }
      />
    );
  }
  if (test.requiresSystemSuitability) {
    const tooltipText =
      [
        test.sstMaxRsdPercent != null ? t("testMasterPage.badges.sstMaxRsd", { value: test.sstMaxRsdPercent }) : null,
        test.sstMinResolution != null ? t("testMasterPage.badges.sstMinRes", { value: test.sstMinResolution }) : null,
        test.sstMaxTailingFactor != null ? t("testMasterPage.badges.sstMaxTailing", { value: test.sstMaxTailingFactor }) : null,
        test.sstMinTheoreticalPlates != null ? t("testMasterPage.badges.sstMinPlates", { value: test.sstMinTheoreticalPlates }) : null
      ]
        .filter(Boolean)
        .join(" | ") || t("testMasterPage.badges.sstTooltipFallback");
    tags.push(
      <Tooltip key="sst" title={tooltipText}>
        <span>
          <MetaBadge
            label={t("testMasterPage.badges.sst", {
              abbr: test.methodAbbreviation ?? t("testMasterPage.badges.sstRequired")
            })}
          />
        </span>
      </Tooltip>
    );
  }

  return (
    <Stack useFlexGap direction="row" spacing={0.5} sx={{ alignItems: "center", flexWrap: "wrap" }}>
      {tags}
    </Stack>
  );
}

export function TestAreasCell({ test }: { test: TestDefinitionOption }) {
  const { t } = useTranslation("masterData");
  if (isBoth(test.physchemArea) || test.physchemArea == null) {
    return <MetaBadge label={t("testMastersRegister.areaBoth")} />;
  }
  if (test.physchemArea === "RawPackaging") {
    return <Typography variant="body2">{t("testMastersRegister.areaRmPm")}</Typography>;
  }
  return <Typography variant="body2">{t("testMastersRegister.areaFp")}</Typography>;
}
