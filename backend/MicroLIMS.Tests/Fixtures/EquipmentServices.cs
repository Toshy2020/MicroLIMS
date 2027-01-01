using MicroLIMS.Application.Services;
using MicroLIMS.Persistence.DbContext;
using MicroLIMS.Persistence.Helpers;

namespace MicroLIMS.Tests.Fixtures;

// The instrument register services as the container builds them, on the lab's own time zone.
internal static class EquipmentServices
{
    public static LabClock Clock(TimeProvider? time = null) => new(time ?? TimeProvider.System, LabClock.ResolveTimeZone("Africa/Cairo"));

    public static EquipmentInventoryService Inventory(MicroLimsDbContext db, TimeProvider? time = null) =>
        new(db, new UserSectionScopeService(db), Clock(time), new ElectronicSignatureService(db, time), new DatabaseSequenceHelper(db));

    public static EquipmentUseService Use(MicroLimsDbContext db, TimeProvider? time = null) =>
        new(db, new UserSectionScopeService(db), Clock(time));
}
