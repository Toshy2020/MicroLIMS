import type { ReactNode } from "react";
import { Pill } from "../../../components/StatusBadge";
import type { StatusTone } from "../../../theme/statusTokens";

// Thin adapter over the shared Pill, keeping monitoring's leading text symbol
// so a status is never told by colour alone and omitting any icon when no
// symbol is supplied.
export function StatusPill({ tone, symbol, size = "medium", children }: {
  tone: StatusTone;
  symbol?: string;
  size?: "small" | "medium";
  children: ReactNode;
}) {
  return (
    <Pill tone={tone} size={size} icon={symbol ? <span>{symbol}</span> : null}>
      {children}
    </Pill>
  );
}
