import { useCallback, useState } from "react";
import type { FormEvent } from "react";
import { Alert, Box, Button, IconButton, InputAdornment, Link, Stack, TextField, Typography } from "@mui/material";
import ClearIcon from "@mui/icons-material/Clear";
import SearchIcon from "@mui/icons-material/Search";
import { Link as RouterLink, useLocation, useSearchParams } from "react-router-dom";
import { LoadErrorAlert } from "../../../../components/LoadErrorAlert";
import { DetailTable, type DetailColumn } from "../../../../components/lab/DetailTable";
import { TableSkeleton } from "../../../../components/TableSkeleton";
import { useTranslation } from "../../../../i18n";
import { monospaceFontFamily } from "../../../../theme/palette";
import { serverMessage } from "../../../../utils/errorMessage";
import { useStabilityRead } from "../../../stability/useStabilityRead";
import { EquipmentInventoryService } from "../services/EquipmentInventoryService";
import type { EquipmentPlace, WhereIsItResult } from "../types/equipmentTypes";
import { activityKindLabel } from "../equipmentStatus";
import { ActivityItem, secondLine, UseStatusBadge, WorkTime } from "./equipmentCells";

function Instrument({ place }: { place: EquipmentPlace }) {
  const { t } = useTranslation("inventory");
  const location = useLocation();
  const facts = [place.equipmentName, place.location].filter(Boolean).join(" · ");
  return (
    <>
      <Box component="span" sx={{ display: "block", fontFamily: monospaceFontFamily, fontWeight: 700 }}>
        {place.equipmentId != null ? (
          <Link component={RouterLink} to={`/inventory/equipment/${place.equipmentId}`} state={{ from: `${location.pathname}${location.search}` }} sx={{ display: "inline-block", minHeight: 24 }}>
            {place.equipmentCode ?? t("equipment.notRecorded")}
          </Link>
        ) : (
          place.equipmentCode ?? t("equipment.notRecorded")
        )}
      </Box>
      {facts && <Box component="span" sx={secondLine}>{facts}</Box>}
    </>
  );
}

function What({ place }: { place: EquipmentPlace }) {
  const { t } = useTranslation("inventory");
  const { activity } = place;
  return (
    <>
      <Box component="span" sx={secondLine}>
        {[activityKindLabel(activity, t), activity.quantity != null ? `${activity.quantity} ${activity.quantityForm ? t(`equipment.storageForm.${activity.quantityForm}`, { defaultValue: activity.quantityForm }) : ""}`.trim() : null]
          .filter(Boolean)
          .join(", ")}
      </Box>
      <ActivityItem activity={activity} />
    </>
  );
}

function Results({ result }: { result: WhereIsItResult }) {
  const { t } = useTranslation("inventory");
  const now: DetailColumn<EquipmentPlace>[] = [
    { key: "instrument", label: t("equipment.find.instrument"), rowHeader: true, render: (p) => <Instrument place={p} /> },
    { key: "status", label: t("equipment.find.status"), render: (p) => (p.useStatus ? <UseStatusBadge status={p.useStatus} /> : "—") },
    { key: "activity", label: t("equipment.find.activity"), render: (p) => <What place={p} /> },
    { key: "since", label: t("equipment.find.since"), render: (p) => <WorkTime at={p.activity.startedOn} by={p.activity.startedBy} /> },
    {
      key: "plannedEnd", label: t("equipment.find.plannedEnd"),
      render: (p) => (
        <>
          <WorkTime at={p.activity.plannedEnd} missing="—" />
          {p.activity.removalNotRecorded && <RemovalNotRecorded />}
        </>
      )
    }
  ];
  const earlier: DetailColumn<EquipmentPlace>[] = [
    { key: "instrument", label: t("equipment.find.instrument"), rowHeader: true, render: (p) => <Instrument place={p} /> },
    { key: "activity", label: t("equipment.find.activity"), render: (p) => <What place={p} /> },
    { key: "from", label: t("equipment.find.from"), render: (p) => <WorkTime at={p.activity.startedOn} /> },
    { key: "until", label: t("equipment.find.until"), render: (p) => <WorkTime at={p.activity.endedOn} missing={t("equipment.endNotRecorded")} /> }
  ];
  const rowId = (p: EquipmentPlace, i: number) => `${p.activity.kind}-${p.activity.activityId}-${i}`;

  if (result.now.length === 0 && result.earlier.length === 0) {
    return <Typography role="status" color="text.secondary">{t("equipment.find.nothing", { term: result.searchTerm })}</Typography>;
  }
  return (
    <>
      {result.truncated && <Alert severity="info">{t("equipment.find.truncated")}</Alert>}
      <Box component="section">
        <Typography component="h2" variant="h6" id="equip-find-now" gutterBottom>
          {t("equipment.find.now", { count: result.now.length })}
        </Typography>
        {result.now.length === 0 ? (
          <Typography color="text.secondary">{t("equipment.find.nowNone")}</Typography>
        ) : (
          <DetailTable labelledBy="equip-find-now" columns={now} rows={result.now} getRowId={rowId} dense={false} />
        )}
      </Box>
      {result.earlier.length > 0 && (
        <Box component="section">
          <Typography component="h2" variant="h6" id="equip-find-earlier" gutterBottom>
            {t("equipment.find.earlier")}
          </Typography>
          <DetailTable labelledBy="equip-find-earlier" columns={earlier} rows={result.earlier} getRowId={rowId} dense={false} />
        </Box>
      )}
    </>
  );
}

