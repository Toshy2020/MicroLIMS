using MicroLIMS.Domain.Enums;

namespace MicroLIMS.Application.DTOs.Erp;

public record ErpPlantMappingDto(
    int Id,
    uint Version,
    string Plant,
    int SectionId,
    string SectionCode,
    string SectionName,
    bool IsActive);

public record SaveErpPlantMappingRequest(string Plant, int SectionId);

public record ErpCategoryMappingDto(
    int Id,
    uint Version,
    string SapCategory,
    SampleCategory SampleCategory,
    bool IsActive);

public record SaveErpCategoryMappingRequest(string SapCategory, SampleCategory SampleCategory);

public record ErpDecisionMappingDto(
    int Id,
    uint Version,
    string Decision,
    string SapCode,
    bool IsActive);

public record SaveErpDecisionMappingRequest(string Decision, string SapCode);

public record ErpCharacteristicMappingDto(
    int Id,
    uint Version,
    string TestCode,
    string? ParameterName,
    string Characteristic,
    bool IsActive);

public record SaveErpCharacteristicMappingRequest(
    string TestCode,
    string? ParameterName,
    string Characteristic);

public record ErpMappingsOverviewDto(
    IReadOnlyList<ErpPlantMappingDto> Plants,
    IReadOnlyList<ErpCategoryMappingDto> Categories,
    IReadOnlyList<ErpDecisionMappingDto> Decisions,
    IReadOnlyList<ErpCharacteristicMappingDto> Characteristics);
