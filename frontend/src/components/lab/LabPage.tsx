import { Stack } from "@mui/material";
import type { ReactNode } from "react";
import { PageHeader } from "../PageHeader";

interface LabPageProps {
  title: string;
  subtitle?: string;
  // Primary action(s), right-aligned in the header.
  actions?: ReactNode;
  kpis?: ReactNode;
  filters?: ReactNode;
  children: ReactNode;
  // Hosted inside another page that already has the title: skips the heading, keeps the actions.
  embedded?: boolean;
  // Suppress the PageHeader favourite star on generic fallback screens.
  hideStar?: boolean;
  titleAside?: ReactNode;
  oneRowHeader?: boolean;
  // Stands above the title: the way back of a record page.
  lead?: ReactNode;
}

// Page anatomy for register-style pages: header -> KPIs -> filters ->
// content. Gaps live here so pages never set their own; the outer padding
// comes from MainLayout's <main>, like every other page (this used to add
// its own p: 3 on top, so these pages sat 24px further in than the rest).
export function LabPage({ title, subtitle, actions, kpis, filters, children, embedded, hideStar, titleAside, oneRowHeader, lead }: LabPageProps) {
  return (
    <Stack spacing={2}>
      {lead}
      {embedded
        ? actions && <Stack direction="row" spacing={1} sx={{ justifyContent: "flex-end", flexWrap: "wrap" }}>{actions}</Stack>
        : <PageHeader title={title} subtitle={subtitle} hideStar={hideStar} titleAside={titleAside} oneRow={oneRowHeader}>{actions}</PageHeader>}
      {kpis}
      {filters}
      {children}
    </Stack>
  );
}
