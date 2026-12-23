import { TablePagination } from "@mui/material";
import { useTranslation } from "../../../i18n";
import { ALL_ROWS_OPTION, DESKTOP_PAGE_SIZES, PAGE_SIZES } from "./registerTypes";

function usePaginationText() {
  const { t } = useTranslation();
  return {
    labelRowsPerPage: t("table.rowsPerPage"),
    labelDisplayedRows: ({ from, to, count }: { from: number; to: number; count: number }) =>
      t("table.displayedRows", { from, to, total: count }),
    getItemAriaLabel: (type: "first" | "last" | "next" | "previous") => t(`table.${type}Page`),
  };
}

export interface RegisterPaginationFooterProps {
  count: number;
  page: number;
  rowsPerPage: number;
  isAllPageSize?: boolean;
  isPhone: boolean;
  hasServerPaged: boolean;
  serverPageSizeOptions?: number[];
  onPageChange: (nextZeroBasedPage: number) => void;
  onRowsPerPageChange: (nextSize: number) => void;
}

export function RegisterPaginationFooter({
  count,
  page,
  rowsPerPage,
  isAllPageSize = false,
  isPhone,
  hasServerPaged,
  serverPageSizeOptions,
  onPageChange,
  onRowsPerPageChange,
}: RegisterPaginationFooterProps) {
  const { t } = useTranslation();
  const paginationText = usePaginationText();
  const desktopPageSizeOptions = DESKTOP_PAGE_SIZES.map((value) =>
    value === ALL_ROWS_OPTION ? { label: t("table.all"), value } : value
  );

  const rowsPerPageOptions = isPhone
    ? (serverPageSizeOptions ?? PAGE_SIZES)
    : hasServerPaged
      ? (serverPageSizeOptions ?? PAGE_SIZES)
      : desktopPageSizeOptions;

  return (
    <TablePagination
      component="div"
      count={count}
      page={!isPhone && isAllPageSize ? 0 : page}
      onPageChange={(_, p) => onPageChange(p)}
      rowsPerPage={!isPhone && isAllPageSize ? ALL_ROWS_OPTION : rowsPerPage}
      rowsPerPageOptions={rowsPerPageOptions}
      onRowsPerPageChange={(e) => onRowsPerPageChange(Number(e.target.value))}
      {...paginationText}
    />
  );
}
