import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Alert,
  Button,
  FormControl,
  InputLabel,
  Link as MuiLink,
  MenuItem,
  Select,
  Stack,
  TextField
} from "@mui/material";
import { Link } from "react-router-dom";
import { CsvExportButton } from "../../components/lab/CsvExportButton";
import { TrendTable, type TrendColumn } from "../../components/lab/TrendTable";
import { useTranslation } from "../../i18n";
import { APP_ROUTES } from "../../routes/routes";
import {
  emAnalyticsService,
  type EmFloraGroup,
  type EmFloraReport,
  type EmGradeDto,
  type EmTargetRoomDto
} from "../../services/emAnalyticsService";
import { getErrorMessage } from "../../utils/errorMessage";
import { IsolateDetail } from "../identification/IsolateDetail";

function defaultRange() {
  const now = new Date();
  const start = new Date(now);
  start.setDate(start.getDate() - 29);
  const fmt = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  return { from: fmt(start), to: fmt(now) };
}

export function FloraPage() {
  const { t } = useTranslation("emAnalytics");
  const initial = useMemo(() => defaultRange(), []);

  const [roomId, setRoomId] = useState<number | "">("");
  const [gradeId, setGradeId] = useState<number | "">("");
  const [from, setFrom] = useState(initial.from);
  const [to, setTo] = useState(initial.to);

  const [rooms, setRooms] = useState<EmTargetRoomDto[]>([]);
  const [grades, setGrades] = useState<EmGradeDto[]>([]);
  const [report, setReport] = useState<EmFloraReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [selectedIsolateId, setSelectedIsolateId] = useState<number | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    Promise.all([
      emAnalyticsService.getTargets(controller.signal).then((res) => res.rooms),
      emAnalyticsService.listGrades(1, 100, controller.signal)
    ])
      .then(([roomList, gradeList]) => {
        if (controller.signal.aborted) return;
        setRooms(roomList);
        setGrades(gradeList);
      })
      .catch(() => {
        // Primary query surfaces errors below.
      });
    return () => controller.abort();
  }, []);

  const currentParams = useCallback(
    () => ({
      roomId: roomId === "" ? null : Number(roomId),
      gradeId: gradeId === "" ? null : Number(gradeId),
      from,
      to
    }),
    [roomId, gradeId, from, to]
  );

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    emAnalyticsService
      .getFlora(currentParams(), controller.signal)
      .then((res) => {
        if (controller.signal.aborted) return;
        setReport(res);
        setLoading(false);
      })
      .catch((e: unknown) => {
        if (controller.signal.aborted) return;
        setReport(null);
        setError(getErrorMessage(e, t("flora.loadError")));
        setLoading(false);
      });
    return () => controller.abort();
  }, [currentParams, attempt, t]);

  const columns: TrendColumn<EmFloraGroup>[] = [
    {
      key: "level",
      label: t("flora.columns.level"),
      render: (g) => t(`flora.levels.${g.level}`, { defaultValue: g.level })
    },
    { key: "name", label: t("flora.columns.name"), render: (g) => g.name },
    { key: "count", label: t("flora.columns.count"), numeric: true, render: (g) => g.count },
    {
      key: "links",
      label: t("flora.columns.links"),
      render: (g) => (
        <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: "wrap", alignItems: "center" }}>
          {g.links.map((link) => (
            <Stack key={`${link.isolateId}:${link.sampleId}`} direction="row" spacing={0.5} sx={{ alignItems: "center" }}>
              <Button
                size="small"
                variant="text"
                sx={{ minWidth: 0, p: 0.25, textTransform: "none" }}
                onClick={() => setSelectedIsolateId(link.isolateId)}
              >
                {t("flora.isolateLink", { id: link.isolateId })}
              </Button>
              <MuiLink component={Link} to={APP_ROUTES.SAMPLE_REPORT(link.sampleId)} underline="hover" variant="body2">
                {t("flora.sampleLink", { id: link.sampleId })}
              </MuiLink>
            </Stack>
          ))}
        </Stack>
      )
    }
  ];

  return (
    <Stack spacing={2}>
      <Stack
        direction={{ xs: "column", md: "row" }}
        spacing={1.5}
        useFlexGap
        sx={{ alignItems: { md: "center" }, flexWrap: "wrap", justifyContent: "space-between" }}
      >
        <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5} useFlexGap sx={{ flexWrap: "wrap" }}>
          <FormControl size="small" sx={{ minWidth: 200 }}>
            <InputLabel id="em-flora-room">{t("flora.filters.room")}</InputLabel>
            <Select
              labelId="em-flora-room"
              label={t("flora.filters.room")}
              value={roomId}
              onChange={(e) => setRoomId(String(e.target.value) === "" ? "" : Number(e.target.value))}
            >
              <MenuItem value="">{t("flora.filters.allRooms")}</MenuItem>
              {rooms.map((r) => (
                <MenuItem key={r.id} value={r.id}>
                  {r.name}
                </MenuItem>
              ))}
            </Select>
          </FormControl>

          <FormControl size="small" sx={{ minWidth: 160 }}>
            <InputLabel id="em-flora-grade">{t("flora.filters.grade")}</InputLabel>
            <Select
              labelId="em-flora-grade"
              label={t("flora.filters.grade")}
              value={gradeId}
              onChange={(e) => setGradeId(String(e.target.value) === "" ? "" : Number(e.target.value))}
            >
              <MenuItem value="">{t("flora.filters.allGrades")}</MenuItem>
              {grades.map((g) => (
                <MenuItem key={g.id} value={g.id}>
                  {g.name}
                </MenuItem>
              ))}
            </Select>
          </FormControl>

          <TextField
            size="small"
            type="date"
            label={t("filters.from")}
            slotProps={{ inputLabel: { shrink: true } }}
            value={from}
            onChange={(e) => setFrom(e.target.value)}
          />
          <TextField
            size="small"
            type="date"
            label={t("filters.to")}
            slotProps={{ inputLabel: { shrink: true } }}
            value={to}
            onChange={(e) => setTo(e.target.value)}
          />
        </Stack>

        <CsvExportButton
          loading={loading}
          exportCsv={() => emAnalyticsService.exportFlora(currentParams())}
        />
      </Stack>

      <Alert severity="info">
        {report?.note || t("flora.identifiedOnlyNote")}
      </Alert>

      {error ? (
        <Alert
          severity="error"
          action={
            <Button color="inherit" size="small" onClick={() => setAttempt((n) => n + 1)}>
              {t("common.retry")}
            </Button>
          }
        >
          {error}
        </Alert>
      ) : (
        <TrendTable
          label={t("flora.tableAria")}
          columns={columns}
          rows={report?.groups ?? []}
          getRowId={(g) => `${g.level}:${g.name}`}
          loading={loading}
          emptyTitle={t("flora.empty")}
        />
      )}

      {selectedIsolateId != null && (
        <IsolateDetail
          id={selectedIsolateId}
          canRecord={false}
          onClose={() => setSelectedIsolateId(null)}
        />
      )}
    </Stack>
  );
}
