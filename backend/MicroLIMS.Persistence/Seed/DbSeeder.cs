using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Services;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Entities.Instruments;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Persistence.DbContext;
using MicroLIMS.Persistence.Helpers;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Validation;

namespace MicroLIMS.Persistence.Seed;

// Bootstraps roles, a first System Administrator, and enough baseline
// master data (Cause of Testing, an example Item, a starter MediaType +
// one released Media lot) so every receiving flow works immediately
// after the first migration - including the GPT bootstrapping
// requirement (a qualified media lot must exist before the first
// Reference Strain can ever be received).
public static class DbSeeder
{
    private const string PeriodicRetestCause = "Periodic retest";
    public const string ComplaintCause = "Complaint";

    // initialAdminPassword must be supplied out of band (configuration /
    // hosting secret). When it is absent no administrator is created - see
    // SeedInitialAdministrator for why that is the safe default.
    public static void Seed(MicroLimsDbContext db, string? initialAdminPassword = null)
    {
        if (!db.Roles.Any())
        {
            db.Roles.AddRange(
                new Role { Type = RoleType.SystemAdministrator, Name = "System Administrator", IsSystemRole = true, IsActive = true },
                new Role { Type = RoleType.SectionHead, Name = "Section Head", IsSystemRole = true, IsActive = true },
                new Role { Type = RoleType.Reviewer, Name = "Reviewer", IsSystemRole = true, IsActive = true },
                new Role { Type = RoleType.Analyst, Name = "Analyst", IsSystemRole = true, IsActive = true },
                new Role { Type = RoleType.QcManager, Name = "QC Manager", IsSystemRole = true, IsActive = true },
                new Role { Type = RoleType.Qa, Name = "QA", IsSystemRole = true, IsActive = true },
                new Role { Type = RoleType.RdManager, Name = "R&D Manager", IsSystemRole = true, IsActive = true }
            );
            db.SaveChanges();
        }

        SeedPermissionsAndGrants(db);

        SeedInitialAdministrator(db, initialAdminPassword);

        // "Periodic retest" and "Complaint" are also inserted by migrations
        // (which run first), so the basic causes are seeded when only those exist.
        if (!db.CausesOfTesting.Any(c => c.Name != PeriodicRetestCause && c.Name != ComplaintCause && c.Name != "Stability"))
        {
            db.CausesOfTesting.AddRange(
                new CauseOfTesting { Name = "Routine" },
                new CauseOfTesting { Name = "Investigation" },
                new CauseOfTesting { Name = "Retest" }
            );
        }
        if (!db.CausesOfTesting.Any(c => c.Name == PeriodicRetestCause))
            db.CausesOfTesting.Add(new CauseOfTesting { Name = PeriodicRetestCause, RequiresTestSelection = true });
        if (!db.CausesOfTesting.Any(c => c.Name == ComplaintCause))
            db.CausesOfTesting.Add(new CauseOfTesting { Name = ComplaintCause });

        if (!db.Neutralizers.Any())
        {
            db.Neutralizers.AddRange(
                new Neutralizer { Name = "Tween" },
                new Neutralizer { Name = "Lecithin" }
            );
        }

        // The seeded equipment belongs to Microbiology. Equipment.SectionId is
        // required, so a fresh database failed here before the section was
        // set. Created by the AddOrgSectionSegregation migration, which
        // always runs before seeding.
        var microSectionId = db.DocumentSections.FirstOrDefault(s => s.Code == "MICRO")?.Id
            ?? throw new InvalidOperationException("Laboratory section 'MICRO' is missing - migrations must run before seeding.");

        // 1. Reconcile Equipment (Laboratory Configuration Equipment)
        var incucellEq = db.Equipment.FirstOrDefault(e => e.Code == "INC-F-ML-F-01-002" || e.Code == "INC-03");
        if (incucellEq != null)
        {
            incucellEq.Code = "INC-F-ML-F-01-002";
            incucellEq.Name = "INCUCELL";
            incucellEq.Type = EquipmentType.Incubator;
            if (incucellEq.SetPointTemperature == null || incucellEq.SetPointTemperature == 0)
            {
                incucellEq.SetPointTemperature = 36.5m;
            }
        }
        else
        {
            db.Equipment.Add(new Equipment
            {
                Name = "INCUCELL",
                Code = "INC-F-ML-F-01-002",
                Type = EquipmentType.Incubator,
                SectionId = microSectionId,
                SetPointTemperature = 36.5m,
                CalibrationDueDate = DateTime.UtcNow.AddMonths(6)
            });
        }

        var hirayamaEq = db.Equipment.FirstOrDefault(e => e.Code == "AUT-F-ML-F-03-045" || e.Code == "AUT-01" || e.Code == "ATC-F-ML-F-03-045");
        if (hirayamaEq != null)
        {
            hirayamaEq.Code = "AUT-F-ML-F-03-045";
            hirayamaEq.Name = "Hirayama";
            hirayamaEq.Type = EquipmentType.Autoclave;
        }
        else
        {
            hirayamaEq = new Equipment
            {
                Name = "Hirayama",
                Code = "AUT-F-ML-F-03-045",
                Type = EquipmentType.Autoclave,
                SectionId = microSectionId
            };
            db.Equipment.Add(hirayamaEq);
        }

        db.SaveChanges();

        // 2. Reconcile EquipmentInventories (Physical Inventory Assets)
        var incucellInv = db.EquipmentInventories.FirstOrDefault(i => i.Code == "INC-F-ML-F-01-002" || i.SerialNumber == "D,141445");
        if (incucellInv != null)
        {
            incucellInv.Code = "INC-F-ML-F-01-002";
            incucellInv.InstrumentType = "INCUCELL";
            incucellInv.ManufacturerName = "INCUCELL";
            incucellInv.SerialNumber = "D,141445";
            incucellInv.Status = EquipmentOperationalStatus.InService;
        }
        else
        {
            db.EquipmentInventories.Add(new EquipmentInventory
            {
                Code = "INC-F-ML-F-01-002",
                InstrumentType = "INCUCELL",
                ManufacturerName = "INCUCELL",
                SerialNumber = "D,141445",
                FirmwareVersion = "v1.0.4",
                Location = "Instruments room F-ML-F-01",
                Status = EquipmentOperationalStatus.InService,
                SectionId = microSectionId,
                CalibrationDueDate = DateTime.UtcNow.AddMonths(6),
                CreatedByUserId = 1,
                LastModifiedByUserId = 1
            });
        }

        var hirayamaInv = db.EquipmentInventories.FirstOrDefault(i => i.Code == "AUT-F-ML-F-03-045" || i.Code == "ATC-F-ML-F-03-045" || i.SerialNumber == "30317012128");
        if (hirayamaInv != null)
        {
            hirayamaInv.Code = "AUT-F-ML-F-03-045";
            hirayamaInv.InstrumentType = "Hirayama";
            hirayamaInv.ManufacturerName = "Hirayama";
            hirayamaInv.SerialNumber = "30317012128";
            hirayamaInv.Status = EquipmentOperationalStatus.InService;
        }
        else
        {
            db.EquipmentInventories.Add(new EquipmentInventory
            {
                Code = "AUT-F-ML-F-03-045",
                InstrumentType = "Hirayama",
                ManufacturerName = "Hirayama",
                SerialNumber = "30317012128",
                FirmwareVersion = "v2.0",
                Location = "Sterilization room F-ML-F-04",
                Status = EquipmentOperationalStatus.InService,
                SectionId = microSectionId,
                CalibrationDueDate = DateTime.UtcNow.AddMonths(12),
                CreatedByUserId = 1,
                LastModifiedByUserId = 1
            });
        }

        db.SaveChanges();

        // 3. Reconcile Autoclave Programs
        var currentAutoclave = db.Equipment.FirstOrDefault(e => e.Code == "AUT-F-ML-F-03-045" || e.Type == EquipmentType.Autoclave);
        if (currentAutoclave != null)
        {
            if (!db.AutoclavePrograms.Any())
            {
                db.AutoclavePrograms.AddRange(
                    new AutoclaveProgram { EquipmentId = currentAutoclave.Id, ProgramCode = "P01", ProgramName = "Prepared Media", LoadType = "Media", Temperature = 121m, CycleTimeMinutes = 15, IsActive = true, CreatedByUserId = 1, LastModifiedByUserId = 1 },
                    new AutoclaveProgram { EquipmentId = currentAutoclave.Id, ProgramCode = "P02", ProgramName = "Glassware", LoadType = "Glassware", Temperature = 121m, CycleTimeMinutes = 20, IsActive = true, CreatedByUserId = 1, LastModifiedByUserId = 1 },
                    new AutoclaveProgram { EquipmentId = currentAutoclave.Id, ProgramCode = "P03", ProgramName = "Biohazard Waste", LoadType = "Biohazard Waste", Temperature = 121m, CycleTimeMinutes = 30, IsActive = true, CreatedByUserId = 1, LastModifiedByUserId = 1 }
                );
            }
            else
            {
                foreach (var prog in db.AutoclavePrograms.ToList())
                {
                    prog.EquipmentId = currentAutoclave.Id;
                }
            }
            db.SaveChanges();
        }

        db.SaveChanges();

        // Bootstrap: mark one starter General Agar lot as already
        // released so the very first Cryovial batch can be prepared
        // (its identity-confirmation panel needs a released media lot -
        // this breaks that chicken-and-egg only for the initial seed,
        // bypassing the normal MediaEvaluationEngine release path).
        // Media.MaterialId is required, so this also seeds the one
        // dehydrated-media stock row it's prepared from.
        if (!db.Media.Any())
        {
            var adminUser = db.Users.FirstOrDefault(u => u.Username == "admin") ?? db.Users.FirstOrDefault();
            int adminUserId = adminUser?.Id ?? 1;
            var tsaMaterial = new Material
            {
                SectionId = microSectionId,
                MaterialType = MaterialType.DehydratedMedia,
                MaterialName = "Tryptic Soy Agar",
                ManufacturerName = "Seed Data",
                BatchNumber = "SEED-0001",
                ReceivingDate = DateTime.UtcNow,
                Code = "TSA",
                Location = "Micro Lab",
                QuantityReceived = 1000,
                QuantityRemaining = 900,
                Unit = MaterialUnit.Gram,
                // Same running number as a real receipt (MaterialService.CreateAsync).
                StockId = StockIdGenerator.Format(DateTime.UtcNow.Year,
                    new DatabaseSequenceHelper(db).GetNextSequenceValueAsync(StockIdGenerator.SequenceName).GetAwaiter().GetResult()),
                CreatedByUserId = adminUserId,
                LastModifiedByUserId = adminUserId
            };
            db.Materials.Add(tsaMaterial);
            db.SaveChanges();

            db.Media.Add(new Media
            {
                MaterialId = tsaMaterial.Id,
                LotNumber = $"{tsaMaterial.Code}/01/{DateTime.UtcNow:yy}",
                ManufacturerLot = tsaMaterial.BatchNumber,
                ManufacturerName = tsaMaterial.ManufacturerName,
                ExpiryDate = DateTime.UtcNow.AddYears(1),
                Status = MediaStatus.Active,
                IsReleasedForUse = true,
                // Stamped Approved to match IsReleasedForUse - this seed lot
                // bypasses both the evaluation and the release gate on
                // purpose (see the comment above), and leaving it
                // PendingReview would show a released lot sitting in the
                // Section Head's approval queue forever.
                ApprovalStatus = ApprovalGateStatus.Approved,
                ApprovedByUserId = adminUserId,
                ApprovedAt = DateTime.UtcNow,
                PreparedByUserId = adminUserId
            });
            db.SaveChanges();
        }

        if (!db.Items.Any())
        {
            db.Items.Add(new Item
            {
                Name = "Finished Product - Example Tablet",
                Code = "FP-0001",
                Category = SampleCategory.FinishedProduct,
                SopNumber = "C2I-91-001",
                AssignedTests = new List<SampleTest>
                {
                    new() { TestCode = "TAMC", DisplayName = "Total Aerobic Microbial Count" },
                    new() { TestCode = "TYMC", DisplayName = "Total Yeast & Mold Count" },
                    new() { TestCode = "PATHOGEN_ECOLI", DisplayName = "E. coli" }
                }
            });
            db.SaveChanges();
        }

        SeedWorkflowTemplates(db);
        SeedConfigurationSettings(db);
        SeedInstrumentFormats(db);
    }

