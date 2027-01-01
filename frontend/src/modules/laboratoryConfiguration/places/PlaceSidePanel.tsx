import { useEffect, type ReactNode } from "react";
import { SidePanel } from "../../../components/configHierarchy";
import { useDiscardGuard } from "../../../hooks/useDiscardGuard";

interface PlaceSidePanelProps {
  open: boolean;
  overline?: string;
  title: string;
  dirty: boolean;
  saving?: boolean;
  busy?: boolean;
  saveDisabled?: boolean;
  saveLabel?: string;
  error?: string | null;
  errorAction?: ReactNode;
  onClose: () => void;
  onSave: () => void;
  onDirtyChange?: (dirty: boolean) => void;
  children: ReactNode;
}

export function PlaceSidePanel({
  open,
  overline,
  title,
  dirty,
  saving = false,
  busy = false,
  saveDisabled = false,
  saveLabel,
  error,
  errorAction,
  onClose,
  onSave,
  onDirtyChange,
  children
}: PlaceSidePanelProps) {
  const locked = saving || busy;

  useEffect(() => {
    onDirtyChange?.(open && dirty);
  }, [open, dirty, onDirtyChange]);

  useEffect(() => {
    return () => {
      onDirtyChange?.(false);
    };
  }, [onDirtyChange]);

  const discardGuard = useDiscardGuard(open && dirty && !locked, onClose);

  const handleClose = () => {
    if (locked) return;
    discardGuard.requestClose();
  };

  return (
    <>
      <SidePanel
        open={open}
        overline={overline}
        title={title}
        onClose={handleClose}
        onSave={onSave}
        saving={locked}
        saveDisabled={saveDisabled}
        saveLabel={saveLabel}
        error={error}
        errorAction={errorAction}
      >
        {children}
      </SidePanel>
      {discardGuard.confirmation}
    </>
  );
}
