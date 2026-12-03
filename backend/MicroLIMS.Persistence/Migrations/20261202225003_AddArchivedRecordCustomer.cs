using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace MicroLIMS.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class AddArchivedRecordCustomer : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "ServiceAccountClientCode",
                table: "DataExportLogs",
                type: "text",
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "ServiceAccountClientId",
                table: "DataExportLogs",
                type: "integer",
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "CustomerId",
                table: "ArchivedRecords",
                type: "integer",
                nullable: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "ServiceAccountClientCode",
                table: "DataExportLogs");

            migrationBuilder.DropColumn(
                name: "ServiceAccountClientId",
                table: "DataExportLogs");

            migrationBuilder.DropColumn(
                name: "CustomerId",
                table: "ArchivedRecords");
        }
    }
}
