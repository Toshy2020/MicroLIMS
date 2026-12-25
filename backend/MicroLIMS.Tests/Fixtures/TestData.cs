namespace MicroLIMS.Tests.Fixtures;

// Values for records created in the shared PostgreSQL test database.
//
// The classes of the PostgresDatabaseCollection share a few databases per run (PostgresCollectionFactory), and many columns
// (codes, names, user names, lot and batch numbers) are unique. A fixed literal such as
// Name = "Lab A" collides as soon as a second test uses it, and the failure depends on test order:
// a flaky test. Make each value unique per test instead (CLAUDE.md Rule 4.8):
//
//     var code = TestData.Unique("LAB");          // "LAB3F9A1C2E"
//     Name = TestData.Unique("Water lab ")        // "Water lab 3f9a1c2e"
public static class TestData
{
    // The prefix keeps the value readable in a failure message; the suffix makes it unique.
    // An all-upper-case prefix gets an upper-case suffix, so codes stay upper case.
    public static string Unique(string prefix = "", int length = 8)
    {
        if (length is < 4 or > 32)
            throw new ArgumentOutOfRangeException(nameof(length), "Use 4 to 32 characters.");

        var suffix = Guid.NewGuid().ToString("N")[..length];
        var upper = prefix.Length > 0 && prefix.Any(char.IsLetter) && prefix == prefix.ToUpperInvariant();
        return prefix + (upper ? suffix.ToUpperInvariant() : suffix);
    }
}
