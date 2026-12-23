import { useState, useEffect, useMemo, useRef } from "react";
import { useReportDialogWrite } from "../../../components/DialogBusyContext";
import {
  Box,
  Typography,
  Stack,
  Button,
  Paper,
  Table,
  TableHead,
  TableRow,
  TableCell,
  TableBody,
  Radio,
  RadioGroup,
  FormControlLabel,
  MenuItem,
  TextField,
  Alert,
  Chip,
  CircularProgress,
  Tabs,
  Tab,
  Tooltip,
  Card,
  CardContent,
  useTheme
} from "@mui/material";
import { visuallyHidden } from "@mui/utils";
import ScienceOutlinedIcon from "@mui/icons-material/ScienceOutlined";
import CheckCircleOutlineIcon from "@mui/icons-material/CheckCircleOutlined";
import WarningAmberOutlinedIcon from "@mui/icons-material/WarningAmberOutlined";
import ArrowForwardIcon from "@mui/icons-material/ArrowForward";
import ArrowBackIcon from "@mui/icons-material/ArrowBack";
import SaveOutlinedIcon from "@mui/icons-material/SaveOutlined";
import PlayArrowIcon from "@mui/icons-material/PlayArrow";
import {
  PathogenTestingSessionDto,
  GrowthObservation,
  ConfirmationResult,
  EligibleLocationForConfirmationDto,
  BatchConfirmatoryPlateReadingInput,
  ConfirmatoryStartDto
} from "../types/pathogenSessionTypes";
import { PathogenSessionService } from "../services/PathogenSessionService";
import { masterDataOptions } from "../../../services/masterDataOptions";
import { brandColors } from "../../../theme";
import { formatLabCalendarDate } from "../../../utils/formatDate";
import { Trans } from "react-i18next";
import { useTranslation } from "../../../i18n";
import { Ltr } from "../../../components/Ltr";
import { PhotoStrip } from "../../../components/photos/PhotoStrip";

interface Props {
  session: PathogenTestingSessionDto;
  onNext: () => void;
  onBack: () => void;
  onUpdated: (updatedSession: PathogenTestingSessionDto) => void;
  // Tells the dialog whether readings are typed but not saved, so it can ask before they are discarded.
  onDirtyChange?: (dirty: boolean) => void;
}

interface PathogenSetupState {
  mediaLots: (number | "")[];
  incubatorId: number | "";
  startDateTime: string;
}

interface ReleasedMediaOption {
  id: number;
  materialId?: number | null;
  lotNumber?: string | null;
  materialName?: string | null;
  mediaTypeName?: string | null;
  expiryDate?: string | null;
}

interface IncubatorOption {
  id: number;
  code?: string | null;
  name?: string | null;
  location?: string | null;
}

function getErrorMessage(err: unknown, fallback: string): string {
  if (err && typeof err === "object") {
    const apiErr = err as { response?: { data?: { message?: string } }; message?: string };
    return apiErr.response?.data?.message ?? apiErr.message ?? fallback;
  }
  return fallback;
}

// Locations as one readable list in the current language ("A, B and C" / "أ وب وج").
function useListFormatter(): (items: string[]) => string {
  const { i18n } = useTranslation();
  return useMemo(() => {
    // Intl.ListFormat is in every supported browser; the project's ES2020 lib typing does not declare it yet.
    const ListFormat = (Intl as unknown as { ListFormat: new (locale: string, options: { style: string; type: string }) => { format(items: string[]): string } }).ListFormat;
    const format = new ListFormat(i18n.language, { style: "long", type: "conjunction" });
    return (items: string[]) => format.format(items);
  }, [i18n.language]);
}

const readingKey = (testOrderId: number, locationId: number, mediumIndex: number) => `${testOrderId}:${locationId}:${mediumIndex}`;

type StoredPlate = NonNullable<PathogenTestingSessionDto["resultMatrix"][number]["confirmatoryPlates"]>[number];

// What a session holds for a location of a test: its plates, by medium index (latest by time when an index holds more
// than one). Taking the session as a parameter lets the screen look at the state a save returned, not the old one.
function storedPlatesOf(sess: PathogenTestingSessionDto, loc: EligibleLocationForConfirmationDto): Map<number, StoredPlate> {
  const plates = sess.resultMatrix
    .find((c) => c.sampleLocationId === loc.locationId && c.testCode === loc.testCode)?.confirmatoryPlates ?? [];
  const byIndex = new Map<number, StoredPlate>();
  for (const plate of [...plates].sort((a, b) => a.recordedAtUtc.localeCompare(b.recordedAtUtc) || a.id - b.id)) {
    byIndex.set(plate.mediumIndex, plate);
  }
  return byIndex;
}

interface OrderCoverage { covered: Set<number>; hasList: boolean; hasStart: boolean; hasOldStart: boolean; open: ConfirmatoryStartDto[] }

// What the server saved about the confirmatory starts of each test order. Nothing is guessed here: a location is
// "covered" only when a start's saved list names it.
function coverageOf(sess: PathogenTestingSessionDto): Map<number, OrderCoverage> {
  const map = new Map<number, OrderCoverage>();
  for (const assigned of sess.assignedTests) {
    const starts = assigned.confirmatoryStarts ?? [];
    const covered = new Set<number>();
    for (const start of starts) {
      if (start.hasLocationList) start.locationIds.forEach((id) => covered.add(id));
    }
    map.set(assigned.testOrderId, {
      covered,
      hasList: starts.some((start) => start.hasLocationList),
      hasStart: starts.length > 0,
      hasOldStart: starts.some((start) => !start.hasLocationList),
      open: starts.filter((start) => start.isOpen)
    });
  }
  return map;
}

const hasStoredSetIn = (sess: PathogenTestingSessionDto, loc: EligibleLocationForConfirmationDto) =>
  Array.from({ length: loc.requiredConfirmatoryMediaCount || 1 }).every((_, idx) => storedPlatesOf(sess, loc).has(idx));

// Locations of a test that a new start may cover, in the given session state.
function startableIn(sess: PathogenTestingSessionDto, locations: EligibleLocationForConfirmationDto[], testOrderId: number) {
  const coverage = coverageOf(sess).get(testOrderId);
  return locations.filter((loc) => !coverage?.covered.has(loc.locationId) && !hasStoredSetIn(sess, loc));
}

