using System.Linq.Expressions;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Services.Erp;
using MicroLIMS.Domain.Entities.PublicApi;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using Microsoft.EntityFrameworkCore;

namespace MicroLIMS.Application.Services.PublicApi;

public sealed record CustomerDto(int Id, string Code, string Name, bool IsActive, uint Version);
public sealed record SaveCustomerRequest(string Code, string Name, bool IsActive = true, string? Reason = null);

public sealed class CustomerService(IMicroLimsDbContext db)
{
    private const string CodeIndex = "IX_Customers_Code";
    private const int MaxReasonLength = 1000;
    private static readonly Expression<Func<Customer, CustomerDto>> Project =
        c => new CustomerDto(c.Id, c.Code, c.Name, c.IsActive, c.Version);

    public async Task<IReadOnlyList<CustomerDto>> ListAsync(
        int afterId = 0, int pageSize = 25, CancellationToken ct = default) =>
        await ListCoreAsync(afterId, pageSize, activeOnly: false, ct);

    public Task<IReadOnlyList<CustomerDto>> ListActiveAsync(int afterId, int pageSize, CancellationToken ct) =>
        ListCoreAsync(afterId, pageSize, activeOnly: true, ct);

    private async Task<IReadOnlyList<CustomerDto>> ListCoreAsync(int afterId, int pageSize, bool activeOnly, CancellationToken ct)
    {
        var (_, size) = Paging.Normalize(1, pageSize, defaultPageSize: 25);
        return await db.Customers.AsNoTracking().Where(c => c.Id > afterId && (!activeOnly || c.IsActive))
            .OrderBy(c => c.Id).Take(size).Select(Project).ToListAsync(ct);
    }

    public async Task<CustomerDto> GetAsync(int id, CancellationToken ct = default) =>
        await db.Customers.AsNoTracking().Where(c => c.Id == id).Select(Project).SingleOrDefaultAsync(ct)
            ?? throw NotFound();

    public Task<CustomerDto> CreateAsync(SaveCustomerRequest request, int userId, CancellationToken ct = default) =>
        SaveAsync(new Customer(), request, userId, ct);

    public async Task<CustomerDto> UpdateAsync(int id, SaveCustomerRequest request, int userId, CancellationToken ct = default)
    {
        var customer = await db.Customers.SingleOrDefaultAsync(c => c.Id == id, ct) ?? throw NotFound();
        RecordVersion.EnsureCurrent(db, customer);

        var reason = request.Reason?.Trim();
        if (string.IsNullOrEmpty(reason))
            throw new BusinessRuleException(MessageCodes.CustomerReasonRequired, "Enter the reason for this change.");
        if (reason.Length > MaxReasonLength)
            throw new BusinessRuleException(MessageCodes.CustomerReasonTooLong, "The reason cannot be longer than 1000 characters.");

        db.SetNextAuditReason(customer, reason);
        return await SaveAsync(customer, request, userId, ct);
    }

    private async Task<CustomerDto> SaveAsync(Customer customer, SaveCustomerRequest request, int userId, CancellationToken ct)
    {
        var code = request.Code.Trim().ToUpperInvariant();
        var name = request.Name.Trim();
        if (code.Length is 0 or > 50 || !IntegrationClientService.IsValidCode(code) || name.Length is 0 or > 200)
            throw new BusinessRuleException(MessageCodes.CustomerInvalid, "Provide a valid customer code and name.");

        customer.Code = code;
        customer.Name = name;
        customer.IsActive = request.IsActive;
        db.CurrentUserId = userId;
        if (customer.Id == 0)
            db.Customers.Add(customer);

        if (!await db.TrySaveChangesAsync(ct, CodeIndex))
        {
            db.Entry(customer).State = EntityState.Detached;
            throw new BusinessRuleException(MessageCodes.CustomerDuplicateCode, "A customer with this code already exists.");
        }

        return new CustomerDto(customer.Id, customer.Code, customer.Name, customer.IsActive, customer.Version);
    }

    internal static async Task EnsureActiveAsync(IMicroLimsDbContext db, int? customerId, CancellationToken ct)
    {
        if (customerId is int id && !await db.Customers.AsNoTracking().AnyAsync(c => c.Id == id && c.IsActive, ct))
            throw new BusinessRuleException(MessageCodes.CustomerUnavailable, "Select an active customer.");
    }

    private static NotFoundException NotFound() =>
        new(MessageCodes.CustomerNotFound, "The customer could not be found.");
}
