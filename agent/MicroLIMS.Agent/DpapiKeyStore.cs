using System.Security.Cryptography;
using System.Text;

namespace MicroLIMS.Agent;

public interface IAgentKeyStore
{
    Task<string?> GetKeyAsync(CancellationToken ct = default);
    Task SaveKeyAsync(string plainKey, CancellationToken ct = default);
}

/// <summary>
/// Stores and retrieves the agent API key encrypted with Windows DPAPI (<see cref="ProtectedData"/>).
/// </summary>
public sealed class DpapiKeyStore : IAgentKeyStore
{
    private static readonly byte[] Entropy = Encoding.UTF8.GetBytes("MicroLIMS.Agent.KeyStore.v1");

    private readonly string _keyFilePath;
    private readonly bool _useLocalMachine;

    public DpapiKeyStore(string keyFilePath, bool useLocalMachine = false)
    {
        if (string.IsNullOrWhiteSpace(keyFilePath))
            throw new ArgumentException("Key file path is required.", nameof(keyFilePath));

        _keyFilePath = keyFilePath;
        _useLocalMachine = useLocalMachine;
    }

    public async Task<string?> GetKeyAsync(CancellationToken ct = default)
    {
        if (!File.Exists(_keyFilePath))
            return null;

        var protectedBytes = await File.ReadAllBytesAsync(_keyFilePath, ct);
        if (protectedBytes.Length == 0)
            return null;

        if (!OperatingSystem.IsWindows())
            throw new PlatformNotSupportedException("Windows DPAPI key decryption is only supported on Windows.");

        var scope = _useLocalMachine ? DataProtectionScope.LocalMachine : DataProtectionScope.CurrentUser;
        var plainBytes = ProtectedData.Unprotect(protectedBytes, Entropy, scope);
        var key = Encoding.UTF8.GetString(plainBytes).Trim();
        return string.IsNullOrEmpty(key) ? null : key;
    }

    public async Task SaveKeyAsync(string plainKey, CancellationToken ct = default)
    {
        if (string.IsNullOrWhiteSpace(plainKey))
            throw new ArgumentException("Plain key is required.", nameof(plainKey));

        if (!OperatingSystem.IsWindows())
            throw new PlatformNotSupportedException("Windows DPAPI key encryption is only supported on Windows.");

        var directory = Path.GetDirectoryName(Path.GetFullPath(_keyFilePath));
        if (!string.IsNullOrEmpty(directory))
            Directory.CreateDirectory(directory);

        var scope = _useLocalMachine ? DataProtectionScope.LocalMachine : DataProtectionScope.CurrentUser;
        var plainBytes = Encoding.UTF8.GetBytes(plainKey.Trim());
        var protectedBytes = ProtectedData.Protect(plainBytes, Entropy, scope);
        await File.WriteAllBytesAsync(_keyFilePath, protectedBytes, ct);
    }
}
