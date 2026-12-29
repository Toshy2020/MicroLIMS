import { useState, useEffect, useCallback } from "react";
import {
  Box,
  Typography,
  Stack,
  Button,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Paper,
  Alert,
  CircularProgress,
} from "@mui/material";
import AddIcon from "@mui/icons-material/Add";
import { useTranslation } from "../../../../i18n";
import {
  NotApplicableTestService,
  NotApplicableTestDto,
  NotApplicableStatus,
} from "../services/NotApplicableTestService";
import { useHasPermission } from "../../../../contexts/AuthContext";
import { PERMISSIONS } from "../../../../routes/routes";
import { useSignatureMeaning } from "../../../../hooks/useSignatureMeaning";
import { useDiscardGuard } from "../../../../hooks/useDiscardGuard";
import type { SignatureMeaningCode } from "../../../../services/signatureMeaningService";
import { SignatureDialog } from "../../../../components/SignatureDialog";
import { ToneBadge } from "../../../../components/StatusBadge";
import { formatDateTimeWithTimeZone } from "../../../../utils/formatDate";
import { NotApplicableDeclareDialog } from "./NotApplicableDeclareDialog";

export interface NotApplicableTestsSectionProps {
  itemId: number;
  itemName?: string;
  itemCode?: string;
  assignedTests: { testCode: string; displayName: string }[];
  grades: string[];
  onDirtyChange?: (dirty: boolean) => void;
  onChanged?: () => void;
}

type ActionType = "headApprove" | "finalApprove" | "withdraw";

const ACTION_MEANING_CODE: Record<ActionType, SignatureMeaningCode> = {
  headApprove: "NotApplicableHeadApproved",
  finalApprove: "NotApplicableFinalApproved",
  withdraw: "NotApplicableWithdrawn"
};

