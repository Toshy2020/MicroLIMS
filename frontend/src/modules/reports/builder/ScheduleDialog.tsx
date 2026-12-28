import { useState, type FormEvent } from "react";
import { Alert, Autocomplete, Box, Button, MenuItem, Stack, TextField, Typography } from "@mui/material";
import { useTranslation } from "../../../i18n";
import { useApi } from "../../../hooks/useApi";
import { useAuth } from "../../../contexts/AuthContext";
import { FormDialog } from "../../../components/lab/FormDialog";
import { RegisterTable } from "../../../components/lab/RegisterTable";
import { StatusBadge } from "../../../components/StatusBadge";
import { SectionTitle } from "../../../components/SectionTitle";
import { TimeField24, isValidTime24 } from "../../../components/TimeField24";
import { ConfirmationDialog } from "../../../components/ConfirmationDialog";
import { LoadErrorAlert } from "../../../components/LoadErrorAlert";
import { TableSkeleton } from "../../../components/TableSkeleton";
import type { WorkingHoursDto, DayOfWeekName } from "../../laboratoryConfiguration/escalation/services/workingHoursService";
import type { QualityUserOption } from "../../../services/qualityService";
import type { LaboratorySection } from "../../../services/laboratorySectionService";
import { getErrorMessage } from "../../../utils/errorMessage";
import { schedulePath, scheduleService, type Frequency, type ReportSchedule, type ScheduleRequest } from "../services/reportScheduleService";

import { ReportDraftGuard } from "./ReportDraftGuard";

