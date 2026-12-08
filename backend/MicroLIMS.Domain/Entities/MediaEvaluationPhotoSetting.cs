using MicroLIMS.Domain.Enums;

namespace MicroLIMS.Domain.Entities;

public class MediaEvaluationPhotoSetting : IVersionedEntity
{
    public int Id { get; set; }
    public uint Version { get; set; }
    public int SectionId { get; set; }
    public DocumentSection? Section { get; set; }
    public EvaluationType EvaluationType { get; set; }
    public bool PhotoRequired { get; set; }
}
