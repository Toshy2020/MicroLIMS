namespace MicroLIMS.Domain.Entities;

// The medium a session confirmatory incubation was started with, one row per configured medium index (G45 round 4).
// The material (and the lot when one was given) is saved by the start, so the medium of a reading is decided by the
// server from the start, never guessed by the browser. Starts made before this table existed have no rows.
public class IncubationMedium
{
    public int Id { get; set; }

    public int IncubationId { get; set; }
    public Incubation? Incubation { get; set; }

    public int MediumIndex { get; set; }

    public int MaterialId { get; set; }
    public Material? Material { get; set; }

    public int? MediaId { get; set; }
    public Media? Media { get; set; }
}
