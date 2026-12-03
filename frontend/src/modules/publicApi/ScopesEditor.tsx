import { Button, MenuItem, Stack, TextField } from "@mui/material";
import { useTranslation } from "../../i18n";
import type { LaboratorySection } from "../../services/laboratorySectionService";
import { resources, type AccountType, type Resource, type Scope } from "../../services/publicApiService";

export function allowedResources(type: AccountType): readonly Resource[] {
  return type === "Internal" ? resources : resources.filter(resource =>
    resource !== "Quality" && resource !== "Documents" && resource !== "Kpis");
}

export function ScopesEditor({ accountType, value, onChange, sections, sectionsUnavailable }: {
  accountType: AccountType; value: Scope[]; onChange: (scopes: Scope[]) => void;
  sections: LaboratorySection[]; sectionsUnavailable?: boolean;
}) {
  const { t } = useTranslation("publicApi");
  const allowed = allowedResources(accountType);
  const visible = value.filter(scope => allowed.includes(scope.resource));
  const choices = [null, ...sections.map(section => section.sectionId)];
  const available = (resource: Resource, sectionId: number | null, index = -1) =>
    !visible.some((scope, i) => i !== index && scope.resource === resource && scope.sectionId === sectionId);
  const next = allowed.flatMap(resource => choices.map(sectionId => ({ resource, sectionId })))
    .find(scope => available(scope.resource, scope.sectionId));

  return <Stack component="fieldset" spacing={1} sx={{ border: 1, borderColor: "divider", minWidth: 0, m: 0 }}>
    <legend>{t("scopes")}</legend>
    {visible.map((scope, index) => <Stack key={index} direction={{ xs: "column", sm: "row" }} spacing={1}>
      <TextField select fullWidth label={t("resource")} value={scope.resource} onChange={e =>
        onChange(visible.map((row, i) => i === index ? { ...row, resource: e.target.value as Resource } : row))}>
        {allowed.map(resource => <MenuItem key={resource} value={resource}
          disabled={!available(resource, scope.sectionId, index)}>{t(`resources.${resource}`)}</MenuItem>)}
      </TextField>
      <TextField select fullWidth label={t("section")} value={scope.sectionId ?? ""} disabled={sectionsUnavailable}
        onChange={e => onChange(visible.map((row, i) => i === index
          ? { ...row, sectionId: e.target.value ? Number(e.target.value) : null } : row))}>
        <MenuItem value="" disabled={!available(scope.resource, null, index)}>{t("allSections")}</MenuItem>
        {scope.sectionId != null && !choices.includes(scope.sectionId) &&
          <MenuItem value={scope.sectionId} disabled>{t("sectionId", { id: scope.sectionId })}</MenuItem>}
        {sections.map(section => <MenuItem key={section.sectionId} value={section.sectionId}
          disabled={!available(scope.resource, section.sectionId, index)}>{section.sectionCode} · {section.sectionName}</MenuItem>)}
      </TextField>
      <Button onClick={() => onChange(visible.filter((_, i) => i !== index))}
        aria-label={t("removeScope", { index: index + 1 })}>{t("remove")}</Button>
    </Stack>)}
    <Button disabled={!next || sectionsUnavailable} onClick={() => { if (next) onChange([...visible, next]); }}>
      {t("addScope")}
    </Button>
  </Stack>;
}
