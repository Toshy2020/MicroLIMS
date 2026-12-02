using System;
using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql.EntityFrameworkCore.PostgreSQL.Metadata;

#nullable disable

namespace MicroLIMS.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class AddPublicApi : Migration
    {
        private const string Process = "Migration 20261202203404_AddPublicApi";
        private static readonly string[] Codes = ["Api.Manage", "Api.ViewAccessLog"];

        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<int>(
                name: "AccountType",
                table: "IntegrationClients",
                type: "integer",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "Contact",
                table: "IntegrationClients",
                type: "character varying(200)",
                maxLength: 200,
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "CustomerId",
                table: "IntegrationClients",
                type: "integer",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "Owner",
                table: "IntegrationClients",
                type: "character varying(200)",
                maxLength: 200,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "Purpose",
                table: "IntegrationClients",
                type: "character varying(500)",
                maxLength: 500,
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "RequestsPerMinute",
                table: "IntegrationClients",
                type: "integer",
                nullable: true);

            migrationBuilder.AddColumn<DateTime>(
                name: "SupersededAtUtc",
                table: "IntegrationClientKeys",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.CreateTable(
                name: "ApiAccessLogEntries",
                columns: table => new
                {
                    Id = table.Column<long>(type: "bigint", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    ClientId = table.Column<int>(type: "integer", nullable: false),
                    KeyId = table.Column<int>(type: "integer", nullable: false),
                    KeyPrefix = table.Column<string>(type: "character varying(32)", maxLength: 32, nullable: false),
                    Method = table.Column<string>(type: "character varying(10)", maxLength: 10, nullable: false),
                    Path = table.Column<string>(type: "character varying(300)", maxLength: 300, nullable: false),
                    QueryParamsJson = table.Column<string>(type: "jsonb", nullable: true),
                    StatusCode = table.Column<int>(type: "integer", nullable: false),
                    ResultCount = table.Column<int>(type: "integer", nullable: true),
                    DurationMs = table.Column<int>(type: "integer", nullable: false),
                    OccurredAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    ClientIp = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: true),
                    CorrelationId = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: true),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_ApiAccessLogEntries", x => x.Id);
                    table.ForeignKey(
                        name: "FK_ApiAccessLogEntries_IntegrationClientKeys_KeyId",
                        column: x => x.KeyId,
                        principalTable: "IntegrationClientKeys",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_ApiAccessLogEntries_IntegrationClients_ClientId",
                        column: x => x.ClientId,
                        principalTable: "IntegrationClients",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "ServiceAccountScopes",
                columns: table => new
                {
                    Id = table.Column<int>(type: "integer", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    ClientId = table.Column<int>(type: "integer", nullable: false),
                    Resource = table.Column<int>(type: "integer", nullable: false),
                    SectionId = table.Column<int>(type: "integer", nullable: true),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_ServiceAccountScopes", x => x.Id);
                    table.ForeignKey(
                        name: "FK_ServiceAccountScopes_DocumentSections_SectionId",
                        column: x => x.SectionId,
                        principalTable: "DocumentSections",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_ServiceAccountScopes_IntegrationClients_ClientId",
                        column: x => x.ClientId,
                        principalTable: "IntegrationClients",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateIndex(
                name: "IX_ApiAccessLogEntries_ClientId_OccurredAtUtc",
                table: "ApiAccessLogEntries",
                columns: new[] { "ClientId", "OccurredAtUtc" });

            migrationBuilder.CreateIndex(
                name: "IX_ApiAccessLogEntries_KeyId",
                table: "ApiAccessLogEntries",
                column: "KeyId");

            migrationBuilder.CreateIndex(
                name: "IX_ApiAccessLogEntries_OccurredAtUtc",
                table: "ApiAccessLogEntries",
                column: "OccurredAtUtc");

            migrationBuilder.CreateIndex(
                name: "IX_ServiceAccountScopes_ClientId_Resource_SectionId",
                table: "ServiceAccountScopes",
                columns: new[] { "ClientId", "Resource", "SectionId" },
                unique: true)
                .Annotation("Npgsql:NullsDistinct", false);

            migrationBuilder.CreateIndex(
                name: "IX_ServiceAccountScopes_SectionId",
                table: "ServiceAccountScopes",
                column: "SectionId");

            migrationBuilder.Sql("""
                CREATE FUNCTION reject_api_access_log_change() RETURNS trigger LANGUAGE plpgsql AS $$
                BEGIN
                    RAISE EXCEPTION 'Table % is append-only: % is prohibited.', TG_TABLE_NAME, TG_OP;
                END;
                $$;
                CREATE TRIGGER trg_apiaccesslogentries_immutable
                    BEFORE UPDATE ON "ApiAccessLogEntries"
                    FOR EACH ROW EXECUTE FUNCTION reject_api_access_log_change();
                CREATE TRIGGER trg_apiaccesslogentries_no_truncate
                    BEFORE TRUNCATE ON "ApiAccessLogEntries"
                    FOR EACH STATEMENT EXECUTE FUNCTION reject_api_access_log_change();

                INSERT INTO "Permissions" ("Code", "Description", "IsEnforced")
                SELECT v.code, v.description, v.enforced
                FROM (VALUES
                    ('Api.Manage', 'Manage public API service accounts, keys, and scopes.', TRUE),
                    ('Api.ViewAccessLog', 'View the public API access log.', TRUE)
                ) AS v(code, description, enforced)
                WHERE NOT EXISTS (SELECT 1 FROM "Permissions" p WHERE p."Code" = v.code);

                UPDATE "Permissions" p
                SET "Description" = v.description, "IsEnforced" = v.enforced
                FROM (VALUES
                    ('Api.Manage', 'Manage public API service accounts, keys, and scopes.', TRUE),
                    ('Api.ViewAccessLog', 'View the public API access log.', TRUE)
                ) AS v(code, description, enforced)
                WHERE p."Code" = v.code
                  AND (p."Description" IS DISTINCT FROM v.description OR p."IsEnforced" IS DISTINCT FROM v.enforced);
                """);

            // The system administrator intentionally holds Users.Manage and Roles.Manage.
            migrationBuilder.Sql(RoleGrantSql.GrantToSystemAdministrator(
                Codes, Process, "Provision public API permissions"));
            migrationBuilder.Sql(RoleGrantSql.Grant(
                """ro."Type" = 5 AND ro."IsSystemRole" IS TRUE""",
                ["Api.ViewAccessLog"], Process, "Provision public API access log permission"));
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "ApiAccessLogEntries");
            migrationBuilder.Sql("DROP FUNCTION IF EXISTS reject_api_access_log_change();");
            migrationBuilder.Sql(RoleGrantSql.Revoke(Codes, Process + " (Down)", "Roll back public API permissions"));
            migrationBuilder.Sql("""
                DELETE FROM "Permissions" WHERE "Code" IN ('Api.Manage', 'Api.ViewAccessLog');
                """);

            migrationBuilder.DropTable(
                name: "ServiceAccountScopes");

            migrationBuilder.DropColumn(
                name: "AccountType",
                table: "IntegrationClients");

            migrationBuilder.DropColumn(
                name: "Contact",
                table: "IntegrationClients");

            migrationBuilder.DropColumn(
                name: "CustomerId",
                table: "IntegrationClients");

            migrationBuilder.DropColumn(
                name: "Owner",
                table: "IntegrationClients");

            migrationBuilder.DropColumn(
                name: "Purpose",
                table: "IntegrationClients");

            migrationBuilder.DropColumn(
                name: "RequestsPerMinute",
                table: "IntegrationClients");

            migrationBuilder.DropColumn(
                name: "SupersededAtUtc",
                table: "IntegrationClientKeys");
        }
    }
}
