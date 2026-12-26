using MicroLIMS.Application.Abstractions.Pdf;
using MicroLIMS.Application.DTOs;
using MicroLIMS.Application.Services;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Infrastructure.Pdf;
using UglyToad.PdfPig;
using Xunit;

namespace MicroLIMS.Tests.UnitTests;

// The exported/archived sample PDF is the single controlled report: it has
// to carry everything the on-screen printable report showed (results
// matrix, storage, After Cleaning traceability, the full lifecycle,
// incubation detail, analysis results and readings) and print every value
// in full rather than cutting it off.
public class SampleReportDocumentTests
{
    private static readonly DateTime T0 = new(2026, 9, 15, 18, 35, 0);

    private static SampleSummaryDto FinishedProduct() => new()
    {
        ReferenceNumber = "FP0926120",
        Category = "FinishedProduct",
        DisplayName = "Wellman Original",
        BatchNumber = "26021072",
        ControlNumber = "S26090103",
        CauseOfTesting = "Routine",
        Status = "Approved",
        ReceivedByName = "Ahmed shawky",
        ReceivedAt = T0,
        SampledBy = "IPQA",
        StorageCondition = "Refrigerator",
        StorageTimeHours = 24,
        TestOrders =
        {
            new TestOrderSummaryDetailDto
            {
                TestCode = "Salmonella", TestDisplayName = "Salmonella typhimurium", Status = "Approved", CurrentStep = "XLD",
                Incubations =
                {
                    new IncubationDetailDto { StepName = "TSB", MediaLotNumber = "TSB/03/26", MediaMaterialName = "Tryptic Soy Broth", IncubatorName = "Labtop", Temperature = "30.00-35.00 °C", StartedAt = T0.AddMinutes(39), StartedByName = "Ahmed shawky", CompletedAt = T0.AddDays(1), CompletedByName = "Nadeen Mohamed" },
                    new IncubationDetailDto { StepName = "RVS", MediaLotNumber = "RVS/01/26", IncubatorName = "Labtop", Temperature = "30.00-35.00 °C", StartedAt = T0.AddDays(4), StartedByName = "Ahmed shawky" },
                    new IncubationDetailDto { StepName = "XLD", MediaLotNumber = "XLD/09/26", IncubatorName = "Labtop", Temperature = "30.00-35.00 °C", StartedAt = T0.AddDays(6), StartedByName = "Ahmed shawky" }
                },
                PathogenObservations = { new PathogenObservationDetailDto { StepName = "XLD", StepOrder = 3, Observation = "NoGrowth", ObservedByName = "Ahmed shawky", ObservedAt = T0.AddDays(10) } }
            }
        },
        Timeline =
        {
            new SampleWorkflowEventDto { EventType = "ApprovalDecisionMade", Decision = "Approve", PerformedByName = "Mohamed Mahmoud", Timestamp = T0.AddDays(12) },
            new SampleWorkflowEventDto { EventType = "SubmittedForReview", PerformedByName = "Ahmed shawky", Timestamp = T0.AddDays(10), Comment = "All tests completed" }
        },
        Signatures = { new SignatureDto("Mohamed Mahmoud", "MMASH", "SectionHead", "Approved", T0.AddDays(12), null, "Sample") }
    };

    private static string PdfText(ReportDocument doc)
    {
        using var pdf = PdfDocument.Open(new ReportPdfRenderer().Render(doc));
        return string.Join("\n", pdf.GetPages().Select(p => string.Join(" ", p.GetWords().Select(w => w.Text))));
    }