export function RemovalNotRecorded() {
  const { t } = useTranslation("inventory");
  return (
    <Box component="span" sx={(theme) => ({ display: "block", fontSize: 12, fontWeight: 600, color: theme.custom.status.inconclusive.text })}>
      <span aria-hidden="true">! </span>
      {t("equipment.removalNotRecorded")}
    </Box>
  );
}

function Search({ query }: { query: string }) {
  const { t } = useTranslation("inventory");
  const load = useCallback((signal: AbortSignal) => EquipmentInventoryService.whereIsIt(query, signal), [query]);
  const { data, error, loading, retry } = useStabilityRead(load);
  if (error) return <LoadErrorAlert message={serverMessage(error) || t("equipment.find.loadError")} onRetry={retry} />;
  if (loading || !data) return <TableSkeleton rows={3} cols={5} />;
  return <Results result={data} />;
}

/** "Find an item": where a sample, media lot or vial is now and where it was. The search is in the address (?q=). */
export function FindItemPanel() {
  const { t } = useTranslation("inventory");
  const [params, setParams] = useSearchParams();
  const query = params.get("q")?.trim() ?? "";
  const [text, setText] = useState(query);
  const [shownFor, setShownFor] = useState(query);
  // Each press of Find reads again, even for the same code.
  const [attempt, setAttempt] = useState(0);
  // Back and Forward change the address: the box follows it.
  if (shownFor !== query) {
    setShownFor(query);
    setText(query);
  }

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const next = text.trim();
    setAttempt((n) => n + 1);
    setParams((prev) => {
      const copy = new URLSearchParams(prev);
      if (next) copy.set("q", next);
      else copy.delete("q");
      return copy;
    });
  };

  return (
    <Stack spacing={2}>
      <Box component="form" role="search" aria-label={t("equipment.find.tab")} onSubmit={submit} sx={{ display: "flex", flexWrap: "wrap", gap: 1.5, alignItems: "flex-start" }}>
        <TextField
          id="equip-find-input"
          size="small"
          label={t("equipment.find.inputLabel")}
          helperText={t("equipment.find.hint")}
          value={text}
          onChange={(e) => setText(e.target.value)}
          sx={{ flex: "1 1 260px", maxWidth: 420 }}
          slotProps={{
            input: {
              endAdornment: text ? (
                <InputAdornment position="end">
                  <IconButton size="small" aria-label={t("equipment.find.clear")} onClick={() => setText("")} edge="end">
                    <ClearIcon fontSize="small" />
                  </IconButton>
                </InputAdornment>
              ) : undefined
            }
          }}
        />
        <Button type="submit" variant="contained" startIcon={<SearchIcon />} disabled={!text.trim()}>
          {t("equipment.find.button")}
        </Button>
      </Box>
      {query && <Search key={`${query}-${attempt}`} query={query} />}
    </Stack>
  );
}
