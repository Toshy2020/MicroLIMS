using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace MicroLIMS.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class ProtectArchivedRecordsAndDataExportLogs : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("""
                CREATE TRIGGER trg_archivedrecords_immutable
                BEFORE UPDATE OR DELETE ON "ArchivedRecords"
                FOR EACH ROW EXECUTE FUNCTION prevent_audit_modification();

                CREATE TRIGGER trg_archivedrecords_no_truncate
                BEFORE TRUNCATE ON "ArchivedRecords"
                FOR EACH STATEMENT EXECUTE FUNCTION prevent_audit_truncate();

                CREATE TRIGGER trg_dataexportlogs_immutable
                BEFORE UPDATE OR DELETE ON "DataExportLogs"
                FOR EACH ROW EXECUTE FUNCTION prevent_audit_modification();

                CREATE TRIGGER trg_dataexportlogs_no_truncate
                BEFORE TRUNCATE ON "DataExportLogs"
                FOR EACH STATEMENT EXECUTE FUNCTION prevent_audit_truncate();
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("""
                DROP TRIGGER IF EXISTS trg_dataexportlogs_no_truncate ON "DataExportLogs";
                DROP TRIGGER IF EXISTS trg_dataexportlogs_immutable ON "DataExportLogs";
                DROP TRIGGER IF EXISTS trg_archivedrecords_no_truncate ON "ArchivedRecords";
                DROP TRIGGER IF EXISTS trg_archivedrecords_immutable ON "ArchivedRecords";
                """);
        }
    }
}
