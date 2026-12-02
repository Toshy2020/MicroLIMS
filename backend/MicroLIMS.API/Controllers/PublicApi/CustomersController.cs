using System.Globalization;
using System.Security.Claims;
using MicroLIMS.Application.Services.PublicApi;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Responses;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace MicroLIMS.API.Controllers.PublicApi;

[ApiController]
[Route("api/customers")]
[Authorize(Policy = PermissionConstants.CustomersManage)]
public sealed class CustomersController(CustomerService service) : ControllerBase
{
    private int UserId => int.Parse(User.FindFirstValue(ClaimTypes.NameIdentifier) ?? "0", CultureInfo.InvariantCulture);

    [HttpGet]
    public async Task<IActionResult> List(int afterId = 0, int pageSize = 25, CancellationToken ct = default) =>
        Ok(ApiResponse<IReadOnlyList<CustomerDto>>.Ok(await service.ListAsync(afterId, pageSize, ct)));

    [HttpGet("{id:int}")]
    public async Task<IActionResult> Get(int id, CancellationToken ct = default) =>
        Ok(ApiResponse<CustomerDto>.Ok(await service.GetAsync(id, ct)));

    [HttpPost]
    public async Task<IActionResult> Create(SaveCustomerRequest request, CancellationToken ct = default) =>
        Ok(ApiResponse<CustomerDto>.Ok(await service.CreateAsync(request, UserId, ct)));

    [HttpPut("{id:int}")]
    public async Task<IActionResult> Update(int id, SaveCustomerRequest request, CancellationToken ct = default) =>
        Ok(ApiResponse<CustomerDto>.Ok(await service.UpdateAsync(id, request, UserId, ct)));
}
