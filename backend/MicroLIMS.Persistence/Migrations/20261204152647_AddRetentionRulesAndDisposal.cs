using System;
using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql.EntityFrameworkCore.PostgreSQL.Metadata;

#nullable disable

namespace MicroLIMS.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class AddRetentionRulesAndDisposal : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "IX_RetainedSamples_SectionId",
                table: "RetainedSamples");

            migrationBuilder.CreateTable(
                name: "DisposalRequests",
                columns: table => new
                {
                    Id = table.Column<int>(type: "integer", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    Number = table.Column<string>(type: "character varying(32)", maxLength: 32, nullable: false),
                    SectionId = table.Column<int>(type: "integer", nullable: false),
                    CreatedByUserId = table.Column<int>(type: "integer", nullable: false),
                    Status = table.Column<int>(type: "integer", nullable: false),
                    RequestedByUserId = table.Column<int>(type: "integer", nullable: true),
                    RequestSignatureId = table.Column<int>(type: "integer", nullable: true),
                    ApprovedByUserId = table.Column<int>(type: "integer", nullable: true),
                    ApprovalSignatureId = table.Column<int>(type: "integer", nullable: true),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_DisposalRequests", x => x.Id);
                    table.ForeignKey(
                        name: "FK_DisposalRequests_DocumentSections_SectionId",
                        column: x => x.SectionId,
                        principalTable: "DocumentSections",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_DisposalRequests_ElectronicSignatures_ApprovalSignatureId",
                        column: x => x.ApprovalSignatureId,
                        principalTable: "ElectronicSignatures",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_DisposalRequests_ElectronicSignatures_RequestSignatureId",
                        column: x => x.RequestSignatureId,
                        principalTable: "ElectronicSignatures",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_DisposalRequests_Users_ApprovedByUserId",
                        column: x => x.ApprovedByUserId,
                        principalTable: "Users",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_DisposalRequests_Users_CreatedByUserId",
                        column: x => x.CreatedByUserId,
                        principalTable: "Users",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_DisposalRequests_Users_RequestedByUserId",
                        column: x => x.RequestedByUserId,
                        principalTable: "Users",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "RetentionRules",
                columns: table => new
                {
                    Id = table.Column<int>(type: "integer", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    SectionId = table.Column<int>(type: "integer", nullable: false),
                    Category = table.Column<int>(type: "integer", nullable: false),
                    ItemId = table.Column<int>(type: "integer", nullable: true),
                    Basis = table.Column<int>(type: "integer", nullable: false),
                    Months = table.Column<int>(type: "integer", nullable: false),
                    IsActive = table.Column<bool>(type: "boolean", nullable: false),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_RetentionRules", x => x.Id);
                    table.CheckConstraint("CK_RetentionRules_Months", " \"Months\" BETWEEN 1 AND 600 ");
                    table.ForeignKey(
                        name: "FK_RetentionRules_DocumentSections_SectionId",
                        column: x => x.SectionId,
                        principalTable: "DocumentSections",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_RetentionRules_Items_ItemId",
                        column: x => x.ItemId,
                        principalTable: "Items",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "DisposalRequestItems",
                columns: table => new
                {
                    RequestId = table.Column<int>(type: "integer", nullable: false),
                    RetainedSampleId = table.Column<int>(type: "integer", nullable: false),
                    AddedByUserId = table.Column<int>(type: "integer", nullable: false),
                    PreviousStatus = table.Column<int>(type: "integer", nullable: true),
                    RemovedReason = table.Column<string>(type: "character varying(1000)", maxLength: 1000, nullable: true),
                    DisposedAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    DisposedByUserId = table.Column<int>(type: "integer", nullable: true),
                    Method = table.Column<string>(type: "character varying(1000)", maxLength: 1000, nullable: true),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_DisposalRequestItems", x => new { x.RequestId, x.RetainedSampleId });
                    table.ForeignKey(
                        name: "FK_DisposalRequestItems_DisposalRequests_RequestId",
                        column: x => x.RequestId,
                        principalTable: "DisposalRequests",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_DisposalRequestItems_RetainedSamples_RetainedSampleId",
                        column: x => x.RetainedSampleId,
                        principalTable: "RetainedSamples",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_DisposalRequestItems_Users_AddedByUserId",
                        column: x => x.AddedByUserId,
                        principalTable: "Users",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_DisposalRequestItems_Users_DisposedByUserId",
                        column: x => x.DisposedByUserId,
                        principalTable: "Users",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateIndex(
                name: "IX_RetainedSamples_RetentionRuleId",
                table: "RetainedSamples",
                column: "RetentionRuleId");

            migrationBuilder.CreateIndex(
                name: "IX_RetainedSamples_SectionId_Status_RetentionEndDate",
                table: "RetainedSamples",
                columns: new[] { "SectionId", "Status", "RetentionEndDate" });

            migrationBuilder.CreateIndex(
                name: "IX_RetainedSampleEvents_DisposalAuthorizationId",
                table: "RetainedSampleEvents",
                column: "DisposalAuthorizationId");

            migrationBuilder.CreateIndex(
                name: "IX_DisposalRequestItems_AddedByUserId",
                table: "DisposalRequestItems",
                column: "AddedByUserId");

            migrationBuilder.CreateIndex(
                name: "IX_DisposalRequestItems_DisposedByUserId",
                table: "DisposalRequestItems",
                column: "DisposedByUserId");

            migrationBuilder.CreateIndex(
                name: "IX_DisposalRequestItems_RetainedSampleId",
                table: "DisposalRequestItems",
                column: "RetainedSampleId");

            migrationBuilder.CreateIndex(
                name: "IX_DisposalRequests_ApprovalSignatureId",
                table: "DisposalRequests",
                column: "ApprovalSignatureId",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_DisposalRequests_ApprovedByUserId",
                table: "DisposalRequests",
                column: "ApprovedByUserId");

            migrationBuilder.CreateIndex(
                name: "IX_DisposalRequests_CreatedByUserId",
                table: "DisposalRequests",
                column: "CreatedByUserId");

            migrationBuilder.CreateIndex(
                name: "IX_DisposalRequests_Number",
                table: "DisposalRequests",
                column: "Number",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_DisposalRequests_RequestedByUserId",
                table: "DisposalRequests",
                column: "RequestedByUserId");

            migrationBuilder.CreateIndex(
                name: "IX_DisposalRequests_RequestSignatureId",
                table: "DisposalRequests",
                column: "RequestSignatureId",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_DisposalRequests_SectionId",
                table: "DisposalRequests",
                column: "SectionId");

            migrationBuilder.CreateIndex(
                name: "IX_RetentionRules_ItemId",
                table: "RetentionRules",
                column: "ItemId");

            migrationBuilder.CreateIndex(
                name: "IX_RetentionRules_SectionId_Category",
                table: "RetentionRules",
                columns: new[] { "SectionId", "Category" },
                unique: true,
                filter: " \"IsActive\" AND \"ItemId\" IS NULL ");

            migrationBuilder.CreateIndex(
                name: "IX_RetentionRules_SectionId_Category_ItemId",
                table: "RetentionRules",
                columns: new[] { "SectionId", "Category", "ItemId" },
                unique: true,
                filter: " \"IsActive\" AND \"ItemId\" IS NOT NULL ");

            migrationBuilder.AddForeignKey(
                name: "FK_RetainedSampleEvents_DisposalRequests_DisposalAuthorization~",
                table: "RetainedSampleEvents",
                column: "DisposalAuthorizationId",
                principalTable: "DisposalRequests",
                principalColumn: "Id",
                onDelete: ReferentialAction.Restrict);

            migrationBuilder.AddForeignKey(
                name: "FK_RetainedSamples_RetentionRules_RetentionRuleId",
                table: "RetainedSamples",
                column: "RetentionRuleId",
                principalTable: "RetentionRules",
                principalColumn: "Id",
                onDelete: ReferentialAction.Restrict);

            migrationBuilder.Sql("""
                CREATE FUNCTION prevent_disposal_request_modification()
                RETURNS trigger LANGUAGE plpgsql AS $$
                BEGIN
                    IF TG_OP = 'DELETE' THEN
                        RAISE EXCEPTION 'Disposal request % cannot be deleted.', OLD."Id" USING ERRCODE = '55000';
                    END IF;
                    IF OLD."Status" IN (4, 5) THEN
                        RAISE EXCEPTION 'Closed or cancelled disposal request % is immutable.', OLD."Id" USING ERRCODE = '55000';
                    END IF;
                    IF OLD."Status" = 1 THEN
                        IF ROW(NEW."Id", NEW."Number", NEW."SectionId", NEW."CreatedByUserId")
                            IS DISTINCT FROM ROW(OLD."Id", OLD."Number", OLD."SectionId", OLD."CreatedByUserId") THEN
                            RAISE EXCEPTION 'Disposal request % identity columns cannot be modified.', OLD."Id" USING ERRCODE = '55000';
                        END IF;
                        IF (NEW."Status" IN (1, 5)
                                AND NEW."RequestedByUserId" IS NULL AND NEW."RequestSignatureId" IS NULL
                                AND NEW."ApprovedByUserId" IS NULL AND NEW."ApprovalSignatureId" IS NULL)
                           OR (NEW."Status" = 2
                                AND NEW."RequestedByUserId" IS NOT NULL AND NEW."RequestSignatureId" IS NOT NULL
                                AND NEW."ApprovedByUserId" IS NULL AND NEW."ApprovalSignatureId" IS NULL) THEN
                            RETURN NEW;
                        END IF;
                        RAISE EXCEPTION 'Invalid transition from Draft for disposal request %.', OLD."Id" USING ERRCODE = '55000';
                    END IF;
                    IF OLD."Status" = 2 THEN
                        IF ROW(NEW."Id", NEW."Number", NEW."SectionId", NEW."CreatedByUserId", NEW."RequestedByUserId", NEW."RequestSignatureId")
                            IS DISTINCT FROM ROW(OLD."Id", OLD."Number", OLD."SectionId", OLD."CreatedByUserId", OLD."RequestedByUserId", OLD."RequestSignatureId") THEN
                            RAISE EXCEPTION 'Signed disposal request % requester columns are immutable.', OLD."Id" USING ERRCODE = '55000';
                        END IF;
                        IF (NEW."Status" IN (3, 4)
                                AND NEW."ApprovedByUserId" IS NOT NULL AND NEW."ApprovalSignatureId" IS NOT NULL)
                           OR (NEW."Status" = 5
                                AND NEW."ApprovedByUserId" IS NULL AND NEW."ApprovalSignatureId" IS NULL) THEN
                            RETURN NEW;
                        END IF;
                        RAISE EXCEPTION 'Invalid transition from Requested for disposal request %.', OLD."Id" USING ERRCODE = '55000';
                    END IF;
                    IF OLD."Status" = 3 THEN
                        IF NEW."Status" IN (3, 4)
                           AND (to_jsonb(NEW) - 'Status') IS NOT DISTINCT FROM (to_jsonb(OLD) - 'Status') THEN
                            RETURN NEW;
                        END IF;
                        RAISE EXCEPTION 'Approved disposal request % signature and metadata are immutable.', OLD."Id" USING ERRCODE = '55000';
                    END IF;
                    RAISE EXCEPTION 'Disposal request % cannot transition from status %.', OLD."Id", OLD."Status" USING ERRCODE = '55000';
                END;
                $$;

                CREATE TRIGGER trg_disposalrequests_immutable
                BEFORE UPDATE OR DELETE ON "DisposalRequests"
                FOR EACH ROW EXECUTE FUNCTION prevent_disposal_request_modification();

                CREATE TRIGGER trg_disposalrequests_no_truncate
                BEFORE TRUNCATE ON "DisposalRequests"
                FOR EACH STATEMENT EXECUTE FUNCTION prevent_audit_truncate();

                CREATE FUNCTION prevent_disposal_request_item_modification()
                RETURNS trigger LANGUAGE plpgsql AS $$
                DECLARE
                    req_status integer;
                BEGIN
                    IF TG_OP = 'INSERT' THEN
                        SELECT "Status" INTO req_status FROM "DisposalRequests" WHERE "Id" = NEW."RequestId" FOR SHARE;
                        IF req_status IS DISTINCT FROM 1 THEN
                            RAISE EXCEPTION 'Disposal request items cannot be added after request % is submitted.', NEW."RequestId" USING ERRCODE = '55000';
                        END IF;
                        RETURN NEW;
                    END IF;

                    SELECT "Status" INTO req_status FROM "DisposalRequests" WHERE "Id" = OLD."RequestId" FOR SHARE;

                    IF TG_OP = 'DELETE' THEN
                        IF req_status IS DISTINCT FROM 1 THEN
                            RAISE EXCEPTION 'Disposal request item (%, %) cannot be deleted after request is submitted.', OLD."RequestId", OLD."RetainedSampleId" USING ERRCODE = '55000';
                        END IF;
                        RETURN OLD;
                    END IF;

                    IF req_status IN (1, 2)
                       AND OLD."PreviousStatus" IS NULL
                       AND NEW."PreviousStatus" IN (1, 2)
                       AND (to_jsonb(NEW) - 'PreviousStatus') IS NOT DISTINCT FROM (to_jsonb(OLD) - 'PreviousStatus') THEN
                        RETURN NEW;
                    END IF;

                    IF req_status IN (2, 3, 4)
                       AND current_setting('app.disposal_approval', true) = OLD."RequestId"::text
                       AND OLD."RemovedReason" IS NULL
                       AND NEW."RemovedReason" IS NOT NULL
                       AND btrim(NEW."RemovedReason") <> ''
                       AND OLD."DisposedAtUtc" IS NULL
                       AND (to_jsonb(NEW) - 'RemovedReason') IS NOT DISTINCT FROM (to_jsonb(OLD) - 'RemovedReason') THEN
                        RETURN NEW;
                    END IF;

                    IF req_status IN (3, 4)
                       AND OLD."RemovedReason" IS NULL
                       AND OLD."DisposedAtUtc" IS NULL
                       AND OLD."DisposedByUserId" IS NULL
                       AND OLD."Method" IS NULL
                       AND NEW."DisposedAtUtc" IS NOT NULL
                       AND NEW."DisposedByUserId" IS NOT NULL
                       AND NEW."Method" IS NOT NULL
                       AND btrim(NEW."Method") <> ''
                       AND (to_jsonb(NEW) - 'DisposedAtUtc' - 'DisposedByUserId' - 'Method') IS NOT DISTINCT FROM (to_jsonb(OLD) - 'DisposedAtUtc' - 'DisposedByUserId' - 'Method') THEN
                        RETURN NEW;
                    END IF;

                    RAISE EXCEPTION 'Disposal request item (%, %) is immutable.', OLD."RequestId", OLD."RetainedSampleId" USING ERRCODE = '55000';
                END;
                $$;

                CREATE TRIGGER trg_disposalrequestitems_immutable
                BEFORE INSERT OR UPDATE OR DELETE ON "DisposalRequestItems"
                FOR EACH ROW EXECUTE FUNCTION prevent_disposal_request_item_modification();

                CREATE TRIGGER trg_disposalrequestitems_no_truncate
                BEFORE TRUNCATE ON "DisposalRequestItems"
                FOR EACH STATEMENT EXECUTE FUNCTION prevent_audit_truncate();
                """);

            SetApprovalPermissionEnforcement(migrationBuilder, enforced: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            SetApprovalPermissionEnforcement(migrationBuilder, enforced: false);

            migrationBuilder.DropForeignKey(
                name: "FK_RetainedSampleEvents_DisposalRequests_DisposalAuthorization~",
                table: "RetainedSampleEvents");

            migrationBuilder.DropForeignKey(
                name: "FK_RetainedSamples_RetentionRules_RetentionRuleId",
                table: "RetainedSamples");

            migrationBuilder.Sql("""
                DROP TRIGGER IF EXISTS trg_disposalrequestitems_no_truncate ON "DisposalRequestItems";
                DROP TRIGGER IF EXISTS trg_disposalrequestitems_immutable ON "DisposalRequestItems";
                DROP FUNCTION IF EXISTS prevent_disposal_request_item_modification();
                DROP TRIGGER IF EXISTS trg_disposalrequests_no_truncate ON "DisposalRequests";
                DROP TRIGGER IF EXISTS trg_disposalrequests_immutable ON "DisposalRequests";
                DROP FUNCTION IF EXISTS prevent_disposal_request_modification();
                """);

            migrationBuilder.DropTable(
                name: "DisposalRequestItems");

            migrationBuilder.DropTable(
                name: "RetentionRules");

            migrationBuilder.DropTable(
                name: "DisposalRequests");

            migrationBuilder.DropIndex(
                name: "IX_RetainedSamples_RetentionRuleId",
                table: "RetainedSamples");

            migrationBuilder.DropIndex(
                name: "IX_RetainedSamples_SectionId_Status_RetentionEndDate",
                table: "RetainedSamples");

            migrationBuilder.DropIndex(
                name: "IX_RetainedSampleEvents_DisposalAuthorizationId",
                table: "RetainedSampleEvents");

            migrationBuilder.CreateIndex(
                name: "IX_RetainedSamples_SectionId",
                table: "RetainedSamples",
                column: "SectionId");
        }

        private static void SetApprovalPermissionEnforcement(MigrationBuilder migrationBuilder, bool enforced)
        {
            var next = enforced ? "TRUE" : "FALSE";
            var previous = enforced ? "FALSE" : "TRUE";
            migrationBuilder.Sql($"""
                WITH changed AS (
                    UPDATE "Permissions" SET "IsEnforced" = {next}
                    WHERE "Code" = 'Retention.ApproveDisposal' AND "IsEnforced" = {previous}
                    RETURNING "Id"
                )
                INSERT INTO "AuditLogs" (
                    "EntityName", "EntityId", "Action", "PreviousValue", "NewValue", "Timestamp",
                    "ActorType", "SystemProcessName", "Reason")
                SELECT 'Permission', "Id"::text, 'Update',
                    jsonb_build_object('IsEnforced', {previous})::text,
                    jsonb_build_object('IsEnforced', {next})::text,
                    now(), 2, 'Migration:AddRetentionRulesAndDisposal', 'Disposal approval endpoint enforcement changed.'
                FROM changed;
                """);
        }
    }
}
