using System.Runtime.CompilerServices;
using System.Text.RegularExpressions;
using MicroLIMS.Domain.Enums;
using Xunit;

namespace MicroLIMS.Tests.ArchitectureTests;

public sealed class ChangeControlWriteCoverageTests
{
    private static readonly Regex MethodHeader = new(
        @"(?m)^    (?<access>public|private|internal) (?:static )?(?:async )?[^\r\n(]+?\b(?<name>\w+)\s*\(");
    private static readonly Regex GateCall = new(
        @"\b_gate\s*\.\s*Ensure(?:Allowed|SpecificationCreateAllowed)\w*Async\s*\(");
    private static readonly Regex PersistenceWrite = new(
        @"\b(?:SaveChanges|ExecuteUpdate|ExecuteDelete)Async\s*\(");

    private static readonly Dictionary<string, string[]> UnregulatedWrites = new()
    {
        ["WaterMasterDataService"] =
        [
            "CreateWaterSamplingPointAsync", "CreateWaterSamplingPointsBatchAsync",
            "SetWaterPointLabFrequencyAsync", "DeleteWaterPointLabFrequencyAsync", "CreateWaterDepartmentAsync", "DeleteWaterDepartmentAsync"
        ],
        ["EnvironmentalMonitoringMasterDataService"] =
        [
            "CreateDepartmentAsync", "DeleteDepartmentAsync", "CreateRoomAsync", "CreateRoomsBatchAsync",
            "SetRoomLabFrequencyAsync"
        ],
        ["AfterCleaningMasterDataService"] =
        [
            "CreateMachineAsync", "UpdateMachineAsync", "DeleteMachineAsync",
            "CreateMachinePartAsync", "UpdateMachinePartAsync", "DeleteMachinePartAsync"
        ],
        ["TestDefinitionMasterDataService"] = ["ValidateTestDefinitionAsync"],
        ["HplcMethodService"] = [],
        ["ItemService"] = [],
        ["SpecificationMasterDataService"] = [],
        ["TestStageReplicateMasterDataService"] = [],
        ["TestWorkflowStepMasterDataService"] = []
    };

    [Fact]
    public void Every_public_master_data_writer_checks_the_gate()
    {
        var services = ServicesDirectory();
        var findings = new List<string>();
        foreach (var (service, exemptions) in UnregulatedWrites)
        {
            var files = Directory.GetFiles(services, service + "*.cs", SearchOption.AllDirectories);
            Assert.NotEmpty(files);
            var content = Regex.Replace(string.Join(Environment.NewLine, files.Select(File.ReadAllText)), @"(?m)^\s*//[^\r\n]*", "");
            var headers = MethodHeader.Matches(content).Cast<Match>().ToArray();
            var methods = headers.Select((match, index) => new Method(
                match.Groups["name"].Value, match.Groups["access"].Value == "public",
                content[(match.Index + match.Length)..(index + 1 < headers.Length ? headers[index + 1].Index : content.Length)]))
                .ToArray();

            Assert.Contains(methods, method => method.IsPublic && GateCall.IsMatch(method.Source));
            foreach (var method in methods.Where(m => m.IsPublic && !exemptions.Contains(m.Name)))
            {
                var guarded = PersistenceWrite.IsMatch(method.Source)
                    ? GateCall.IsMatch(method.Source)
                    : Reaches(method, GateCall, methods, []);
                if (Reaches(method, PersistenceWrite, methods, []) && !guarded)
                    findings.Add(service + "." + method.Name);
            }
        }
        Assert.Empty(findings);
    }

    [Fact]
    public void Extended_quality_link_values_are_append_only()
    {
        Assert.Equal(13, (int)QualityLinkTargetType.QualityRecord);
        Assert.Equal(14, (int)QualityLinkTargetType.WaterSamplingConfiguration);
        Assert.Equal(15, (int)QualityLinkTargetType.RoomTestConfiguration);
        Assert.Equal(16, (int)QualityLinkTargetType.MachinePartConfiguration);
        Assert.Equal(17, (int)QualityLinkTargetType.HplcMethod);
        Assert.Equal(18, (int)QualityLinkTargetType.WaterSamplingPoint);
        Assert.Equal(19, (int)QualityLinkTargetType.Room);
    }

    private static string ServicesDirectory([CallerFilePath] string path = "") =>
        Path.GetFullPath(Path.Combine(Path.GetDirectoryName(path)!, "..", "..", "MicroLIMS.Application", "Services"));

    private static bool Reaches(Method method, Regex operation, Method[] methods, HashSet<Method> seen) =>
        seen.Add(method) && (operation.IsMatch(method.Source) ||
            methods.Any(other => Regex.IsMatch(method.Source, $@"\b{other.Name}\s*\(") &&
                Reaches(other, operation, methods, seen)));

    private sealed record Method(string Name, bool IsPublic, string Source);
}
