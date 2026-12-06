namespace MicroLIMS.Domain.Entities;

public class EmGrade : IVersionedEntity
{
    public int Id { get; set; }
    public string Name { get; set; } = "";
    public int Order { get; set; }
    public bool IsActive { get; set; } = true;
    public uint Version { get; set; }
}

public class EmGradeMapping
{
    public string Text { get; set; } = "";
    public int GradeId { get; set; }
}

public class EmGradeMappingCompletion
{
    public int Id { get; set; }
    public DateTime CompletedAtUtc { get; set; }
}

public class EmArea : IVersionedEntity
{
    public int Id { get; set; }
    public string Name { get; set; } = "";
    public int? SectionId { get; set; }
    public bool ConfirmMarkers { get; set; }
    public uint Version { get; set; }
}

public class EmAreaDrawing
{
    public int Id { get; set; }
    public int AreaId { get; set; }
    public int VersionNo { get; set; }
    public string StorageKey { get; set; } = "";
    public string ContentType { get; set; } = "";
    public int Width { get; set; }
    public int Height { get; set; }
    public string Sha256 { get; set; } = "";
    public int UploadedByUserId { get; set; }
    public DateTime UploadedAtUtc { get; set; }
}

public class EmMarker : IVersionedEntity
{
    public int Id { get; set; }
    public int AreaId { get; set; }
    public int? RoomId { get; set; }
    public int? WaterSamplingPointId { get; set; }
    public decimal X { get; set; }
    public decimal Y { get; set; }
    public uint Version { get; set; }
}