    // The TestWorkflowEngine templates (TAMC/TYMC's single count step,
    // Salmonella's five-stage confirmatory chain, and the same five-stage
    // shape applied generically to every other Observation-typed test
    // with no steps yet) - only for TestDefinition codes that already
    // exist (the analyst adds those via Test Master; this never creates
    // a TestDefinition row itself). Each seed action is idempotent per
    // TestDefinition so this keeps picking up newly-added pathogen test
    // codes on every startup instead of only running once.
    private static void SeedWorkflowTemplates(MicroLimsDbContext db)
    {
        SeedCountTestTemplate(db, "TAMC");
        SeedCountTestTemplate(db, "TYMC");

        SeedPathogenTemplate(db, "PATHOGEN_SALMONELLA", "Salmonella enterica",
            selectivePlatingMedium: "XLD Agar",
            confirmatoryMedia: new[] { ("XLD Agar", 35m, 37m), ("TSI Agar", 35m, 37m) });

        foreach (var test in db.TestDefinitions
            .Where(t => t.WorkflowType == WorkflowType.Observation && !db.TestWorkflowSteps.Any(s => s.TestDefinitionId == t.Id))
            .ToList())
        {
            SeedPathogenTemplate(db, test.Code, organismScientificName: null,
                selectivePlatingMedium: "Selective Agar",
                confirmatoryMedia: new[] { ("Selective Agar", 35m, 37m) });
        }
    }

