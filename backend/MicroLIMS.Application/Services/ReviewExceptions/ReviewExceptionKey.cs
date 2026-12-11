using System.Globalization;
using System.Security.Cryptography;
using System.Text;

namespace MicroLIMS.Application.Services.ReviewExceptions;

// The stable identity of an exception: lowercase hex SHA-256 of "{Kind}|{TestOrderId}|{facts}", the
// facts sorted ordinally and joined by "|". The same facts always give the same key, whatever order
// they are supplied in; a changed fact gives a new key, so the reviewer must confirm it again.
public static class ReviewExceptionKey
{
    public static string For(ReviewExceptionKind kind, int testOrderId, IEnumerable<string> facts)
    {
        var sorted = facts.ToList();
        sorted.Sort(StringComparer.Ordinal);
        var text = string.Create(CultureInfo.InvariantCulture, $"{kind}|{testOrderId}|{string.Join('|', sorted)}");
        return Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(text)));
    }

    // The fingerprint of a whole list, stored with the signed review: lowercase hex SHA-256 of the sorted keys
    // joined by "|" (the empty list hashes the empty string).
    public static string ForList(IEnumerable<string> keys)
    {
        var sorted = keys.ToList();
        sorted.Sort(StringComparer.Ordinal);
        return Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(string.Join('|', sorted))));
    }

    internal static string Fact(int value) => value.ToString(CultureInfo.InvariantCulture);

    internal static string Fact(DateTime utc) => Iso(utc);

    internal static string Iso(DateTime value) =>
        (value.Kind == DateTimeKind.Local ? value.ToUniversalTime() : DateTime.SpecifyKind(value, DateTimeKind.Utc))
            .ToString("o", CultureInfo.InvariantCulture);
}