    [Fact]
    public void Identity_ShowsStorage_AndAfterCleaningTraceabilityInPlaceOfBatch()
    {
        var fp = ReportDocumentMapper.ForSample(FinishedProduct()).Blocks.OfType<TwoColumnBlock>().Single();
        Assert.Contains(("Storage", "Refrigerator (24h)"), fp.Left);
        Assert.Contains(("Batch", "26021072"), fp.Left);

        var ac = FinishedProduct();
        ac.Category = "AfterCleaning";
        ac.PreviousProductName = "Wellman Plus";
        ac.PreviousProductBatchNumber = "B-77";
        var identity = ReportDocumentMapper.ForSample(ac).Blocks.OfType<TwoColumnBlock>().Single().Left;
        Assert.Contains(("Prev. product", "Wellman Plus"), identity);
        Assert.Contains(("Prev. batch", "B-77"), identity);
        Assert.DoesNotContain(identity, p => p.Item1 == "Batch");
    }

    [Fact]
    public void Timeline_RunsFromReceiptThroughEveryEvent_InTimeOrder()
    {
        var timeline = ReportDocumentMapper.ForSample(FinishedProduct()).Blocks.OfType<ListBlock>().Single(b => b.Label == "lifecycle timeline");

        Assert.Equal(new[] { "Received", "Testing started", "Submitted for review", "Approval decision made - Approve" },
            timeline.Rows.Select(r => r.Left));
        Assert.Contains("\"All tests completed\"", timeline.Rows[2].Right);
    }

    [Fact]
    [Trait("Requirement", "FS-RPT-006")]
    public void IncubationTable_NamesEachStep_AndKeepsOperatorNames()
    {
        var card = ReportDocumentMapper.ForSample(FinishedProduct()).Blocks.OfType<CardBlock>().Single();
        var table = Assert.Single(card.Tables);

        Assert.Equal(new[] { "TSB", "RVS", "XLD" }, table.Rows.Select(r => r[0]));
        Assert.Equal("TSB/03/26\nTryptic Soy Broth", table.Rows[0][1]);
        Assert.Equal("15-Sep-2026 19:14 +00:00\nAhmed shawky", table.Rows[0][5]);
        Assert.Equal("16-Sep-2026 18:35 +00:00\nNadeen Mohamed", table.Rows[0][6]);
    }

    [Fact]
    public void IncubationTable_NamesTheStage_OnlyForATransferredStep()
    {
        var sample = FinishedProduct();
        var incubations = sample.TestOrders[0].Incubations;
        incubations.Clear();
        incubations.Add(new IncubationDetailDto { StepName = "SDA", StageNumber = 1, StartedAt = T0, TransferredAt = T0.AddDays(2), TransferredByName = "Ahmed shawky" });
        incubations.Add(new IncubationDetailDto { StepName = "SDA", StageNumber = 2, StartedAt = T0.AddDays(2) });

        var table = ReportDocumentMapper.ForSample(sample).Blocks.OfType<CardBlock>().Single().Tables.Single();

        Assert.Equal("SDA\nStage 1", table.Rows[0][0]);
        Assert.Equal("SDA\nStage 2", table.Rows[1][0]);
        Assert.EndsWith("(transferred)", table.Rows[0][6]);
    }

    [Fact]
    public void SupportingRecords_ListedAfterTheTestCards_FromTheCertificate()
    {
        var sample = FinishedProduct();
        sample.Certificate.Sample.SupportingRows = new List<CoaSimpleRowDto>
        {
            new CoaSimpleRowDto { Kind = "NotApplicable", TestDisplayName = "Heavy metals", Result = "Not applicable (QC form NA-01)" },
            new CoaSimpleRowDto { Kind = "SupplierStated", TestDisplayName = "Particle size", Result = "20 mesh (stated by supplier)" }
        };

        var list = ReportDocumentMapper.ForSample(sample).Blocks.OfType<ListBlock>().Single(b => b.Label == "supporting records");

        Assert.Equal(new[] { ("Heavy metals", "Not applicable (QC form NA-01)"), ("Particle size", "20 mesh (stated by supplier)") }, list.Rows);
        Assert.DoesNotContain(ReportDocumentMapper.ForSample(FinishedProduct()).Blocks.OfType<ListBlock>(), b => b.Label == "supporting records");
    }

