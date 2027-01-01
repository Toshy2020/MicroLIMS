import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "../../../../i18n";
import {
  Alert, Box, Button, Checkbox, IconButton, MenuItem, Select, Stack, Table, TableBody, TableCell, TableHead,
  TableContainer, TableRow, TextField, Typography
} from "@mui/material";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutlined";
import AddIcon from "@mui/icons-material/Add";
import { FloatingDialog } from "../../../../components/FloatingDialog";
import { DateTimeField24 } from "../../../../components/DateTimeField24";
import { useSignatureMeaning } from "../../../../hooks/useSignatureMeaning";
import { SignatureDialog } from "../../../../components/SignatureDialog";
import { masterDataOptions } from "../../../../services/masterDataOptions";
import { EquipmentConfigurationService, type AutoclaveProgram } from "../../masterDataSimple/services/EquipmentConfigurationService";
import { BiologicalWasteService } from "../services/BiologicalWasteService";
import { serverMessage } from "../../../../utils/errorMessage";
import { LoadFailuresAlert } from "../../../../components/LoadErrorAlert";
import { DraftGuard } from "../../../../components/DraftGuard";
import { useDiscardGuard } from "../../../../hooks/useDiscardGuard";
import { tableHeadSx } from "../../../../theme";
import type { BiologicalWasteEligible } from "../types/biologicalWasteTypes";
import { formatDateTimeWithTimeZone } from "../../../../utils/formatDate";

interface Props {
  open: boolean;
  onClose: () => void;
  onRecorded: (reference: string) => void;
}

interface OtherRow {
  description: string;
  quantity: string;
  unit: string;
}

const dt = (v: string) => formatDateTimeWithTimeZone(v);

// "YYYY-MM-DDTHH:mm" in local time, for a datetime-local input.
const localNow = () => {
  const d = new Date();
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 16);
};

