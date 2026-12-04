using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace MicroLIMS.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class ProtectStabilityLimitStages : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("""
                CREATE FUNCTION stability_protect_limit_stage() RETURNS trigger
                LANGUAGE plpgsql AS $$
                DECLARE
                    target_specification_id integer := OLD."SpecificationId";
                BEGIN
                    IF TG_OP = 'UPDATE' THEN
                        target_specification_id := NEW."SpecificationId";
                    END IF;

                    IF EXISTS (
                        SELECT 1 FROM "Specifications"
                        WHERE "Id" IN (OLD."SpecificationId", target_specification_id)
                          AND "StabilityLimitSetId" IS NOT NULL
                    ) THEN
                        RAISE EXCEPTION 'Stability limit specification stages are immutable' USING ERRCODE = '55000';
                    END IF;

                    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
                    RETURN NEW;
                END $$;

                CREATE TRIGGER trg_specificationstages_immutable BEFORE UPDATE OR DELETE ON "SpecificationStages"
                    FOR EACH ROW EXECUTE FUNCTION stability_protect_limit_stage();
                CREATE TRIGGER trg_specificationstages_no_truncate BEFORE TRUNCATE ON "SpecificationStages"
                    FOR EACH STATEMENT EXECUTE FUNCTION prevent_audit_truncate();
                """);

        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("""
                LOCK TABLE "SpecificationStages" IN ACCESS EXCLUSIVE MODE;
                DO $$
                BEGIN
                    IF EXISTS (
                        SELECT 1 FROM "SpecificationStages" stage
                        JOIN "Specifications" spec ON spec."Id" = stage."SpecificationId"
                        WHERE spec."StabilityLimitSetId" IS NOT NULL
                    ) THEN
                        RAISE EXCEPTION 'Cannot remove stability protection while protocol limit stages exist';
                    END IF;
                END $$;

                DROP TRIGGER trg_specificationstages_immutable ON "SpecificationStages";
                DROP TRIGGER trg_specificationstages_no_truncate ON "SpecificationStages";
                DROP FUNCTION stability_protect_limit_stage();
                """);

        }
    }
}