    private static void SeedCountTestTemplate(MicroLimsDbContext db, string testCode)
    {
        var test = db.TestDefinitions.FirstOrDefault(t => t.Code == testCode);
        if (test is null) { Console.WriteLine($"Seed: {testCode} not in Test Master - workflow template skipped."); return; }
        if (db.TestWorkflowSteps.Any(s => s.TestDefinitionId == test.Id)) return;

        test.WorkflowType = WorkflowType.CountTest;
        db.TestWorkflowSteps.Add(new TestWorkflowStep
        {
            TestDefinitionId = test.Id, StepOrder = 1, StepName = "CountIncubation",
            IncubationMinHours = 72, IncubationMaxHours = 120, TemperatureMin = 30, TemperatureMax = 35,
            IsFinalStep = true, StepType = StepType.PlateCount
        });
        db.SaveChanges();
    }

    // Five-stage pathogen chain. Every step gets exactly the StepMedia
    // rows its StepType requires (see WorkflowTemplateValidator's rules).
    private static void SeedPathogenTemplate(
        MicroLimsDbContext db, string testCode, string? organismScientificName,
        string selectivePlatingMedium, (string Name, decimal TempMin, decimal TempMax)[] confirmatoryMedia)
    {
        var test = db.TestDefinitions.FirstOrDefault(t => t.Code == testCode);
        if (test is null) { Console.WriteLine($"Seed: {testCode} not in Test Master - workflow template skipped."); return; }
        if (db.TestWorkflowSteps.Any(s => s.TestDefinitionId == test.Id)) return;

        var organismId = organismScientificName is null
            ? db.Organisms.Select(o => (int?)o.Id).FirstOrDefault()
            : db.Organisms.Where(o => o.ScientificName == organismScientificName).Select(o => (int?)o.Id).FirstOrDefault();
        if (organismId is null) { Console.WriteLine($"Seed: no Organism for {testCode} - workflow template skipped."); return; }

        test.WorkflowType = WorkflowType.Observation;

        var tsb = new TestWorkflowStep
        {
            TestDefinitionId = test.Id, StepOrder = 1, StepName = "Broth Enrichment",
            IncubationMinHours = 18, IncubationMaxHours = 24, TemperatureMin = 35, TemperatureMax = 37,
            IsFinalStep = false, StepType = StepType.BrothEnrichment
        };
        var selectiveBroth = new TestWorkflowStep
        {
            TestDefinitionId = test.Id, StepOrder = 2, StepName = "Selective Broth",
            IncubationMinHours = 18, IncubationMaxHours = 24, TemperatureMin = 41, TemperatureMax = 43,
            IsFinalStep = false, StepType = StepType.SelectiveBroth
        };
        var selectivePlating = new TestWorkflowStep
        {
            TestDefinitionId = test.Id, StepOrder = 3, StepName = "Selective Plating",
            IncubationMinHours = 18, IncubationMaxHours = 24, TemperatureMin = 35, TemperatureMax = 37,
            IsFinalStep = false, StepType = StepType.SelectivePlating, TargetOrganismId = organismId
        };
        var confirmatory = new TestWorkflowStep
        {
            TestDefinitionId = test.Id, StepOrder = 4, StepName = "Confirmatory Plating",
            IncubationMinHours = 18, IncubationMaxHours = 24, TemperatureMin = 35, TemperatureMax = 37,
            IsFinalStep = false, StepType = StepType.ConfirmatoryPlating, TargetOrganismId = organismId,
            ConfirmatoryMediaCount = confirmatoryMedia.Length > 0 ? confirmatoryMedia.Length : 1
        };
        var biochemical = new TestWorkflowStep
        {
            TestDefinitionId = test.Id, StepOrder = 5, StepName = "Biochemical Test",
            IncubationMinHours = 0, IncubationMaxHours = 0, TemperatureMin = 35, TemperatureMax = 37,
            IsFinalStep = true, StepType = StepType.BiochemicalTest, PhenotypicTestType = PhenotypicTestType.IdentificationKit
        };
        db.TestWorkflowSteps.AddRange(tsb, selectiveBroth, selectivePlating, confirmatory, biochemical);
        db.SaveChanges();

        AddStepMedium(db, tsb.Id, "Tryptone Soya Broth", 35, 37, isRequired: true, order: 1);
        AddStepMedium(db, selectiveBroth.Id, "Rappaport Vassiliadis Broth", 41, 43, isRequired: true, order: 1);
        AddStepMedium(db, selectivePlating.Id, selectivePlatingMedium, 35, 37, isRequired: true, order: 1);
        for (var i = 0; i < confirmatoryMedia.Length; i++)
        {
            var (name, tempMin, tempMax) = confirmatoryMedia[i];
            AddStepMedium(db, confirmatory.Id, name, tempMin, tempMax, isRequired: false, order: i + 1);
        }
        db.SaveChanges();
    }

