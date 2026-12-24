import StarIcon from "@mui/icons-material/Star";
import { ToneBadge } from "../../../components/StatusBadge";

export function ImportantBadge({ label }: { label: string }) {
  return <ToneBadge tone="pale" label={label} icon={<StarIcon sx={{ fontSize: 14 }} aria-hidden="true" />} />;
}