export function BatchConfirmatoryPlatingPanel({ session, onNext, onBack, onUpdated, onDirtyChange }: Props) {
  const { t } = useTranslation("testingWorkspace");
  const formatList = useListFormatter();
  const theme = useTheme();
  const [phase, setPhase] = useState<"setup" | "readout">("setup");
  const [activeTab, setActiveTab] = useState(0);

  // Eligible locations from backend gating
  const [eligibleLocations, setEligibleLocations] = useState<EligibleLocationForConfirmationDto[]>([]);
  const [loadingEligible, setLoadingEligible] = useState(true);

  // Lookups
  const [releasedMedia, setReleasedMedia] = useState<ReleasedMediaOption[]>([]);
  const [incubators, setIncubators] = useState<IncubatorOption[]>([]);
  const [loadingLookups, setLoadingLookups] = useState(false);

  // Media Setup state keyed by testCode
  const [setupStateByPathogen, setSetupStateByPathogen] = useState<Record<string, PathogenSetupState>>({});

  // What the analyst typed and has not saved yet, keyed by test order, location and medium index. It is kept apart
  // from what the server stored, so a refresh of the session (for example after another group is started) never
  // overwrites a typed reading.
  const [draft, setDraft] = useState<Record<string, GrowthObservation>>({});
  const phaseChosen = useRef(false);
  const submittingRef = useRef(false);
  const startingRef = useRef(false);
  // The medium the analyst says an old start used, by "test order:position". Never filled in by the screen.
  const [oldStartChoice, setOldStartChoice] = useState<Record<string, number>>({});

  // Optional biochemical observation comment for Detected (+) results
  const [biochemicalComment, setBiochemicalComment] = useState<string>("");

  // Action status
  const [submitting, setSubmitting] = useState(false);
  useReportDialogWrite(submitting);
  const [error, setError] = useState<string | null>(null);
  const [saveSuccess, setSaveSuccess] = useState(false);

  // Load eligible locations from backend
  useEffect(() => {
    let active = true;
    setLoadingEligible(true);
    setError(null);

    PathogenSessionService.getEligibleConfirmations(session.sampleId)
      .then((locations) => {
        if (!active) return;
        setEligibleLocations(locations ?? []);

        // The phase is chosen once, on first mount: a refresh of the session never moves the analyst.
        if (!phaseChosen.current) {
          phaseChosen.current = true;
          const hasStoredReadings = (locations ?? []).some((loc) =>
            session.resultMatrix.some((c) => c.sampleLocationId === loc.locationId && c.testCode === loc.testCode
              && (c.confirmatoryPlates?.length ?? 0) > 0));
          if (hasStoredReadings) setPhase("readout");
        }
      })
      .catch((e: unknown) => {
        if (!active) return;
        setError(getErrorMessage(e, t("pathogenSession.confirmatory.loadEligibleError")));
      })
      .finally(() => {
        if (active) setLoadingEligible(false);
      });

    return () => {
      active = false;
    };
  }, [session.sampleId, session.resultMatrix, t]);

  // What the server stored for a location of a test: its plates, by medium index (latest by time when an index
  // holds more than one).
  const storedPlates = (loc: EligibleLocationForConfirmationDto) => storedPlatesOf(session, loc);

  const requiredMedia = (loc: EligibleLocationForConfirmationDto) => loc.requiredConfirmatoryMediaCount || 1;


  // Load released media lots and incubators
  useEffect(() => {
    setLoadingLookups(true);
    Promise.all([
      masterDataOptions.getReleasedMedia().catch(() => [] as ReleasedMediaOption[]),
      masterDataOptions.getEquipment("Incubator").catch(() => [] as IncubatorOption[])
    ])
      .then(([m, inc]) => {
        setReleasedMedia(m ?? []);
        setIncubators(inc ?? []);
      })
      .finally(() => setLoadingLookups(false));
  }, []);

  // What the server saved about the confirmatory starts of each test order. Nothing is guessed here: a location is
  // "covered" only when a start's saved list names it, and a start without a list (made before the list existed)
  // leaves every eligible location open to reading, as before.
  const coverageByOrder = useMemo(() => coverageOf(session), [session]);

  // Distinct pathogens that have eligible locations
  const eligiblePathogens = useMemo(() => {
    const map = new Map<string, {
      testCode: string;
      testDisplayName: string;
      testOrderId: number;
      requiredMediaCount: number;
      locations: EligibleLocationForConfirmationDto[];
    }>();

    for (const loc of eligibleLocations) {
      if (!map.has(loc.testCode)) {
        map.set(loc.testCode, {
          testCode: loc.testCode,
          testDisplayName: loc.testDisplayName,
          testOrderId: loc.testOrderId,
          requiredMediaCount: loc.requiredConfirmatoryMediaCount || 1, // from Test Master; never by organism (CLAUDE.md Rule 3.2)
          locations: []
        });
      }
      map.get(loc.testCode)!.locations.push(loc);
    }

    // A new start uses the configured count. A location a start already covers shows that start's own count (a record
    // in progress keeps the rule it was started under), so the setup form takes the count of a location no start covers.
    for (const pathogen of map.values()) {
      const open = pathogen.locations.find((loc) => !coverageByOrder.get(pathogen.testOrderId)?.covered.has(loc.locationId));
      pathogen.requiredMediaCount = (open ?? pathogen.locations[0]).requiredConfirmatoryMediaCount || 1;
    }

    return Array.from(map.values());
  }, [eligibleLocations, coverageByOrder]);

  const currentPathogen = eligiblePathogens[activeTab] ?? eligiblePathogens[0];

  // Locations the read-out offers, exactly as the server accepts a reading: a location with a stored plate (it can
  // always be corrected), every eligible location of a test that has an old start without a saved list, and a
  // location a start's saved list names. A location with none of these is not on an incubation yet.
  const readoutLocations = useMemo(
    () =>
      eligibleLocations.filter((loc) => {
        const coverage = coverageByOrder.get(loc.testOrderId);
        const hasStoredReading = session.resultMatrix.some((c) => c.sampleLocationId === loc.locationId && c.testCode === loc.testCode && (c.confirmatoryPlates?.length ?? 0) > 0);
        return hasStoredReading || Boolean(coverage?.hasOldStart) || Boolean(coverage?.covered.has(loc.locationId));
      }),
    [eligibleLocations, coverageByOrder, session.resultMatrix]
  );

  // Locations a new start may cover: eligible ones no start covers yet. While a start of this test order is open
  // no new start is possible, and the screen says why.
  const currentCoverage = currentPathogen ? coverageByOrder.get(currentPathogen.testOrderId) : undefined;
  // A location whose media are all stored cannot go on a new start (the server refuses it), so it is left out.
  const startableLocations = currentPathogen ? startableIn(session, currentPathogen.locations, currentPathogen.testOrderId) : [];
  const hasOpenStart = (currentCoverage?.open.length ?? 0) > 0;
  // An open start made before locations were saved names none; the text must not claim it covers or will close.
  const openStartHasList = currentCoverage?.open.some((start) => start.hasLocationList) ?? false;
  const coveredByOpenStart = (currentPathogen?.locations ?? []).filter((loc) =>
    currentCoverage?.open.some((start) => start.locationIds.includes(loc.locationId)));
  const notOnAStart = readoutLocations.length < eligibleLocations.length
    ? eligibleLocations.filter((loc) => !readoutLocations.includes(loc))
    : [];
  const locationNames = (locs: EligibleLocationForConfirmationDto[]) => formatList(locs.map((l) => l.locationName));
  // Why the Start button is off, always said in words (nothing is just greyed out).
  const startWhyNot: string | null = !currentPathogen
    ? null
    : hasOpenStart && startableLocations.length > 0
      ? (openStartHasList && coveredByOpenStart.length > 0
        ? t("pathogenSession.confirmatory.waitingForOpenStart", { waiting: locationNames(startableLocations), covered: locationNames(coveredByOpenStart) })
        : t("pathogenSession.confirmatory.waitingForOldStart", { waiting: locationNames(startableLocations) }))
      : hasOpenStart
        ? t("pathogenSession.confirmatory.openStartCoversAll")
        : startableLocations.length === 0
          ? t("pathogenSession.confirmatory.allLocationsCovered")
          : null;

  // The confirmatory step window the server resolved from this test's own
  // media in Test Master (0 when none is configured) - never a default.
  const confirmatoryStepWindow = session.assignedTests
    .find((testItem) => testItem.testOrderId === currentPathogen?.testOrderId)
    ?.steps.find((s) => s.stepType === "ConfirmatoryPlating");

  // Initialize setup state for current pathogen (again after a successful start cleared it). When the number of media
  // the server asks for changed while the panel is open, the lots are resized, so no hidden lot is checked or sent.
  const currentSetupExists = currentPathogen
    ? setupStateByPathogen[currentPathogen.testCode]?.mediaLots.length === currentPathogen.requiredMediaCount
    : false;
  useEffect(() => {
    if (!currentPathogen || currentSetupExists) return;

    setSetupStateByPathogen((prev) => {
      const existing = prev[currentPathogen.testCode];

      return {
        ...prev,
        [currentPathogen.testCode]: {
          mediaLots: Array.from({ length: currentPathogen.requiredMediaCount }).map((_, idx) => {
            if (existing) return existing.mediaLots[idx] ?? "";
            if (releasedMedia.length > idx) return releasedMedia[idx].id;
            return "";
          }),
          incubatorId: existing?.incubatorId ?? (incubators.length > 0 ? incubators[0].id : ""),
          startDateTime: existing?.startDateTime ?? new Date().toISOString().slice(0, 16)
        }
      };
    });
  }, [currentPathogen, currentSetupExists, releasedMedia, incubators]);

  // Handle media lot selection change
  const handleMediaLotChange = (testCode: string, mediumIndex: number, mediaLotId: number | "") => {
    setSetupStateByPathogen((prev) => {
      const current = prev[testCode] ?? {
        mediaLots: [],
        incubatorId: "",
        startDateTime: new Date().toISOString().slice(0, 16)
      };
      const lots = [...current.mediaLots];
      lots[mediumIndex] = mediaLotId;
      return {
        ...prev,
        [testCode]: { ...current, mediaLots: lots }
      };
    });
  };

  const handleIncubatorChange = (testCode: string, incubatorId: number | "") => {
    setSetupStateByPathogen((prev) => {
      const current = prev[testCode] ?? {
        mediaLots: [],
        incubatorId: "",
        startDateTime: new Date().toISOString().slice(0, 16)
      };
      return {
        ...prev,
        [testCode]: { ...current, incubatorId }
      };
    });
  };

  const handleStartTimeChange = (testCode: string, startDateTime: string) => {
    setSetupStateByPathogen((prev) => {
      const current = prev[testCode] ?? {
        mediaLots: [],
        incubatorId: "",
        startDateTime: new Date().toISOString().slice(0, 16)
      };
      return {
        ...prev,
        [testCode]: { ...current, startDateTime }
      };
    });
  };

  // Positions whose chosen lot is of a medium already chosen for an earlier position (the server refuses it too).
  const duplicatePositions = (() => {
    if (!currentPathogen) return [] as number[];
    const lots = setupStateByPathogen[currentPathogen.testCode]?.mediaLots ?? [];
    const seen = new Set<number>();
    const duplicates: number[] = [];
    lots.forEach((lotId, idx) => {
      if (!lotId) return;
      const materialId = releasedMedia.find((m) => m.id === lotId)?.materialId ?? lotId;
      if (seen.has(materialId)) duplicates.push(idx);
      seen.add(materialId);
    });
    return duplicates;
  })();

  // Start Shared Confirmatory Setup
  const handleStartConfirmatorySetup = async () => {
    // One start per click: a second click while the first is on its way is ignored.
    if (startingRef.current || !currentPathogen || hasOpenStart || startableLocations.length === 0 || duplicatePositions.length > 0) return;
    const setup = setupStateByPathogen[currentPathogen.testCode];

    if (!setup || setup.mediaLots.some((lot) => !lot) || !setup.incubatorId) {
      setError(t("pathogenSession.confirmatory.selectMediaValidation", { count: currentPathogen.requiredMediaCount }));
      return;
    }

    startingRef.current = true;
    setError(null);
    setSaveSuccess(false);
    setSubmitting(true);

    try {
      const mediaLotsSelected = setup.mediaLots.map((id) => Number(id));
      const materialIds = mediaLotsSelected.map((lotId) => {
        const lot = releasedMedia.find((m) => m.id === lotId);
        return lot?.materialId ?? lotId;
      });

      const updated = await PathogenSessionService.startConfirmatorySetup(session.sampleId, {
        testOrderId: currentPathogen.testOrderId,
        locationIds: startableLocations.map((l) => l.locationId),
        mediaMaterialIds: materialIds,
        mediaLotIds: mediaLotsSelected,
        incubatorEquipmentId: Number(setup.incubatorId),
        incubationStartUtc: setup.startDateTime ? new Date(setup.startDateTime).toISOString() : new Date().toISOString()
      });

      onUpdated(updated);
      // The lots, incubator and start time were for this start only: the next group of this test begins from fresh
      // defaults (a new start time), never from what was typed here. A failed start keeps everything typed.
      setSetupStateByPathogen((prev) => {
        const next = { ...prev };
        delete next[currentPathogen.testCode];
        return next;
      });
      setPhase("readout");
      setSaveSuccess(true);
    } catch (e: unknown) {
      setError(getErrorMessage(e, t("pathogenSession.confirmatory.startSetupError")));
    } finally {
      startingRef.current = false;
      setSubmitting(false);
    }
  };

  // The reading shown for a medium of a location: what was typed, else what the server stored.
  const shownReading = (loc: EligibleLocationForConfirmationDto, mediumIndex: number): GrowthObservation | undefined =>
    draft[readingKey(loc.testOrderId, loc.locationId, mediumIndex)]
    ?? (storedPlates(loc).get(mediumIndex)?.observation as GrowthObservation | undefined);

  // The medium of a reading comes from the server only, in this order: the plate already stored at that position
  // (it keeps its own medium), the media saved with the start that covers the location, and, for a start made
  // before its media were saved, the material of the start's own lot when the test has one medium. For several media
  // the analyst chooses each one (oldStartChoice); the screen never guesses, and the name always comes from the server
  // or from the analyst's own choice, so an expired or used-up lot keeps its name.
  // The start a location's reading belongs to: the one whose saved list names it, else the latest start made before
  // lists were saved (the server accepts every eligible location for such a start).
  const startOf = (loc: EligibleLocationForConfirmationDto): ConfirmatoryStartDto | undefined => {
    const starts = session.assignedTests.find((a) => a.testOrderId === loc.testOrderId)?.confirmatoryStarts ?? [];
    return starts.find((st) => st.hasLocationList && st.locationIds.includes(loc.locationId))
      ?? [...starts].reverse().find((st) => !st.hasLocationList);
  };

  const mediumOf = (loc: EligibleLocationForConfirmationDto, mediumIndex: number): { materialId?: number; name: string | null } => {
    const plate = storedPlates(loc).get(mediumIndex);
    if (plate?.materialId) return { materialId: plate.materialId, name: plate.materialName ?? null };
    const start = startOf(loc);
    const saved = start?.media?.find((m) => m.mediumIndex === mediumIndex);
    if (saved) return { materialId: saved.materialId, name: saved.materialName ?? null };
    if (start && requiredMedia(loc) === 1 && start.lotMaterialId) return { materialId: start.lotMaterialId, name: start.lotMaterialName ?? null };
    const chosen = oldStartChoice[`${loc.testOrderId}:${mediumIndex}`];
    if (chosen !== undefined) return { materialId: chosen, name: chosenMaterialOptions.find((m) => m.materialId === chosen)?.name ?? null };
    return { name: null };
  };

  // Materials the analyst can name for an old start: the released lots on offer, one entry per material.
  const chosenMaterialOptions = useMemo(() => {
    const seen = new Map<number, string>();
    for (const m of releasedMedia) {
      if (m.materialId && !seen.has(m.materialId)) seen.set(m.materialId, m.materialName ?? m.mediaTypeName ?? t("pathogenSession.confirmatory.mediaLotFallback"));
    }
    return Array.from(seen, ([materialId, name]) => ({ materialId, name }));
  }, [releasedMedia, t]);

  // Positions of a start that saved no media where the server cannot tell the medium (a test with several media):
  // the analyst names each one, never preselected. They stay listed after being chosen so the choice can be changed.
  const maxMedia = Math.max(1, ...readoutLocations.map(requiredMedia));
  const unresolvedPositions = (() => {
    const found = new Map<string, { key: string; index: number; testCode: string }>();
    for (const loc of readoutLocations) {
      // A location with a stored plate and no start still offers the read-out; the server cannot tell the medium of
      // its other positions either, so the analyst names them here.
      const start = startOf(loc);
      for (let idx = 0; idx < requiredMedia(loc); idx++) {
        const key = `${loc.testOrderId}:${idx}`;
        if (found.has(key) || storedPlates(loc).has(idx)) continue;
        if (start?.media?.some((m) => m.mediumIndex === idx)) continue;
        if (requiredMedia(loc) === 1 && start?.lotMaterialId) continue;
        found.set(key, { key, index: idx, testCode: loc.testCode });
      }
    }
    return Array.from(found.values());
  })();

  const handleObservationChange = (loc: EligibleLocationForConfirmationDto, mediumIndex: number, obs: GrowthObservation) => {
    const key = readingKey(loc.testOrderId, loc.locationId, mediumIndex);
    const stored = storedPlates(loc).get(mediumIndex)?.observation;
    setDraft((prev) => {
      const next = { ...prev };
      if (stored === obs) delete next[key]; // back to what is stored: nothing to save
      else next[key] = obs;
      return next;
    });
    setSaveSuccess(false);
  };

  // New or changed readings of every location, and which locations have all their media read.
  const pendingSave = (() => {
    const readings: BatchConfirmatoryPlateReadingInput[] = [];
    const savedLocations: EligibleLocationForConfirmationDto[] = [];
    let unresolved = 0;
    for (const loc of readoutLocations) {
      const count = loc.requiredConfirmatoryMediaCount || 1;
      const complete = Array.from({ length: count }).every((_, idx) => shownReading(loc, idx) !== undefined);
      const changed = Array.from({ length: count }).filter((_, idx) => draft[readingKey(loc.testOrderId, loc.locationId, idx)] !== undefined);
      if (!complete || changed.length === 0) continue;
      const rows: BatchConfirmatoryPlateReadingInput[] = [];
      for (let idx = 0; idx < count; idx++) {
        const obs = draft[readingKey(loc.testOrderId, loc.locationId, idx)];
        if (obs === undefined) continue;
        const { materialId } = mediumOf(loc, idx);
        if (materialId === undefined) { unresolved++; continue; }
        rows.push({ locationPathogenObservationId: loc.primaryObservationId, mediumIndex: idx, materialId, observation: obs });
      }
      readings.push(...rows);
      savedLocations.push(loc);
    }
    return { readings, savedLocations, unresolved };
  })();

  const dirty = Object.keys(draft).length > 0 || biochemicalComment.trim() !== "";
  useEffect(() => {
    onDirtyChange?.(dirty);
    return () => onDirtyChange?.(false);
  }, [dirty, onDirtyChange]);
  useEffect(() => {
    if (!dirty) return undefined;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  // Calculate real-time agreement for a location
  const getAgreementForLocation = (location: EligibleLocationForConfirmationDto): {
    result: ConfirmationResult | null;
    isComplete: boolean;
    conformingCount: number;
    nonConformingCount: number;
    noGrowthCount: number;
  } => {
    const count = requiredMedia(location);
    const obsList: GrowthObservation[] = [];

    for (let idx = 0; idx < count; idx++) {
      const val = shownReading(location, idx);
      if (val) obsList.push(val);
    }

    const isComplete = obsList.length === count;
    if (!isComplete) {
      return { result: null, isComplete: false, conformingCount: 0, nonConformingCount: 0, noGrowthCount: 0 };
    }

    const conforming = obsList.filter((o) => o === GrowthObservation.GrowthConforming).length;
    const nonConforming = obsList.filter((o) => o === GrowthObservation.GrowthNonConforming).length;
    const noGrowth = obsList.filter((o) => o === GrowthObservation.NoGrowth).length;

    let result: ConfirmationResult;
    if (conforming === count) {
      result = ConfirmationResult.Detected;
    } else if (nonConforming + noGrowth === count) {
      result = ConfirmationResult.NotDetected;
    } else {
      result = ConfirmationResult.Inconclusive;
    }

    return {
      result,
      isComplete: true,
      conformingCount: conforming,
      nonConformingCount: nonConforming,
      noGrowthCount: noGrowth
    };
  };

  // Agreement summary statistics across the locations the read-out offers
  const stats = (() => {
    let detected = 0;
    let notDetected = 0;
    let inconclusive = 0;
    let pending = 0;

    for (const loc of readoutLocations) {
      const agr = getAgreementForLocation(loc);
      if (!agr.isComplete) {
        pending++;
      } else if (agr.result === ConfirmationResult.Detected) {
        detected++;
      } else if (agr.result === ConfirmationResult.NotDetected) {
        notDetected++;
      } else if (agr.result === ConfirmationResult.Inconclusive) {
        inconclusive++;
      }
    }

    return { total: readoutLocations.length, detected, notDetected, inconclusive, pending };
  })();

  const canSave = pendingSave.readings.length > 0 && pendingSave.unresolved === 0;
  // A note typed alone is unsaved work, so the form stays "unsaved" and says why Save is off: the note travels with a reading.
  const saveWhyNot = pendingSave.unresolved > 0
    ? t("pathogenSession.confirmatory.mediumNotRecorded")
    : pendingSave.readings.length === 0
      ? (biochemicalComment.trim() !== "" && Object.keys(draft).length === 0
        ? t("pathogenSession.confirmatory.commentNeedsReading")
        : t("pathogenSession.confirmatory.nothingNewComplete"))
      : null;

  // Save the readings of every location whose media are all read; the others stay as typed.
  const handleSaveConfirmatoryReadings = async () => {
    if (submittingRef.current || !canSave) return;
    submittingRef.current = true;
    setSaveSuccess(false);
    setError(null);
    setSubmitting(true);

    try {
      const updated = await PathogenSessionService.saveConfirmatoryReadings(session.sampleId, {
        readings: pendingSave.readings,
        biochemicalComment: biochemicalComment.trim() || undefined
      });

      // What was saved is no longer a draft; what is still being typed for other locations stays.
      setDraft((prev) => {
        const next = { ...prev };
        for (const reading of pendingSave.readings) {
          const loc = pendingSave.savedLocations.find((l) => l.primaryObservationId === reading.locationPathogenObservationId);
          if (loc) delete next[readingKey(loc.testOrderId, loc.locationId, reading.mediumIndex)];
        }
        return next;
      });
      setBiochemicalComment(""); // the note is saved with this save; it is not sent again with the next one
      onUpdated(updated);
      setSaveSuccess(true);

      // Go on to Review & Complete only when no location is left to start or to read; otherwise stay here and,
      // when waiting locations can now start, offer the setup. Both decisions use the state the save returned.
      const stillOpen = eligibleLocations.some((loc) => !hasStoredSetIn(updated, loc));
      const returnedCoverage = coverageOf(updated);
      const canStartNow = (p: (typeof eligiblePathogens)[number]) =>
        startableIn(updated, p.locations, p.testOrderId).length > 0 && (returnedCoverage.get(p.testOrderId)?.open.length ?? 0) === 0;
      // The setup is offered for a test this save worked on (its start may just have closed), not only the active tab.
      const savedCodes = new Set(pendingSave.savedLocations.map((l) => l.testCode));
      const offered = eligiblePathogens.findIndex((p) => savedCodes.has(p.testCode) && canStartNow(p));
      if (!stillOpen) onNext();
      else if (offered >= 0) { setActiveTab(offered); setPhase("setup"); }
      else if (currentPathogen && canStartNow(currentPathogen)) setPhase("setup");
    } catch (e: unknown) {
      setError(getErrorMessage(e, t("pathogenSession.confirmatory.saveReadingsError")));
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  // If no locations are eligible for confirmation (100% negative primary observations)
  if (!loadingEligible && eligibleLocations.length === 0) {
    return (
      <Paper sx={{ p: 4, textAlign: "center", borderRadius: 2, border: "1px solid", borderColor: "divider" }}>
        <CheckCircleOutlineIcon sx={{ fontSize: 48, color: theme.custom.status.notDetected.text, mb: 1.5 }} />
        <Typography sx={{ fontSize: 18, fontWeight: 800, color: "text.primary", mb: 1 }}>
          {t("pathogenSession.confirmatory.notRequiredTitle")}
        </Typography>
        <Typography sx={{ fontSize: 13, color: "text.secondary", maxWidth: 600, mx: "auto", mb: 3 }}>
          <Trans
            i18nKey="pathogenSession.confirmatory.notRequiredDesc"
            ns="testingWorkspace"
            components={{ strong: <strong /> }}
          />
        </Typography>
        <Stack direction="row" spacing={2} sx={{
          justifyContent: "center"
        }}>
          <Button variant="outlined" disabled={submitting} onClick={onBack}>
            {t("pathogenSession.confirmatory.backToPrimaryMatrix")}
          </Button>
          <Button variant="contained" color="success" disabled={submitting} endIcon={<ArrowForwardIcon />} onClick={onNext}>
            {t("pathogenSession.confirmatory.proceedToReview")}
          </Button>
        </Stack>
      </Paper>
    );
  }

  return (
    <Stack spacing={2.5}>
      {/* Top Banner */}
      <Paper sx={{ p: 2.5, borderRadius: 2, border: "1px solid", borderColor: theme.custom.status.purple.border, bgcolor: theme.custom.status.purple.bg }}>
        <Stack
          direction={{ xs: "column", sm: "row" }}
          spacing={2}
          sx={{
            justifyContent: "space-between",
            alignItems: { sm: "center" }
          }}>
          <Box>
            <Stack
              direction="row"
              spacing={1.5}
              sx={{
                alignItems: "center",
                mb: 0.75
              }}>
              <Typography sx={{ fontSize: 16, fontWeight: 800, color: "text.primary" }}>
                {t("pathogenSession.confirmatory.title")}
              </Typography>
              <Chip
                label={
                  <Trans
                    i18nKey="pathogenSession.confirmatory.flaggedLocationsChip"
                    ns="testingWorkspace"
                    values={{ count: eligibleLocations.length }}
                    components={{ ltr: <Ltr>{null}</Ltr> }}
                  />
                }
                size="small"
                sx={{ bgcolor: theme.custom.status.detected.bg, color: theme.custom.status.detected.text, fontWeight: 700 }}
              />
            </Stack>
            <Typography sx={{ fontSize: 12, color: "text.secondary" }}>
              {t("pathogenSession.confirmatory.subtitle")}
            </Typography>
          </Box>

          <Stack direction="row" spacing={1.5} sx={{
            alignItems: "center"
          }}>
            <Button
              variant={phase === "setup" ? "contained" : "outlined"}
              size="small"
              aria-pressed={phase === "setup"}
              onClick={() => setPhase("setup")}
              sx={{ fontWeight: 700 }}
            >
              {t("pathogenSession.confirmatory.phaseSetup")}
            </Button>
            <Button
              variant={phase === "readout" ? "contained" : "outlined"}
              size="small"
              aria-pressed={phase === "readout"}
              onClick={() => setPhase("readout")}
              sx={{ fontWeight: 700 }}
            >
              {t("pathogenSession.confirmatory.phaseReadout")}
            </Button>
          </Stack>
        </Stack>
      </Paper>

      {error && <Alert severity="error" onClose={() => setError(null)}>{error}</Alert>}
      {saveSuccess && (
        <Alert severity="success" onClose={() => setSaveSuccess(false)}>
          {t("pathogenSession.confirmatory.saveSuccess")}
        </Alert>
      )}

      {/* Pathogen Tabs (if multiple pathogens have growth) */}
      {eligiblePathogens.length > 1 && phase === "setup" && (
        <Tabs
          aria-label={t("pathogenSession.confirmatory.tabsLabel")}
          value={activeTab}
          onChange={(_, val) => setActiveTab(val)}
          sx={{
            borderBottom: "1px solid",
            borderBottomColor: "divider",
            "& .MuiTab-root": { fontWeight: 700, textTransform: "none", fontSize: 13 }
          }}
        >
          {eligiblePathogens.map((p) => (
            <Tab
              key={p.testCode}
              label={
                <Stack direction="row" spacing={1} sx={{
                  alignItems: "center"
                }}>
                  <span>{p.testDisplayName} (<Ltr>{p.testCode}</Ltr>)</span>
                  <Chip
                    label={
                      <Trans
                        i18nKey="pathogenSession.confirmatory.tabLocationCount"
                        ns="testingWorkspace"
                        values={{ count: p.locations.length }}
                        components={{ ltr: <Ltr>{null}</Ltr> }}
                      />
                    }
                    size="small"
                    sx={{ fontSize: 12, height: 20 }}
                  />
                </Stack>
              }
            />
          ))}
        </Tabs>
      )}

      {/* PHASE 1: SHARED MEDIA SETUP FORM */}
      {phase === "setup" && currentPathogen && (
        <Paper sx={{ p: 3, borderRadius: 2, border: "1px solid", borderColor: "divider" }}>
          <Stack
            direction="row"
            spacing={1.5}
            sx={{
              alignItems: "center",
              mb: 2
            }}>
            <Box
              sx={{
                width: 36,
                height: 36,
                borderRadius: 1.5,
                bgcolor: brandColors.sectionTitle,
                color: "common.white",
                display: "flex",
                alignItems: "center",
                justifyContent: "center"
              }}
            >
              <ScienceOutlinedIcon sx={{ fontSize: 20 }} />
            </Box>
            <Box>
              <Typography sx={{ fontSize: 15, fontWeight: 800, color: "text.primary" }}>
                {t("pathogenSession.confirmatory.setupTitle", { testName: currentPathogen.testDisplayName })}
              </Typography>
              <Typography sx={{ fontSize: 12, color: "text.secondary" }}>
                <Trans
                  i18nKey="pathogenSession.confirmatory.setupSubtitle"
                  ns="testingWorkspace"
                  values={{ count: currentPathogen.requiredMediaCount, testCode: currentPathogen.testCode }}
                  components={{ ltr: <Ltr>{null}</Ltr> }}
                />
              </Typography>
            </Box>
          </Stack>

          <Box sx={{ p: 2, mb: 3, bgcolor: "background.default", borderRadius: 2, border: "1px solid", borderColor: "divider" }}>
            <Typography sx={{ fontSize: 12, fontWeight: 700, color: "text.secondary", mb: 1 }}>
              <Trans
                i18nKey="pathogenSession.confirmatory.flaggedSamplingLocationsHeading"
                ns="testingWorkspace"
                values={{ count: startableLocations.length }}
                components={{ ltr: <Ltr>{null}</Ltr> }}
              />
            </Typography>
            <Stack direction="row" spacing={1} useFlexGap sx={{
              flexWrap: "wrap"
            }}>
              {startableLocations.map((loc) => (
                <Chip
                  key={loc.locationId}
                  label={`${loc.locationName} (${loc.growthObservationDisplay})`}
                  size="small"
                  sx={{
                    bgcolor: loc.growthObservation === GrowthObservation.GrowthConforming ? theme.custom.status.detected.bg : theme.custom.status.action.bg,
                    color: loc.growthObservation === GrowthObservation.GrowthConforming ? theme.custom.status.detected.text : theme.custom.status.action.text,
                    fontWeight: 600
                  }}
                />
              ))}
            </Stack>
          </Box>

          {startWhyNot && (
            <Alert severity="info" sx={{ mb: 2 }} id="confirmatory-start-why" role="status">
              {startWhyNot}
            </Alert>
          )}

          {loadingLookups ? (
            <Box sx={{ display: "flex", justifyContent: "center", p: 4 }}>
              <CircularProgress size={32} />
            </Box>
          ) : (
            <Box
              sx={{
                display: "grid",
                gridTemplateColumns: { xs: "1fr", sm: "repeat(2, 1fr)" },
                gap: 2.5
              }}
            >
              {/* Media Lot Selectors for N media */}
              {Array.from({ length: currentPathogen.requiredMediaCount }).map((_, idx) => {
                const setup = setupStateByPathogen[currentPathogen.testCode];
                const selectedLotId = setup?.mediaLots[idx] ?? "";

                return (
                  <TextField
                    key={idx}
                    id={`confirmatory-lot-${idx}`}
                    select
                    label={t("pathogenSession.confirmatory.mediumLotLabel", { index: idx + 1 })}
                    value={selectedLotId}
                    onChange={(e) => handleMediaLotChange(currentPathogen.testCode, idx, Number(e.target.value))}
                    error={duplicatePositions.includes(idx)}
                    helperText={duplicatePositions.includes(idx)
                      ? t("pathogenSession.confirmatory.duplicateMaterial", { number: idx + 1 })
                      : t("pathogenSession.confirmatory.mediumLotHelper", { index: idx + 1 })}
                    fullWidth
                    size="small"
                  >
                    {releasedMedia.map((m) => (
                      <MenuItem key={m.id} value={m.id}>
                        {t("pathogenSession.confirmatory.mediaLotOption", {
                          lotNumber: m.lotNumber ?? "—",
                          material: m.materialName ?? m.mediaTypeName ?? t("pathogenSession.confirmatory.mediaLotFallback"),
                          expiry: formatLabCalendarDate(m.expiryDate ?? "")
                        })}
                      </MenuItem>
                    ))}
                  </TextField>
                );
              })}

              {/* Incubator Selector */}
              <TextField
                select
                label={t("pathogenSession.confirmatory.incubatorLabel")}
                value={setupStateByPathogen[currentPathogen.testCode]?.incubatorId ?? ""}
                onChange={(e) => handleIncubatorChange(currentPathogen.testCode, Number(e.target.value))}
                helperText={t("pathogenSession.confirmatory.incubatorHelper")}
                fullWidth
                size="small"
              >
                {incubators.map((inc) => (
                  <MenuItem key={inc.id} value={inc.id}>
                    {t("pathogenSession.confirmatory.incubatorOption", {
                      code: inc.code ?? "—",
                      name: inc.name ?? t("pathogenSession.confirmatory.incubatorFallback"),
                      location: inc.location ?? t("pathogenSession.confirmatory.labFallback")
                    })}
                  </MenuItem>
                ))}
              </TextField>

              {/* Incubation Start Time */}
              <TextField
                label={t("pathogenSession.confirmatory.startTimeLabel")}
                type="datetime-local"
                value={setupStateByPathogen[currentPathogen.testCode]?.startDateTime ?? ""}
                onChange={(e) => handleStartTimeChange(currentPathogen.testCode, e.target.value)}
                helperText={t("pathogenSession.confirmatory.startTimeHelper")}
                fullWidth
                size="small"
                slotProps={{
                  inputLabel: { shrink: true },
                  htmlInput: { dir: "ltr" }
                }}
              />

              {/* Read-only Incubation Duration from Test Master */}
              <Box sx={{ p: 1.5, backgroundColor: "background.default", borderRadius: 1.5, border: "1px solid", borderColor: "divider", gridColumn: { xs: "1", sm: "span 2" } }}>
                <Typography variant="caption" sx={{ color: "text.secondary", display: "block" }}>
                  {t("pathogenSession.confirmatory.incubationDurationTitle")}
                </Typography>
                <Typography variant="body2" sx={{ fontWeight: 700, color: confirmatoryStepWindow && confirmatoryStepWindow.incubationMaxHours > 0 ? "text.primary" : "error.main" }}>
                  {confirmatoryStepWindow && confirmatoryStepWindow.incubationMaxHours > 0 ? (
                    <Trans
                      i18nKey="pathogenSession.confirmatory.incubationDurationRange"
                      ns="testingWorkspace"
                      values={{
                        min: confirmatoryStepWindow.incubationMinHours,
                        max: confirmatoryStepWindow.incubationMaxHours
                      }}
                      components={{ ltr: <Ltr>{null}</Ltr> }}
                    />
                  ) : (
                    t("pathogenSession.confirmatory.notConfigured")
                  )}
                </Typography>
                <Typography variant="caption" sx={{ color: "text.secondary" }}>
                  {t("pathogenSession.confirmatory.incubationDurationHelper")}
                </Typography>
              </Box>
            </Box>
          )}

          <Stack
            direction="row"
            spacing={2}
            sx={{
              justifyContent: "flex-end",
              mt: 3
            }}>
            <Button variant="outlined" startIcon={<ArrowBackIcon />} disabled={submitting} onClick={onBack}>
              {t("pathogenSession.confirmatory.backToPrimaryMatrix")}
            </Button>
            <Button
              variant="contained"
              color="primary"
              startIcon={submitting ? <CircularProgress size={16} color="inherit" /> : <PlayArrowIcon />}
              onClick={handleStartConfirmatorySetup}
              disabled={submitting || loadingLookups || hasOpenStart || startableLocations.length === 0 || duplicatePositions.length > 0}
              aria-busy={submitting}
              aria-describedby={duplicatePositions.length > 0 ? `confirmatory-lot-${duplicatePositions[0]}-helper-text` : startWhyNot ? "confirmatory-start-why" : undefined}
              sx={{ px: 3, fontWeight: 700 }}
            >
              {submitting ? t("pathogenSession.confirmatory.startingIncubation") : t("pathogenSession.confirmatory.startIncubationButton")}
            </Button>
          </Stack>
        </Paper>
      )}

      {/* PHASE 2: PLATE OBSERVATION READOUT GRID */}
      {phase === "readout" && (
        <Stack spacing={2.5}>
          {/* Agreement Stats Bar */}
          <Paper sx={{ p: 2, borderRadius: 2, border: "1px solid", borderColor: theme.custom.status.purple.border, bgcolor: theme.custom.status.purple.bg }}>
            <Stack
              direction={{ xs: "column", md: "row" }}
              spacing={2}
              sx={{
                justifyContent: "space-between",
                alignItems: { md: "center" }
              }}>
              <Stack useFlexGap
                direction="row"
                spacing={1.5}
                sx={{
                  alignItems: "center",
                  flexWrap: "wrap"
                }}>
                <Typography sx={{ fontSize: 14, fontWeight: 800, color: "text.primary" }}>
                  {t("pathogenSession.confirmatory.agreementStatusTitle")}
                </Typography>
                <Chip
                  label={
                    <Trans
                      i18nKey="pathogenSession.confirmatory.detectedChip"
                      ns="testingWorkspace"
                      values={{ count: stats.detected }}
                      components={{ ltr: <Ltr>{null}</Ltr> }}
                    />
                  }
                  size="small"
                  sx={{ bgcolor: stats.detected > 0 ? theme.custom.status.detected.bg : theme.custom.status.pending.bg, color: stats.detected > 0 ? theme.custom.status.detected.text : theme.custom.status.pending.text, fontWeight: 700 }}
                />
                <Chip
                  label={
                    <Trans
                      i18nKey="pathogenSession.confirmatory.notDetectedChip"
                      ns="testingWorkspace"
                      values={{ count: stats.notDetected }}
                      components={{ ltr: <Ltr>{null}</Ltr> }}
                    />
                  }
                  size="small"
                  sx={{ bgcolor: stats.notDetected > 0 ? theme.custom.status.notDetected.bg : theme.custom.status.pending.bg, color: stats.notDetected > 0 ? theme.custom.status.notDetected.text : theme.custom.status.pending.text, fontWeight: 700 }}
                />
                {stats.inconclusive > 0 && (
                  <Chip
                    icon={<WarningAmberOutlinedIcon sx={{ fontSize: 13 }} />}
                    label={
                      <Trans
                        i18nKey="pathogenSession.confirmatory.inconclusiveChip"
                        ns="testingWorkspace"
                        values={{ count: stats.inconclusive }}
                        components={{ ltr: <Ltr>{null}</Ltr> }}
                      />
                    }
                    size="small"
                    sx={{ bgcolor: theme.custom.status.action.bg, color: theme.custom.status.action.text, fontWeight: 700 }}
                  />
                )}
                {stats.pending > 0 && (
                  <Chip
                    label={
                      <Trans
                        i18nKey="pathogenSession.confirmatory.pendingReadsChip"
                        ns="testingWorkspace"
                        values={{ count: stats.pending }}
                        components={{ ltr: <Ltr>{null}</Ltr> }}
                      />
                    }
                    size="small"
                    sx={{ bgcolor: theme.custom.status.pending.bg, color: theme.custom.status.pending.text, fontWeight: 600 }}
                  />
                )}
              </Stack>

              <Stack direction="row" spacing={1.5}>
                <Button variant="outlined" size="small" onClick={() => setPhase("setup")}>
                  {t("pathogenSession.confirmatory.modifySetup")}
                </Button>
                <Button
                  variant="contained"
                  color="primary"
                  startIcon={submitting ? <CircularProgress size={16} color="inherit" /> : <SaveOutlinedIcon />}
                  onClick={handleSaveConfirmatoryReadings}
                  disabled={submitting || !canSave}
                  aria-busy={submitting}
                  aria-describedby={saveWhyNot ? "confirmatory-save-why" : undefined}
                  sx={{ px: 2.5, fontWeight: 700 }}
                >
                  {submitting ? t("pathogenSession.confirmatory.savingReadings") : t("pathogenSession.confirmatory.saveReadingsContinue")}
                </Button>
              </Stack>
            </Stack>
          </Paper>

          {saveWhyNot && (
            <Alert severity="info" id="confirmatory-save-why" role="status">{saveWhyNot}</Alert>
          )}
          {unresolvedPositions.length > 0 && (
            <Paper sx={{ p: 2, borderRadius: 2, border: "1px solid", borderColor: "divider" }}>
              <Typography sx={{ fontSize: 13, fontWeight: 800, mb: 0.5 }}>{t("pathogenSession.confirmatory.oldStartMediumTitle")}</Typography>
              <Typography sx={{ fontSize: 12, color: "text.secondary", mb: 1.5 }}>{t("pathogenSession.confirmatory.oldStartMediumHint")}</Typography>
              <Stack direction={{ xs: "column", sm: "row" }} spacing={2} useFlexGap sx={{ flexWrap: "wrap" }}>
                {unresolvedPositions.map((pos) => (
                  <TextField
                    key={pos.key}
                    select
                    size="small"
                    label={t("pathogenSession.confirmatory.oldStartMediumLabel", { number: pos.index + 1, test: pos.testCode })}
                    value={oldStartChoice[pos.key] ?? ""}
                    onChange={(e) => setOldStartChoice((prev) => ({ ...prev, [pos.key]: Number(e.target.value) }))}
                    sx={{ minWidth: 260 }}
                  >
                    {chosenMaterialOptions.map((m) => (
                      <MenuItem key={m.materialId} value={m.materialId}>{m.name}</MenuItem>
                    ))}
                  </TextField>
                ))}
              </Stack>
            </Paper>
          )}
          {notOnAStart.length > 0 && (
            <Alert severity="info">
              {t("pathogenSession.confirmatory.notStartedYet", { locations: locationNames(notOnAStart) })}
            </Alert>
          )}

          {/* Plate Observation Table */}
          <Paper sx={{ border: "1px solid", borderColor: "divider", borderRadius: 2, overflow: "hidden" }}>
            <Box sx={{ maxHeight: 520, overflow: "auto" }}>
              <Table size="small" stickyHeader aria-label={t("pathogenSession.confirmatory.tableLabel")}>
                <TableHead>
                  <TableRow>
                    <TableCell sx={{ position: "sticky", insetInlineStart: 0, zIndex: 3, bgcolor: theme.custom.chrome.tableHeaderBg, color: theme.custom.chrome.tableHeaderText, fontWeight: 800, minWidth: 220, borderInlineEnd: "2px solid", borderInlineEndColor: "divider" }}>
                      <Trans
                        i18nKey="pathogenSession.confirmatory.samplingLocationHeader"
                        ns="testingWorkspace"
                        values={{ count: readoutLocations.length }}
                        components={{ ltr: <Ltr>{null}</Ltr> }}
                      />
                    </TableCell>
                    <TableCell align="center" sx={{ bgcolor: "background.default", fontWeight: 800, minWidth: 140 }}>
                      {t("pathogenSession.confirmatory.primaryReadingHeader")}
                    </TableCell>

                    {/* Medium Columns based on max required media count */}
                    {Array.from({ length: maxMedia }).map((_, medIdx) => (
                      <TableCell
                        key={medIdx}
                        align="center"
                        sx={{ bgcolor: theme.custom.status.purple.bg, fontWeight: 800, minWidth: 260, borderInlineEnd: "1px solid", borderInlineEndColor: "divider" }}
                      >
                        <Typography sx={{ fontSize: 13, fontWeight: 800, color: theme.palette.primary.main }}>
                          <Trans
                            i18nKey="pathogenSession.confirmatory.mediumColTitle"
                            ns="testingWorkspace"
                            values={{ index: medIdx + 1 }}
                            components={{ ltr: <Ltr>{null}</Ltr> }}
                          />
                        </Typography>
                        <Typography sx={{ fontSize: 12, color: "text.secondary" }}>
                          {t("pathogenSession.confirmatory.mediumColSubtitle")}
                        </Typography>
                      </TableCell>
                    ))}

                    <TableCell align="center" sx={{ bgcolor: "background.default", fontWeight: 800, minWidth: 160 }}>
                      {t("pathogenSession.confirmatory.agreementEvaluationHeader")}
                    </TableCell>
                  </TableRow>
                </TableHead>

                <TableBody>
                  {readoutLocations.map((loc, idx) => {
                    const agr = getAgreementForLocation(loc);
                    const reqCount = loc.requiredConfirmatoryMediaCount || 1;
                    const confirmatoryStep = session.assignedTests
                      .find((testItem) => testItem.testOrderId === loc.testOrderId)
                      ?.steps.find((s) => s.stepType === "ConfirmatoryPlating");

                    const savedConfirmation = session.resultMatrix.find((cell) =>
                      cell.sampleLocationId === loc.locationId && cell.testCode === loc.testCode
                    );
                    const confirmatoryReadingRecorded = Boolean(savedConfirmation?.confirmatoryPlates?.length)
                      || savedConfirmation?.confirmationStatus === "Completed";

                    return (
                      <TableRow key={loc.primaryObservationId} hover sx={{ bgcolor: idx % 2 === 0 ? "background.paper" : "background.default" }}>
                        {/* Sticky Location Name Column */}
                        <TableCell component="th" scope="row" sx={{ position: "sticky", insetInlineStart: 0, zIndex: 2, bgcolor: idx % 2 === 0 ? "background.paper" : "background.default", fontWeight: 700, borderInlineEnd: "2px solid", borderInlineEndColor: "divider" }}>
                          <Typography sx={{ fontSize: 13, fontWeight: 700, color: "text.primary" }}>
                            {loc.locationName}
                          </Typography>
                          <Typography sx={{ fontSize: 12, color: "text.secondary" }}>
                            {loc.testDisplayName} (<Ltr>{loc.testCode}</Ltr>)
                          </Typography>
                          {confirmatoryStep?.stepName.trim() && (
                            <Box sx={{ mt: 1 }}>
                              <PhotoStrip
                                compact
                                target={{ targetType: "Location", targetId: loc.locationId, stepName: confirmatoryStep.stepName }}
                                photoRequired={Boolean(confirmatoryStep.photoRequired)}
                                requireAddedLaterReason={confirmatoryReadingRecorded}
                              />
                            </Box>
                          )}
                        </TableCell>

                        {/* Primary Reading Badge */}
                        <TableCell align="center">
                          <Chip
                            label={loc.growthObservationDisplay}
                            size="small"
                            sx={{
                              fontSize: 12,
                              fontWeight: 700,
                              bgcolor: loc.growthObservation === GrowthObservation.GrowthConforming ? theme.custom.status.detected.bg : theme.custom.status.action.bg,
                              color: loc.growthObservation === GrowthObservation.GrowthConforming ? theme.custom.status.detected.text : theme.custom.status.action.text
                            }}
                          />
                        </TableCell>

                        {/* Medium Observation Radios */}
                        {Array.from({ length: reqCount }).map((_, medIdx) => {
                          const val = shownReading(loc, medIdx) ?? "";
                          const medium = mediumOf(loc, medIdx);

                          return (
                            <TableCell key={medIdx} align="center" sx={{ borderInlineEnd: "1px solid", borderInlineEndColor: "divider" }}>
                              <Typography sx={{ fontSize: 12, color: "text.secondary", mb: 0.5 }}>
                                {medium.name
                                  ? t("pathogenSession.confirmatory.mediumLabel", { number: medIdx + 1, name: medium.name })
                                  : t("pathogenSession.confirmatory.mediumUnknown", { number: medIdx + 1 })}
                              </Typography>
                              <RadioGroup
                                row
                                value={val}
                                onChange={(e) => handleObservationChange(loc, medIdx, e.target.value as GrowthObservation)}
                                aria-label={t("pathogenSession.confirmatory.radioGroupLabel", {
                                  location: loc.locationName,
                                  test: loc.testDisplayName,
                                  medium: medium.name
                                    ? t("pathogenSession.confirmatory.mediumLabel", { number: medIdx + 1, name: medium.name })
                                    : t("pathogenSession.confirmatory.mediumUnknown", { number: medIdx + 1 })
                                })}
                                sx={{ justifyContent: "center", gap: 1 }}
                              >
                                <FormControlLabel
                                  value={GrowthObservation.NoGrowth}
                                  control={<Radio size="small" sx={{ color: theme.custom.status.notDetected.text, "&.Mui-checked": { color: theme.custom.status.notDetected.text } }} />}
                                  label={<Typography sx={{ fontSize: 12, fontWeight: 600, color: theme.custom.status.notDetected.text }}>{t("pathogenSession.confirmatory.radioNoGrowth")}</Typography>}
                                />
                                <FormControlLabel
                                  value={GrowthObservation.GrowthNonConforming}
                                  control={<Radio size="small" sx={{ color: theme.custom.status.inconclusive.text, "&.Mui-checked": { color: theme.custom.status.inconclusive.text } }} />}
                                  label={<Typography sx={{ fontSize: 12, fontWeight: 600, color: theme.custom.status.inconclusive.text }}>{t("pathogenSession.confirmatory.radioNonConf")}</Typography>}
                                />
                                <FormControlLabel
                                  value={GrowthObservation.GrowthConforming}
                                  control={<Radio size="small" sx={{ color: theme.custom.status.detected.text, "&.Mui-checked": { color: theme.custom.status.detected.text } }} />}
                                  label={<Typography sx={{ fontSize: 12, fontWeight: 800, color: theme.custom.status.detected.text }}>{t("pathogenSession.confirmatory.radioConf")}</Typography>}
                                />
                              </RadioGroup>
                            </TableCell>
                          );
                        })}
                        {Array.from({ length: maxMedia - reqCount }).map((_, pad) => (
                          <TableCell key={`pad-${pad}`} sx={{ borderInlineEnd: "1px solid", borderInlineEndColor: "divider" }} />
                        ))}

                        {/* Real-time Agreement Badge */}
                        <TableCell align="center">
                          {!agr.isComplete ? (
                            <Chip
                              label={t("pathogenSession.confirmatory.pendingReadBadge")}
                              size="small"
                              sx={{ fontSize: 12, fontWeight: 600, bgcolor: theme.custom.status.pending.bg, color: theme.custom.status.pending.text }}
                            />
                          ) : agr.result === ConfirmationResult.Detected ? (
                            <Chip
                              label={t("pathogenSession.confirmatory.detectedBadge")}
                              size="small"
                              sx={{ fontSize: 12, fontWeight: 800, bgcolor: theme.custom.status.detected.bg, color: theme.custom.status.detected.text }}
                            />
                          ) : agr.result === ConfirmationResult.NotDetected ? (
                            <Chip
                              label={t("pathogenSession.confirmatory.notDetectedBadge")}
                              size="small"
                              sx={{ fontSize: 12, fontWeight: 700, bgcolor: theme.custom.status.notDetected.bg, color: theme.custom.status.notDetected.text }}
                            />
                          ) : (
                            <Tooltip title={t("pathogenSession.confirmatory.inconclusiveTooltip")} describeChild>
                              <Chip
                                tabIndex={0}
                                aria-describedby={`confirmatory-inconclusive-${loc.primaryObservationId}`}
                                icon={<WarningAmberOutlinedIcon sx={{ fontSize: 12 }} />}
                                label={t("pathogenSession.confirmatory.inconclusiveBadge")}
                                size="small"
                                sx={{ fontSize: 12, fontWeight: 800, bgcolor: theme.custom.status.action.bg, color: theme.custom.status.action.text }}
                              />
                            </Tooltip>
                          )}
                          {agr.isComplete && agr.result === ConfirmationResult.Inconclusive && (
                            <Box component="span" id={`confirmatory-inconclusive-${loc.primaryObservationId}`} sx={visuallyHidden}>
                              {t("pathogenSession.confirmatory.inconclusiveTooltip")}
                            </Box>
                          )}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </Box>
          </Paper>

          {/* Conditional Biochemical Supporting Observation Card */}
          {stats.detected > 0 && (
            <Card sx={{ bgcolor: theme.custom.status.inconclusive.bg, border: "1px solid", borderColor: theme.custom.status.inconclusive.border, borderRadius: 2 }}>
              <CardContent sx={{ p: 2.5 }}>
                <Typography sx={{ fontSize: 14, fontWeight: 800, color: theme.custom.status.inconclusive.text, mb: 0.5, display: "flex", alignItems: "center", gap: 1 }}>
                  <span aria-hidden="true">🧪</span> {t("pathogenSession.confirmatory.biochemicalTitle")}
                </Typography>
                <Typography sx={{ fontSize: 12, color: theme.custom.status.inconclusive.text, mb: 1.5, display: "block" }}>
                  <Trans
                    i18nKey="pathogenSession.confirmatory.biochemicalDesc"
                    ns="testingWorkspace"
                    values={{ count: stats.detected }}
                    components={{ strong: <strong />, ltr: <Ltr>{null}</Ltr> }}
                  />
                </Typography>
                <TextField
                  fullWidth
                  multiline
                  rows={3}
                  placeholder={t("pathogenSession.confirmatory.biochemicalPlaceholder")}
                  slotProps={{ htmlInput: { "aria-label": t("pathogenSession.confirmatory.biochemicalAriaLabel") } }}
                  value={biochemicalComment}
                  onChange={(e) => setBiochemicalComment(e.target.value)}
                  size="small"
                  sx={{ bgcolor: "background.paper", borderRadius: 1 }}
                />
              </CardContent>
            </Card>
          )}

          {/* Action Footer */}
          <Stack direction="row" spacing={2} sx={{
            justifyContent: "flex-end"
          }}>
            <Button variant="outlined" startIcon={<ArrowBackIcon />} onClick={() => setPhase("setup")}>
              {t("pathogenSession.confirmatory.backToSetup")}
            </Button>
            <Button
              variant="contained"
              color="primary"
              endIcon={<ArrowForwardIcon />}
              onClick={handleSaveConfirmatoryReadings}
              disabled={submitting || !canSave}
              aria-busy={submitting}
              aria-describedby={saveWhyNot ? "confirmatory-save-why" : undefined}
              sx={{ px: 3, fontWeight: 700 }}
            >
              {submitting ? t("pathogenSession.confirmatory.savingReadings") : t("pathogenSession.confirmatory.saveConfirmatoryContinue")}
            </Button>
          </Stack>
        </Stack>
      )}
    </Stack>
  );
}