    // Resolves the medium by Culture Media product name, creating nothing - a
    // missing product means that medium simply is not offered, which the
    // template validator will surface the next time the step is saved.
    private static void AddStepMedium(MicroLimsDbContext db, int stepId, string productName, decimal tempMin, decimal tempMax, bool isRequired, int order)
    {
        var productId = db.MediaProducts
            .Where(p => p.Name == productName)
            .Select(p => (int?)p.Id).FirstOrDefault();
        if (productId is null) { Console.WriteLine($"Seed: media product '{productName}' not found - step media skipped."); return; }

        db.TestWorkflowStepMedias.Add(new TestWorkflowStepMedia
        {
            TestWorkflowStepId = stepId, MediaProductId = productId.Value,
            TempMin = tempMin, TempMax = tempMax, IsRequired = isRequired, DisplayOrder = order
        });
    }

    // The Permission rows and their RolePermission grants from
    // rbac-permission-catalog.md - reproduces today's 112
    // [Authorize(Roles=...)] occurrences exactly. Public (not private) and
    // called both from Seed() and directly from tests, so tests don't have
    // to run the entire unrelated master-data seed pipeline just to verify
    // permission grants.
    // Creates the first System Administrator, and only ever on a database
    // that has no users at all.
    //
    // The password is never in this repository. It used to be a constant,
    // which - the repository being public - meant every fresh deployment
    // came up with an account whose password anyone could read. Setting
    // MustChangePassword alone would not have fixed that: whoever reached
    // the login form first would simply have chosen the new password and
    // taken the account.
    //
    // So the rule is fail-closed. No password supplied, no administrator.
    // An installation with no way in is recoverable; one that strangers can
    // log into is not.
    //
    // Idempotent by the same "no users exist" guard the old code used, so
    // this never updates, re-hashes, or overwrites an account that already
    // exists - an existing production administrator is untouched.
    private static void SeedInitialAdministrator(MicroLimsDbContext db, string? initialPassword)
    {
        if (db.Users.Any()) return;
        if (string.IsNullOrWhiteSpace(initialPassword)) return;

        // The bootstrap account is held to the same policy as every other
        // account - seeding must not be a way round it.
        var failures = PasswordPolicy.Validate(initialPassword);
        if (failures.Count > 0)
            throw new InvalidOperationException(
                "The configured initial administrator password does not meet the password policy: "
                + string.Join(" ", failures));

        var adminRole = db.Roles.First(r => r.Type == RoleType.SystemAdministrator);
        db.Users.Add(new User
        {
            FullName = "System Administrator",
            Username = "admin",
            PasswordHash = BCrypt.Net.BCrypt.HashPassword(initialPassword),
            RoleId = adminRole.Id,
            // The provisioning secret is a delivery mechanism, not a
            // credential: it must be replaced at first sign-in.
            MustChangePassword = true
        });
        db.SaveChanges();
    }

