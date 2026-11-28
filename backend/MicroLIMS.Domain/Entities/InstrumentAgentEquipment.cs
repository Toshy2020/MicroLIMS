namespace MicroLIMS.Domain.Entities;

/// <summary>
/// Join entity linking an <see cref="InstrumentAgent"/> to each <see cref="Equipment"/> record it serves.
/// </summary>
public class InstrumentAgentEquipment
{
    public int Id { get; set; }
    public int InstrumentAgentId { get; set; }
    public InstrumentAgent? InstrumentAgent { get; set; }
    public int EquipmentId { get; set; }
    public Equipment? Equipment { get; set; }
    public DateTime AddedAtUtc { get; set; }
    public int AddedByUserId { get; set; }
}
