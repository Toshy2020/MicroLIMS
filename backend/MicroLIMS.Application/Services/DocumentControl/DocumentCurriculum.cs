using MicroLIMS.Application.Abstractions.Persistence;

namespace MicroLIMS.Application.Services.DocumentControl;

internal sealed class CurriculumReader
{
    public int UserId { get; init; }
    public int MasterId { get; init; }
}

// The one rule for whom an active role curriculum requires to read a document: users of its role and, when it names
// a department, only those who are members of that department. The reading tasks and the training matrix share it.
internal static class DocumentCurriculum
{
    public static IQueryable<CurriculumReader> Readers(IMicroLimsDbContext db) =>
        from item in db.DocumentRoleCurriculumItems
        where item.DocumentRoleCurriculum.IsActive
        from user in db.Users
        where user.RoleId == item.DocumentRoleCurriculum.RoleId
              && (item.DocumentRoleCurriculum.DepartmentId == null ||
                  db.UserOrgMemberships.Any(m => m.UserId == user.Id && m.DepartmentId == item.DocumentRoleCurriculum.DepartmentId))
        select new CurriculumReader { UserId = user.Id, MasterId = item.DocumentMasterId };
}
