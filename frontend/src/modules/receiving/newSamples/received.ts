import { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import type { LabelTarget } from "../../../services/labelService";

export interface Received {
  samples: Array<{ id: number; referenceNumber: string; warnings: string[]; preparationStatus?: string }>;
}

export const labelTargets = (received: Received): LabelTarget[] =>
  received.samples.map((s) => ({ entityType: "Sample", entityId: s.id, code: s.referenceNumber, displayName: "Sample" }));

// What the "New samples" page recorded, handed to the page it returns to. Taken once: the history
// entry is cleared so a reload or Back does not show it again.
export function useReceivedSamples(onArrive: (received: Received) => void) {
  const location = useLocation();
  const navigate = useNavigate();
  const [received, setReceived] = useState<Received | null>(null);
  const incoming = (location.state as { received?: Received } | null)?.received;

  useEffect(() => {
    if (!incoming) return;
    setReceived(incoming);
    onArrive(incoming);
    navigate(`${location.pathname}${location.search}`, { replace: true, state: null });
  }, [incoming, onArrive, navigate, location.pathname, location.search]);

  return { received, clear: () => setReceived(null) };
}
