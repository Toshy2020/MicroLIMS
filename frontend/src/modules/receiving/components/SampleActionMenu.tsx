import React, { useState } from "react";
import {
  Box,
  IconButton,
  Tooltip,
  Menu,
  MenuItem,
  ListItemIcon,
  ListItemText,
  useTheme
} from "@mui/material";
import VisibilityOutlinedIcon from "@mui/icons-material/VisibilityOutlined";
import EditOutlinedIcon from "@mui/icons-material/EditOutlined";
import MoreVertIcon from "@mui/icons-material/MoreVert";
import PictureAsPdfOutlinedIcon from "@mui/icons-material/PictureAsPdfOutlined";
import HistoryOutlinedIcon from "@mui/icons-material/HistoryOutlined";
import ScienceOutlinedIcon from "@mui/icons-material/ScienceOutlined";
import AssignmentIndOutlinedIcon from "@mui/icons-material/AssignmentIndOutlined";
import BlockOutlinedIcon from "@mui/icons-material/BlockOutlined";
import LibraryAddOutlinedIcon from "@mui/icons-material/LibraryAddOutlined";
import ChecklistOutlinedIcon from "@mui/icons-material/ChecklistOutlined";
import AttachFileOutlinedIcon from "@mui/icons-material/AttachFileOutlined";
import { Link } from "react-router-dom";
import { SampleRecord } from "../types/receivingTypes";
import { useAuth } from "../../../contexts/AuthContext";
import { PERMISSIONS } from "../../../routes/routes";
import { GatedMenuItem } from "../../../components/GatedMenuItem";
import { AvailabilityFailedNotice } from "../../../components/GatedAction";
import { useActionAvailability } from "../../../hooks/useActionAvailability";
import { useTranslation } from "../../../i18n";
import { SampleDocumentsDialog } from "../dialogs/SampleDocumentsDialog";

interface Props {
  sample: SampleRecord;
  onViewSummary: (sample: SampleRecord) => void;
  onEdit?: (sample: SampleRecord) => void;
  onViewReport: (sample: SampleRecord) => void;
  onViewAuditHistory: (sample: SampleRecord) => void;
  onPrepareSample: (sample: SampleRecord) => void;
  onAssignAnalyst?: (sample: SampleRecord) => void;
  onVoid?: (sample: SampleRecord) => void;
  // Receiving page only - adds a second laboratory's tests to the sample (requires Samples.Receive).
  onChangeCustomer?: (sample: SampleRecord) => void;
  onAddLaboratory?: (sample: SampleRecord) => void;
  // Periodic retest awaiting its tests - Section Head / Supervisor only (Samples.Correct).
  onSelectTests?: (sample: SampleRecord) => void;
  // Phone card: no icon row, View and Edit are the first menu items.
  menuOnly?: boolean;
}

