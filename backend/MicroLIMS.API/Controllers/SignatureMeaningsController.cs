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
        ApiResponse<IReadOnlyDictionary<string, string>>.Ok(Catalogue());

    // Every meaning by name, plus "meaning:EntityType" for the records that read differently.
    private static Dictionary<string, string> Catalogue()
    {
        var sentences = Enum.GetNames<SignatureMeaning>()
            .ToDictionary(name => name, name => ReportVocabulary.SignatureMeaning(name));
        foreach (var key in ReportVocabulary.RecordSentenceKeys)
        {
            var parts = key.Split(':');
            sentences[key] = ReportVocabulary.SignatureMeaning(parts[0], parts[1]);
        }
        return sentences;
    }
}
