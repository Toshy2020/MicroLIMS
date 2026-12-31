import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import axios from "axios";
import { toast } from "sonner";
import { useTranslation } from "../../../i18n";
import { useBenchDraft } from "../../../hooks/useBenchDraft";
import { entryDefaultsService } from "../../../services/entryDefaultsService";
import { errorsByField, errorsByRow, getFieldErrors } from "../../../utils/fieldErrors";
import { getErrorMessage } from "../../../utils/errorMessage";
import { ReceiveService } from "../services/ReceiveService";
import type { BatchReceivedSample, BatchReceiveResult, SampleCategoryKey } from "../types/receivingTypes";
import { buildBatchRequest } from "./buildRequest";
import { saveProblems, wrongFields, type CheckContext, type Problems } from "./checks";
import { dropGone, goneFields } from "./draftCheck";
import { clearedBecause, locationKind } from "./locations";
import { pasteTargets } from "./pasteColumns";
import { recheckChoices } from "./recheckChoices";
import {
  COMPACT_FROM_ROWS, EMPTY_SHARED, MAX_RECEIVE_ROWS, createRow, draftRow, duplicateRow, hasContent, isItemType,
  restoreRow, sharedKeys, type LabMode, type SampleRow, type SharedKey, type SharedValues
} from "./model";
import { useItemDetails } from "./useItemDetails";
import { useMasterData } from "./useMasterData";

export interface SavedSample {
  sampleId: number;
  referenceNumber: string;
  warnings: string[];
  rowId: string;
  // Only for samples with locations: whether "Prepare" is still to do.
  preparationStatus?: string;
}

export interface SavedState {
  samples: SavedSample[];
  // Saved samples whose certificate is still not attached, by row id.
  files: Record<string, File>;
}

export interface SharedQuestion {
  key: SharedKey;
  from: SharedValues[SharedKey];
  to: SharedValues[SharedKey];
  rowIds: string[];
  ownCount: number;
}

export interface Removed {
  row: SampleRow;
  index: number;
}

// Fields judged together: correcting one withdraws the refusal shown on the other.
const PAIRS = [["mfgDate", "expDate"], ["batchNumber", "controlNumber"], ["retentionQuantity", "retentionQuantityUnit"]];
const lotOf = (row: SampleRow) =>
  `${(row.batchNumber ?? "").trim().toLowerCase()}\n${(row.controlNumber ?? "").trim().toLowerCase()}`;

// Server field names that the screen shows on another control.
const uiField = (field: string) => (field === "waterDepartmentId" ? "departmentId" : field || "_row");

