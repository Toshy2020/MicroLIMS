using MicroLIMS.Domain.Enums;

namespace MicroLIMS.Application.Helpers;

/// <summary>
/// Canonical frontend route builders for searchable and scannable laboratory records.
/// </summary>
public static class RecordNavigationTargets
{
    public static string Sample(int id) => $"/receiving-testing?sampleId={id}";

    public static string TestOrder(int sampleId, int testOrderId) =>
        $"/receiving-testing?sampleId={sampleId}&testOrderId={testOrderId}";

    public static string Material() => "/inventory/materials";

    public static string EquipmentAsset(int id) => $"/inventory/equipment/{id}";

    public static string MediaLot() => "/laboratory-configuration/media";

    public static string Document(int id) => $"/document-control/documents/{id}";

    public static string SolutionPreparation(int id) => $"/preparation/{id}";

    public static string Item() => "/laboratory-configuration/items";

    public static string Specification(int id) => $"/laboratory-configuration/specifications?id={id}";

    public static string TestDefinition(PhyschemArea? area, int id)
    {
        var path = area switch
        {
            PhyschemArea.RawPackaging => "rm-pm-test-master",
            PhyschemArea.FinishedProduct or PhyschemArea.Both => "fp-test-master",
            _ => "test-master"
        };
        return $"/laboratory-configuration/{path}?id={id}";
    }

    public static string Cryovial(int id) => $"/cryovials/{id}/report";

    public static string StorageLocation(int id) => $"/retention/locations?id={id}";

    public static string RetainedSample(int id) => $"/retention/samples/{id}";

    public static string ForLabelEntity(LabelEntityType type, int id) => type switch
    {
        LabelEntityType.Sample => Sample(id),
        LabelEntityType.MediaLot => MediaLot(),
        LabelEntityType.SolutionPreparation => SolutionPreparation(id),
        LabelEntityType.Cryovial => Cryovial(id),
        LabelEntityType.MaterialStockLot => Material(),
        LabelEntityType.EquipmentAsset => EquipmentAsset(id),
        LabelEntityType.StorageLocation => StorageLocation(id),
        LabelEntityType.RetainedSample => RetainedSample(id),
        _ => throw new ArgumentOutOfRangeException(nameof(type), type, "Unsupported label entity type.")
    };
}
