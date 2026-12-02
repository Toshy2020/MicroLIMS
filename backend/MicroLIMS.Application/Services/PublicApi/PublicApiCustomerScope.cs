using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;

namespace MicroLIMS.Application.Services.PublicApi;

public static class PublicApiCustomerScope
{
    public static IQueryable<Sample> Apply(IQueryable<Sample> samples, PublicApiPrincipal principal) =>
        principal.AccountType switch
        {
            ServiceAccountType.Internal => samples,
            ServiceAccountType.Customer when principal.CustomerId is int id && id > 0 =>
                samples.Where(s => s.CustomerId == id &&
                    (s.Status == SampleStatus.Approved || s.Status == SampleStatus.Rejected)),
            _ => samples.Where(s => false)
        };
}
