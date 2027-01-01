import type { TFunction } from "i18next";
import type {
  DocumentApprovalTaskDto,
  DocumentMasterDto,
  DocumentReviewTaskDto,
  DocumentRevisionDto,
  PeriodicReviewTaskDto,
  RevisionFileDto
} from "../types/documentControlTypes";

const IN_WORK = new Set(["Draft", "InReview", "AwaitingApproval"]);
const PREPARATION = new Set(["Draft", "InReview", "AwaitingApproval", "FutureEffective"]);
const ONCE_EFFECTIVE = new Set(["Effective", "Superseded", "Obsolete"]);

export interface RecordRevisions {
  newestFirst: DocumentRevisionDto[];
  // The revision the laboratory works from.
  effective: DocumentRevisionDto | null;
  // Draft, in review or awaiting approval.
  inWork: DocumentRevisionDto | null;
  // In work, or approved and waiting for its date.
  preparation: DocumentRevisionDto | null;
  // The revision the page's actions and tasks are about.
  current: DocumentRevisionDto | null;
  everEffective: boolean;
}

export function recordRevisions(doc: DocumentMasterDto): RecordRevisions {
  const newestFirst = [...doc.revisions].sort((a, b) => b.revisionSequence - a.revisionSequence);
  const effective = newestFirst.find((r) => r.id === doc.currentEffectiveRevisionId) ?? null;
  const inWork = newestFirst.find((r) => IN_WORK.has(r.revisionStatus)) ?? null;
  const preparation = newestFirst.find((r) => PREPARATION.has(r.revisionStatus)) ?? null;
  return {
    newestFirst,
    effective,
    inWork,
    preparation,
    current: preparation ?? effective ?? newestFirst[0] ?? null,
    everEffective: doc.currentEffectiveRevisionId != null || newestFirst.some((r) => ONCE_EFFECTIVE.has(r.revisionStatus))
  };
}

export const activeFile = (revision: DocumentRevisionDto | null | undefined, role: RevisionFileDto["fileRole"]) =>
  revision?.files?.find((f) => f.fileRole === role && f.isActive) ?? null;

/** A revision nobody may work from yet: its files carry no status mark, so the button says so. */
export const isDraftStatus = (status: string) => IN_WORK.has(status);

export interface RecordTasks {
  reviews: DocumentReviewTaskDto[];
  approvals: DocumentApprovalTaskDto[];
  periodic: PeriodicReviewTaskDto[];
}

export const openReviewTask = (tasks: DocumentReviewTaskDto[]) =>
  tasks.find((task) => task.status === "Pending" || task.status === "InProgress") ?? null;

export const pendingApprovalTask = (tasks: DocumentApprovalTaskDto[]) => tasks.find((task) => task.status === "Pending") ?? null;

export function formatBytes(bytes: number, t: TFunction): string {
  if (bytes < 1024) return t("bytes.b", { size: bytes });
  if (bytes < 1024 * 1024) return t("bytes.kb", { size: Math.round(bytes / 1024) });
  return t("bytes.mb", { size: (bytes / (1024 * 1024)).toFixed(1) });
}

export const shortHash = (hash: string) => (hash && hash.length > 10 ? `${hash.slice(0, 4)}...${hash.slice(-4)}` : hash);
