using MicroLIMS.Domain.Entities.Erp;
using MicroLIMS.Domain.Enums;

namespace MicroLIMS.Domain.Entities;

// A proposed regulated change waiting for an independent second person to sign or refuse
// on their own screen (or for the requester to withdraw). Submitted columns are immutable
// at the PostgreSQL trigger level; FirstSignatureId may be set NULL -> value once while Waiting.
public class SignatureRequest : IVersionedEntity
{
    public int Id { get; set; }
    public uint Version { get; set; }

    public SignatureRequestKind Kind { get; set; }
    public SignatureRequestStatus Status { get; set; } = SignatureRequestStatus.Waiting;

    public string EntityType { get; set; } = string.Empty;
    public int EntityId { get; set; }

    // Set for sample-scoped requests (cases 1-4); null for monitoring requests (cases 5-6).
    public int? SampleId { get; set; }
    public Sample? Sample { get; set; }

    // Section for scope checks where applicable.
    public int? SectionId { get; set; }
    public DocumentSection? Section { get; set; }

    // Record version at submission (PostgreSQL xmin stored as bigint). For multi-record requests
    // or case 1 (isolate + attempt), individual versions are also stored in Targets / ProposedPayloadJson.
    public long ExpectedVersion { get; set; }

    public string ProposedPayloadJson { get; set; } = "{}";
    public string SubjectSummary { get; set; } = string.Empty;
    public string Reason { get; set; } = string.Empty;
    public string RequiredPermission { get; set; } = string.Empty;

    public int RequestedByUserId { get; set; }
    public User? RequestedByUser { get; set; }
    public DateTime RequestedAtUtc { get; set; }

    public int? FirstSignatureId { get; set; }
    public ElectronicSignature? FirstSignature { get; set; }

    public int? DecidedByUserId { get; set; }
    public User? DecidedByUser { get; set; }
    public DateTime? DecidedAtUtc { get; set; }
    public string? DecisionReason { get; set; }

    public int? SecondSignatureId { get; set; }
    public ElectronicSignature? SecondSignature { get; set; }

    public string? DeliveryWarning { get; set; }

    public ICollection<SignatureRequestTarget> Targets { get; set; } = new List<SignatureRequestTarget>();
    public ICollection<SignatureRequestOutboxHold> OutboxHolds { get; set; } = new List<SignatureRequestOutboxHold>();
}

// Tracks every individual target record covered by a SignatureRequest (e.g. every deviation ID
// in a batch closure, or the isolate in an identity replacement) so overlapping waiting requests
// are rejected by a partial unique index in PostgreSQL.
public class SignatureRequestTarget
{
    public int SignatureRequestId { get; set; }
    public SignatureRequest? SignatureRequest { get; set; }

    public string EntityType { get; set; } = string.Empty;
    public int EntityId { get; set; }
    public long ExpectedVersion { get; set; }

    // True only while the parent SignatureRequest is Waiting; flipped true -> false once when
    // the parent reaches a terminal status.
    public bool IsWaiting { get; set; } = true;
}

// Delivery-hold ledger recording the exact pre-hold state of each ERP outbox row stopped by
// a SignatureRequest so refuse/withdraw/outdated can restore ONLY rows this request stopped.
// Deliberately stores no secrets and no payload copies.
public class SignatureRequestOutboxHold
{
    public int SignatureRequestId { get; set; }
    public SignatureRequest? SignatureRequest { get; set; }

    public long OutboxMessageId { get; set; }
    public IntegrationOutboxMessage? OutboxMessage { get; set; }

    public IntegrationOutboxStatus PriorStatus { get; set; }
    public DateTime PriorNextAttemptAtUtc { get; set; }
    public string? PriorLastError { get; set; }
    public int? PriorHeldByUserId { get; set; }
    public string? PriorHeldReason { get; set; }
    public string? PriorPickedUpByAgentCode { get; set; }
    public DateTime? PriorPickedUpAtUtc { get; set; }

    public bool WasSendingAtHold { get; set; }
    public DateTime? RestoredAtUtc { get; set; }
}
