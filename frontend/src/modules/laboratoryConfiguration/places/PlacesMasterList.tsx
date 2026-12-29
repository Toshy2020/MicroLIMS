import { Box, ButtonBase, InputAdornment, Paper, Skeleton, Stack, TextField, Typography, useTheme } from "@mui/material";
import SearchIcon from "@mui/icons-material/Search";
import { ToneBadge } from "../../../components/StatusBadge";
import type { StatusShape, StatusTone } from "../../../theme/statusTokens";

export interface PlacesMasterBadge {
  label: string;
  tone: StatusTone;
  shape?: StatusShape;
}

export interface PlacesMasterItem {
  id: number;
  title: string;
  subtitle: string;
  badge?: PlacesMasterBadge;
}

interface PlacesMasterListProps {
  searchLabel: string;
  searchPlaceholder: string;
  search: string;
  onSearchChange: (value: string) => void;
  items: PlacesMasterItem[];
  selectedId: number | null;
  onSelect: (id: number) => void;
  loading: boolean;
  emptyText: string;
}

export function PlacesMasterList({
  searchLabel,
  searchPlaceholder,
  search,
  onSearchChange,
  items,
  selectedId,
  onSelect,
  loading,
  emptyText
}: PlacesMasterListProps) {
  const theme = useTheme();
  const activeTokens = theme.custom.status.purple;

  return (
    <Paper variant="outlined" sx={{ borderRadius: 2, overflow: "hidden", display: "flex", flexDirection: "column" }}>
      <Box sx={{ p: 1.75, borderBottom: "1px solid", borderColor: "divider" }}>
        <TextField
          size="small"
          fullWidth
          placeholder={searchPlaceholder}
          value={search}
          onChange={(e) => onSearchChange(e.target.value)}
          slotProps={{
            htmlInput: { "aria-label": searchLabel },
            input: {
              startAdornment: (
                <InputAdornment position="start">
                  <SearchIcon fontSize="small" sx={{ color: "text.secondary" }} />
                </InputAdornment>
              )
            }
          }}
        />
      </Box>
      <Stack component="ul" spacing={0} sx={{ listStyle: "none", m: 0, p: 0 }}>
        {loading && items.length === 0
          ? [0, 1, 2].map((i) => (
              <Box component="li" key={i} sx={{ p: 1.25 }}>
                <Skeleton variant="rounded" height={64} />
              </Box>
            ))
          : items.map((item, idx) => {
              const selected = item.id === selectedId;
              return (
                <Box
                  component="li"
                  key={item.id}
                  sx={{
                    borderTop: idx > 0 ? "1px solid" : "none",
                    borderColor: "divider"
                  }}
                >
                  <ButtonBase
                    onClick={() => onSelect(item.id)}
                    aria-current={selected ? "true" : undefined}
                    sx={{
                      width: "100%",
                      minHeight: { xs: 68, md: 64 },
                      justifyContent: "flex-start",
                      textAlign: "left",
                      px: 2,
                      py: 1.5,
                      borderInlineStart: "4px solid",
                      borderInlineStartColor: selected ? "primary.main" : "transparent",
                      bgcolor: selected ? activeTokens.bg : "transparent",
                      transition: "background-color 150ms ease, border-color 150ms ease",
                      "&:hover": { bgcolor: selected ? activeTokens.bg : "action.hover" },
                      "&.Mui-focusVisible": {
                        outline: `2px solid ${theme.palette.primary.main}`,
                        outlineOffset: -2
                      }
                    }}
                  >
                    <Stack spacing={0.5} sx={{ minWidth: 0, width: "100%" }}>
                      <Typography sx={{ fontSize: 14.5, fontWeight: 700, overflowWrap: "anywhere", color: "text.primary" }}>
                        {item.title}
                      </Typography>
                      <Typography sx={{ fontSize: 12.5, color: "text.secondary" }}>
                        {item.subtitle}
                      </Typography>
                      {item.badge && (
                        <Box sx={{ pt: 0.25 }}>
                          <ToneBadge tone={item.badge.tone} shape={item.badge.shape} label={item.badge.label} />
                        </Box>
                      )}
                    </Stack>
                  </ButtonBase>
                </Box>
              );
            })}
        {!loading && items.length === 0 && (
          <Box component="li">
            <Typography sx={{ fontSize: 13.5, color: "text.secondary", p: 2 }}>{emptyText}</Typography>
          </Box>
        )}
      </Stack>
    </Paper>
  );
}
