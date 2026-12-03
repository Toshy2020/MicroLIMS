using System.IO.Ports;

namespace MicroLIMS.Agent;

public sealed class AgentSettings
{
    public const string SectionName = "Agent";

    public string ServerBaseUrl { get; set; } = string.Empty;
    public string EncryptedKeyPath { get; set; } = "agent.key.dpapi";
    public int HeartbeatIntervalSeconds { get; set; } = 60;
    public string OutboxDatabasePath { get; set; } = "outbox.db";
    public int DispatchIntervalSeconds { get; set; } = 5;
    public bool AllowInsecureLoopbackForTesting { get; set; }

    public List<InstrumentEndpointSettings> Instruments { get; set; } = [];
    public List<FolderWatchSettings> Folders { get; set; } = [];

    public Uri ValidateAndGetServerUri()
    {
        if (string.IsNullOrWhiteSpace(ServerBaseUrl)
            || !Uri.TryCreate(ServerBaseUrl.Trim(), UriKind.Absolute, out var uri))
        {
            throw new InvalidOperationException("Agent:ServerBaseUrl must be a valid absolute URI.");
        }

        if (string.Equals(uri.Scheme, Uri.UriSchemeHttps, StringComparison.OrdinalIgnoreCase))
        {
            return uri;
        }

        if (AllowInsecureLoopbackForTesting
            && string.Equals(uri.Scheme, Uri.UriSchemeHttp, StringComparison.OrdinalIgnoreCase)
            && uri.IsLoopback)
        {
            return uri;
        }

        throw new InvalidOperationException(
            "Agent:ServerBaseUrl must use https:// in production (http:// is allowed only for explicit loopback testing).");
    }
}

public sealed class InstrumentEndpointSettings
{
    public int EquipmentId { get; set; }
    public string EquipmentCode { get; set; } = string.Empty;
    public string Transport { get; set; } = "Serial"; // "Serial" | "Tcp"

    // Serial settings
    public string? PortName { get; set; }
    public int BaudRate { get; set; } = 9600;
    public int DataBits { get; set; } = 8;
    public Parity Parity { get; set; } = Parity.None;
    public StopBits StopBits { get; set; } = StopBits.One;

    // TCP settings
    public string? Host { get; set; }
    public int? TcpPort { get; set; }

    public int? FormatId { get; set; }
}

public sealed class FolderWatchSettings
{
    public int EquipmentId { get; set; }
    public string WatchPath { get; set; } = string.Empty;
    public string ArchivePath { get; set; } = string.Empty;
    public int StabilityDelayMs { get; set; } = 1500;
    public string? SequencePattern { get; set; }
    public int PollIntervalMs { get; set; } = 500;
}
