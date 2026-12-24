namespace MicroLIMS.Domain.Entities;

// One sample location covered by a session confirmatory incubation (G45 item 11). A start saves the locations it
// covers so the incubation can close when all of them are read, and so a reading is only accepted for a location
// that a start covers. Starts made before this table existed have no rows here and are never guessed or back-filled.
public class IncubationLocation
{
    public int Id { get; set; }

    public int IncubationId { get; set; }
    public Incubation? Incubation { get; set; }

    public int SampleLocationId { get; set; }
    public SampleLocation? SampleLocation { get; set; }
}
