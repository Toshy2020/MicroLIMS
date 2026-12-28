import { Alert, Link } from "@mui/material";
import { Link as RouterLink } from "react-router-dom";
import { LabPage } from "../../components/lab";
import { useTranslation } from "../../i18n";

/** For an address that names no record: it says so and offers the way back to the list. */
export function UnknownRecord({ kind, back }: { kind: "sample" | "request"; back?: string }) {
  const { t } = useTranslation("retention");
  const sample = kind === "sample";
  return (
    <LabPage title={t(sample ? "record.sampleTitle" : "record.requestTitle")}>
      <Link
        component={RouterLink}
        to={back ?? (sample ? "/retention/samples" : "/retention/disposal?tab=requests")}
        sx={{ alignSelf: "flex-start", py: 0.5 }}
      >
        {t(sample ? "record.backToSamples" : "record.backToRequests")}
      </Link>
      <Alert severity="error">{t(sample ? "record.unknownSample" : "record.unknownRequest")}</Alert>
    </LabPage>
  );
}
