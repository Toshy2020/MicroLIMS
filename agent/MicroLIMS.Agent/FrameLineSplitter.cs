namespace MicroLIMS.Agent;

/// <summary>
/// Accumulates raw bytes from a serial or TCP stream and splits complete frames on LF / CRLF, ignoring empty lines.
/// </summary>
public sealed class FrameLineSplitter
{
    private readonly List<byte> _buffer = [];

    public IReadOnlyList<byte[]> Append(ReadOnlySpan<byte> chunk)
    {
        if (chunk.IsEmpty)
            return [];

        for (var i = 0; i < chunk.Length; i++)
            _buffer.Add(chunk[i]);

        var frames = new List<byte[]>();
        var start = 0;

        for (var i = 0; i < _buffer.Count; i++)
        {
            if (_buffer[i] != (byte)'\n')
                continue;

            var end = i;
            if (end > start && _buffer[end - 1] == (byte)'\r')
                end--;

            var length = end - start;
            if (length > 0 && !IsAsciiWhitespaceOnly(_buffer, start, length))
            {
                var frame = new byte[length];
                _buffer.CopyTo(start, frame, 0, length);
                frames.Add(frame);
            }

            start = i + 1;
        }

        if (start > 0)
            _buffer.RemoveRange(0, start);

        return frames;
    }

    private static bool IsAsciiWhitespaceOnly(List<byte> buffer, int start, int length)
    {
        for (var i = start; i < start + length; i++)
        {
            var b = buffer[i];
            if (b is not ((byte)' ' or (byte)'\t' or (byte)'\r'))
                return false;
        }

        return true;
    }
}
