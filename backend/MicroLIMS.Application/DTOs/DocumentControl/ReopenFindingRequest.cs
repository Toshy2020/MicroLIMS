using System.ComponentModel.DataAnnotations;

namespace MicroLIMS.Application.DTOs.DocumentControl;

public class ReopenFindingRequest
{
    [MaxLength(4000)]
    public string? Note { get; set; }
}
