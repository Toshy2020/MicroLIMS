using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Responses;

namespace MicroLIMS.API.Controllers;

[ApiController]
[Route("api/signature-meanings")]
[Authorize]
public sealed class SignatureMeaningsController : ControllerBase
{
    [HttpGet]
    public ApiResponse<IReadOnlyDictionary<string, string>> Get() =>
        ApiResponse<IReadOnlyDictionary<string, string>>.Ok(Enum.GetNames<SignatureMeaning>()
            .ToDictionary(name => name, ReportVocabulary.SignatureMeaning));
}
