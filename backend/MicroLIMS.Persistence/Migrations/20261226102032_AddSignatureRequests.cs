using System;
using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql.EntityFrameworkCore.PostgreSQL.Metadata;

#nullable disable

namespace MicroLIMS.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class AddSignatureRequests : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "SignatureRequests",
                columns: table => new
                {
                    Id = table.Column<int>(type: "integer", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false),
                    Kind = table.Column<int>(type: "integer", nullable: false),
                    Status = table.Column<int>(type: "integer", nullable: false),
                    EntityType = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    EntityId = table.Column<int>(type: "integer", nullable: false),
                    SampleId = table.Column<int>(type: "integer", nullable: true),
                    SectionId = table.Column<int>(type: "integer", nullable: true),
                    ExpectedVersion = table.Column<long>(type: "bigint", nullable: false),
                    ProposedPayloadJson = table.Column<string>(type: "jsonb", nullable: false),
                    SubjectSummary = table.Column<string>(type: "character varying(500)", maxLength: 500, nullable: false),
                    Reason = table.Column<string>(type: "character varying(1000)", maxLength: 1000, nullable: false),
                    RequiredPermission = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: false),
                    RequestedByUserId = table.Column<int>(type: "integer", nullable: false),
                    RequestedAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    FirstSignatureId = table.Column<int>(type: "integer", nullable: true),
                    DecidedByUserId = table.Column<int>(type: "integer", nullable: true),
                    DecidedAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    DecisionReason = table.Column<string>(type: "character varying(1000)", maxLength: 1000, nullable: true),
                    SecondSignatureId = table.Column<int>(type: "integer", nullable: true),
                    DeliveryWarning = table.Column<string>(type: "character varying(2000)", maxLength: 2000, nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_SignatureRequests", x => x.Id);
                    table.CheckConstraint("CK_SignatureRequests_DecisionReason", " \"Status\" NOT IN (1, 2, 3) OR length(btrim(COALESCE(\"DecisionReason\", ''))) > 0 ");
                    table.CheckConstraint("CK_SignatureRequests_SecondSignature", " (\"Status\" = 1 AND \"SecondSignatureId\" IS NOT NULL) OR (\"Status\" <> 1 AND \"SecondSignatureId\" IS NULL) ");
                    table.CheckConstraint("CK_SignatureRequests_Status", " \"Status\" IN (0, 1, 2, 3, 4) ");
                    table.ForeignKey(
                        name: "FK_SignatureRequests_DocumentSections_SectionId",
                        column: x => x.SectionId,
                        principalTable: "DocumentSections",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_SignatureRequests_ElectronicSignatures_FirstSignatureId",
                        column: x => x.FirstSignatureId,
                        principalTable: "ElectronicSignatures",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_SignatureRequests_ElectronicSignatures_SecondSignatureId",
                        column: x => x.SecondSignatureId,
                        principalTable: "ElectronicSignatures",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_SignatureRequests_Samples_SampleId",
                        column: x => x.SampleId,
                        principalTable: "Samples",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_SignatureRequests_Users_DecidedByUserId",
                        column: x => x.DecidedByUserId,
                        principalTable: "Users",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_SignatureRequests_Users_RequestedByUserId",
                        column: x => x.RequestedByUserId,
                        principalTable: "Users",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "SignatureRequestOutboxHolds",
                columns: table => new
                {
                    SignatureRequestId = table.Column<int>(type: "integer", nullable: false),
                    OutboxMessageId = table.Column<long>(type: "bigint", nullable: false),
                    PriorStatus = table.Column<int>(type: "integer", nullable: false),
                    PriorNextAttemptAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    PriorLastError = table.Column<string>(type: "character varying(2000)", maxLength: 2000, nullable: true),
                    PriorHeldByUserId = table.Column<int>(type: "integer", nullable: true),
                    PriorHeldReason = table.Column<string>(type: "character varying(1000)", maxLength: 1000, nullable: true),
                    PriorPickedUpByAgentCode = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: true),
                    PriorPickedUpAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    WasSendingAtHold = table.Column<bool>(type: "boolean", nullable: false),
                    RestoredAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_SignatureRequestOutboxHolds", x => new { x.SignatureRequestId, x.OutboxMessageId });
                    table.ForeignKey(
                        name: "FK_SignatureRequestOutboxHolds_IntegrationOutboxMessages_Outbo~",
                        column: x => x.OutboxMessageId,
                        principalTable: "IntegrationOutboxMessages",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_SignatureRequestOutboxHolds_SignatureRequests_SignatureRequ~",
                        column: x => x.SignatureRequestId,
                        principalTable: "SignatureRequests",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "SignatureRequestTargets",
                columns: table => new
                {
                    SignatureRequestId = table.Column<int>(type: "integer", nullable: false),
                    EntityType = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    EntityId = table.Column<int>(type: "integer", nullable: false),
                    ExpectedVersion = table.Column<long>(type: "bigint", nullable: false),
                    IsWaiting = table.Column<bool>(type: "boolean", nullable: false, defaultValue: true),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_SignatureRequestTargets", x => new { x.SignatureRequestId, x.EntityType, x.EntityId });
                    table.ForeignKey(
                        name: "FK_SignatureRequestTargets_SignatureRequests_SignatureRequestId",
                        column: x => x.SignatureRequestId,
                        principalTable: "SignatureRequests",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateIndex(
                name: "IX_SignatureRequestOutboxHolds_OutboxMessageId",
                table: "SignatureRequestOutboxHolds",
                column: "OutboxMessageId");

            migrationBuilder.CreateIndex(
                name: "IX_SignatureRequests_DecidedByUserId",
                table: "SignatureRequests",
                column: "DecidedByUserId");

            migrationBuilder.CreateIndex(
                name: "IX_SignatureRequests_FirstSignatureId",
                table: "SignatureRequests",
                column: "FirstSignatureId");

            migrationBuilder.CreateIndex(
                name: "IX_SignatureRequests_RequestedByUserId",
                table: "SignatureRequests",
                column: "RequestedByUserId");

            migrationBuilder.CreateIndex(
                name: "IX_SignatureRequests_SampleId_Status",
                table: "SignatureRequests",
                columns: new[] { "SampleId", "Status" });

            migrationBuilder.CreateIndex(
                name: "IX_SignatureRequests_SecondSignatureId",
                table: "SignatureRequests",
                column: "SecondSignatureId");

            migrationBuilder.CreateIndex(
                name: "IX_SignatureRequests_SectionId",
                table: "SignatureRequests",
                column: "SectionId");

            migrationBuilder.CreateIndex(
                name: "IX_SignatureRequests_Status_RequiredPermission",
                table: "SignatureRequests",
                columns: new[] { "Status", "RequiredPermission" });

            migrationBuilder.CreateIndex(
                name: "UX_SignatureRequests_Waiting_Target_Kind",
                table: "SignatureRequests",
                columns: new[] { "EntityType", "EntityId", "Kind" },
                unique: true,
                filter: " \"Status\" = 0 ");

            migrationBuilder.CreateIndex(
                name: "UX_SignatureRequestTargets_Waiting",
                table: "SignatureRequestTargets",
                columns: new[] { "EntityType", "EntityId" },
                unique: true,
                filter: " \"IsWaiting\" ");

            migrationBuilder.Sql("""
                CREATE FUNCTION prevent_signature_request_modification()
                RETURNS trigger AS $$
                BEGIN
                    IF TG_OP = 'DELETE' THEN
                        RAISE EXCEPTION 'SignatureRequests is append-only; DELETE is not permitted.';
                    END IF;

                    IF OLD."Status" <> 0 THEN
                        RAISE EXCEPTION 'SignatureRequest % is already finalized (status %) and cannot be modified.', OLD."Id", OLD."Status";
                    END IF;

                    IF NEW."Id" IS DISTINCT FROM OLD."Id"
                        OR NEW."Kind" IS DISTINCT FROM OLD."Kind"
                        OR NEW."EntityType" IS DISTINCT FROM OLD."EntityType"
                        OR NEW."EntityId" IS DISTINCT FROM OLD."EntityId"
                        OR NEW."SampleId" IS DISTINCT FROM OLD."SampleId"
                        OR NEW."SectionId" IS DISTINCT FROM OLD."SectionId"
                        OR NEW."ExpectedVersion" IS DISTINCT FROM OLD."ExpectedVersion"
                        OR NEW."ProposedPayloadJson" IS DISTINCT FROM OLD."ProposedPayloadJson"
                        OR NEW."SubjectSummary" IS DISTINCT FROM OLD."SubjectSummary"
                        OR NEW."Reason" IS DISTINCT FROM OLD."Reason"
                        OR NEW."RequiredPermission" IS DISTINCT FROM OLD."RequiredPermission"
                        OR NEW."RequestedByUserId" IS DISTINCT FROM OLD."RequestedByUserId"
                        OR NEW."RequestedAtUtc" IS DISTINCT FROM OLD."RequestedAtUtc"
                        OR NEW."DeliveryWarning" IS DISTINCT FROM OLD."DeliveryWarning" THEN
                        RAISE EXCEPTION 'Submitted columns of SignatureRequests are immutable.';
                    END IF;

                    IF NEW."Status" = 0 THEN
                        IF OLD."FirstSignatureId" IS NULL
                            AND NEW."FirstSignatureId" IS NOT NULL
                            AND NEW."DecidedByUserId" IS NOT DISTINCT FROM OLD."DecidedByUserId"
                            AND NEW."DecidedAtUtc" IS NOT DISTINCT FROM OLD."DecidedAtUtc"
                            AND NEW."DecisionReason" IS NOT DISTINCT FROM OLD."DecisionReason"
                            AND NEW."SecondSignatureId" IS NOT DISTINCT FROM OLD."SecondSignatureId" THEN
                            RETURN NEW;
                        END IF;
                        RAISE EXCEPTION 'SignatureRequest %: FirstSignatureId may only be set once from NULL while Waiting.', OLD."Id";
                    END IF;

                    IF NEW."Status" IN (1, 2, 3, 4) THEN
                        IF NEW."FirstSignatureId" IS DISTINCT FROM OLD."FirstSignatureId" THEN
                            RAISE EXCEPTION 'SignatureRequest %: FirstSignatureId cannot change during finalization.', OLD."Id";
                        END IF;
                        IF NEW."DecidedAtUtc" IS NULL THEN
                            RAISE EXCEPTION 'SignatureRequest %: DecidedAtUtc is required when finalizing.', OLD."Id";
                        END IF;
                        IF NEW."Status" = 1 AND (NEW."SecondSignatureId" IS NULL OR NEW."DecidedByUserId" IS NULL) THEN
                            RAISE EXCEPTION 'SignatureRequest %: Signed requires DecidedByUserId and SecondSignatureId.', OLD."Id";
                        END IF;
                        IF NEW."Status" <> 1 AND NEW."SecondSignatureId" IS NOT NULL THEN
                            RAISE EXCEPTION 'SignatureRequest %: SecondSignatureId is only allowed when Signed.', OLD."Id";
                        END IF;
                        RETURN NEW;
                    END IF;

                    RAISE EXCEPTION 'SignatureRequest %: invalid status transition % -> %.', OLD."Id", OLD."Status", NEW."Status";
                END;
                $$ LANGUAGE plpgsql;

                CREATE TRIGGER trg_signaturerequests_immutable
                BEFORE UPDATE OR DELETE ON "SignatureRequests"
                FOR EACH ROW EXECUTE FUNCTION prevent_signature_request_modification();

                CREATE TRIGGER trg_signaturerequests_no_truncate
                BEFORE TRUNCATE ON "SignatureRequests"
                FOR EACH STATEMENT EXECUTE FUNCTION prevent_audit_truncate();

                CREATE FUNCTION prevent_signature_request_target_modification()
                RETURNS trigger AS $$
                BEGIN
                    IF TG_OP = 'DELETE' THEN
                        RAISE EXCEPTION 'SignatureRequestTargets is append-only; DELETE is not permitted.';
                    END IF;

                    IF NEW."SignatureRequestId" IS DISTINCT FROM OLD."SignatureRequestId"
                        OR NEW."EntityType" IS DISTINCT FROM OLD."EntityType"
                        OR NEW."EntityId" IS DISTINCT FROM OLD."EntityId"
                        OR NEW."ExpectedVersion" IS DISTINCT FROM OLD."ExpectedVersion" THEN
                        RAISE EXCEPTION 'Core columns of SignatureRequestTargets are immutable.';
                    END IF;

                    IF OLD."IsWaiting" = true AND NEW."IsWaiting" = false THEN
                        RETURN NEW;
                    END IF;

                    RAISE EXCEPTION 'SignatureRequestTargets IsWaiting may only transition true -> false once.';
                END;
                $$ LANGUAGE plpgsql;

                CREATE TRIGGER trg_signaturerequesttargets_immutable
                BEFORE UPDATE OR DELETE ON "SignatureRequestTargets"
                FOR EACH ROW EXECUTE FUNCTION prevent_signature_request_target_modification();

                CREATE TRIGGER trg_signaturerequesttargets_no_truncate
                BEFORE TRUNCATE ON "SignatureRequestTargets"
                FOR EACH STATEMENT EXECUTE FUNCTION prevent_audit_truncate();

                CREATE FUNCTION prevent_signature_request_outbox_hold_modification()
                RETURNS trigger AS $$
                BEGIN
                    IF TG_OP = 'DELETE' THEN
                        RAISE EXCEPTION 'SignatureRequestOutboxHolds is append-only; DELETE is not permitted.';
                    END IF;

                    IF NEW."SignatureRequestId" IS DISTINCT FROM OLD."SignatureRequestId"
                        OR NEW."OutboxMessageId" IS DISTINCT FROM OLD."OutboxMessageId"
                        OR NEW."PriorStatus" IS DISTINCT FROM OLD."PriorStatus"
                        OR NEW."PriorNextAttemptAtUtc" IS DISTINCT FROM OLD."PriorNextAttemptAtUtc"
                        OR NEW."PriorLastError" IS DISTINCT FROM OLD."PriorLastError"
                        OR NEW."PriorHeldByUserId" IS DISTINCT FROM OLD."PriorHeldByUserId"
                        OR NEW."PriorHeldReason" IS DISTINCT FROM OLD."PriorHeldReason"
                        OR NEW."PriorPickedUpByAgentCode" IS DISTINCT FROM OLD."PriorPickedUpByAgentCode"
                        OR NEW."PriorPickedUpAtUtc" IS DISTINCT FROM OLD."PriorPickedUpAtUtc"
                        OR NEW."WasSendingAtHold" IS DISTINCT FROM OLD."WasSendingAtHold" THEN
                        RAISE EXCEPTION 'Snapshot columns of SignatureRequestOutboxHolds are immutable.';
                    END IF;

                    IF OLD."RestoredAtUtc" IS NULL AND NEW."RestoredAtUtc" IS NOT NULL AND OLD."WasSendingAtHold" = false THEN
                        RETURN NEW;
                    END IF;

                    RAISE EXCEPTION 'SignatureRequestOutboxHolds RestoredAtUtc may only be set once for non-Sending holds.';
                END;
                $$ LANGUAGE plpgsql;

                CREATE TRIGGER trg_signaturerequestoutboxholds_immutable
                BEFORE UPDATE OR DELETE ON "SignatureRequestOutboxHolds"
                FOR EACH ROW EXECUTE FUNCTION prevent_signature_request_outbox_hold_modification();

                CREATE TRIGGER trg_signaturerequestoutboxholds_no_truncate
                BEFORE TRUNCATE ON "SignatureRequestOutboxHolds"
                FOR EACH STATEMENT EXECUTE FUNCTION prevent_audit_truncate();
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("""
                DROP TRIGGER IF EXISTS trg_signaturerequestoutboxholds_no_truncate ON "SignatureRequestOutboxHolds";
                DROP TRIGGER IF EXISTS trg_signaturerequestoutboxholds_immutable ON "SignatureRequestOutboxHolds";
                DROP FUNCTION IF EXISTS prevent_signature_request_outbox_hold_modification();
                DROP TRIGGER IF EXISTS trg_signaturerequesttargets_no_truncate ON "SignatureRequestTargets";
                DROP TRIGGER IF EXISTS trg_signaturerequesttargets_immutable ON "SignatureRequestTargets";
                DROP FUNCTION IF EXISTS prevent_signature_request_target_modification();
                DROP TRIGGER IF EXISTS trg_signaturerequests_no_truncate ON "SignatureRequests";
                DROP TRIGGER IF EXISTS trg_signaturerequests_immutable ON "SignatureRequests";
                DROP FUNCTION IF EXISTS prevent_signature_request_modification();
                """);

            migrationBuilder.DropTable(
                name: "SignatureRequestOutboxHolds");

            migrationBuilder.DropTable(
                name: "SignatureRequestTargets");

            migrationBuilder.DropTable(
                name: "SignatureRequests");
        }
    }
}
