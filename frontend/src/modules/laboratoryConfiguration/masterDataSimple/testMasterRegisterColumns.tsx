import { Box, Link, Stack, Typography } from "@mui/material";
import type { TFunction } from "i18next";
import { Link as RouterLink } from "react-router-dom";
import type { RegisterColumn } from "../../../components/lab";
import { Ltr } from "../../../components/Ltr";
import type { TestDefinitionOption } from "../../../hooks/useTestDefinitions";
import { monospaceFontFamily } from "../../../theme/palette";
import { TestAreasCell, TestStatusCell, TestTypeTags } from "./testMaster/TestMasterCells";
import { workflowTypeLabel } from "./testMaster/testMasterRegisterHelpers";
import { TEST_MASTER_BASE_PATH } from "./useTestMasterRegisterState";

export function buildTestMasterColumns(
  tr: TFunction,
  isFp: boolean,
  currentListUrl: string
): RegisterColumn<TestDefinitionOption>[] {
  return [
    {
      key: "isActive",
      label: tr("testMasterPage.columns.status"),
      sortable: true,
      width: "1%",
      nowrap: true,
      sortValue: (t) => (t.isActive ? "Active" : "Frozen"),
      render: (t) => <TestStatusCell test={t} />
    },
    {
      key: "code",
      label: tr("testMasterPage.columns.code"),
      sortable: true,
      nowrap: true,
      render: (t) => (
        <Link
          component={RouterLink}
          to={`${TEST_MASTER_BASE_PATH}/${t.id}`}
          state={{ from: currentListUrl }}
          underline="hover"
          onClick={(e) => e.stopPropagation()}
          sx={{
            fontFamily: monospaceFontFamily,
            fontWeight: 700,
            fontSize: "0.875rem",
            display: "inline-block",
            py: { xs: 0.5, sm: 0 }
          }}
        >
          <Ltr>{t.code}</Ltr>
        </Link>
      )
    },
    {
      key: "displayName",
      label: tr("testMastersRegister.columns.testName"),
      sortable: true,
      render: (t) => (
        <Typography variant="body2" sx={{ fontWeight: 600 }}>
          {t.displayName}
        </Typography>
      )
    },
    {
      key: "type",
      label: tr("testMastersRegister.columns.type"),
      sortable: true,
      sortValue: (t) => workflowTypeLabel(t.workflowType, tr),
      render: (t) => <TestTypeTags test={t} />
    },
    ...(isFp
      ? [
          {
            key: "areas",
            label: tr("testMastersRegister.columns.areas"),
            sortable: true,
            sortValue: (t: TestDefinitionOption) => t.physchemArea ?? "Both",
            render: (t: TestDefinitionOption) => <TestAreasCell test={t} />
          }
        ]
      : [])
  ];
}

export function TestMasterPhoneCard({
  test: t,
  menuButton,
  isFp,
  currentListUrl,
  tr
}: {
  test: TestDefinitionOption;
  menuButton: React.ReactNode;
  isFp: boolean;
  currentListUrl: string;
  tr: TFunction;
}) {
  return (
    <Stack spacing={0.75}>
      <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 1 }}>
        <TestStatusCell test={t} />
        {menuButton}
      </Box>
      <Link
        component={RouterLink}
        to={`${TEST_MASTER_BASE_PATH}/${t.id}`}
        state={{ from: currentListUrl }}
        underline="hover"
        onClick={(e) => e.stopPropagation()}
        sx={{
          fontFamily: monospaceFontFamily,
          fontWeight: 700,
          fontSize: "0.95rem",
          alignSelf: "flex-start",
          display: "inline-flex",
          alignItems: "center",
          minHeight: 44
        }}
      >
        <Ltr>{t.code}</Ltr>
      </Link>
      <Typography variant="body2" sx={{ fontWeight: 600 }}>
        {t.displayName}
      </Typography>
      <Box
        component="dl"
        sx={{
          m: 0,
          pt: 0.5,
          display: "grid",
          gridTemplateColumns: "84px minmax(0, 1fr)",
          columnGap: 1.5,
          rowGap: 0.5,
          fontSize: 13
        }}
      >
        <Box component="dt" sx={{ color: "text.secondary" }}>
          {tr("testMastersRegister.columns.type")}
        </Box>
        <Box component="dd" sx={{ m: 0, minWidth: 0 }}>
          <TestTypeTags test={t} />
        </Box>
        {isFp && (
          <>
            <Box component="dt" sx={{ color: "text.secondary" }}>
              {tr("testMastersRegister.columns.areas")}
            </Box>
            <Box component="dd" sx={{ m: 0, minWidth: 0 }}>
              <TestAreasCell test={t} />
            </Box>
          </>
        )}
      </Box>
    </Stack>
  );
}
