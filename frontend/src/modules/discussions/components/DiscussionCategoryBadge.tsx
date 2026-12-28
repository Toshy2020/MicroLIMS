import { MetaBadge } from "../../../components/StatusBadge";

// A category says what a post is about, not how anything turned out, so it is a neutral badge.
export function DiscussionCategoryBadge({ categoryName }: { categoryName: string }) {
  return <MetaBadge label={categoryName} />;
}