// One autoclave cycle: the eligible cryovial vials (thawed over 24 h ago,
// or from a withdrawn batch) chosen in bulk, plus any other waste in the
// same load. Signed electronically; eligibility is enforced server-side.
export function RecordDestructionDialog({ open, onClose, onRecorded }: Props) {
  const { t } = useTranslation("labConfig");
  // null until loaded: a list that is loading or failed is never "no vials".
  const [loadedVials, setEligible] = useState<BiologicalWasteEligible | null>(null);
  const eligible = loadedVials ?? { thawedVials: [], withdrawnBatches: [] };
  const [vialsError, setVialsError] = useState<string | null>(null);
  const [autoclavesFailed, setAutoclavesFailed] = useState(false);
  const [programsFailed, setProgramsFailed] = useState(false);
  const loadRef = useRef<AbortController | null>(null);
  // A chosen vial or batch that a later reading no longer offers is taken out, and said so.
  const [dropped, setDropped] = useState(false);
  const selectionRef = useRef<{ thawIds: number[]; batchIds: number[] }>({ thawIds: [], batchIds: [] });
  // The autoclave whose programs are wanted: a late answer for another one is ignored.
  const wantedAutoclave = useRef<number | "">("");
  const [autoclaves, setAutoclaves] = useState<{ id: number; name: string; code?: string }[]>([]);
  const [programs, setPrograms] = useState<AutoclaveProgram[]>([]);
  const [autoclaveId, setAutoclaveId] = useState<number | "">("");
  const [programId, setProgramId] = useState<number | "">("");
  const [cycleNumber, setCycleNumber] = useState("");
  const [cycleStartedAt, setCycleStartedAt] = useState(localNow());
  const [openedAt, setOpenedAt] = useState(cycleStartedAt);
  const [thawIds, setThawIds] = useState<number[]>([]);
  const [batchIds, setBatchIds] = useState<number[]>([]);
  const [others, setOthers] = useState<OtherRow[]>([]);
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [signing, setSigning] = useState(false);
  const meaning = useSignatureMeaning(signing ? "BiologicalWasteDestroyed" : null);

  const loadLists = useCallback(() => {
    loadRef.current?.abort();
    const controller = new AbortController();
    loadRef.current = controller;
    const { signal } = controller;
    setVialsError(null);
    setAutoclavesFailed(false);
    BiologicalWasteService.getEligible(signal)
      .then((data) => {
        if (signal.aborted) return;
        setEligible(data);
        const chosen = selectionRef.current;
        const thaws = chosen.thawIds.filter((id) => data.thawedVials.some((v) => v.thawEventId === id));
        const batches = chosen.batchIds.filter((id) => data.withdrawnBatches.some((b) => b.cryovialId === id));
        if (thaws.length === chosen.thawIds.length && batches.length === chosen.batchIds.length) return;
        setThawIds(thaws);
        setBatchIds(batches);
        setDropped(true);
      })
      .catch((e) => { if (!signal.aborted) setVialsError(serverMessage(e) ?? t("biologicalWaste.dialog.loadError")); });
    masterDataOptions.getEquipment("Autoclave", signal)
      .then((data) => { if (!signal.aborted) setAutoclaves(data); })
      .catch(() => { if (!signal.aborted) setAutoclavesFailed(true); });
  }, [t]);

  useEffect(() => {
    if (!open) return;
    const now = localNow();
    setAutoclaveId(""); setProgramId(""); setPrograms([]); setCycleNumber(""); setCycleStartedAt(now); setOpenedAt(now);
    setThawIds([]); setBatchIds([]); setOthers([]); setNotes(""); setError(null); setProgramsFailed(false);
    setEligible(null);
    setDropped(false);
    selectionRef.current = { thawIds: [], batchIds: [] };
    wantedAutoclave.current = "";
    loadLists();
    return () => loadRef.current?.abort();
  }, [open, loadLists]);

  const loadPrograms = async (id: number) => {
    setProgramsFailed(false);
    try {
      const data = await EquipmentConfigurationService.getAutoclavePrograms(id, true);
      if (wantedAutoclave.current === id) setPrograms(data);
    } catch {
      if (wantedAutoclave.current === id) setProgramsFailed(true);
    }
  };

  const changeAutoclave = (id: number | "") => {
    wantedAutoclave.current = id;
    setAutoclaveId(id);
    setProgramId("");
    setPrograms([]);
    setProgramsFailed(false);
    if (id !== "") void loadPrograms(id);
  };

  const dirty =
    open &&
    (autoclaveId !== "" || cycleNumber !== "" || cycleStartedAt !== openedAt || thawIds.length > 0 ||
      batchIds.length > 0 || others.length > 0 || notes !== "");
  const guard = useDiscardGuard(dirty, onClose);

  const failedLists = [
    ...(autoclavesFailed ? [t("biologicalWaste.dialog.lists.autoclaves")] : []),
    ...(programsFailed ? [t("biologicalWaste.dialog.lists.programs")] : [])
  ];
  const retryLists = () => {
    if (autoclavesFailed) loadLists();
    if (programsFailed && autoclaveId !== "") void loadPrograms(autoclaveId);
  };

  selectionRef.current = { thawIds, batchIds };

  const toggle = (list: number[], set: (v: number[]) => void, id: number) =>
    set(list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);

  const allThawSelected = eligible.thawedVials.length > 0 && thawIds.length === eligible.thawedVials.length;
  const program = programs.find((p) => p.id === programId);
  const itemCount = thawIds.length + batchIds.length + others.length;

  // Checked client-side for a quicker message only; the server repeats every check.
  const problem = (): string | null => {
    if (autoclaveId === "") return t("biologicalWaste.dialog.selectAutoclave");
    if (programId === "") return t("biologicalWaste.dialog.selectProgram");
    if (!cycleNumber.trim()) return t("biologicalWaste.dialog.enterCycleNumber");
    if (!cycleStartedAt) return t("biologicalWaste.dialog.enterCycleStart");
    if (itemCount === 0) return t("biologicalWaste.dialog.needItem");
    if (others.some((o) => !o.description.trim() || !(Number(o.quantity) > 0) || !o.unit.trim()))
      return t("biologicalWaste.dialog.otherInvalid");
    return null;
  };

  const startSigning = () => {
    const p = problem();
    setError(p);
    if (!p) setSigning(true);
  };

  // Errors propagate to SignatureDialog, which shows them and stays open.
  const sign = async (password: string) => {
    const recorded = await BiologicalWasteService.record({
      autoclaveEquipmentId: Number(autoclaveId),
      autoclaveProgramId: Number(programId),
      cycleNumber: cycleNumber.trim(),
      cycleStartedAt: new Date(cycleStartedAt).toISOString(),
      thawEventIds: thawIds,
      withdrawnCryovialIds: batchIds,
      otherItems: others.map((o) => ({ description: o.description.trim(), quantity: Number(o.quantity), unit: o.unit.trim() })),
      notes: notes.trim() || null,
      password
    });
    setSigning(false);
    onRecorded(recorded.reference);
  };

  return (
    <>
      <FloatingDialog
        open={open && !signing}
        onClose={guard.requestClose}
        maxWidth="md"
        title={t("biologicalWaste.dialog.title")}
        actions={
          <>
            <Button onClick={guard.requestClose} sx={{ minHeight: { xs: 44, sm: undefined } }}>{t("biologicalWaste.dialog.cancel")}</Button>
            <Button variant="contained" color="error" onClick={startSigning} sx={{ minHeight: { xs: 44, sm: undefined } }}>
              {t("biologicalWaste.dialog.signRecord", { count: itemCount })}
            </Button>
          </>
        }
      >
        <Stack spacing={2}>
          {error && <Alert severity="error">{error}</Alert>}
          {vialsError && (
            <Alert severity="error" action={<Button color="inherit" size="small" onClick={loadLists}>{t("common:actions.retry")}</Button>}>
              {vialsError}
            </Alert>
          )}
          <LoadFailuresAlert failed={failedLists} onRetry={retryLists} />
          {dropped && <Alert severity="warning">{t("biologicalWaste.dialog.vialGone")}</Alert>}

          <Typography sx={{ fontSize: 12, fontWeight: 700, color: "text.secondary" }}>{t("biologicalWaste.dialog.cycleHeading")}</Typography>
          <Box sx={{ display: "grid", gridTemplateColumns: { xs: "minmax(0, 1fr)", sm: "repeat(2, minmax(0, 1fr))" }, gap: 1.5, "& > *": { minWidth: 0 } }}>
            <Select size="small" displayEmpty value={autoclaveId}
              onChange={(e) => changeAutoclave(e.target.value)}
              inputProps={{ "aria-label": t("biologicalWaste.dialog.autoclave") }}>
              <MenuItem value=""><em>{t("biologicalWaste.dialog.autoclave")}</em></MenuItem>
              {autoclaves.map((a) => <MenuItem key={a.id} value={a.id}>{a.name}{a.code ? ` (${a.code})` : ""}</MenuItem>)}
            </Select>
            <Select size="small" displayEmpty value={programId} disabled={autoclaveId === ""}
              onChange={(e) => setProgramId(e.target.value)}
              inputProps={{ "aria-label": t("biologicalWaste.dialog.programAria") }}>
              <MenuItem value=""><em>{t("biologicalWaste.dialog.program")}</em></MenuItem>
              {programs.map((p) => (
                <MenuItem key={p.id} value={p.id}>{p.programCode}: {p.programName} ({p.loadType})</MenuItem>
              ))}
            </Select>
            <TextField size="small" label={t("biologicalWaste.dialog.cycleNumber")} value={cycleNumber} onChange={(e) => setCycleNumber(e.target.value)} />
            <DateTimeField24
              label={t("biologicalWaste.dialog.cycleStarted")}
              value={cycleStartedAt}
              onChange={setCycleStartedAt}
              // Where the column is too narrow for both (320 px), the time goes under the date.
              sx={{ flexWrap: "wrap", "& > :first-of-type": { minWidth: 170, flex: "1 1 0" }, "& > :last-of-type": { flexGrow: 1 } }}
            />
          </Box>
          {program && (
            <Typography variant="body2" sx={{ color: "text.secondary" }}>
              {t("biologicalWaste.dialog.programSummary", {
                temp: program.temperature,
                minutes: program.cycleTimeMinutes,
                loadType: program.loadType
              })}
            </Typography>
          )}

          <Typography sx={{ fontSize: 12, fontWeight: 700, color: "text.secondary" }}>
            {t("biologicalWaste.dialog.vialsHeading")}
          </Typography>
          {loadedVials === null ? (
            !vialsError && (
              <Typography role="status" variant="body2" sx={{ color: "text.secondary" }}>
                {t("biologicalWaste.dialog.loadingVials")}
              </Typography>
            )
          ) : eligible.thawedVials.length === 0 ? (
            <Typography variant="body2" sx={{ color: "text.secondary" }}>
              {t("biologicalWaste.dialog.noEligible")}
            </Typography>
          ) : (
            <TableContainer><Table size="small">
              <TableHead>
                <TableRow sx={tableHeadSx}>
                  <TableCell padding="checkbox">
                    <Checkbox size="small" checked={allThawSelected}
                      indeterminate={thawIds.length > 0 && !allThawSelected}
                      onChange={() => setThawIds(allThawSelected ? [] : eligible.thawedVials.map((v) => v.thawEventId))}
                      slotProps={{ input: { "aria-label": t("biologicalWaste.dialog.selectAllAria") } }} />
                  </TableCell>
                  <TableCell>{t("biologicalWaste.dialog.columns.batch")}</TableCell><TableCell>{t("biologicalWaste.dialog.columns.organism")}</TableCell><TableCell>{t("biologicalWaste.dialog.columns.thawed")}</TableCell>
                  <TableCell>{t("biologicalWaste.dialog.columns.eligibleBecause")}</TableCell><TableCell>{t("biologicalWaste.dialog.columns.usedIn")}</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {eligible.thawedVials.map((v) => (
                  <TableRow key={v.thawEventId} hover onClick={() => toggle(thawIds, setThawIds, v.thawEventId)} sx={{ cursor: "pointer" }}>
                    <TableCell padding="checkbox">
                      <Checkbox size="small" checked={thawIds.includes(v.thawEventId)}
                        slotProps={{ input: { "aria-label": t("biologicalWaste.dialog.destroyVialAria", { code: v.cryovialCode, date: dt(v.thawedAt) }) } }} />
                    </TableCell>
                    <TableCell>{v.cryovialCode}</TableCell>
                    <TableCell>{v.organismName}</TableCell>
                    <TableCell>{t("biologicalWaste.dialog.thawedBy", { date: dt(v.thawedAt), name: v.thawedByName })}</TableCell>
                    <TableCell>{v.eligibleBecause}</TableCell>
                    <TableCell>{v.usedInMediaLots.join(", ") || "—"}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table></TableContainer>
          )}

          {eligible.withdrawnBatches.length > 0 && (
            <>
              <Typography sx={{ fontSize: 12, fontWeight: 700, color: "text.secondary" }}>
                {t("biologicalWaste.dialog.withdrawnHeading")}
              </Typography>
              <TableContainer><Table size="small">
                <TableHead>
                  <TableRow sx={tableHeadSx}>
                    <TableCell padding="checkbox" />
                    <TableCell>{t("biologicalWaste.dialog.columns.batch")}</TableCell><TableCell>{t("biologicalWaste.dialog.columns.organism")}</TableCell><TableCell>{t("biologicalWaste.dialog.columns.vials")}</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {eligible.withdrawnBatches.map((b) => (
                    <TableRow key={b.cryovialId} hover onClick={() => toggle(batchIds, setBatchIds, b.cryovialId)} sx={{ cursor: "pointer" }}>
                      <TableCell padding="checkbox">
                        <Checkbox size="small" checked={batchIds.includes(b.cryovialId)}
                          slotProps={{ input: { "aria-label": t("biologicalWaste.dialog.destroyUnthawedAria", { code: b.cryovialCode }) } }} />
                      </TableCell>
                      <TableCell>{b.cryovialCode}</TableCell>
                      <TableCell>{b.organismName}</TableCell>
                      <TableCell>{b.vialsRemaining}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table></TableContainer>
            </>
          )}

          <Typography sx={{ fontSize: 12, fontWeight: 700, color: "text.secondary" }}>
            {t("biologicalWaste.dialog.otherHeading")}
          </Typography>
          {others.map((o, i) => (
            <Stack key={i} direction={{ xs: "column", sm: "row" }} spacing={1} sx={{ alignItems: { sm: "center" } }}>
              <TextField size="small" label={t("biologicalWaste.dialog.description")} placeholder={t("biologicalWaste.dialog.descriptionPlaceholder")} value={o.description} sx={{ flex: 1 }}
                onChange={(e) => setOthers(others.map((x, j) => (j === i ? { ...x, description: e.target.value } : x)))} />
              <TextField size="small" label={t("biologicalWaste.dialog.quantity")} type="number" value={o.quantity} sx={{ width: { sm: 110 } }}
                onChange={(e) => setOthers(others.map((x, j) => (j === i ? { ...x, quantity: e.target.value } : x)))} />
              <TextField size="small" label={t("biologicalWaste.dialog.unit")} placeholder={t("biologicalWaste.dialog.unitPlaceholder")} value={o.unit} sx={{ width: { sm: 120 } }}
                onChange={(e) => setOthers(others.map((x, j) => (j === i ? { ...x, unit: e.target.value } : x)))} />
              <IconButton aria-label={t("biologicalWaste.dialog.removeItem")} sx={{ minWidth: { xs: 44, sm: undefined }, minHeight: { xs: 44, sm: undefined } }} onClick={() => setOthers(others.filter((_, j) => j !== i))}>
                <DeleteOutlineIcon fontSize="small" />
              </IconButton>
            </Stack>
          ))}
          <Box>
            <Button size="small" sx={{ minHeight: { xs: 44, sm: undefined } }} startIcon={<AddIcon />} onClick={() => setOthers([...others, { description: "", quantity: "", unit: "" }])}>
              {t("biologicalWaste.dialog.addOther")}
            </Button>
          </Box>

          <TextField size="small" label={t("biologicalWaste.dialog.notes")} multiline minRows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Stack>
      </FloatingDialog>

      {dirty && <DraftGuard dirty />}
      {guard.confirmation}

      <SignatureDialog
        open={signing}
        stepName={t("signature.destroyWasteStep")}
        confirmLabel={t("signature.signAndRecord")}
        confirmColor="error"
        details={{
          facts: (() => {
            const selectedAutoclave = autoclaves.find((a) => a.id === autoclaveId);
            const parsedStart = cycleStartedAt ? new Date(cycleStartedAt) : null;
            return [
              ...(selectedAutoclave
                ? [{
                    label: t("signature.autoclave"),
                    value: selectedAutoclave.code
                      ? `${selectedAutoclave.name} (${selectedAutoclave.code})`
                      : selectedAutoclave.name
                  }]
                : []),
              ...(program ? [{ label: t("signature.program"), value: `${program.programCode}: ${program.programName}` }] : []),
              ...(cycleNumber.trim() ? [{ label: t("signature.cycleNumber"), value: cycleNumber.trim() }] : []),
              ...(parsedStart && !isNaN(parsedStart.getTime())
                ? [{ label: t("signature.cycleStarted"), value: dt(cycleStartedAt) }]
                : []),
              { label: t("signature.totalItems"), value: String(itemCount) },
              ...(thawIds.length > 0 ? [{ label: t("signature.thawedVials"), value: String(thawIds.length) }] : []),
              ...(batchIds.length > 0 ? [{ label: t("signature.withdrawnBatches"), value: String(batchIds.length) }] : []),
              ...(others.length > 0 ? [{ label: t("signature.otherWasteItems"), value: String(others.length) }] : []),
              ...(notes.trim() ? [{ label: t("signature.notes"), value: notes.trim() }] : [])
            ];
          })()
        }}
        meaningStatement={meaning.text ?? ""}
        onCancel={() => setSigning(false)}
        onConfirm={sign}
      />
    </>
  );
}
