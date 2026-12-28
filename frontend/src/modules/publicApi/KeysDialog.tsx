import { useState } from "react";
import { Alert, Button, Stack, TextField, Typography } from "@mui/material";
import { toast } from "sonner";
import { FloatingDialog } from "../../components/FloatingDialog";
import { StatusBadge } from "../../components/StatusBadge";
import { useTranslation } from "../../i18n";
import { publicApiService, type Account, type AccountKey } from "../../services/publicApiService";
import { ActionDialog, expiryZoneHelp, OneTimeSecret, Overflow, ReasonDialog, utcTime } from "./AdminControls";

export function KeysDialog({ account, onClose, onChange }: {
  account: Account; onClose: () => void; onChange: (account?: Account) => void;
}) {
  const { t } = useTranslation("publicApi");
  const [operation, setOperation] = useState<{ kind: "issue" } | { kind: "rotate" | "revoke"; key: AccountKey }>();
  const [secret, setSecret] = useState<string>();
  const [revokedIds, setRevokedIds] = useState<number[]>([]);
  const [expires, setExpires] = useState("");
  const [overlap, setOverlap] = useState("0");
  const cancel = () => { setOperation(undefined); setExpires(""); setOverlap("0"); };
  const validOverlap = overlap !== "" && Number.isInteger(Number(overlap)) && Number(overlap) >= 0 && Number(overlap) <= 7;

  if (secret !== undefined) return <OneTimeSecret label={t("key")} secret={secret} onMask={() => setSecret("")}
    onClose={() => setSecret(undefined)} />;
  if (operation?.kind === "revoke") return <ReasonDialog title={t("revokeKeyTitle", { prefix: operation.key.keyPrefix })} onClose={cancel} onSave={async reason => {
    await publicApiService.revokeKey(account.id, operation.key.id, reason);
    setRevokedIds(ids => [...ids, operation.key.id]);
    onChange();
    cancel();
    toast.success(t("saved"));
  }} />;
  if (operation) return <ActionDialog title={operation.kind === "issue" ? t("issueKeyTitle", { code: account.code }) : t("rotateKeyTitle", { prefix: operation.key.keyPrefix })}
    onClose={cancel} disabled={operation.kind === "rotate" && !validOverlap} dirty={expires !== "" || overlap !== "0"} onSave={async () => {
      const expiry = expires ? new Date(expires).toISOString() : null;
      const issued = operation.kind === "issue" ? await publicApiService.issueKey(account.id, expiry)
        : await publicApiService.rotateKey(account.id, operation.key.id, Number(overlap), expiry);
      onChange(issued.account);
      setSecret(issued.plainKey);
      cancel();
      toast.success(t("saved"));
    }}>
    <TextField label={t("expires")} type="datetime-local" value={expires} onChange={e => setExpires(e.target.value)}
      helperText={expiryZoneHelp(t)} slotProps={{ inputLabel: { shrink: true } }} />
    {operation.kind === "rotate" && <TextField label={t("overlap")} type="number" required value={overlap}
      onChange={e => setOverlap(e.target.value)} slotProps={{ htmlInput: { min: 0, max: 7, step: 1 } }} />}
  </ActionDialog>;

  return <FloatingDialog open title={t("keysTitle", { code: account.code })} onClose={onClose} actions={<>
    <Button onClick={onClose}>{t("done")}</Button>
    <Button variant="contained" disabled={!account.isActive} onClick={() => setOperation({ kind: "issue" })}>{t("issueKey")}</Button>
  </>}>
    <Stack spacing={2}>
      {!account.isActive && <Alert severity="info">{t("accountInactive")}</Alert>}
      {account.keys.length === 0 && <Typography>{t("empty")}</Typography>}
      {account.keys.map(key => {
        const ended = [key.expiresAtUtc, key.validUntilUtc].some(time => time && Date.parse(time) <= Date.now());
        const revoked = !!key.revokedAtUtc || revokedIds.includes(key.id);
        const usable = account.isActive && !revoked && !ended;
        return <Stack key={key.id} spacing={0.5}>
          <Stack direction="row" spacing={1} sx={{ alignItems: "center", flexWrap: "wrap" }}>
            <Overflow mono value={`${key.keyPrefix}••••••••`} />
            <StatusBadge status={revoked ? "Revoked" : ended ? "Expired" : !account.isActive ? "Inactive" : "Active"} />
          </Stack>
          {key.expiresAtUtc && <Typography variant="body2" sx={{ fontVariantNumeric: "tabular-nums" }}>
            {t("keyExpiresAt", { time: utcTime(key.expiresAtUtc) })}
          </Typography>}
          {key.validUntilUtc && <Typography variant="body2" sx={{ fontVariantNumeric: "tabular-nums" }}>
            {t("keyValidUntil", { time: utcTime(key.validUntilUtc) })}
          </Typography>}
          {!usable && !revoked && <Typography variant="body2">{t("keyUnavailable")}</Typography>}
          <Stack direction="row">
            <Button aria-label={t("rowAction", { action: t("rotateKey"), record: key.keyPrefix })}
              disabled={!usable || !!key.supersededAtUtc} onClick={() => setOperation({ kind: "rotate", key })}>{t("rotateKey")}</Button>
            <Button aria-label={t("rowAction", { action: t("revokeKey"), record: key.keyPrefix })}
              disabled={!account.isActive || revoked} onClick={() => setOperation({ kind: "revoke", key })}>{t("revokeKey")}</Button>
          </Stack>
        </Stack>;
      })}
    </Stack>
  </FloatingDialog>;
}
