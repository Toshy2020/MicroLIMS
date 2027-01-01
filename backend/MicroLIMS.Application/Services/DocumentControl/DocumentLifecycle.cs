using System.Linq.Expressions;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;

namespace MicroLIMS.Application.Services.DocumentControl;

// The one definition of "the effective revision" and of an obsolete document, for queries and for loaded rows.
internal static class DocumentLifecycle
{
    public const string ObsoleteStatus = "Obsolete";

    public static DocumentRevision? EffectiveOf(IEnumerable<DocumentRevision> revisions) =>
        revisions.FirstOrDefault(r => r.RevisionStatus == DocumentRevisionStatus.Effective);

    // Obsolete: no revision is effective and the newest one that ever was is Obsolete. The record stays Active.
    public static bool IsObsolete(IEnumerable<(int Sequence, DocumentRevisionStatus Status)> revisions)
    {
        var formerlyEffective = revisions
            .Where(r => r.Status is DocumentRevisionStatus.Effective or DocumentRevisionStatus.Superseded or DocumentRevisionStatus.Obsolete)
            .OrderByDescending(r => r.Sequence)
            .ToList();
        return formerlyEffective.Count > 0 &&
               formerlyEffective[0].Status == DocumentRevisionStatus.Obsolete &&
               formerlyEffective.All(r => r.Status != DocumentRevisionStatus.Effective);
    }

    public static readonly Expression<Func<DocumentMaster, bool>> HasEffective =
        d => d.Revisions.Any(r => r.RevisionStatus == DocumentRevisionStatus.Effective);

    public static readonly Expression<Func<DocumentMaster, bool>> Obsolete =
        d => !d.Revisions.Any(r => r.RevisionStatus == DocumentRevisionStatus.Effective) &&
             d.Revisions
                 .Where(r => r.RevisionStatus == DocumentRevisionStatus.Superseded || r.RevisionStatus == DocumentRevisionStatus.Obsolete)
                 .OrderByDescending(r => r.RevisionSequence)
                 .Take(1)
                 .Any(r => r.RevisionStatus == DocumentRevisionStatus.Obsolete);
}
