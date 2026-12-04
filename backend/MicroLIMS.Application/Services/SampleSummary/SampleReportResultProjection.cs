using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.DTOs;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using Microsoft.EntityFrameworkCore;

namespace MicroLIMS.Application.Services;

internal static class SampleReportResultProjection
{
    internal sealed record LocationObservation(GrowthObservation Growth, string? ReportedResult,
        ResultStatus? Status, List<GrowthObservation> Plates);

    internal sealed record ProjectedResults(int OrderId, TestOrderSummaryDetailDto Order, List<LocationObservation> Observations)
    {
        internal string TestDisplayName => Order.TestDisplayName;

        internal TestOrderSummaryDetailDto ToReportOrder()
        {
            if (Order.Locations.Count == 1 && !TestOrderConformance.UsesLocationResults(1, Order.Analysis?.ParameterResults.Count > 0))
                Order.Locations = [];
            else if (Observations.Count > 0)
                Order.Locations = Observations.Select(o =>
                {
                    var (value, status) = TestOrderConformance.LocationPathogenResult(o.Growth, o.ReportedResult, o.Status, o.Plates);
                    return new SampleLocationDetailDto { ReportedResult = value, Status = status };
                }).ToList();
            return Order;
        }
    }

    internal static IQueryable<ProjectedResults> ProjectReportOrders(IMicroLimsDbContext db, IQueryable<TestOrder> orders)
    {
        // Read the report's source rows and reuse its result selection and conformance rules.
        // Limits come from the recorded result snapshots.
        return orders.OrderBy(o => o.Id).Select(o => new ProjectedResults(o.Id, new TestOrderSummaryDetailDto
        {
            TestDisplayName = db.TestDefinitions.Where(t => t.Code == o.TestCode).Select(t => t.DisplayName).FirstOrDefault() ?? o.TestCode,
            Locations = db.SampleLocations.Where(l => l.TestOrderId == o.Id).OrderBy(l => l.Id)
                .Select(l => new SampleLocationDetailDto
                {
                    Status = l.Status, ReportedResult = l.ReportedResult, CFUResult = l.CFUResult,
                    CalculatedResult = l.CalculatedResult, Unit = l.Unit, SpecLimit = l.SpecLimit
                }).ToList(),
            Analysis = db.TestAnalyses.Where(a => a.TestOrderId == o.Id && a.IsActive).OrderByDescending(a => a.Id)
                .Select(a => new AnalysisDetailDto
                {
                    ParameterResults = a.ParameterResults.Where(p => p.IsActive).OrderBy(p => p.Id)
                        .Select(p => new ParameterResultDetailDto
                        {
                            ParameterName = p.ParameterName, ComparisonStatus = p.ComparisonStatus, ReportedDisplay = p.ReportedDisplay,
                            ReportedValue = p.ReportedValue, Unit = p.Unit, SpecLimit = p.SpecLimit
                        }).ToList()
                }).FirstOrDefault(),
            CountTestReadings = db.CountTestReadings.Where(r => r.TestOrderId == o.Id && r.IsActive)
                .OrderByDescending(r => r.Id).Take(1).Select(r => new CountTestReadingDetailDto
                {
                    Status = r.Status, ReportedResult = r.ReportedResult, CalculatedResult = r.CalculatedResult,
                    SpecLimit = r.SpecLimit,
                    Unit = db.ResultRecords.Where(p => p.TestOrderId == o.Id && p.SourceTable == nameof(CountTestReading) && p.SourceId == r.Id)
                        .OrderByDescending(p => p.Round).Select(p => p.Unit).FirstOrDefault()
                }).ToList(),
            Results = o.Results.Where(r => r.InvalidatedAt == null).OrderByDescending(r => r.Id).Take(1)
                .Select(r => new ResultDetailDto { RawValue = r.RawValue, InterpretedValue = r.InterpretedValue }).ToList(),
            PathogenObservations = db.PathogenObservations.Where(p => p.TestOrderId == o.Id)
                .Select(p => new PathogenObservationDetailDto { Observation = p.Observation.ToString() }).ToList(),
            BiochemicalResults = db.WorkflowStepResults.Where(r => r.TestOrderId == o.Id && r.BiochemicalResultText != null
                    && r.BiochemicalOrganismDetected != null)
                .OrderByDescending(r => r.Id).Take(1)
                .Select(r => new BiochemicalResultDetailDto { OrganismDetected = r.BiochemicalOrganismDetected }).ToList()
        }, db.LocationPathogenObservations.Where(obs => obs.TestOrderId == o.Id)
            .OrderBy(obs => obs.ObservedAt)
            .Select(obs => new LocationObservation(obs.GrowthObservation,
                obs.SampleLocation == null ? null : obs.SampleLocation.ReportedResult,
                obs.SampleLocation == null ? null : obs.SampleLocation.Status,
                obs.ConfirmatoryPlateObservations.Select(p => p.Observation).ToList()))
            .ToList())).AsSplitQuery();
    }
}
