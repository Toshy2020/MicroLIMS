using MicroLIMS.Domain.Entities.Erp;
using MicroLIMS.Domain.Enums;

namespace MicroLIMS.Domain.Entities.PublicApi;

public class ServiceAccountScope
{
    public int Id { get; set; }
    public int ClientId { get; set; }
    public IntegrationClient Client { get; set; } = null!;
    public PublicApiResource Resource { get; set; }
    public int? SectionId { get; set; }
}