const frequencies: Frequency[] = ["Daily", "Weekly", "Monthly"];
const weekdays: DayOfWeekName[] = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export function ScheduleDialog({ reportId, reportName, canShare, onClose }: {
  reportId: number;
  reportName?: string;
  canShare: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation("reports");
  const { userId } = useAuth();
  const schedules = useApi<ReportSchedule[]>(schedulePath(reportId));
  const clock = useApi<WorkingHoursDto>("/working-hours");
  const zone = clock.data?.timeZoneId;
  const [frequency, setFrequency] = useState<Frequency>("Daily");
  const [weekday, setWeekday] = useState<DayOfWeekName>("Sunday");
  const [day, setDay] = useState("1");
  const [time, setTime] = useState("");
  const [users, setUsers] = useState<QualityUserOption[]>([]);
  const [labs, setLabs] = useState<LaboratorySection[]>([]);
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState<string>();
  const [actionError, setActionError] = useState<string>();
  const [deleting, setDeleting] = useState<ReportSchedule>();
  const [discard, setDiscard] = useState(false);
  const [timeKey, setTimeKey] = useState(0);

  const dirty = frequency !== "Daily" || weekday !== "Sunday" || day !== "1" || time !== "" || users.length > 0 || labs.length > 0;
  const validDay = Number.isInteger(Number(day)) && Number(day) >= 1 && Number(day) <= 28;

  async function save() {
    if (!zone || userId === null || !isValidTime24(time) || (frequency === "Monthly" && !validDay)) return;
    const request: ScheduleRequest = {
      frequency, weekday: frequency === "Weekly" ? weekday : null,
      dayOfMonth: frequency === "Monthly" ? Number(day) : null,
      localTime: time + ":00",
      recipientUserIds: [userId, ...(canShare ? users.map(user => user.id) : [])],
      recipientSectionIds: canShare ? labs.map(lab => lab.sectionId) : []
    };
    setBusy(true);
    try {
      await scheduleService.create(reportId, request);
      schedules.reload();
      setSaveError(undefined);
      setFrequency("Daily");
      setWeekday("Sunday");
      setDay("1");
      setTime("");
      setTimeKey(key => key + 1);
      setUsers([]);
      setLabs([]);
    } catch (error) {
      setSaveError(getErrorMessage(error, t("schedule.saveFailed")));
    } finally {
      setBusy(false);
    }
  }

  async function change(schedule: ReportSchedule, remove: boolean) {
    setBusy(true);
    try {
      await (remove ? scheduleService.delete(reportId, schedule) : scheduleService.resume(reportId, schedule));
      schedules.reload();
      setDeleting(undefined);
      setActionError(undefined);
    } catch (error) {
      setActionError(getErrorMessage(error, t("schedule.actionFailed")));
    } finally {
      setBusy(false);
    }
  }

  function captureTime(event: FormEvent<HTMLDivElement>) {
    if (event.target instanceof HTMLInputElement) {
      const digits = event.target.value.replace(/\D/g, "").slice(0, 4);
      setTime(digits.length > 2 ? digits.slice(0, 2) + ":" + digits.slice(2) : digits);
    }
  }

  return <>
    <ReportDraftGuard dirty={dirty} />
    <FormDialog open title={reportName ? t("schedule.titleWithName", { name: reportName }) : t("schedule.title")} onClose={() => {
      if (!busy && !deleting && !discard) {
        if (dirty) setDiscard(true);
        else onClose();
      }
    }} onSubmit={save} submitLabel={t("schedule.create")} submitting={busy} error={saveError}
    submitDisabled={!zone || userId === null || !isValidTime24(time) || (frequency === "Monthly" && !validDay)}>
      {clock.error && <LoadErrorAlert message={clock.error} onRetry={clock.reload} />}
      {clock.loading && <TableSkeleton />}
      <SectionTitle>{t("schedule.existing")}</SectionTitle>
      {actionError && !deleting && <Alert severity="error">{actionError}</Alert>}
      {schedules.error ? <LoadErrorAlert message={schedules.error} onRetry={schedules.reload} />
        : schedules.loading ? <TableSkeleton /> : <RegisterTable rows={schedules.data ?? []} getRowId={row => row.id}
          empty={{ title: t("schedule.empty") }}
          columns={[
            { key: "frequency", label: t("schedule.frequency"), render: row => {
              if (row.weekday) return t("schedule.weeklySummary", { day: t(`schedule.day.${row.weekday}`) });
              if (row.dayOfMonth !== null && row.dayOfMonth !== undefined) return t("schedule.monthlySummary", { day: row.dayOfMonth });
              return t(`schedule.frequencyOption.${row.frequency}`);
            } },
            { key: "localTime", label: t("schedule.time", { zone: zone ?? "—" }), numeric: true, render: row => row.localTime },
            { key: "status", label: t("schedule.status"), render: row => (
              <StatusBadge status={row.isActive ? "Active" : "Paused"} label={t(row.isActive ? "schedule.active" : "schedule.paused")} />
            ) },
            { key: "failures", label: t("schedule.failures"), numeric: true, render: row => row.consecutiveFailures },
            { key: "actions", label: t("myReports.actions"), sortable: false, render: row => <Stack direction="row" sx={{ flexWrap: "wrap" }}>
              {!row.isActive && <Button type="button" disabled={busy} onClick={() => void change(row, false)}>{t("schedule.resume")}</Button>}
              <Button type="button" disabled={busy} onClick={() => { setActionError(undefined); setDeleting(row); }}>{t("myReports.delete")}</Button>
            </Stack> }
          ]} />}
      <SectionTitle>{t("schedule.create")}</SectionTitle>
      <TextField select label={t("schedule.frequency")} value={frequency} disabled={busy}
        onChange={event => setFrequency(event.target.value as Frequency)}>
        {frequencies.map(value => <MenuItem key={value} value={value}>{t(`schedule.frequencyOption.${value}`)}</MenuItem>)}
      </TextField>
      {frequency === "Weekly" && <TextField select label={t("schedule.weekday")} value={weekday} disabled={busy}
        onChange={event => setWeekday(event.target.value as DayOfWeekName)}>
        {weekdays.map(value => <MenuItem key={value} value={value}>{t(`schedule.day.${value}`)}</MenuItem>)}
      </TextField>}
      {frequency === "Monthly" && <TextField label={t("schedule.monthDay")} type="number" value={day} disabled={busy}
        error={!validDay} helperText={t("schedule.monthDayRange")} onChange={event => setDay(event.target.value)}
        slotProps={{ htmlInput: { min: 1, max: 28 } }} />}
      {zone && <Box onChange={captureTime}>
        <Typography variant="body2">{t("schedule.time", { zone })}</Typography>
        <TimeField24 key={timeKey} value={time} onChange={setTime} ariaLabel={t("schedule.time", { zone })} disabled={busy} />
      </Box>}
      <Typography variant="body2">{t("schedule.self")}</Typography>
      {canShare && <RecipientPickers users={users} labs={labs} setUsers={setUsers} setLabs={setLabs} disabled={busy} />}
    </FormDialog>
    {deleting && <ConfirmationDialog open destructive loading={busy}
      title={t("schedule.deleteTitle")} confirmText={t("myReports.delete")}
      message={<>{t("schedule.deletePrompt")}{actionError && <Alert severity="error">{actionError}</Alert>}</>}
      onCancel={() => setDeleting(undefined)} onConfirm={() => void change(deleting, true)} />}
    <ConfirmationDialog open={discard} destructive title={t("builder.discardTitle")} message={t("builder.discardMessage")}
      confirmText={t("builder.discard")} onCancel={() => setDiscard(false)} onConfirm={onClose} />
  </>;
}

function RecipientPickers({ users, labs, setUsers, setLabs, disabled }: {
  users: QualityUserOption[];
  labs: LaboratorySection[];
  setUsers: (values: QualityUserOption[]) => void;
  setLabs: (values: LaboratorySection[]) => void;
  disabled: boolean;
}) {
  const { t } = useTranslation("reports");
  const { userId } = useAuth();
  const directory = useApi<QualityUserOption[]>("/users/directory");
  const sections = useApi<LaboratorySection[]>("/org/my-sections");
  return <>
    {directory.error && <LoadErrorAlert message={directory.error} onRetry={directory.reload} />}
    {sections.error && <LoadErrorAlert message={sections.error} onRetry={sections.reload} />}
    <Autocomplete multiple options={(directory.data ?? []).filter(user => user.id !== userId)} value={users}
      loading={directory.loading} disabled={disabled || Boolean(directory.error)} onChange={(_, value) => setUsers(value)}
      isOptionEqualToValue={(a, b) => a.id === b.id} getOptionKey={item => item.id}
      getOptionLabel={item => `${item.fullName} (${item.username})`}
      renderInput={params => <TextField {...params} label={t("schedule.users")} />} />
    <Autocomplete multiple options={sections.data ?? []} value={labs} loading={sections.loading}
      disabled={disabled || Boolean(sections.error)} onChange={(_, value) => setLabs(value)}
      isOptionEqualToValue={(a, b) => a.sectionId === b.sectionId} getOptionKey={item => item.sectionId}
      getOptionLabel={item => item.sectionName} renderInput={params => <TextField {...params} label={t("schedule.labs")} />} />
  </>;
}
