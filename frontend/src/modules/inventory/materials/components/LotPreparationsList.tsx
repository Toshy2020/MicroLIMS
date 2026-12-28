import { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import {
  Box,
  Typography,
  Table,
  TableHead,
  TableBody,
  TableRow,
  TableCell,
  TableContainer,
  Paper,
  CircularProgress,
  Link,
  useTheme
} from "@mui/material";
import { useTranslation } from "../../../../i18n";
import { tableHeadSx } from "../../../../theme";
import { SolutionPreparationService } from "../../../solutionPreparation/services/SolutionPreparationService";
import { PreparationStatusBadge } from "../../../solutionPreparation/components/PreparationStatusBadge";
import { formatLabDate } from "../../../../utils/formatDate";
import type { SolutionPreparationListItem } from "../../../solutionPreparation/types";
import { LoadErrorAlert } from "../../../../components/LoadErrorAlert";

interface Props {
  materialId: number;
}

export function LotPreparationsList({ materialId }: Props) {
  const { t } = useTranslation("inventory");
  const navigate = useNavigate();
  const theme = useTheme();
  const [preparations, setPreparations] = useState<SolutionPreparationListItem[]>([]);
  const [loading, setLoading] = useState(true);
  // A failed read is never shown as "no preparations have consumed this lot".
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setFailed(false);
    SolutionPreparationService.getByLot(materialId)
      .then((data) => {
        if (!active) return;
        setPreparations(data);
      })
      .catch(() => {
        if (!active) return;
        setFailed(true);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [materialId, retry]);

  const handleClick = (id: number) => {
    navigate(`/preparation/${id}`);
  };

  return (
    <Box sx={{ mb: 2 }}>
      <Typography sx={{ fontWeight: 600, fontSize: 13, mb: 1 }}>
        {t("materials.preps.title")}
      </Typography>

      {loading ? (
        <Box sx={{ display: "flex", alignItems: "center", gap: 1, py: 1 }}>
          <CircularProgress size={14} />
          <Typography sx={{ fontSize: 12, color: "text.secondary" }}>
            {t("materials.preps.checking")}
          </Typography>
        </Box>
      ) : failed ? (
        <LoadErrorAlert message={t("materials.preps.loadFailed")} onRetry={() => setRetry((n) => n + 1)} />
      ) : preparations.length === 0 ? (
        <Typography sx={{ fontSize: 12, color: "text.secondary", fontStyle: "italic" }}>
          {t("materials.preps.none")}
        </Typography>
      ) : (
        <TableContainer component={Paper} variant="outlined" sx={{ maxHeight: 180 }}>
          <Table size="small" stickyHeader>
            <TableHead sx={tableHeadSx(theme)}>
              <TableRow>
                <TableCell sx={{ fontSize: 12, py: 0.5, fontWeight: 700 }}>{t("materials.preps.code")}</TableCell>
                <TableCell sx={{ fontSize: 12, py: 0.5, fontWeight: 700 }}>{t("materials.preps.solution")}</TableCell>
                <TableCell sx={{ fontSize: 12, py: 0.5, fontWeight: 700 }}>{t("materials.preps.prepared")}</TableCell>
                <TableCell sx={{ fontSize: 12, py: 0.5, fontWeight: 700 }}>{t("materials.preps.status")}</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {preparations.map((p) => (
                <TableRow key={p.id} hover>
                  <TableCell sx={{ fontSize: 12, py: 0.5 }}>
                    <Link
                      component="button"
                      variant="body2"
                      onClick={() => handleClick(p.id)}
                      sx={{
                        fontFamily: "monospace",
                        fontWeight: 700,
                        fontSize: 12,
                        textAlign: "left",
                        cursor: "pointer"
                      }}
                    >
                      {p.code || t("materials.preps.inProgress", { id: p.id })}
                    </Link>
                  </TableCell>
                  <TableCell sx={{ fontSize: 12, py: 0.5 }}>
                    {p.solutionMasterName}
                  </TableCell>
                  <TableCell sx={{ fontSize: 12, py: 0.5 }}>
                    {p.preparedAt ? formatLabDate(p.preparedAt) : "—"}
                  </TableCell>
                  <TableCell sx={{ fontSize: 12, py: 0.5 }}>
                    <PreparationStatusBadge status={p.effectiveStatus} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}
    </Box>
  );
}
