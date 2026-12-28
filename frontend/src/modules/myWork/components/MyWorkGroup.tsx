import { useId } from "react";
import { Box, Button, Chip, Paper, Stack, Typography } from "@mui/material";
import { Link } from "react-router-dom";
import { Trans } from "react-i18next";
import { Ltr } from "../../../components/Ltr";
import { useTranslation } from "../../../i18n";
import type { MyWorkGroup as MyWorkGroupDto, MyWorkItem } from "../myWorkTypes";
import { routeForGroup } from "../targetRoutes";
import { MyWorkRow } from "./MyWorkRow";

export interface MyWorkGroupProps {
  group: MyWorkGroupDto;
  timeZoneId: string;
  onTake: (item: MyWorkItem) => void;
  onRelease: (item: MyWorkItem) => void;
  busyKey?: string | null;
  // The laboratory tab in use, and the laboratories the user works in.
  lab?: string;
  userLabs?: string[];
}

export function MyWorkGroup({ group, timeZoneId, onTake, onRelease, busyKey, lab, userLabs = [] }: MyWorkGroupProps) {
  const { t } = useTranslation("myWork");
  const headingId = useId();

  if (group.items.length === 0) return null;

  // A group can mix laboratories and the rows beyond the cap are unknown, so never link to the first row's only.
  const present = [...new Set(group.items.map((item) => item.lab).filter((code): code is string => Boolean(code)))];
  const labs = lab ? [lab] : userLabs.length > 1 ? userLabs : present;
  const links = [...new Map((labs.length ? labs : [undefined]).map((code) => [routeForGroup(group.key, code), code]))];

  return (
    <Paper component="section" aria-labelledby={headingId} sx={{ p: 2 }}>
      <Box
        sx={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          gap: 1.5,
          mb: 1.5,
          flexWrap: "wrap"
        }}
      >
        <Stack direction="row" spacing={1} useFlexGap sx={{ alignItems: "center", flexWrap: "wrap" }}>
          <Typography id={headingId} component="h2" variant="h6" sx={{ fontSize: 16, fontWeight: 700 }}>
            {t(`group.titles.${group.key}`, { defaultValue: group.title })}
          </Typography>
          <Chip
            size="small"
            label={group.count}
            sx={{ fontWeight: 700, fontVariantNumeric: "tabular-nums" }}
          />
          {group.hasMore && (
            <Typography variant="caption" sx={{ color: "text.secondary", fontVariantNumeric: "tabular-nums" }}>
              {t("group.shownOf", { shown: group.items.length, total: group.count + group.lockedCount })}
            </Typography>
          )}
        </Stack>

        {group.hasMore && (
          <Stack direction="row" useFlexGap spacing={1} sx={{ flexWrap: "wrap" }}>
            {links.map(([route, code]) => (
              <Button
                key={route}
                component={Link}
                to={route}
                size="small"
                variant="text"
                sx={{ textTransform: "none", fontWeight: 600 }}
              >
                {links.length === 1 ? (
                  <Trans i18nKey="group.showAll" ns="myWork" values={{ count: group.count }} components={{ ltr: <Ltr>{null}</Ltr> }} />
                ) : (
                  t(`group.openLab.${code}`)
                )}
              </Button>
            ))}
          </Stack>
        )}
      </Box>

      <Stack spacing={1}>
        {group.items.map((item) => (
          <MyWorkRow
            key={item.key}
            item={item}
            timeZoneId={timeZoneId}
            onTake={onTake}
            onRelease={onRelease}
            busyKey={busyKey}
          />
        ))}
      </Stack>
    </Paper>
  );
}