    public static void SeedPermissionsAndGrants(MicroLimsDbContext db)
    {
        if (!db.Roles.Any()) return; // Roles must exist first - Seed() guarantees this ordering.

        // Inserted per code rather than all-or-nothing. The error
        // monitoring migration inserts System.ViewErrorLog directly (it
        // has to, to reach databases seeded before that code existed), so
        // Permissions is no longer guaranteed empty on a fresh database -
        // a blanket `if (!db.Permissions.Any())` guard would then skip
        // every other code. Any future added code now lands the same way.
        var catalog = new (string Code, string Description)[]
        {
            (PermissionConstants.StabilityView, "View stability studies."),
            (PermissionConstants.StabilityManage, "Manage stability protocols and amendments."),
            (PermissionConstants.StabilityPull, "Execute stability pulls and record chamber operations."),
            (PermissionConstants.StabilityApprove, "Approve stability records and maintain storage conditions."),
            (PermissionConstants.UsersManage, "Manage user accounts (create, edit, lock/unlock, password resets)."),
            (PermissionConstants.RolesManage, "Manage roles and their granted permissions."),
            (PermissionConstants.AuditView, "View audit logs and traceability records."),
            (PermissionConstants.ReportingAdmin, "Run administrative reporting operations (e.g. ResultRecord backfill)."),
            (PermissionConstants.ReportsBuild, "Build and preview scoped reports."),
            (PermissionConstants.ReportsShare, "Share reports and schedule them for others."),
            (PermissionConstants.SamplesReview, "Submit a technical review decision on a sample."),
            (PermissionConstants.SamplesApprove, "Submit a release/approval decision on a sample."),
            (PermissionConstants.SamplesReceive, "Receive samples for any laboratory on the main Receiving page and add a laboratory to a sample."),
            (PermissionConstants.SamplesTrackAll, "View the sample tracking board across every laboratory."),
            (PermissionConstants.SignaturesManage, "View the electronic signature trail for a record."),
            (PermissionConstants.IdentificationConfigure, "Configure identification mappings and thresholds."),
            (PermissionConstants.IdentificationConfirm, "Confirm identification decisions."),
            (PermissionConstants.TestWorkflowExecute, "Execute pathogen session and media evaluation workflow steps."),
            (PermissionConstants.TestWorkflowBiochemicalDecision, "Record a biochemical confirmation decision."),
            (PermissionConstants.CryovialsManage, "General cryovial operations (prepare, destroy, thaw, view summaries)."),
            (PermissionConstants.CryovialsApprove, "Approve (release) a cryovial batch."),
            (PermissionConstants.MaterialsManage, "Manage inventory materials (receive, update)."),
            (PermissionConstants.MaterialsDocumentControl, "Supersede or void a material document."),
            (PermissionConstants.EquipmentManage, "Manage inventory equipment."),
            (PermissionConstants.EquipmentDocumentControl, "Supersede or void an equipment document."),
            (PermissionConstants.ItemsManage, "Manage Items master data (create, update, freeze/unfreeze, delete)."),
            (PermissionConstants.ItemsDocumentUpload, "Upload a controlled document to an Item."),
            (PermissionConstants.MasterDataManage, "Manage laboratory configuration master data (water, EM, after-cleaning, specs, equipment config, media, organisms, test definitions)."),
            (PermissionConstants.DiscussionsView, "View discussions and posts."),
            (PermissionConstants.DiscussionsCreate, "Create discussion posts and add comments."),
            (PermissionConstants.DiscussionsEditAny, "Edit or delete any discussion post or comment."),
            (PermissionConstants.MessagesUse, "Send and receive direct/group messages."),
            (PermissionConstants.SystemViewErrorLog, "View the technical error log and monitoring page."),
            (PermissionConstants.SystemViewSecurityAudit, "View the security audit trail (authentication, session and account security events)."),
            (PermissionConstants.SystemConfigureSettings, "Change system operating settings (security thresholds, retention, worker limits) in the admin Settings registry."),
            (PermissionConstants.AccessReview, "Generate, record findings on and sign the periodic access review (who holds which access)."),
            (PermissionConstants.AuditReview, "Perform and sign an audit trail review."),
            (PermissionConstants.AccessReviewSign, "Decide and sign a user access review (Quality Assurance)."),
            (PermissionConstants.DocumentsRegister, "Register a new controlled Document Master."),
            (PermissionConstants.DocumentsDraftEdit, "Edit draft metadata and controlled files, and cancel a draft revision."),
            (PermissionConstants.DocumentsRevisionCreate, "Create a new revision from the current effective revision."),
            (PermissionConstants.DocumentsReview, "Perform technical review of a document revision (still requires being the assigned reviewer)."),
            (PermissionConstants.DocumentsApprove, "Execute an approval decision on a document revision (still requires being the designated approver)."),
            (PermissionConstants.DocumentsPeriodicReview, "Perform a periodic review of an effective document."),
            (PermissionConstants.DocumentsTrainingAssign, "Assign document reading and training curricula to personnel."),
            (PermissionConstants.DocumentsTrainingViewMatrix, "View and export the document training matrix."),
            (PermissionConstants.DocumentsConfigManage, "Manage Document Control configuration (types, departments, sections, numbering, settings)."),
            (PermissionConstants.DocumentsReassign, "Hand over the document responsibilities of a deactivated user to another active member of the same department."),
            (PermissionConstants.DashboardsLabOverview, "View the laboratory overview dashboard (section workload, approvals, overdue work)."),
            (PermissionConstants.DashboardsReview, "View the reviewer dashboard."),
            (PermissionConstants.KpiView, "View laboratory KPIs."),
            (PermissionConstants.KpiViewTeam, "See the KPI and workload figures of other analysts"),
            (PermissionConstants.KpiConfigureProfiles, "Create and sign workflow profile versions (work units and analyst-stage targets) used by the KPI page."),
            (PermissionConstants.MediaPrepare, "Prepare media lots and mark them out of stock."),
            (PermissionConstants.MediaRelease, "Release a prepared media lot for use."),
            (PermissionConstants.MaterialCategoriesManage, "Create and change material categories."),
            (PermissionConstants.MaterialsRelease, "Release a received stock lot for use."),
            (PermissionConstants.CompetencyView, "View analyst qualifications."),
            (PermissionConstants.CompetencyManage, "Sign and withdraw analyst qualifications."),
            (PermissionConstants.CompetencyOverride, "Sign a competency override for a test order."),
            (PermissionConstants.OosManage, "Track out-of-specification groups and manage their investigation documents."),
            (PermissionConstants.OosView, "View out-of-specification investigations."),
            (PermissionConstants.OosContribute, "Contribute statements and checklist answers to out-of-specification investigations."),
            (PermissionConstants.OosRequestDeviation, "Request a deviation on an out-of-specification investigation."),
            (PermissionConstants.TestWorkflowSupervise, "Supervisor interventions in a running test: override an incubation's minimum duration, reset a pathogen session."),
            (PermissionConstants.SamplesReceiveOwnLab, "Receive samples for the laboratories the user belongs to."),
            (PermissionConstants.SamplesCorrect, "Correct or void a sample record."),
            (PermissionConstants.SamplesAssignAnalyst, "Assign an analyst to a sample."),
            (PermissionConstants.SolutionsPrepare, "Start, edit, complete, cancel or discard a solution preparation (HPLC chain)."),
            (PermissionConstants.SolutionsRelease, "Release a prepared solution for use."),
            (PermissionConstants.HplcOperate, "Operate the HPLC workspace: start runs, confirm system suitability, assign samples, enter replicates and submit for review."),
            (PermissionConstants.WorkingStandardsQualify, "Create and prepare working standard qualifications, attach documents, enter and submit qualification replicates."),
            (PermissionConstants.MonitoringPlanView, "View the Annual Monitoring Plan, its calendar and occurrences."),
            (PermissionConstants.MonitoringPlanManage, "Generate monitoring plan revisions, keep the lab calendar and monitoring settings, add manual entries, skip occurrences (Section Head only) and request window changes."),
            (PermissionConstants.MonitoringPlanApprove, "Sign a monitoring plan revision into force and sign window changes."),
            (PermissionConstants.EquipmentPlanManage, "Generate equipment plan revisions, preview and keep instrument schedules."),
            (PermissionConstants.EquipmentPlanApprove, "Sign an equipment plan revision into force."),
            (PermissionConstants.EquipmentWorkRecord, "Record and sign calibrations and maintenance logbook entries."),
            (PermissionConstants.CalendarEventManage, "Create, edit, cancel and attach documents to calendar events."),
            (PermissionConstants.NotApplicableTestsManage, "Mark a test not applicable to an item and manage that request until final approval."),
            (PermissionConstants.NotApplicableTestsFinalApprove, "Give the final approval of a not-applicable test (QC Manager only)."),
            (PermissionConstants.TestsOutsource, "Outsource a test to an outside laboratory."),
            (PermissionConstants.SamplesPrepare, "Prepare a sample for testing: record, confirm or batch-confirm a sample preparation."),
            (PermissionConstants.TestsSelfAssign, "Take an unassigned test in your own laboratory section and release it again while nothing is recorded on it."),
            (PermissionConstants.SectionsViewAll, "View every laboratory section's records read-only."),
            (PermissionConstants.SectionsConfigureAll, "Configure master data and settings for every laboratory section."),
            (PermissionConstants.SystemManageJobs, "View background job status and run history; run housekeeping jobs manually."),
            (PermissionConstants.LabelsReprint, "Reprint barcode labels with a documented reason."),
            (PermissionConstants.LabelsConfigure, "Configure barcode label sizes, layouts and default copy counts."),
            (PermissionConstants.TableViewsShare, "Share a saved table view with a laboratory section the user belongs to."),
            (PermissionConstants.DataExport, "Export a table to a CSV file (every export is logged)."),
            (PermissionConstants.NotificationsConfigure, "Mark notification types as mandatory and configure escalation rules and laboratory working hours for your section."),
            (PermissionConstants.QualityView, "View quality records (deviations, CAPAs, change controls, complaints)."),
            (PermissionConstants.QualityRaise, "Raise a deviation or propose a change control."),
            (PermissionConstants.QualityInvestigate, "Investigate quality records, write CAPA plans and assess change impacts."),
            (PermissionConstants.QualityLabConclude, "Sign laboratory conclusions and laboratory reports on deviations and complaints."),
            (PermissionConstants.QualityApprove, "Approve, verify, check effectiveness, close and cancel quality records and decide due-date extensions."),
            (PermissionConstants.InstrumentsConfigure, "Register instrument agents, configure instrument keys, and manage instrument formats."),
            (PermissionConstants.InstrumentsRead, "View instrument formats, readings, and pending instrument data."),
            (PermissionConstants.InstrumentsManageChecks, "Configure balance daily check weights, limits, and minimum weights."),
            (PermissionConstants.ErpConfigure, "Register ERP and service-account integration clients, configure mappings, and manage integration keys."),
            (PermissionConstants.ErpMonitor, "View ERP inbound/outbound integration messages and delivery status."),
            (PermissionConstants.ErpApproveCorrection, "Approve post-decision corrections on ERP-linked samples, release held messages, and close manual SAP correction tasks."),
            (PermissionConstants.CustomersManage, "Manage customer master data."),
            (PermissionConstants.ApiManage, "Manage public API service accounts, keys, and scopes."),
            (PermissionConstants.ApiViewAccessLog, "View the public API access log."),
            (PermissionConstants.EmAnalyticsView, "View environmental monitoring analytics."),
            (PermissionConstants.EmAnalyticsConfigure, "Configure environmental monitoring grades and floor plans."),
            (PermissionConstants.RetentionView, "View retained samples, storage locations and custody logs."),
            (PermissionConstants.RetentionMove, "Register and move retained samples and record withdrawals."),
            (PermissionConstants.RetentionManage, "Manage retained sample storage locations."),
            (PermissionConstants.RetentionApproveDisposal, "Approve retained sample disposal authorizations (QA only)."),
            (PermissionConstants.ReviewConfigure, "Set the review settings of a laboratory section (near-expiry window for the review exception list)."),
        };

        // Metadata (Description, IsEnforced) of rows that already exist is
        // re-synced from the catalog on every run, so a catalog change - e.g.
        // a permission becoming enforced - reaches existing databases. Grants
        // are never touched here.
        var existing = db.Permissions.ToDictionary(p => p.Code);
        var missing = catalog
            .Where(c => !existing.ContainsKey(c.Code))
            .Select(c => new Permission { Code = c.Code, Description = c.Description, IsEnforced = PermissionConstants.Enforced.Contains(c.Code) })
            .ToList();

        var metadataChanged = false;
        foreach (var c in catalog)
        {
            if (!existing.TryGetValue(c.Code, out var row)) continue;

            var isEnforced = PermissionConstants.Enforced.Contains(c.Code);
            if (row.Description != c.Description) { row.Description = c.Description; metadataChanged = true; }
            if (row.IsEnforced != isEnforced) { row.IsEnforced = isEnforced; metadataChanged = true; }
        }

        if (missing.Count > 0)
        {
            db.Permissions.AddRange(missing);
        }

        if (missing.Count > 0 || metadataChanged)
        {
            db.SaveChanges();
        }

        if (!db.RolePermissions.Any())
        {
            var roleIdByType = db.Roles.ToDictionary(r => r.Type, r => r.Id);
            var permissionIdByCode = db.Permissions.ToDictionary(p => p.Code, p => p.Id);

            var grants = new (RoleType Role, string[] Codes)[]
            {
                (RoleType.SystemAdministrator, PermissionConstants.SystemAdministratorGrants.ToArray()),
                (RoleType.SectionHead, new[]
                {
                    PermissionConstants.CompetencyView, PermissionConstants.CompetencyManage, PermissionConstants.CompetencyOverride,
                    PermissionConstants.OosView, PermissionConstants.OosContribute,
                    PermissionConstants.AuditView, PermissionConstants.SamplesReview, PermissionConstants.SamplesApprove,
                    PermissionConstants.CustomersManage,
                    PermissionConstants.SamplesReceive, PermissionConstants.SamplesTrackAll,
                    PermissionConstants.IdentificationConfigure, PermissionConstants.IdentificationConfirm,
                    PermissionConstants.SignaturesManage, PermissionConstants.TestWorkflowExecute, PermissionConstants.TestWorkflowBiochemicalDecision,
                    PermissionConstants.CryovialsManage, PermissionConstants.CryovialsApprove,
                    PermissionConstants.MaterialsManage, PermissionConstants.MaterialsDocumentControl,
                    PermissionConstants.EquipmentManage, PermissionConstants.EquipmentDocumentControl,
                    PermissionConstants.ItemsManage, PermissionConstants.ItemsDocumentUpload,
                    PermissionConstants.MasterDataManage,
                    PermissionConstants.DiscussionsView, PermissionConstants.DiscussionsCreate,
                    PermissionConstants.DiscussionsEditAny, PermissionConstants.MessagesUse,
                    // Document Controller per the FRS-1A permission matrix. Voiding
                    // is absent by design - it stays a fixed Controller-only rule
                    // (FS-1a-111) rather than a grant, as does the revision-number
                    // override (FRS-1B §3.2:184).
                    PermissionConstants.DocumentsRegister, PermissionConstants.DocumentsDraftEdit,
                    PermissionConstants.DocumentsRevisionCreate, PermissionConstants.DocumentsPeriodicReview,
                    PermissionConstants.DocumentsApprove, PermissionConstants.DocumentsReview, PermissionConstants.DocumentsReassign,
                    PermissionConstants.DocumentsTrainingAssign, PermissionConstants.DocumentsTrainingViewMatrix,
                    PermissionConstants.DashboardsLabOverview, PermissionConstants.DashboardsReview, PermissionConstants.KpiView, PermissionConstants.KpiViewTeam, PermissionConstants.KpiConfigureProfiles, PermissionConstants.MediaPrepare, PermissionConstants.MediaRelease, PermissionConstants.MaterialCategoriesManage, PermissionConstants.MaterialsRelease, PermissionConstants.OosManage, PermissionConstants.TestWorkflowSupervise, PermissionConstants.SamplesReceiveOwnLab, PermissionConstants.SamplesCorrect, PermissionConstants.SamplesAssignAnalyst,
                    PermissionConstants.SolutionsPrepare, PermissionConstants.SolutionsRelease, PermissionConstants.HplcOperate, PermissionConstants.WorkingStandardsQualify,
                    PermissionConstants.MonitoringPlanView, PermissionConstants.MonitoringPlanManage, PermissionConstants.MonitoringPlanApprove,
                    PermissionConstants.EquipmentPlanManage, PermissionConstants.EquipmentPlanApprove, PermissionConstants.EquipmentWorkRecord, PermissionConstants.CalendarEventManage,
                    PermissionConstants.NotApplicableTestsManage, PermissionConstants.TestsOutsource,
                    PermissionConstants.SamplesPrepare,
                    PermissionConstants.LabelsReprint, PermissionConstants.LabelsConfigure,
                    PermissionConstants.TableViewsShare, PermissionConstants.DataExport,
                    PermissionConstants.NotificationsConfigure,
                    PermissionConstants.QualityView, PermissionConstants.QualityRaise, PermissionConstants.QualityInvestigate, PermissionConstants.QualityLabConclude,
                    PermissionConstants.InstrumentsRead, PermissionConstants.InstrumentsManageChecks,
                    PermissionConstants.ErpMonitor
                }),
                (RoleType.Reviewer, new[]
                {
                    PermissionConstants.CompetencyView, PermissionConstants.OosView,
                    PermissionConstants.SamplesReview, PermissionConstants.TestWorkflowExecute,
                    PermissionConstants.TestWorkflowBiochemicalDecision, PermissionConstants.CryovialsManage,
                    PermissionConstants.DiscussionsView, PermissionConstants.DiscussionsCreate,
                    PermissionConstants.MessagesUse,
                    // Reviewer acts as technical reviewer and QA auditor: review and
                    // periodic review (both still gated on the per-document
                    // assignment), plus read access to the training matrix.
                    PermissionConstants.DocumentsReview, PermissionConstants.DocumentsPeriodicReview,
                    PermissionConstants.DocumentsApprove, PermissionConstants.DocumentsTrainingViewMatrix,
                    PermissionConstants.DashboardsReview, PermissionConstants.MediaPrepare, PermissionConstants.SamplesReceiveOwnLab, PermissionConstants.SamplesCorrect,
                    PermissionConstants.SolutionsRelease,
                    PermissionConstants.MonitoringPlanView, PermissionConstants.EquipmentWorkRecord, PermissionConstants.CalendarEventManage,
                    PermissionConstants.SamplesPrepare,
                    PermissionConstants.DataExport,
                    PermissionConstants.QualityView, PermissionConstants.QualityRaise,
                    PermissionConstants.InstrumentsRead
                }),
                (RoleType.Analyst, new[]
                {
                    PermissionConstants.CompetencyView, PermissionConstants.OosView, PermissionConstants.OosContribute,
                    PermissionConstants.TestWorkflowExecute, PermissionConstants.CryovialsManage,
                    PermissionConstants.MaterialsManage, PermissionConstants.EquipmentManage,
                    PermissionConstants.DiscussionsView, PermissionConstants.DiscussionsCreate,
                    PermissionConstants.MessagesUse,
                    // Analyst carries the Document Author capabilities the FRS-1A
                    // matrix grants: register, edit own drafts, create revisions.
                    // RoleType has no separate Document Author or General Reader,
                    // so a lab that wants registration restricted to the Document
                    // Controller now revokes Documents.Register from this role on
                    // the Roles screen instead of needing a code change.
                    PermissionConstants.DocumentsRegister, PermissionConstants.DocumentsDraftEdit,
                    PermissionConstants.DocumentsRevisionCreate,
                    PermissionConstants.MediaPrepare, PermissionConstants.SamplesReceiveOwnLab,
                    PermissionConstants.SolutionsPrepare, PermissionConstants.HplcOperate, PermissionConstants.WorkingStandardsQualify,
                    PermissionConstants.MonitoringPlanView, PermissionConstants.EquipmentWorkRecord,
                    PermissionConstants.SamplesPrepare, PermissionConstants.TestsSelfAssign,
                    PermissionConstants.QualityView, PermissionConstants.QualityRaise,
                    PermissionConstants.InstrumentsRead
                })
            };

            // QC Manager: final approval of not-applicable tests and signed qualifications,
            // with the Reviewer's read access.
            var reviewerReadOnly = grants.First(g => g.Role == RoleType.Reviewer).Codes
                .Where(c => c.EndsWith(".View", StringComparison.OrdinalIgnoreCase) || c.EndsWith(".Read", StringComparison.OrdinalIgnoreCase));
            grants = grants.Append((RoleType.QcManager, reviewerReadOnly.Append(PermissionConstants.NotApplicableTestsFinalApprove)
                .Append(PermissionConstants.TableViewsShare).Append(PermissionConstants.DataExport)
                .Append(PermissionConstants.NotificationsConfigure).Append(PermissionConstants.CompetencyManage)
                .Append(PermissionConstants.QualityRaise).Append(PermissionConstants.QualityLabConclude).ToArray())).ToArray();
            grants = grants.Append((RoleType.Qa, PermissionConstants.QaGrants.ToArray())).ToArray();

            grants = grants.Select(grant => (grant.Role, Codes: grant.Role switch
            {
                RoleType.SectionHead => grant.Codes.Concat(new[]
                {
                    PermissionConstants.StabilityView, PermissionConstants.StabilityManage, PermissionConstants.StabilityPull,
                    PermissionConstants.RetentionView, PermissionConstants.RetentionMove, PermissionConstants.RetentionManage,
                    PermissionConstants.ReviewConfigure
                }).ToArray(),
                RoleType.Analyst => grant.Codes.Concat(new[]
                {
                    PermissionConstants.StabilityView, PermissionConstants.StabilityPull,
                    PermissionConstants.RetentionView, PermissionConstants.RetentionMove
                }).ToArray(),
                RoleType.Reviewer or RoleType.QcManager => grant.Codes
                    .Append(PermissionConstants.StabilityView)
                    .Append(PermissionConstants.RetentionView)
                    .ToArray(),
                _ => grant.Codes
            })).Append((RoleType.RdManager, PermissionConstants.RdManagerGrants.ToArray())).ToArray();

            grants = grants.Select(grant => (grant.Role, Codes: grant.Role switch
            {
                RoleType.SectionHead => grant.Codes.Append(PermissionConstants.EmAnalyticsView)
                    .Append(PermissionConstants.EmAnalyticsConfigure).Distinct().ToArray(),
                RoleType.Reviewer or RoleType.Analyst or RoleType.QcManager or RoleType.Qa =>
                    grant.Codes.Append(PermissionConstants.EmAnalyticsView).Distinct().ToArray(),
                _ => grant.Codes
            })).ToArray();

            grants = grants.Select(grant => (grant.Role, Codes: grant.Role switch
            {
                RoleType.SectionHead or RoleType.QcManager or RoleType.Qa =>
                    grant.Codes.Append(PermissionConstants.ReportsBuild).Append(PermissionConstants.ReportsShare).ToArray(),
                RoleType.Analyst or RoleType.Reviewer or RoleType.SystemAdministrator or RoleType.RdManager =>
                    grant.Codes.Append(PermissionConstants.ReportsBuild).ToArray(),
                _ => grant.Codes
            })).ToArray();

            foreach (var (roleType, codes) in grants)
            {
                if (!roleIdByType.TryGetValue(roleType, out var roleId)) continue;
                foreach (var code in codes)
                {
                    if (permissionIdByCode.TryGetValue(code, out var permId))
                    {
                        db.RolePermissions.Add(new RolePermission { RoleId = roleId, PermissionId = permId });
                    }
                }
            }

            db.SaveChanges();
        }
    }