export function useNewSamples(category: SampleCategoryKey, labMode: LabMode) {
  const { t } = useTranslation("receiving");
  const [rows, setRows] = useState<SampleRow[]>(() => [createRow()]);
  const [shared, setShared] = useState<SharedValues>(EMPTY_SHARED);
  // The shared values the samples already carry; a change is asked about against these.
  const committed = useRef<SharedValues>(EMPTY_SHARED);
  // What the shared fields show now, readable by an answer or a save that started earlier.
  const sharedRef = useRef<SharedValues>(EMPTY_SHARED);
  const writeShared = useCallback((patch: Partial<SharedValues>) => {
    sharedRef.current = { ...sharedRef.current, ...patch };
    setShared(sharedRef.current);
  }, []);
  const [lastEntry, setLastEntry] = useState<Partial<SharedValues>>({});
  const [defaultsFor, setDefaultsFor] = useState<SampleCategoryKey | null>(null);
  const [attempted, setAttempted] = useState(false);
  const [serverErrors, setServerErrors] = useState<Record<string, Problems>>({});
  const [requestError, setRequestError] = useState("");
  const [removed, setRemoved] = useState<Removed | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const [summaryNonce, setSummaryNonce] = useState(0);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [saved, setSaved] = useState<SavedState | null>(null);
  // Set once everything is recorded; the page leaves (or changes type) after the next render,
  // so the unsaved-changes guard no longer holds it.
  const [done, setDone] = useState<SavedSample[] | null>(null);
  const [question, setQuestion] = useState<SharedQuestion | null>(null);
  const questionRef = useRef<SharedQuestion | null>(null);
  const openQuestion = (next: SharedQuestion | null) => {
    questionRef.current = next;
    setQuestion(next);
  };
  const [densityChoice, setDensityChoice] = useState<"comfortable" | "compact" | null>(null);
  const [autoDensity, setAutoDensity] = useState<"comfortable" | "compact">("comfortable");
  const [savedDraftAt, setSavedDraftAt] = useState<Date | null>(null);
  // The server did not answer a save: the samples may or may not be recorded.
  const [unconfirmed, setUnconfirmed] = useState(false);
  const [confirmResend, setConfirmResend] = useState(false);
  // Counts the saves of this visit that went unanswered, to bring the message into view each time.
  const [unconfirmedNonce, setUnconfirmedNonce] = useState(0);
  const [restoredToCheck, setRestoredToCheck] = useState(false);
  const [goneShared, setGoneShared] = useState<SharedKey[]>([]);
  const [sampledAtIncomplete, setSampledAtIncomplete] = useState(false);

  const master = useMasterData(category);
  const itemType = isItemType(category);
  const items = useItemDetails(
    itemType ? rows.map((r) => r.itemId).filter((id): id is number => typeof id === "number") : [],
    itemType && labMode.kind === "choose",
    itemType
  );

  // Tick every laboratory that has tests, and preselect an only grade, once the item's details arrive.
  useEffect(() => {
    setRows((prev) => {
      let changed = false;
      const next = prev.map((row) => {
        if (typeof row.itemId !== "number") return row;
        const info = items.details[row.itemId];
        let result = row;
        if (info?.labs && row.targetSectionIds === undefined) {
          result = { ...result, targetSectionIds: info.labs.filter((o) => o.testCount > 0).map((o) => o.sectionId) };
        } else if (info?.labs && row.targetSectionIds?.some((id) => !info.labs?.some((o) => o.sectionId === id))) {
          // Only what has a box on the screen may be sent.
          result = { ...result, targetSectionIds: row.targetSectionIds.filter((id) => info.labs?.some((o) => o.sectionId === id)) };
        }
        if (info?.grades && row.gradeOptions === undefined) {
          const gone = Boolean(row.grade) && !info.grades.includes(row.grade as string);
          const kept = gone ? "" : row.grade;
          result = {
            ...result,
            gradeOptions: info.grades,
            grade: info.grades.length === 1 && !kept ? info.grades[0] : kept,
            ...(gone ? { cleared: [...(result.cleared ?? []), "grade"] } : {})
          };
        }
        if (result !== row) changed = true;
        return result;
      });
      return changed ? next : prev;
    });
  }, [items.details, rows]);

  // Pre-fill the shared values from the user's last entry. The server decides whether anything is offered.
  useEffect(() => {
    const controller = new AbortController();
    const settle = () => {
      if (!controller.signal.aborted) setDefaultsFor(category);
    };
    entryDefaultsService
      .get({ context: "receiving", category }, controller.signal)
      .then((res) => {
        if (controller.signal.aborted) return;
        const sampledBy = res.defaults.find((d) => d.field === "sampledBy")?.text;
        const cause = res.defaults.find((d) => d.field === "causeOfTestingId")?.id;
        // A field the user is already filling keeps what is in it, finished or not.
        const free = (key: "sampledBy" | "causeOfTestingId") => !committed.current[key] && !sharedRef.current[key];
        const offered: Partial<SharedValues> = {
          ...(sampledBy && free("sampledBy") ? { sampledBy } : {}),
          ...(cause != null && free("causeOfTestingId") ? { causeOfTestingId: cause } : {})
        };
        committed.current = { ...committed.current, ...offered };
        writeShared(offered);
        setLastEntry(offered);
        settle();
      })
      // A missing default is not an error: the fields simply stay empty.
      .catch(settle);
    return () => controller.abort();
  }, [category, writeShared]);

  const draft = useBenchDraft<{ rows: SampleRow[]; shared: SharedValues; unconfirmed?: boolean }>({
    formKey: "receiving",
    // One draft per type and entrance: a laboratory workspace never offers another's samples.
    recordKey: labMode.kind === "choose" ? category : `${category}@${labMode.code ?? labMode.sectionId}`,
    recordVersion: null,
    title: t("newSample.draftTitle", { category: t(`categories.${category}.label`) }),
    values: { rows, shared, unconfirmed },
    pick: (values) => ({
      rows: values.rows.map(draftRow), shared: { ...values.shared }, ...(values.unconfirmed ? { unconfirmed: true } : {})
    }),
    enabled: defaultsFor === category && !saved && !done
  });

  const typed = rows.filter(hasContent).length;
  const dirty = typed > 0 && !saved && !done;

  useEffect(() => {
    if (!dirty || draft.restoredStartedAt || !draft.storageAvailable) return;
    const timer = setTimeout(() => setSavedDraftAt(new Date()), 400);
    return () => clearTimeout(timer);
  }, [rows, shared, dirty, draft.restoredStartedAt, draft.storageAvailable]);

  useEffect(() => {
    if (!restoredToCheck || master.loading || master.failed) return;
    const checked = dropGone(category, rows, sharedRef.current, master.data);
    setRestoredToCheck(false);
    setRows(checked.rows);
    setGoneShared(checked.goneShared);
    committed.current = checked.shared;
    writeShared(checked.shared);
    void recheckChoices(checked.rows, category, labMode, setRows);
  }, [restoredToCheck, master.loading, master.failed, master.data, category, labMode, rows, writeShared]);

  const context: CheckContext = useMemo(
    () => ({ category, labMode, shared, sharedSampledAtIncomplete: sampledAtIncomplete, t }),
    [category, labMode, shared, sampledAtIncomplete, t]
  );

  const problemsOf = useCallback(
    (row: SampleRow): Problems => ({
      ...(attempted ? saveProblems(row, context) : wrongFields(row, context)),
      ...Object.fromEntries(goneFields(row, context.shared, goneShared).map((f) => [f, t("newSamples.draftValueGone")])),
      ...(row.sampledAtIncomplete || (row.own.sampledAt === undefined && context.sharedSampledAtIncomplete)
        ? { sampledAt: t("newSample.validation.dateIncomplete") }
        : {}),
      ...serverErrors[row.id]
    }),
    [attempted, context, serverErrors, goneShared, t]
  );

  const clearServerError = (rowId: string, fields: string[]) =>
    setServerErrors((prev) => {
      const current = prev[rowId];
      if (!current || !fields.some((f) => f in current)) return prev;
      const next = { ...current };
      fields.forEach((f) => delete next[f]);
      return { ...prev, [rowId]: next };
    });

  const update = useCallback((rowId: string, patch: Partial<SampleRow>) => {
    setRemoved(null);
    setRows((prev) => prev.map((row) => (row.id === rowId ? { ...row, ...patch } : row)));
  }, []);

  // What a change does to the sample's chosen locations and storage.
  const locationEffects = (rowId: string, patch: Partial<SampleRow>): Partial<SampleRow> => {
    const kind = locationKind(category);
    const before = rows.find((r) => r.id === rowId);
    if (!kind || !before) return {};
    const effects: Partial<SampleRow> = {};
    const because = before.choice ? clearedBecause(kind, labMode, before, patch) : null;
    if (because) Object.assign(effects, { choice: undefined, choiceCleared: because });
    else if (patch.choice) effects.choiceCleared = undefined;
    if (patch.storageCondition !== undefined && patch.storageCondition !== "Refrigerator") effects.storageTimeHours = "";
    return effects;
  };

  // "Choose later" empties the choice, the plan ticks and the storage, and offers them back.
  const later = (row: SampleRow): Partial<SampleRow> => ({
    chooseLater: true,
    choice: undefined,
    storageCondition: "",
    storageTimeHours: "",
    choiceCleared: undefined,
    choiceRemoved: undefined,
    undoChoice: row.choice || row.storageCondition
      ? { choice: row.choice, storageCondition: row.storageCondition, storageTimeHours: row.storageTimeHours }
      : undefined
  });

  const chooseLater = (rowId: string, checked: boolean) => {
    const row = rows.find((r) => r.id === rowId);
    if (row) change(rowId, checked ? later(row) : { chooseLater: false, undoChoice: undefined });
  };

  const undoChooseLater = (rowId: string) => {
    const kept = rows.find((r) => r.id === rowId)?.undoChoice;
    if (!kept) return;
    update(rowId, { ...kept, chooseLater: false, undoChoice: undefined });
  };

  const openRows = locationKind(category) ? rows.filter((r) => !r.choice && !r.chooseLater) : [];
  const chooseLaterForRemaining = () => openRows.forEach((row) => change(row.id, later(row)));

  // A changed field loses the server's refusal, and so does the other side of its pair; so does the
  // row's own general refusal.
  const change = (rowId: string, given: Partial<SampleRow>) => {
    const patch = { ...given, ...locationEffects(rowId, given) };
    update(rowId, patch);
    const fields = Object.keys(patch);
    if ("choice" in patch || "chooseLater" in patch)
      fields.push("preparation", "monitoringOccurrenceIds", "storageCondition", "storageTimeHours");
    PAIRS.forEach((pair) => {
      if (pair.some((f) => f in patch)) fields.push(...pair);
    });
    if ("previousProductName" in patch) fields.push("previousProductItemId");
    clearServerError(rowId, [...fields, "_row"]);
    // A refusal for the same batch and control number stands on the other sample too.
    if (!("batchNumber" in patch) && !("controlNumber" in patch)) return;
    const before = rows.find((r) => r.id === rowId);
    if (!before) return;
    rows.filter((r) => r.id !== rowId && lotOf(r) === lotOf(before))
      .forEach((r) => clearServerError(r.id, ["batchNumber", "controlNumber", "_row"]));
  };

  const setOwn = useCallback(<K extends SharedKey>(rowId: string, key: K, value: SharedValues[K] | undefined) => {
    setRemoved(null);
    setRows((prev) =>
      prev.map((row) => {
        if (row.id !== rowId) return row;
        const own = { ...row.own };
        if (value === undefined) delete own[key];
        else own[key] = value;
        return { ...row, own };
      })
    );
    clearServerError(rowId, [key, "_row"]);
  }, []);

  const clearSharedErrors = (key: SharedKey) =>
    setServerErrors((prev) =>
      Object.fromEntries(
        Object.entries(prev).map(([id, problems]) => {
          const next = { ...problems };
          delete next[key];
          delete next._row;
          return [id, next];
        })
      )
    );

  // While typing in the shared box; commitShared then asks whether samples already typed should change.
  const changeShared = useCallback(<K extends SharedKey>(key: K, value: SharedValues[K]) => {
    setRemoved(null);
    writeShared({ [key]: value });
    clearSharedErrors(key);
  }, [writeShared]);

  // Returns true when the user has to answer before the new value may be used.
  const commitShared = <K extends SharedKey>(key: K, value: SharedValues[K]): boolean => {
    // A second report of the same edit (a list choice, then leaving the field) changes nothing.
    if (questionRef.current) return true;
    const from = committed.current[key];
    changeShared(key, value);
    if (from === value) return false;
    const affected = rows.filter((r) => hasContent(r) && r.own[key] === undefined);
    if (!affected.length || from === "" || from === null) {
      committed.current = { ...committed.current, [key]: value };
      return false;
    }
    openQuestion({
      key,
      from,
      to: value,
      rowIds: affected.map((r) => r.id),
      ownCount: rows.filter((r) => r.own[key] !== undefined).length
    });
    return true;
  };

  // A shared value still being typed is finished first. False: a question is open, nothing may be sent.
  const commitPending = () => !sharedKeys(category).some((key) => commitShared(key, sharedRef.current[key]));

  const answerQuestion = (answer: "change" | "newOnly" | "cancel") => {
    if (!question) return;
    const { key, from, to, rowIds } = question;
    if (answer === "cancel") {
      writeShared({ [key]: from });
    } else {
      committed.current = { ...committed.current, [key]: to };
      if (answer === "newOnly") {
        setRows((prev) => prev.map((r) => (rowIds.includes(r.id) ? { ...r, own: { ...r.own, [key]: from } } : r)));
      }
    }
    openQuestion(null);
  };

  const chooseCompactOnce = (count: number) => {
    if (count === COMPACT_FROM_ROWS) setAutoDensity("compact");
  };

  const insertRow = (row: SampleRow) => {
    if (rows.length >= MAX_RECEIVE_ROWS) return null;
    setRows((prev) => (prev.length >= MAX_RECEIVE_ROWS ? prev : [...prev, row]));
    setRemoved(null);
    chooseCompactOnce(rows.length + 1);
    setAnnouncement(t("newSamples.announce.added", { number: rows.length + 1 }));
    return row.id;
  };

  const addRow = () => insertRow(createRow());

  const duplicate = (rowId: string | null) => {
    const source = rows.find((r) => r.id === rowId) ?? rows[rows.length - 1];
    return insertRow(duplicateRow(source));
  };

  const remove = (rowId: string) => {
    const index = rows.findIndex((r) => r.id === rowId);
    if (rows.length <= 1 || index < 0) return;
    const row = rows[index];
    setRows(rows.filter((r) => r.id !== rowId));
    // The sample left alone with this batch and control number is no longer a duplicate.
    if (row.batchNumber?.trim() && row.controlNumber?.trim())
      rows.filter((r) => r.id !== rowId && lotOf(r) === lotOf(row))
        .forEach((r) => clearServerError(r.id, ["batchNumber", "controlNumber", "_row"]));
    setRemoved(hasContent(row) ? { row, index } : null);
    setAnnouncement(t("newSamples.announce.removed", { number: index + 1 }));
  };

  const undoRemove = () => {
    if (!removed) return;
    setRows((prev) => [...prev.slice(0, removed.index), removed.row, ...prev.slice(removed.index)]);
    setRemoved(null);
  };

  // Pasted values by field, starting at one sample, or as new samples after the last.
  const applyPaste = (
    startRowId: string | null, lines: Array<Record<string, string>>, asNew: boolean, visibleIds: string[]
  ) => {
    const targets = pasteTargets(rows.map((r) => r.id), visibleIds, startRowId, lines.length, asNew);
    const next = [...rows];
    lines.forEach((line, offset) => {
      const index = targets[offset];
      if (index >= MAX_RECEIVE_ROWS) return;
      const current = next[index] ?? createRow();
      const { sampledBy, sampledAt, ...fields } = line;
      const kind = locationKind(category);
      const because = kind && current.choice
        ? clearedBecause(kind, labMode, current, fields as Partial<SampleRow>)
        : null;
      next[index] = {
        ...current,
        ...fields,
        ...(because ? { choice: undefined, choiceCleared: because } : {}),
        ...(fields.mfgDate ? { mfgDateIncomplete: false } : {}),
        ...(fields.expDate ? { expDateIncomplete: false } : {}),
        own: { ...current.own, ...(sampledBy ? { sampledBy } : {}), ...(sampledAt ? { sampledAt } : {}) }
      };
    });
    setRows(next);
    setServerErrors({});
    setRemoved(null);
    if (rows.length < COMPACT_FROM_ROWS && next.length >= COMPACT_FROM_ROWS) setAutoDensity("compact");
    setAnnouncement(t("newSamples.announce.pasted", { count: lines.length }));
  };

  const restore = () => {
    const restored = draft.acceptRestore();
    if (!restored?.rows?.length) return;
    const next = restored.rows.map(restoreRow);
    setRows(next);
    if (restored.shared) {
      committed.current = restored.shared;
      writeShared(restored.shared);
    }
    setLastEntry({});
    setUnconfirmed(Boolean(restored.unconfirmed));
    setRestoredToCheck(true);
    if (next.length >= COMPACT_FROM_ROWS) setAutoDensity("compact");
  };

  const attach = async (samples: SavedSample[], files: Record<string, File>) => {
    const failed: Record<string, File> = {};
    for (const sample of samples) {
      const file = files[sample.rowId];
      if (!file) continue;
      try {
        await ReceiveService.uploadSampleDocument(sample.sampleId, file);
      } catch {
        failed[sample.rowId] = file;
      }
    }
    return failed;
  };

  const lineProblems = rows.filter((row) => Object.keys(problemsOf(row)).length > 0);

  const canSave = !saving && !saved && !done && !master.loading && !master.failed && !items.failed && !items.pending;

  // The same check as saving, for the phone's check window.
  const readyToSend = () =>
    rows.every((row) => !Object.keys(saveProblems(row, { ...context, shared: sharedRef.current })).length);

  // confirmed: the user has checked the register after a save the server did not answer.
  const save = async (confirmed = false): Promise<void> => {
    if (savingRef.current || !canSave || !commitPending()) return;
    const values = sharedRef.current;
    setAttempted(true);
    setServerErrors({});
    setRequestError("");
    setRemoved(null);
    if (!readyToSend()) {
      setSummaryNonce((n) => n + 1);
      return;
    }
    if (unconfirmed && !confirmed) {
      setConfirmResend(true);
      return;
    }
    savingRef.current = true;
    setSaving(true);
    const sent = rows;
    try {
      const request = buildBatchRequest(category, sent, values, labMode, items.details);
      let result: BatchReceiveResult;
      try {
        result = await ReceiveService.receiveBatch(request);
      } catch (err: unknown) {
        if (answered(err)) showRefusal(err, sent);
        else {
          setUnconfirmed(true);
          setUnconfirmedNonce((n) => n + 1);
        }
        return;
      }
      // Recorded from here on.
      await afterReceipt(result, sent);
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  // A refusal is an answer of the server that is not a failure on the way or inside it.
  const answered = (err: unknown) => {
    const status = axios.isAxiosError(err) ? err.response?.status : undefined;
    return status !== undefined && status < 500 && status !== 408;
  };

  const showRefusal = (err: unknown, sent: SampleRow[]) => {
    const byRow = errorsByRow(err);
    const top = Object.values(errorsByField(err));
    if (Object.keys(byRow).length || getFieldErrors(err).length) {
      setServerErrors(
        Object.fromEntries(
          Object.entries(byRow).flatMap(([index, fields]) => {
            const row = sent[Number(index)];
            return row ? [[row.id, Object.fromEntries(Object.entries(fields).map(([f, m]) => [uiField(f), m]))]] : [];
          })
        )
      );
      setRequestError(top.join("\n"));
    } else {
      setRequestError(t("newSample.receiveFailed", { message: getErrorMessage(err, t("newSample.unexpectedError")) }));
    }
    setSummaryNonce((n) => n + 1);
  };

  const afterReceipt = async (result: BatchReceiveResult, sent: SampleRow[]) => {
    const samples: SavedSample[] = [...result.samples]
      .sort((a: BatchReceivedSample, b: BatchReceivedSample) => a.row - b.row)
      .map((s) => ({
        sampleId: s.sampleId,
        referenceNumber: s.referenceNumber,
        warnings: s.warnings ?? [],
        rowId: sent[s.row]?.id ?? "",
        ...(locationKind(category) ? { preparationStatus: s.preparationStatus } : {})
      }));
    try {
      await draft.onSubmitted();
    } catch {
      // The samples are recorded; only the copy on this computer is left, and it must not be sent again.
      toast.warning(t("newSamples.draftNotCleared"), { duration: Infinity });
    }
    const files =
      category === "rm"
        ? Object.fromEntries(sent.flatMap((r) => (r.coaFile ? [[r.id, r.coaFile] as const] : [])))
        : {};
    let failed: Record<string, File>;
    try {
      failed = await attach(samples, files);
    } catch {
      failed = files;
    }
    if (Object.keys(failed).length) setSaved({ samples, files: failed });
    else setDone(samples);
  };

  // Sends the certificates that are still missing. The samples themselves are never sent again.
  const retryCertificates = async (): Promise<void> => {
    if (!saved || savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    const failed = await attach(saved.samples, saved.files);
    savingRef.current = false;
    setSaving(false);
    setSaved({ samples: saved.samples, files: failed });
    const left = Object.keys(failed).length;
    setAnnouncement(left ? t("newSample.coaRowFailed") : t("newSamples.announce.uploaded"));
    if (!left) setDone(saved.samples);
  };

  // "Done" after a certificate failure: the samples are recorded as they are.
  const finish = () => {
    if (saved) setDone(saved.samples);
  };

  const resend = () => {
    setConfirmResend(false);
    void save(true);
  };

  const chooseFile = (rowId: string, file: File) =>
    setSaved((prev) => (prev ? { ...prev, files: { ...prev.files, [rowId]: file } } : prev));

  return {
    category, labMode, rows, shared, lastEntry, context, master: master.data, lists: master, items, draft,
    savedDraftAt: dirty ? savedDraftAt : null,
    attempted, serverErrors, requestError, unconfirmed, unconfirmedNonce, confirmResend, resend, cancelResend: () => setConfirmResend(false),
    readyToSend, sampledAtIncomplete, setSampledAtIncomplete, done, finish, canSave, removed, announcement, summaryNonce, saving, saved, question,
    density: densityChoice ?? autoDensity, setDensity: setDensityChoice,
    typed, dirty, problemsOf, lineProblems, update: change, setOwn, changeShared, commitShared, commitPending, answerQuestion,
    lastRowId: rows[rows.length - 1].id, addRow, duplicate, remove, undoRemove, applyPaste, restore, save, retryCertificates, chooseFile,
    sharedKeys: sharedKeys(category),
    chooseLater, undoChooseLater, openRows, chooseLaterForRemaining
  };
}

export type NewSamples = ReturnType<typeof useNewSamples>;