export function SampleActionMenu({
  sample,
  onViewSummary,
  onEdit,
  onViewReport: _onViewReport,
  onViewAuditHistory,
  onPrepareSample,
  onAssignAnalyst,
  onVoid,
  onAddLaboratory,
  onChangeCustomer,
  onSelectTests,
  menuOnly
}: Props) {
  const theme = useTheme();
  const { t } = useTranslation(["receiving", "publicApi"]);
  const { permissions, role } = useAuth();
  const [anchorEl, setAnchorEl] = useState<null | HTMLElement>(null);
  const isMenuOpen = Boolean(anchorEl);
  const [documentsOpen, setDocumentsOpen] = useState(false);
  // The server's answer for void and assign (and why not), asked only while the menu is open.
  const availability = useActionAvailability("sample", isMenuOpen ? sample.sampleId : null);

  const handleOpenMenu = (event: React.MouseEvent<HTMLElement>) => {
    event.stopPropagation();
    setAnchorEl(event.currentTarget);
  };

  const handleCloseMenu = (event?: unknown) => {
    if (event && typeof event === "object" && "stopPropagation" in event) {
      (event as { stopPropagation?: () => void }).stopPropagation?.();
    }
    setAnchorEl(null);
  };

  // Void and assign are offered whenever the screen handles them; the server says whether they can be done.
  const canReceive = permissions.includes(PERMISSIONS.SAMPLES_RECEIVE);
  const canManageSample = permissions.includes(PERMISSIONS.SAMPLES_CORRECT);
  const isEditable = Boolean(sample.canEditDetails);
  const decided = sample.status === "Approved" || sample.status === "Rejected";
  const canEdit = canManageSample && Boolean(onEdit);
  const canVoid = Boolean(onVoid);
  const needsPreparation = sample.preparationStatus === "NeedsPreparation";
  const canSelectTests = canManageSample && (role === "SectionHead" || role === "Reviewer") && Boolean(onSelectTests) && Boolean(sample.awaitingTestSelection);
  const canAddLab = canReceive && Boolean(onAddLaboratory) && !["Rejected", "Voided", "Cancelled"].includes(sample.status);

  return (
    <Box sx={{ display: "flex", alignItems: "center", gap: 0.5 }} onClick={(e) => e.stopPropagation()}>
      {/* View Sample Action */}
      {!menuOnly && <Tooltip title={t("actionMenu.viewDetails")}>
        <IconButton
          size="small"
          onClick={(e) => {
            e.stopPropagation();
            onViewSummary(sample);
          }}
          sx={{
            color: "text.secondary",
            "&:hover": { color: theme.custom.status.purple.text, bgcolor: theme.custom.status.purple.bg }
          }}
        >
          <VisibilityOutlinedIcon sx={{ fontSize: 18 }} />
        </IconButton>
      </Tooltip>}

      {/* Edit Sample Action (signed correction of the sample's details) */}
      {!menuOnly && canEdit && (
        <Tooltip
          title={
            isEditable
              ? t("actionMenu.editDetails")
              : t("actionMenu.editLocked")
          }
        >
          <span>
            <IconButton aria-label={
            isEditable
              ? t("actionMenu.editDetails")
              : t("actionMenu.editLocked")
          }
              size="small"
              disabled={!isEditable}
              onClick={(e) => {
                e.stopPropagation();
                if (onEdit) onEdit(sample);
              }}
              sx={{
                color: isEditable ? "text.secondary" : "text.disabled",
                "&:hover": isEditable ? { color: theme.custom.status.purple.text, bgcolor: theme.custom.status.purple.bg } : undefined
              }}
            >
              <EditOutlinedIcon sx={{ fontSize: 18 }} />
            </IconButton>
          </span>
        </Tooltip>
      )}

      {/* More Actions Menu */}
      <IconButton aria-label={t("actionMenu.sampleActionsAria", { reference: sample.referenceNumber })}
        size="small"
        onClick={handleOpenMenu}
        sx={{
          color: "text.secondary",
          "&:hover": { color: theme.custom.status.purple.text, bgcolor: theme.custom.status.purple.bg }
        }}
      >
        <MoreVertIcon sx={{ fontSize: 18 }} />
      </IconButton>

      <Menu
        anchorEl={anchorEl}
        open={isMenuOpen}
        onClose={handleCloseMenu}
        anchorOrigin={{ vertical: "bottom", horizontal: "right" }}
        transformOrigin={{ vertical: "top", horizontal: "right" }}
        slotProps={{
          paper: {
            sx: {
              minWidth: 180,
              borderRadius: 1.5
            }
          }
        }}
      >
        {menuOnly && (
          <MenuItem onClick={() => { handleCloseMenu(); onViewSummary(sample); }}>
            <ListItemIcon><VisibilityOutlinedIcon sx={{ fontSize: 18, color: "text.secondary" }} /></ListItemIcon>
            <ListItemText primary={t("actionMenu.viewDetails")} slotProps={{ primary: { sx: { fontSize: 13 } } }} />
          </MenuItem>
        )}
        {menuOnly && canEdit && (
          <MenuItem disabled={!isEditable} onClick={() => { handleCloseMenu(); onEdit?.(sample); }}>
            <ListItemIcon><EditOutlinedIcon sx={{ fontSize: 18, color: "text.secondary" }} /></ListItemIcon>
            <ListItemText primary={isEditable ? t("actionMenu.editDetails") : t("actionMenu.editLocked")}
              slotProps={{ primary: { sx: { fontSize: 13, whiteSpace: "normal" } } }} />
          </MenuItem>
        )}

        {canManageSample && onChangeCustomer && (
          <MenuItem disabled={decided && role !== "SectionHead"} onClick={() => {
            handleCloseMenu();
            onChangeCustomer(sample);
          }}>
            <ListItemText primary={t("publicApi:changeCustomer")}
              secondary={decided && role !== "SectionHead" ? t("publicApi:sectionHeadRequired") : undefined} />
          </MenuItem>
        )}
        {onAssignAnalyst && (
          <GatedMenuItem
            action="sample.assign"
            availability={availability}
            label={t("actionMenu.assignAnalyst")}
            icon={<AssignmentIndOutlinedIcon sx={{ fontSize: 18, color: theme.palette.primary.main }} />}
            labelSx={{ fontSize: 13, fontWeight: 600 }}
            onSelect={() => {
              handleCloseMenu();
              onAssignAnalyst(sample);
            }}
          />
        )}

        {canSelectTests && (
          <MenuItem
            onClick={() => {
              handleCloseMenu();
              if (onSelectTests) onSelectTests(sample);
            }}
          >
            <ListItemIcon>
              <ChecklistOutlinedIcon sx={{ fontSize: 18, color: theme.palette.primary.main }} />
            </ListItemIcon>
            <ListItemText primary={t("actionMenu.selectTests")} slotProps={{
              primary: { sx: { fontSize: 13, fontWeight: 600 } }
            }} />
          </MenuItem>
        )}

        {canAddLab && (
          <MenuItem
            onClick={() => {
              handleCloseMenu();
              if (onAddLaboratory) onAddLaboratory(sample);
            }}
          >
            <ListItemIcon>
              <LibraryAddOutlinedIcon sx={{ fontSize: 18, color: theme.palette.primary.main }} />
            </ListItemIcon>
            <ListItemText primary={t("actionMenu.addLaboratory")} slotProps={{
              primary: { sx: { fontSize: 13, fontWeight: 600 } }
            }} />
          </MenuItem>
        )}

        {needsPreparation && (
          <MenuItem
            onClick={() => {
              handleCloseMenu();
              onPrepareSample(sample);
            }}
          >
            <ListItemIcon>
              <ScienceOutlinedIcon sx={{ fontSize: 18, color: theme.custom.status.action.text }} />
            </ListItemIcon>
            <ListItemText primary={t("actionMenu.prepareSample")} slotProps={{
              primary: { sx: { fontSize: 13, fontWeight: 600 } }
            }} />
          </MenuItem>
        )}

        {canVoid && (
          <GatedMenuItem
            action="sample.void"
            availability={availability}
            label={t("actionMenu.voidSample")}
            icon={<BlockOutlinedIcon sx={{ fontSize: 18, color: theme.custom.status.detected.text }} />}
            labelSx={{ fontSize: 13, fontWeight: 600, color: theme.custom.status.detected.text }}
            onSelect={() => {
              handleCloseMenu();
              if (onVoid) onVoid(sample);
            }}
          />
        )}

        <MenuItem
          component={Link}
          to={`/samples/${sample.sampleId}/report`}
          target="_blank"
          rel="noopener"
          onClick={handleCloseMenu}
        >
          <ListItemIcon>
            <PictureAsPdfOutlinedIcon sx={{ fontSize: 18, color: theme.custom.status.info.text }} />
          </ListItemIcon>
          <ListItemText primary={t("actionMenu.viewFullReport")} slotProps={{
            primary: { sx: { fontSize: 13 } }
          }} />
        </MenuItem>

        <MenuItem
          onClick={() => {
            handleCloseMenu();
            setDocumentsOpen(true);
          }}
        >
          <ListItemIcon>
            <AttachFileOutlinedIcon sx={{ fontSize: 18, color: "text.secondary" }} />
          </ListItemIcon>
          <ListItemText primary={t("actionMenu.documents")} slotProps={{
            primary: { sx: { fontSize: 13 } }
          }} />
        </MenuItem>

        <MenuItem
          onClick={() => {
            handleCloseMenu();
            onViewAuditHistory(sample);
          }}
        >
          <ListItemIcon>
            <HistoryOutlinedIcon sx={{ fontSize: 18, color: "text.secondary" }} />
          </ListItemIcon>
          <ListItemText primary={t("actionMenu.auditHistory")} slotProps={{
            primary: { sx: { fontSize: 13 } }
          }} />
        </MenuItem>
        {availability.failed && (
          <Box sx={{ px: 2, py: 0.5 }}>
            <AvailabilityFailedNotice availability={availability} />
          </Box>
        )}
      </Menu>

      {documentsOpen && <SampleDocumentsDialog sample={sample} onClose={() => setDocumentsOpen(false)} />}
    </Box>
  );
}