    [Fact]
    public void ResultsMatrix_CrossesLocatedTestsWithLocations()
    {
        var sample = FinishedProduct();
        sample.TestOrders.Add(new TestOrderSummaryDetailDto
        {
            TestCode = "TAMC",
            Locations =
            {
                new SampleLocationDetailDto { LocationKey = "1", LocationName = "Room A", CFUResult = 3, Unit = "CFU/plate", Status = ResultStatus.WithinLimits },
                new SampleLocationDetailDto { LocationKey = "2", LocationName = "Room A", CFUResult = 90, Unit = "CFU/plate", Status = ResultStatus.ActionLimitExceeded }
            }
        });

        var matrix = ReportDocumentMapper.ForSample(sample).Blocks.OfType<TableBlock>().Single();

        Assert.Equal(new[] { "Location", "TAMC (CFU/plate)" }, matrix.Table.Columns.Select(c => c.Header));
        Assert.Equal(2, matrix.Table.Rows.Count); // same name, distinct keys
        Assert.Equal("3", matrix.Table.Rows[0][1]);
        Assert.Equal("90\nAction limit exceeded", matrix.Table.Rows[1][1]);
        Assert.Equal(ReportTone.Danger, matrix.Table.CellTones![1][1]);
        Assert.Equal("1 exception", matrix.BadgeText);
    }

    [Fact]
    public void AnalysisTest_GetsParameterTable_AndReadingsTableAfterTheCard()
    {
        var sample = FinishedProduct();
        sample.TestOrders.Add(new TestOrderSummaryDetailDto
        {
            TestCode = "WV", TestDisplayName = "Weight variation", Status = "Approved",
            Analysis = new AnalysisDetailDto
            {
                AnalysisType = WorkflowType.WeightVariation, EquipmentCode = "BAL-01", EnteredByName = "Ahmed shawky",
                ParameterResults =
                {
                    new ParameterResultDetailDto
                    {
                        ParameterName = "Average weight", ReportedDisplay = "501.2 mg", Unit = "mg", SpecLimit = "475 - 525",
                        ComparisonStatus = ResultStatus.WithinLimits,
                        Readings = { new ResultReadingDetailDto { Index = 1, Value1 = 501.2m, Value3 = 0.04m } }
                    }
                }
            }
        });

        var blocks = ReportDocumentMapper.ForSample(sample).Blocks;
        var card = blocks.OfType<CardBlock>().Single(c => c.Title.StartsWith("WV"));
        var readings = blocks.OfType<TableBlock>().Single(b => b.Label.StartsWith("WV readings"));

        Assert.Equal("501.2 mg", card.HeadlineValue);
        Assert.Equal(new[] { "Average weight", "501.2", "mg", "475 - 525", "WithinLimits" }, card.TableRows.Single());
        Assert.Equal(new[] { "#", "Weight (mg)", "Deviation %" }, readings.Table.Columns.Select(c => c.Header));
        Assert.Equal(new[] { "1", "501.2", "0.04 %" }, readings.Table.Rows.Single());
        Assert.Equal(blocks.IndexOf(card) + 1, blocks.IndexOf(readings));
    }

