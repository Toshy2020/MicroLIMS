import { useEffect, useState } from "react";
import { Autocomplete, TextField } from "@mui/material";
import { apiClient } from "../../../services/apiClient";
import { useTranslation } from "../../../i18n";

export interface DirectoryPerson {
  id: number;
  fullName: string;
  username: string;
  isActive?: boolean;
}

interface Props {
  label: string;
  value: number | null;
  // The name to show while the directory does not list the chosen person.
  currentName?: string;
  onChange: (userId: number | null) => void;
  disabled?: boolean;
  required?: boolean;
  helperText?: string;
}

const personLabel = (p: DirectoryPerson) => (p.username ? `${p.fullName} (${p.username})` : p.fullName);

/** Picks a person by name from the user directory, never by typing an ID. */
export function PersonPicker({ label, value, currentName, onChange, disabled, required, helperText }: Props) {
  const { t } = useTranslation("documentControl");
  const [people, setPeople] = useState<DirectoryPerson[]>([]);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    apiClient
      .get("/users/directory", { signal: controller.signal })
      .then((res) => {
        const list: DirectoryPerson[] = res.data?.data ?? res.data ?? [];
        setPeople(list.filter((p) => p.isActive !== false));
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, []);

  const selected =
    people.find((p) => p.id === value) ??
    (value != null && currentName ? { id: value, fullName: currentName, username: "" } : null);

  return (
    <Autocomplete
      options={people}
      value={selected}
      getOptionLabel={personLabel}
      isOptionEqualToValue={(a, b) => a.id === b.id}
      onChange={(_, person) => onChange(person?.id ?? null)}
      disabled={disabled}
      renderInput={(params) => (
        <TextField
          {...params}
          label={label}
          required={required}
          error={failed}
          helperText={failed ? t("window.peopleFailed") : helperText}
        />
      )}
    />
  );
}