    private static void SeedConfigurationSettings(MicroLimsDbContext db)
    {
        if (!db.ConfigurationSettings.Any())
        {
            db.ConfigurationSettings.AddRange(
                new ConfigurationSetting
                {
                    SettingKey = "DocumentControl.ControlledCopy.DownloadPermitted",
                    SettingValue = "true",
                    DataType = "boolean",
                    SettingGroup = "DocumentControl",
                    ModifiedAt = DateTime.UtcNow
                },
                new ConfigurationSetting
                {
                    SettingKey = "DocumentControl.ControlledCopy.PrintPermitted",
                    SettingValue = "true",
                    DataType = "boolean",
                    SettingGroup = "DocumentControl",
                    ModifiedAt = DateTime.UtcNow
                },
                new ConfigurationSetting
                {
                    SettingKey = "DocumentControl.Watermark.OnDownload",
                    SettingValue = "true",
                    DataType = "boolean",
                    SettingGroup = "DocumentControl",
                    ModifiedAt = DateTime.UtcNow
                }
            );
            db.SaveChanges();
        }
    }

    private static void SeedInstrumentFormats(MicroLimsDbContext db)
    {
        var adminUserId = db.Users.OrderBy(u => u.Id).Select(u => (int?)u.Id).FirstOrDefault() ?? 0;
        EnsureBuiltInFormat(db, "Mettler Toledo MT-SICS", InstrumentFormatKind.Frame, "mt-sics", "{}", adminUserId);
        EnsureBuiltInFormat(db, "Sartorius SBI", InstrumentFormatKind.Frame, "sbi", "{}", adminUserId);
    }

    private static void EnsureBuiltInFormat(
        MicroLimsDbContext db, string name, InstrumentFormatKind kind, string parserKey, string configJson, int createdByUserId)
    {
        if (db.InstrumentFormats.Any(f => f.Name == name)) return;

        var now = DateTime.UtcNow;
        var format = new InstrumentFormat
        {
            Name = name,
            Kind = kind,
            IsActive = true,
            CreatedAtUtc = now,
            CreatedByUserId = createdByUserId
        };
        format.Versions.Add(new InstrumentFormatVersion
        {
            VersionNo = 1,
            ParserKey = parserKey,
            ConfigJson = configJson,
            CreatedByUserId = createdByUserId,
            CreatedAtUtc = now
        });
        db.InstrumentFormats.Add(format);
        db.SaveChanges();
    }
}