    [Fact]
    public void SignedUvDriedAssay_ShowsValueAndLimit_AndNamesTheMoistureInWords()
    {
        // The ConditionsJson UvRecorder signs for a dried-basis assay: only the moisture entry it used.
        const string conditions = "{\"moisture\":{\"parameterResultId\":41,\"testOrderId\":17,\"percent\":5,\"role\":\"LossOnDrying\",\"testCode\":\"LOD\"}}";
        var sample = FinishedProduct();
        sample.TestOrders.Add(new TestOrderSummaryDetailDto
        {
            TestCode = "UV-ASSAY", TestDisplayName = "Riboflavin assay (UV)", Status = "Approved",
            Analysis = new AnalysisDetailDto
            {
                AnalysisType = WorkflowType.UvSpectrophotometry, EquipmentCode = "UV-01", EnteredByName = "Ahmed shawky",
                ConditionsJson = conditions,
                ParameterResults =
                {
                    new ParameterResultDetailDto
                    {
                        ParameterName = "Riboflavin", ReportedDisplay = "78.63 %", Unit = "%", SpecLimit = "73 - 79",
                        ComparisonStatus = ResultStatus.WithinLimits, CalculationJson = "{\"quantity\":\"Uv\"}"
                    }
                }
            }
        });

        var card = ReportDocumentMapper.ForSample(sample).Blocks.OfType<CardBlock>().Single(c => c.Title.StartsWith("UV-ASSAY"));

        Assert.Equal("78.63 %", card.HeadlineValue);
        Assert.Equal(new[] { "Riboflavin", "78.63", "%", "73 - 79", "WithinLimits" }, card.TableRows.Single());
        var line = Assert.Single(card.MetaLines, l => l.StartsWith("Conditions:"));
        Assert.Contains("Moisture", line);
        Assert.Contains("5 %", line);
        Assert.Contains("loss on drying", line, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("LOD", line);
        Assert.DoesNotContain("{", line);
        Assert.DoesNotContain("parameterResultId", line);
    }

    [Fact]
    public void SignedUvLimitTest_ShowsTheReadingAndTheReferenceItWasJudgedOn_WithNamedColumns()
    {
        var sample = FinishedProduct();
        sample.TestOrders.Add(new TestOrderSummaryDetailDto
        {
            TestCode = "UV-PO4", TestDisplayName = "Inorganic phosphate limit", Status = "Approved",
            Analysis = new AnalysisDetailDto
            {
                AnalysisType = WorkflowType.UvSpectrophotometry, EquipmentCode = "UV-01", EnteredByName = "Ahmed shawky",
                ParameterResults =
                {
                    new ParameterResultDetailDto
                    {
                        ParameterName = "Phosphate", ReportedDisplay = "0.151 AU", Unit = "AU", SpecLimit = "NMT 0.150",
                        ComparisonStatus = ResultStatus.OutOfSpecification,
                        CalculationJson = "{\"quantity\":\"Uv\",\"mode\":\"AbsorbanceLimit\",\"wavelengthNm\":830,\"referenceAbsorbance\":0.150}",
                        Readings = { new ResultReadingDetailDto { Index = 1, Value2 = 0.151m, Value3 = 830m, ComputedValue = 0.151m } }
                    }
                }
            }
        });

        var blocks = ReportDocumentMapper.ForSample(sample).Blocks;
        var card = blocks.OfType<CardBlock>().Single(c => c.Title.StartsWith("UV-PO4"));
        var readings = blocks.OfType<TableBlock>().Single(b => b.Label.StartsWith("UV-PO4 readings"));

        Assert.Contains("Reference absorbance 0.150", Assert.Single(card.MetaLines, l => l.StartsWith("Judged on:")));
        Assert.Equal(new[] { "#", "Absorbance", "Wavelength (nm)", "Result" }, readings.Table.Columns.Select(c => c.Header));
        Assert.Equal(new[] { "1", "0.151", "830", "0.151" }, readings.Table.Rows.Single());
    }

    [Fact]
    public void SignedUvStandardComparison_NamesTheStandardLotAndItsValues()
    {
        var sample = FinishedProduct();
        sample.TestOrders.Add(new TestOrderSummaryDetailDto
        {
            TestCode = "UV-STD", TestDisplayName = "Assay against standard", Status = "Approved",
            Analysis = new AnalysisDetailDto
            {
                AnalysisType = WorkflowType.UvSpectrophotometry, EquipmentCode = "UV-01", EnteredByName = "Ahmed shawky",
                ParameterResults =
                {
                    new ParameterResultDetailDto
                    {
                        ParameterName = "Assay", ReportedDisplay = "99.1 %", Unit = "%", SpecLimit = "98 - 102",
                        ComparisonStatus = ResultStatus.WithinLimits,
                        CalculationJson = "{\"quantity\":\"Uv\",\"mode\":\"StandardComparison\",\"standard\":{\"code\":\"RS-77\",\"purityPercent\":99.5,\"moisturePercent\":0.2,\"weightG\":0.025,\"absorbance\":0.48,\"volumeMl\":5}}"
                    }
                }
            }
        });

        var card = ReportDocumentMapper.ForSample(sample).Blocks.OfType<CardBlock>().Single(c => c.Title.StartsWith("UV-STD"));
        var line = Assert.Single(card.MetaLines, l => l.StartsWith("Judged on:"));

        Assert.Contains("RS-77", line);
        Assert.Contains("99.5", line);
        Assert.Contains("0.025", line);
        Assert.Contains("0.48", line);
        Assert.Contains("moisture 0.2 %", line);
        Assert.Contains("volume 5 mL", line);
    }

    [Fact]
    public void SignedUvRiboflavin_PrintsWhatItWasJudgedOnExactly_AndLabelsTheAsIsResult()
    {
        var sample = FinishedProduct();
        sample.TestOrders.Add(new TestOrderSummaryDetailDto
        {
            TestCode = "UV-RIBO", TestDisplayName = "Riboflavin assay (UV)", Status = "Approved",
            Analysis = new AnalysisDetailDto
            {
                AnalysisType = WorkflowType.UvSpectrophotometry, EquipmentCode = "UV-01", EnteredByName = "Ahmed shawky",
                ParameterResults =
                {
                    new ParameterResultDetailDto
                    {
                        ParameterName = "Riboflavin", ReportedDisplay = "78.63 %", Unit = "%", SpecLimit = "73 - 79",
                        ComparisonStatus = ResultStatus.WithinLimits,
                        CalculationJson = "{\"quantity\":\"Uv\",\"mode\":\"SpecificAbsorbanceAssay\",\"totalVolumeMl\":5000,\"specificAbsorbance\":328,\"moisturePercent\":5}",
                        Readings = { new ResultReadingDetailDto { Index = 1, Value1 = 0.1m, Value2 = 0.5m, Value3 = 444m, ComputedValue = 74.7m } }
                    }
                }
            }
        });

        var blocks = ReportDocumentMapper.ForSample(sample).Blocks;
        var card = blocks.OfType<CardBlock>().Single(c => c.Title.StartsWith("UV-RIBO"));
        var readings = blocks.OfType<TableBlock>().Single(b => b.Label.StartsWith("UV-RIBO readings"));

        Assert.Equal("Judged on: Total volume 5000 mL · A1% 328", Assert.Single(card.MetaLines, l => l.StartsWith("Judged on:")));
        Assert.Equal("Result (as is)", readings.Table.Columns[^1].Header);
        Assert.Equal("74.70", readings.Table.Rows.Single()[^1]);
    }

    [Fact]
    public void SignedUvLimitTest_PrintsTheReferenceAsTyped()
    {
        var sample = FinishedProduct();
        sample.TestOrders.Add(new TestOrderSummaryDetailDto
        {
            TestCode = "UV-PO4", TestDisplayName = "Inorganic phosphate limit", Status = "Approved",
            Analysis = new AnalysisDetailDto
            {
                AnalysisType = WorkflowType.UvSpectrophotometry, EquipmentCode = "UV-01", EnteredByName = "Ahmed shawky",
                ParameterResults =
                {
                    new ParameterResultDetailDto
                    {
                        ParameterName = "Phosphate", ReportedDisplay = "0.120 AU", Unit = "AU", SpecLimit = "NMT reference",
                        ComparisonStatus = ResultStatus.WithinLimits,
                        CalculationJson = "{\"quantity\":\"Uv\",\"mode\":\"AbsorbanceLimit\",\"referenceAbsorbance\":0.1496}"
                    }
                }
            }
        });

        var card = ReportDocumentMapper.ForSample(sample).Blocks.OfType<CardBlock>().Single(c => c.Title.StartsWith("UV-PO4"));

        Assert.Equal("Judged on: Reference absorbance 0.1496", Assert.Single(card.MetaLines, l => l.StartsWith("Judged on:")));
    }

    [Fact]
    public void SignatureMeaning_ComesFromTheSharedVocabulary()
    {
        var sig = ReportDocumentMapper.ForSample(FinishedProduct()).Blocks.OfType<SignatureBlock>().Single().Signatures.Single();

        Assert.Equal("I approve the release of this record for its intended use.", sig.Meaning);
        Assert.Equal(sig.Meaning, FinishedProduct().Signatures[0].MeaningText);
        Assert.Equal("In testing", new SampleSummaryDto { Status = "InTesting" }.StatusDisplay);
    }

    [Fact]
    public void RenderedPdf_PrintsIncubationValuesInFull()
    {
        var text = PdfText(ReportDocumentMapper.ForSample(FinishedProduct()));

        Assert.Contains("Tryptic Soy Broth", text);
        Assert.Contains("Nadeen Mohamed", text);
        Assert.DoesNotContain("...", text);
    }

    [Fact]
    public void LongReadingsTable_BreaksAcrossPages_RepeatingItsHeader()
    {
        var doc = new ReportDocument { Kind = "Test", DocumentId = "X1" };
        doc.Blocks.Add(new TableBlock
        {
            Label = "readings",
            Table = new ReportTable
            {
                Columns = { new("#", 0.2), new("Value", 0.8) },
                Rows = Enumerable.Range(1, 150).Select(i => new List<string> { $"{i}", $"V{i}" }).ToList()
            }
        });

        using var pdf = PdfDocument.Open(new ReportPdfRenderer().Render(doc));
        var pages = pdf.GetPages().Select(p => string.Join(" ", p.GetWords().Select(w => w.Text))).ToList();

        Assert.True(pages.Count >= 3);
        Assert.All(pages, p => Assert.Contains("VALUE", p));
        Assert.Contains("V150", pages[^1]);
    }

    [Fact]
    public void ImageBlock_WrapsLongCaptionAcrossMultipleLinesWithoutTruncation()
    {
        var doc = new ReportDocument { Kind = "Test", DocumentId = "IMG-1" };
        var caption = "SALM — Salmonella typhimurium · Confirmatory Plating · Plate 2 confirmation colonies clear · Uploaded by Ahmed Shawky at 10-May-2030 14:30 UTC · Added later: Re-photographed after lens adjustment";
        caption += " "
            + string.Concat(Enumerable.Repeat("The analyst verified the reading against the retained original. ", 10))
            + new string('W', 220)
            + " End of added-later reason.";
        doc.Blocks.Add(new ImageBlock
        {
            Png = ReportImageAndWordRenderingTests.Png(300, 180),
            Caption = caption
        });

        using var pdf = PdfDocument.Open(new ReportPdfRenderer().Render(doc));
        var images = pdf.GetPages().SelectMany(p => p.GetImages()).ToList();
        Assert.Single(images);
        var words = pdf.GetPages().SelectMany(p => p.GetWords()).ToList();
        var text = string.Join(" ", words.Select(w => w.Text));
        Assert.Contains("SALM", text);
        Assert.Contains("Ahmed Shawky", text);
        Assert.Contains("Added later: Re-photographed after lens adjustment", text);
        Assert.Contains("End of added-later reason.", text);
        var wrappedReference = words.Where(w => w.Text.All(c => c == 'W')).ToList();
        Assert.True(wrappedReference.Count > 1);
        Assert.Equal(220, wrappedReference.Sum(w => w.Text.Length));
        var captionBaselines = pdf.GetPages().SelectMany(p => p.GetWords())
            .Where(w => w.Text is "SALM" or "adjustment")
            .Select(w => w.BoundingBox.Bottom)
            .Distinct().ToList();
        Assert.Equal(2, captionBaselines.Count);
        Assert.DoesNotContain("...", text);
    }

    [Fact]
    public void ForSample_NeverEmitsImageBlocksByDefault()
    {
        var sample = FinishedProduct();
        var doc = ReportDocumentMapper.ForSample(sample);
        Assert.Empty(doc.Blocks.OfType<ImageBlock>());

    }
}
