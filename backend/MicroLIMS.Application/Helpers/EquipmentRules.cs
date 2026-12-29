using MicroLIMS.Domain.Enums;

namespace MicroLIMS.Application.Helpers;

/// <summary>
/// Shared rules for equipment master data that both validation and summary projection consume.
/// </summary>
public static class EquipmentRules
{
    public static readonly IReadOnlyList<EquipmentType> DataSystemRequiredTypes =
    [
        EquipmentType.Hplc,
        EquipmentType.IcpOes
    ];

    public static bool RequiresDataSystem(EquipmentType type) =>
        type is EquipmentType.Hplc or EquipmentType.IcpOes;
}