export function NotApplicableTestsSection({
  itemId,
  itemName,
  itemCode,
  assignedTests,
  grades,
  onDirtyChange,
  onChanged,
}: NotApplicableTestsSectionProps) {
  const { t } = useTranslation("labConfig");
  const [records, setRecords] = useState<NotApplicableTestDto[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const canManage = useHasPermission(PERMISSIONS.NOT_APPLICABLE_TESTS_MANAGE);
  const canFinalApprove = useHasPermission(PERMISSIONS.NOT_APPLICABLE_TESTS_FINAL_APPROVE);

  // Declare dialog state
  const [declareOpen, setDeclareOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [testCode, setTestCode] = useState("");
  const [initialTestCode, setInitialTestCode] = useState("");
  const [grade, setGrade] = useState("");
  const [justification, setJustification] = useState("");
  const [criticality, setCriticality] = useState("");
  const [immediateAction, setImmediateAction] = useState("");
  const [longTermAction, setLongTermAction] = useState("");
  const [reference, setReference] = useState("");

  // Signature dialog state
  const [signingOpen, setSigningOpen] = useState(false);
  const [signingAction, setSigningAction] = useState<ActionType | null>(null);
  const meaning = useSignatureMeaning(signingOpen && signingAction ? ACTION_MEANING_CODE[signingAction] : null);
  const [signingRow, setSigningRow] = useState<NotApplicableTestDto | null>(null);
  const [signingComment, setSigningComment] = useState("");

  const declareDirty =
    declareOpen &&
    Boolean(
      testCode !== initialTestCode ||
        grade ||
        justification.trim() ||
        criticality.trim() ||
        immediateAction.trim() ||
        longTermAction.trim() ||
        reference.trim()
    );
  const isDirty = declareDirty || (signingOpen && Boolean(signingComment.trim()));
  useEffect(() => {
    onDirtyChange?.(isDirty);
  }, [isDirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);

  const declareGuard = useDiscardGuard(declareDirty, () => {
    if (!submitting) setDeclareOpen(false);
  });

  const loadRecords = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await NotApplicableTestService.listForItem(itemId);
      setRecords(data);
    } catch {
      setError(t("items.notApplicable.loadError"));
    } finally {
      setLoading(false);
    }
  }, [itemId, t]);

  useEffect(() => {
    loadRecords();
  }, [loadRecords]);

  const handleOpenDeclare = () => {
    const firstCode = assignedTests[0]?.testCode ?? "";
    setTestCode(firstCode);
    setInitialTestCode(firstCode);
    setGrade("");
    setJustification("");
    setCriticality("");
    setImmediateAction("");
    setLongTermAction("");
    setReference("");
    setFormError(null);
    setDeclareOpen(true);
  };

  const handleCloseDeclare = () => {
    if (submitting) return;
    declareGuard.requestClose();
  };

  const handleSubmitDeclare = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!testCode) {
      setFormError(t("items.notApplicable.errors.testRequired"));
      return;
    }
    if (!justification.trim()) {
      setFormError(t("items.notApplicable.errors.justificationRequired"));
      return;
    }
    if (!criticality.trim()) {
      setFormError(t("items.notApplicable.errors.criticalityRequired"));
      return;
    }
    if (!immediateAction.trim()) {
      setFormError(t("items.notApplicable.errors.immediateActionRequired"));
      return;
    }
    if (!longTermAction.trim()) {
      setFormError(t("items.notApplicable.errors.longTermActionRequired"));
      return;
    }

    setSubmitting(true);
    setFormError(null);
    try {
      await NotApplicableTestService.create(itemId, {
        testCode,
        grade: grade.trim() ? grade.trim() : null,
        justification: justification.trim(),
        criticality: criticality.trim(),
        immediateAction: immediateAction.trim(),
        longTermAction: longTermAction.trim(),
        reference: reference.trim() ? reference.trim() : null,
      });
      setDeclareOpen(false);
      await loadRecords();
      onChanged?.();
    } catch (err: unknown) {
      const apiErr = err as { response?: { data?: { message?: string } } } | null | undefined;
      setFormError(apiErr?.response?.data?.message ?? t("items.notApplicable.errors.createFailed"));
    } finally {
      setSubmitting(false);
    }
  };

  const handleOpenSignature = (row: NotApplicableTestDto, action: ActionType) => {
    setSigningRow(row);
    setSigningAction(action);
    setSigningComment("");
    setSigningOpen(true);
  };

  const handleSignatureConfirm = async (password: string) => {
    if (!signingRow || !signingAction) return;

    if (signingAction === "headApprove") {
      await NotApplicableTestService.headApprove(signingRow.id, password, signingComment);
    } else if (signingAction === "finalApprove") {
      await NotApplicableTestService.finalApprove(signingRow.id, password, signingComment);
    } else if (signingAction === "withdraw") {
      if (!signingComment.trim()) {
        const msg = t("items.notApplicable.signature.reasonRequiredError");
        const customErr = Object.assign(new Error(msg), { response: { data: { message: msg } } });
        throw customErr;
      }
      await NotApplicableTestService.withdraw(signingRow.id, password, signingComment.trim());
    }

    setSigningOpen(false);
    setSigningRow(null);
    setSigningAction(null);
    setSigningComment("");
    await loadRecords();
    onChanged?.();
  };

  const formatDateTime = (dateStr?: string | null) => {
    if (!dateStr) return "—";
    return formatDateTimeWithTimeZone(dateStr);
  };

  const getStatusChip = (status: NotApplicableStatus) => {
    switch (status) {
      case "Approved":
        return <ToneBadge tone="notDetected" label={t("items.notApplicable.statuses.Approved")} />;
      case "HeadApproved":
        return <ToneBadge tone="inconclusive" shape="waiting" label={t("items.notApplicable.statuses.HeadApproved")} />;
      case "Withdrawn":
        return <ToneBadge tone="pending" shape="ended" label={t("items.notApplicable.statuses.Withdrawn")} />;
      case "Draft":
      default:
        return <ToneBadge tone="info" shape="waiting" label={t("items.notApplicable.statuses.Draft")} />;
    }
  };

  const itemLabel = [itemCode, itemName].filter(Boolean).join(" — ");

  return (
    <Box>
      <Stack
        direction={{ xs: "column", sm: "row" }}
        spacing={{ xs: 1.5, sm: 2 }}
        sx={{ justifyContent: "space-between", alignItems: { xs: "stretch", sm: "center" }, mb: 2 }}
      >
        <Box>
          <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>
            {t("items.notApplicable.title")}
          </Typography>
          <Typography variant="body2" sx={{ color: "text.secondary", fontSize: 13 }}>
            {t("items.notApplicable.subtitle")}
          </Typography>
        </Box>
        {canManage && (
          <Button
            variant="contained"
            size="small"
            startIcon={<AddIcon />}
            onClick={handleOpenDeclare}
            sx={{
              textTransform: "none",
              fontWeight: 600,
              minHeight: { xs: 44, sm: "auto" },
              width: { xs: "100%", sm: "auto" },
              whiteSpace: "nowrap",
              flexShrink: 0,
            }}
          >
            {t("items.notApplicable.declareButton")}
          </Button>
        )}
      </Stack>

      {error && (
        <Alert severity="error" sx={{ mb: 2 }}>
          {error}
        </Alert>
      )}

      {loading ? (
        <Box sx={{ display: "flex", justifyContent: "center", py: 4 }}>
          <CircularProgress size={24} />
        </Box>
      ) : records.length === 0 ? (
        <Paper
          variant="outlined"
          sx={{ p: 3, textAlign: "center", color: "text.secondary", bgcolor: "action.hover" }}
        >
          <Typography variant="body2">{t("items.notApplicable.empty")}</Typography>
        </Paper>
      ) : (
        <TableContainer component={Paper} variant="outlined">
          <Table size="small">
            <TableHead sx={{ bgcolor: "action.hover" }}>
              <TableRow>
                <TableCell sx={{ fontWeight: 700 }}>{t("items.notApplicable.columns.test")}</TableCell>
                <TableCell sx={{ fontWeight: 700 }}>{t("items.notApplicable.columns.grade")}</TableCell>
                <TableCell sx={{ fontWeight: 700 }}>{t("items.notApplicable.columns.criticality")}</TableCell>
                <TableCell sx={{ fontWeight: 700 }}>{t("items.notApplicable.columns.status")}</TableCell>
                <TableCell sx={{ fontWeight: 700 }}>{t("items.notApplicable.columns.headSigner")}</TableCell>
                <TableCell sx={{ fontWeight: 700 }}>{t("items.notApplicable.columns.qcSigner")}</TableCell>
                <TableCell sx={{ fontWeight: 700 }}>{t("items.notApplicable.columns.reference")}</TableCell>
                <TableCell align="right" sx={{ fontWeight: 700 }}>
                  {t("items.notApplicable.columns.actions")}
                </TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {records.map((r) => (
                <TableRow key={r.id}>
                  <TableCell sx={{ fontWeight: 600 }}>{r.testDisplayName || r.testCode}</TableCell>
                  <TableCell>{r.grade || t("items.notApplicable.allGrades")}</TableCell>
                  <TableCell>{r.criticality}</TableCell>
                  <TableCell>{getStatusChip(r.status)}</TableCell>
                  <TableCell>
                    {r.headSignedBy ? `${r.headSignedBy} (${formatDateTime(r.headSignedAt)})` : "—"}
                  </TableCell>
                  <TableCell>
                    {r.finalSignedBy ? `${r.finalSignedBy} (${formatDateTime(r.finalSignedAt)})` : "—"}
                  </TableCell>
                  <TableCell>{r.reference || "—"}</TableCell>
                  <TableCell align="right">
                    <Stack direction="row" spacing={1} sx={{ justifyContent: "flex-end" }}>
                      {r.status === "Draft" && canManage && (
                        <Button
                          size="small"
                          variant="outlined"
                          color="primary"
                          onClick={() => handleOpenSignature(r, "headApprove")}
                          sx={{ textTransform: "none", fontSize: 12, py: 0.2 }}
                        >
                          {t("items.notApplicable.actions.headApprove")}
                        </Button>
                      )}
                      {r.status === "HeadApproved" && canFinalApprove && (
                        <Button
                          size="small"
                          variant="contained"
                          color="primary"
                          onClick={() => handleOpenSignature(r, "finalApprove")}
                          sx={{ textTransform: "none", fontSize: 12, py: 0.2 }}
                        >
                          {t("items.notApplicable.actions.finalApprove")}
                        </Button>
                      )}
                      {r.status !== "Withdrawn" && canManage && (
                        <Button
                          size="small"
                          variant="outlined"
                          color="error"
                          onClick={() => handleOpenSignature(r, "withdraw")}
                          sx={{ textTransform: "none", fontSize: 12, py: 0.2 }}
                        >
                          {t("items.notApplicable.actions.withdraw")}
                        </Button>
                      )}
                    </Stack>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}

      {/* Declare Dialog */}
      <NotApplicableDeclareDialog
        open={declareOpen}
        submitting={submitting}
        formError={formError}
        testCode={testCode}
        grade={grade}
        justification={justification}
        criticality={criticality}
        immediateAction={immediateAction}
        longTermAction={longTermAction}
        reference={reference}
        assignedTests={assignedTests}
        grades={grades}
        onTestCodeChange={setTestCode}
        onGradeChange={setGrade}
        onJustificationChange={setJustification}
        onCriticalityChange={setCriticality}
        onImmediateActionChange={setImmediateAction}
        onLongTermActionChange={setLongTermAction}
        onReferenceChange={setReference}
        onClose={handleCloseDeclare}
        onSubmit={handleSubmitDeclare}
      />

      {/* Signature Dialog */}
      <SignatureDialog
        open={signingOpen}
        stepName={signingAction ? t(`items.notApplicable.actions.${signingAction}`) : undefined}
        confirmLabel={signingAction ? t(`items.notApplicable.signature.confirm.${signingAction}`) : undefined}
        confirmColor={signingAction === "withdraw" ? "error" : "primary"}
        meaningStatement={meaning.text ?? ""}
        details={{
          facts: signingRow ? [
            ...(itemLabel ? [{ label: t("items.notApplicable.signature.itemLabel"), value: itemLabel }] : []),
            { label: t("items.notApplicable.columns.test"), value: signingRow.testDisplayName || signingRow.testCode },
            { label: t("items.notApplicable.columns.grade"), value: signingRow.grade || t("items.notApplicable.allGrades") },
            { label: t("items.notApplicable.columns.criticality"), value: signingRow.criticality },
            ...(signingRow.reference ? [{ label: t("items.notApplicable.columns.reference"), value: signingRow.reference }] : [])
          ] : []
        }}
        showComment={true}
        askBeforeDiscard
        commentLabel={signingAction === "withdraw" ? t("items.notApplicable.signature.reasonRequiredLabel") : undefined}
        commentRequired={signingAction === "withdraw"}
        comment={signingComment}
        onCommentChange={setSigningComment}
        onCancel={() => {
          setSigningOpen(false);
          setSigningRow(null);
          setSigningAction(null);
          setSigningComment("");
        }}
        onConfirm={handleSignatureConfirm}
      />
      {declareGuard.confirmation}
    </Box>
  );
}
