using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace MicroLIMS.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class AddSignedEquipmentStatusChange : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<DateOnly>(
                name: "CalibrationNextDue",
                table: "EquipmentTasks",
                type: "date",
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "ElectronicSignatureId",
                table: "EquipmentStatusHistories",
                type: "integer",
                nullable: true);

            migrationBuilder.CreateIndex(
                name: "IX_EquipmentStatusHistories_ElectronicSignatureId",
                table: "EquipmentStatusHistories",
                column: "ElectronicSignatureId");

            migrationBuilder.AddForeignKey(
                name: "FK_EquipmentStatusHistories_ElectronicSignatures_ElectronicSig~",
                table: "EquipmentStatusHistories",
                column: "ElectronicSignatureId",
                principalTable: "ElectronicSignatures",
                principalColumn: "Id",
                onDelete: ReferentialAction.Restrict);

            // The status history now carries signed changes: no row may be changed or removed.
            migrationBuilder.Sql("""
                CREATE FUNCTION protect_equipment_status_histories()
                RETURNS trigger LANGUAGE plpgsql AS $$
                BEGIN
                    RAISE EXCEPTION 'EquipmentStatusHistories records are append-only and cannot be modified or deleted.';
                END;
                $$;

                CREATE TRIGGER trg_equipmentstatushistories_immutable
                BEFORE UPDATE OR DELETE ON "EquipmentStatusHistories"
                FOR EACH ROW EXECUTE FUNCTION protect_equipment_status_histories();

                CREATE TRIGGER trg_equipmentstatushistories_no_truncate
                BEFORE TRUNCATE ON "EquipmentStatusHistories"
                FOR EACH STATEMENT EXECUTE FUNCTION prevent_audit_truncate();
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            // Going back would remove the link between a status change and its signature.
            migrationBuilder.Sql("""
                DO $$
                BEGIN
                    IF EXISTS (SELECT 1 FROM "EquipmentStatusHistories" WHERE "ElectronicSignatureId" IS NOT NULL) THEN
                        RAISE EXCEPTION 'Cannot roll back: signed equipment status changes exist.';
                    END IF;
                END $$;

                DROP TRIGGER IF EXISTS trg_equipmentstatushistories_no_truncate ON "EquipmentStatusHistories";
                DROP TRIGGER IF EXISTS trg_equipmentstatushistories_immutable ON "EquipmentStatusHistories";
                DROP FUNCTION IF EXISTS protect_equipment_status_histories();
                """);

            migrationBuilder.DropForeignKey(
                name: "FK_EquipmentStatusHistories_ElectronicSignatures_ElectronicSig~",
                table: "EquipmentStatusHistories");

            migrationBuilder.DropIndex(
                name: "IX_EquipmentStatusHistories_ElectronicSignatureId",
                table: "EquipmentStatusHistories");

            migrationBuilder.DropColumn(
                name: "CalibrationNextDue",
                table: "EquipmentTasks");

            migrationBuilder.DropColumn(
                name: "ElectronicSignatureId",
                table: "EquipmentStatusHistories");
        }
    }
}
