using MicroLIMS.API.Controllers;
using MicroLIMS.Application.Services;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Tests.Fixtures;
using Microsoft.EntityFrameworkCore;
using Xunit;

namespace MicroLIMS.Tests.IntegrationTests;

// The sentence the window asks the catalogue for is the sentence history reads back for the stored signature.
[Collection("PostgresDatabaseCollection")]
public class SignatureSentenceHistoryPostgresTests(PostgresTestFixture fixture)
{
    private const string Password = "SentencePassword1!";

    [PostgresFact]
    public async Task HistoryReadsTheSentenceTheCatalogueOffersForEachRecordType()
    {
        // Ids no other test's records reach; the class shares its database.
        const int entityId = 2_100_000_301;
        var signed = new (SignatureMeaning Meaning, string EntityType, string Key)[]
        {
            (SignatureMeaning.Approved, "WorkingStandardQualification", "Approved:WorkingStandardQualification"),
            (SignatureMeaning.Rejected, "WorkingStandardQualification", "Rejected:WorkingStandardQualification"),
            (SignatureMeaning.Rejected, "Media", "Rejected:Media"),
            (SignatureMeaning.Rejected, "Material", "Rejected:Material"),
            (SignatureMeaning.Rejected, "SolutionPreparation", "Rejected:SolutionPreparation"),
            (SignatureMeaning.Rejected, "Cryovial", "Rejected:Cryovial"),
            (SignatureMeaning.Approved, "DocumentRevision", "Approved:DocumentRevision"),
            (SignatureMeaning.Reviewed, "MasterDataImport", "Reviewed:MasterDataImport"),
            (SignatureMeaning.Approved, "Media", "Approved"),
            (SignatureMeaning.ResultRecorded, "Material", "ResultRecorded"),
        };

        int userId;
        await using (var arrange = fixture.CreateDbContext())
        {
            var role = await arrange.Roles.FirstAsync();
            var suffix = Guid.NewGuid().ToString("N")[..8];
            var user = new User
            {
                Username = $"sentence_{suffix}", FullName = "Sentence Signer", Email = $"sentence_{suffix}@example.test",
                PasswordHash = BCrypt.Net.BCrypt.HashPassword(Password), RoleId = role.Id, IsActive = true
            };
            arrange.Users.Add(user);
            await arrange.SaveChangesAsync();
            userId = user.Id;
        }

        await using (var act = fixture.CreateDbContext())
        {
            var service = new ElectronicSignatureService(act);
            foreach (var row in signed)
                await service.SignAsync(userId, Password, row.Meaning, row.EntityType, entityId, null, null);
            await act.SaveChangesAsync();
        }

        var catalogue = new SignatureMeaningsController().Get().Data!;
        await using var assert = fixture.CreateDbContext();
        var history = new ElectronicSignatureService(assert);
        foreach (var group in signed.GroupBy(s => s.EntityType))
        {
            var trail = await history.GetTrailAsync(group.Key, entityId);
            Assert.Equal(group.Count(), trail.Count);
            foreach (var row in group)
            {
                var text = Assert.Single(trail, s => s.Meaning == row.Meaning.ToString()).MeaningText;
                Assert.Equal(catalogue[row.Key], text);
                // A record type with its own sentence does not read as the meaning alone.
                if (row.Key.Contains(':')) Assert.NotEqual(catalogue[row.Meaning.ToString()], text);
            }
        }
    }
}
