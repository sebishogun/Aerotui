#requires -Version 5.1
<#
.SYNOPSIS
Install a verified standalone AeroTUI Windows x64 archive for the current user.
.DESCRIPTION
Use -Version with an exact release, or supply -Manifest and -Archive together
for a reviewed local candidate. -Plan previews without downloading or installing.
-VerifyOnly verifies local Windows artifacts on any PowerShell host, without
execution or installation. Native Windows acceptance and signing remain pending.
.EXAMPLE
.\install.ps1 -Version 0.7.2 -Manifest C:\candidate\candidate-manifest.json -Archive C:\candidate\aerotui-0.7.2-windows-x64.zip -Plan
.EXAMPLE
.\install.ps1 -Rollback
.EXAMPLE
.\install.ps1 -Uninstall
#>
[CmdletBinding()]
param(
    [string]$Version,
    [string]$Manifest,
    [string]$Archive,
    [string]$Prefix,
    [switch]$Plan,
    [switch]$Yes,
    [switch]$Rollback,
    [switch]$Uninstall,
    [switch]$VerifyOnly
)
Set-StrictMode -Version 2.0
$ErrorActionPreference = 'Stop'

if ($Rollback -and $Uninstall) { throw 'Choose one operation: install, rollback or uninstall.' }
if (($Rollback -or $Uninstall) -and ($Version -or $Manifest -or $Archive -or $VerifyOnly)) { throw 'Rollback/uninstall do not accept candidate or version options.' }
if (-not ($Rollback -or $Uninstall) -and $Version -cnotmatch '\A(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\z') { throw 'Specify an exact -Version, for example 0.7.2.' }
if ($Archive -and -not $Manifest) { throw '-Archive requires its matching -Manifest.' }
if ($VerifyOnly -and (-not $Manifest -or -not $Archive -or $Plan -or $Prefix -or $Yes)) { throw '-VerifyOnly requires local -Manifest, -Archive and -Version only.' }
$windowsHost = [Environment]::OSVersion.Platform -eq [PlatformID]::Win32NT
if (-not $VerifyOnly -and (-not $windowsHost -or -not [Environment]::Is64BitProcess -or $env:PROCESSOR_ARCHITECTURE -cne 'AMD64')) {
    throw 'Install using native x64 Windows PowerShell 5.1 or PowerShell 7. Windows ARM64/emulation is not qualified.'
}

# A generated, self-contained helper: the student needs no C# SDK or sidecar.
$helperSource = @'
// Embedded in the standalone PowerShell installer; compatible with C# 5 / .NET 4.5+.
namespace AeroTuiInstaller_a4218e508d24ccb5 {
using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Compression;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;

public sealed class Artifact {
    public string Version, SourceCommit, ArchiveName, ArchiveUrl, ArchiveSha256, ExecutableSha256;
    public long Epoch, ArchiveSize, ExecutableSize;
}

// Reject ambiguous duplicate keys before interpreting any manifest claims.
internal sealed class Json {
    static readonly Regex Number = new Regex("\\G-?(?:0|[1-9][0-9]*)(?:\\.[0-9]+)?(?:[eE][+-]?[0-9]+)?");
    readonly string text;
    int position, nodes;
    Json(string value) { text = value; }
    void Space() { while (position < text.Length && " \r\n\t".IndexOf(text[position]) >= 0) position++; }
    Exception Error() { return new InvalidDataException("Invalid or ambiguous release JSON at character " + position); }
    char Take() { if (position >= text.Length) throw Error(); return text[position++]; }
    string String() {
        if (Take() != '"') throw Error();
        var result = new StringBuilder();
        while (true) {
            char c = Take();
            if (c == '"') return result.ToString();
            if (c < 32 || c > 126) throw Error();
            if (c == '\\') {
                c = Take();
                switch (c) {
                    case '"': case '\\': case '/': break;
                    case 'b': c = '\b'; break; case 'f': c = '\f'; break;
                    case 'n': c = '\n'; break; case 'r': c = '\r'; break; case 't': c = '\t'; break;
                    case 'u':
                        if (position + 4 > text.Length || !Regex.IsMatch(text.Substring(position, 4), "\\A[0-9A-Fa-f]{4}\\z")) throw Error();
                        c = (char)Convert.ToInt32(text.Substring(position, 4), 16); position += 4;
                        if (c > 127) throw Error();
                        break;
                    default: throw Error();
                }
            }
            result.Append(c);
        }
    }
    object Value(int depth) {
        if (depth > 16 || ++nodes > 4096) throw Error();
        Space(); if (position >= text.Length) throw Error();
        char c = text[position];
        if (c == '"') return String();
        if (c == '{') {
            position++; Space(); var result = new Dictionary<string, object>(StringComparer.Ordinal);
            if (position < text.Length && text[position] == '}') { position++; return result; }
            while (true) {
                Space(); string key = String(); Space(); if (Take() != ':' || result.ContainsKey(key)) throw Error();
                result.Add(key, Value(depth + 1)); Space(); c = Take();
                if (c == '}') return result; if (c != ',') throw Error();
            }
        }
        if (c == '[') {
            position++; Space(); var result = new List<object>();
            if (position < text.Length && text[position] == ']') { position++; return result; }
            while (true) {
                result.Add(Value(depth + 1)); Space(); c = Take();
                if (c == ']') return result; if (c != ',') throw Error();
            }
        }
        foreach (string literal in new [] { "true", "false", "null" }) {
            if (position + literal.Length <= text.Length && text.Substring(position, literal.Length) == literal) {
                position += literal.Length; return literal == "null" ? null : (object)(literal == "true");
            }
        }
        var match = Number.Match(text, position);
        double number;
        if (!match.Success || !Double.TryParse(match.Value, System.Globalization.NumberStyles.Float,
            System.Globalization.CultureInfo.InvariantCulture, out number) || Double.IsNaN(number) || Double.IsInfinity(number)) throw Error();
        position += match.Length; return number;
    }
    public static object Read(byte[] data) {
        if (data.Length == 0 || data.Length > 1048576) throw new InvalidDataException("Manifest exceeds size bounds");
        var parser = new Json(new UTF8Encoding(false, true).GetString(data));
        object result = parser.Value(0); parser.Space(); if (parser.position != parser.text.Length) throw parser.Error(); return result;
    }
}

public static class Artifacts {
    public const long MaxExecutable = 536870912, MaxArchive = 537919488;
    static void Require(bool condition, string reason) { if (!condition) throw new InvalidDataException(reason); }
    static Dictionary<string, object> Object(object value, string fields, string optional) {
        var result = value as Dictionary<string, object>; Require(result != null, "Expected manifest object");
        var names = new HashSet<string>(fields.Split(' '), StringComparer.Ordinal);
        foreach (string key in result.Keys) Require(names.Contains(key), "Unknown manifest field: " + key);
        foreach (string key in names) Require(result.ContainsKey(key) || key == optional, "Missing manifest field: " + key);
        if (optional != "" && !result.ContainsKey(optional)) result[optional] = null;
        return result;
    }
    static string Text(object value, string pattern) {
        var result = value as string; Require(result != null && Regex.IsMatch(result, "\\A(?:" + pattern + ")\\z"), "Invalid manifest string"); return result;
    }
    static long Integer(object value, long min, long max) {
        Require(value is double, "Expected JSON number"); double number = (double)value;
        Require(number >= min && number <= max && Math.Truncate(number) == number, "Manifest number outside bounds"); return (long)number;
    }
    const string VersionPattern = "(?:0|[1-9][0-9]*)\\.(?:0|[1-9][0-9]*)\\.(?:0|[1-9][0-9]*)";
    const string DigestPattern = "[a-f0-9]{64}";
    public static string CheckVersion(string value) { return Text(value, VersionPattern); }
    public static string ReleaseUrl(string version, string name) { return "https://github.com/sebishogun/Aerotui/releases/download/v" + CheckVersion(version) + "/" + name; }
    static Dictionary<string, object> Asset(object value, string version, string name) {
        if (value == null) return null;
        var result = Object(value, "name size sha256 url", "");
        Require(Text(result["name"], "[a-zA-Z0-9][a-zA-Z0-9._-]{0,149}") == name, "Asset name mismatch");
        Require(Text(result["url"], "[!-~]+") == ReleaseUrl(version, name), "Asset URL must select the exact immutable release");
        Integer(result["size"], 1, MaxArchive); Text(result["sha256"], DigestPattern); return result;
    }
    public static Artifact ReadManifest(byte[] data, string requested, bool requireRelease) {
        CheckVersion(requested);
        var root = Object(Json.Read(data), "schemaVersion kind version sourceCommit sourceDateEpoch artifacts", "");
        Integer(root["schemaVersion"], 1, 1);
        string kind = Text(root["kind"], "candidate|release"), version = Text(root["version"], VersionPattern), commit = Text(root["sourceCommit"], "[a-f0-9]{40}");
        Require(version == requested && (!requireRelease || kind == "release"), "Requested version or full-release kind mismatch");
        long epoch = Integer(root["sourceDateEpoch"], 315532800, 4354819198);
        var rows = root["artifacts"] as List<object>; Require(rows != null && rows.Count >= 1 && rows.Count <= 5, "Invalid artifact count");
        var seen = new HashSet<string>(StringComparer.Ordinal); Artifact selected = null;
        foreach (object raw in rows) {
            var row = Object(raw, "target version sourceCommit platform architecture archive executable nativeVerification sbom buildInputs provenance signature notarization", "buildInputs");
            string target = Text(row["target"], "bun-(?:linux-(?:x64|arm64)|windows-x64|darwin-(?:x64|arm64))");
            Require(seen.Add(target), "Duplicate artifact target");
            string platform = target.Contains("windows") ? "win32" : target.Contains("darwin") ? "darwin" : "linux";
            string architecture = target.EndsWith("arm64", StringComparison.Ordinal) ? "arm64" : "x64";
            string executable = platform == "win32" ? "aerotui.exe" : "aerotui", extension = platform == "win32" ? ".zip" : ".tar.gz";
            Require(Text(row["version"], VersionPattern) == version && Text(row["sourceCommit"], "[a-f0-9]{40}") == commit, "Artifact version/source mismatch");
            Require(Text(row["platform"], "linux|win32|darwin") == platform && Text(row["architecture"], "x64|arm64") == architecture, "Artifact target mismatch");
            string stem = "aerotui-" + version + "-" + target.Substring(4);
            var archive = Asset(row["archive"], version, stem + extension); Require(archive != null, "Missing archive");
            var exe = Object(row["executable"], "name size sha256", "");
            Require(Text(exe["name"], "aerotui(?:\\.exe)?") == executable, "Executable name mismatch");
            long size = Integer(exe["size"], 1, MaxExecutable); string hash = Text(exe["sha256"], DigestPattern);
            var sbom = Asset(row["sbom"], version, stem + ".spdx.json");
            var inputs = Asset(row["buildInputs"], version, stem + ".build-inputs.json");
            var provenance = Asset(row["provenance"], version, stem + ".provenance.json");
            Require((sbom == null) == (inputs == null) && (sbom == null || provenance != null), "SPDX input/provenance binding is incomplete");
            var signature = row["signature"] as Dictionary<string, object>; Require(signature != null && signature.ContainsKey("status"), "Missing signature status");
            string status = Text(signature["status"], "missing|unverified");
            Object(signature, status == "missing" ? "status" : "status asset", "");
            if (status == "unverified") Require(Asset(signature["asset"], version, stem + extension + ".sig") != null, "Missing signature asset");
            string notarization = Text(row["notarization"], "not-applicable|missing|unverified");
            Require((platform == "darwin") != (notarization == "not-applicable"), "Notarization target mismatch");
            if (row["nativeVerification"] != null) {
                var native = Object(row["nativeVerification"], "platform architecture executableSha256 versionOutput", "");
                Require(Text(native["platform"], "linux|win32|darwin") == platform && Text(native["architecture"], "x64|arm64") == architecture &&
                    Text(native["executableSha256"], DigestPattern) == hash && Text(native["versionOutput"], "[ -~]{0,128}") == "AeroTUI v" + version, "Native verification binding mismatch");
            }
            Require(kind != "release" || (row["nativeVerification"] != null && sbom != null && provenance != null), "Full release needs native, SPDX and provenance evidence");
            if (platform == "win32") selected = new Artifact { Version = version, SourceCommit = commit, Epoch = epoch,
                ArchiveName = (string)archive["name"], ArchiveUrl = (string)archive["url"], ArchiveSha256 = (string)archive["sha256"],
                ArchiveSize = (long)(double)archive["size"], ExecutableSha256 = hash, ExecutableSize = size };
        }
        Require(kind != "release" || seen.Count == 5, "Full release needs all five targets");
        Require(selected != null, "No Windows x64 artifact in manifest"); return selected;
    }
    public static string HashFile(string path) { using (var input = File.OpenRead(path)) using (var hash = SHA256.Create()) return Hex(hash.ComputeHash(input)); }
    static string Hex(byte[] bytes) { return BitConverter.ToString(bytes).Replace("-", "").ToLowerInvariant(); }
    static byte[] Bytes(Stream input, int count) {
        var result = new byte[count]; int offset = 0;
        while (offset < count) { int read = input.Read(result, offset, count - offset); if (read == 0) throw new InvalidDataException("Truncated ZIP"); offset += read; }
        return result;
    }
    static bool Equal(byte[] left, byte[] right) {
        if (left.Length != right.Length) return false;
        for (int i = 0; i < left.Length; i++) if (left[i] != right[i]) return false; return true;
    }
    static void Put(byte[] data, int offset, uint value, int count) { for (int i = 0; i < count; i++) data[offset + i] = (byte)(value >> (i * 8)); }
    static uint U32(byte[] data, int offset) { return BitConverter.ToUInt32(data, offset); }
    static readonly uint[] CrcTable = MakeCrcTable();
    static uint[] MakeCrcTable() {
        var table = new uint[256];
        for (uint i = 0; i < 256; i++) { uint value = i; for (int bit = 0; bit < 8; bit++) value = (value & 1) != 0 ? 0xedb88320 ^ (value >> 1) : value >> 1; table[i] = value; }
        return table;
    }
    // A fixed output path is supplied by the installer. No ZIP member name becomes a disk path.
    public static void VerifyArchive(string path, Artifact artifact, string output) {
        Require(new FileInfo(path).Length == artifact.ArchiveSize && HashFile(path) == artifact.ArchiveSha256, "Archive SHA-256 or size mismatch");
        using (var input = File.OpenRead(path)) {
            byte[] local = Bytes(input, 41), expected = new byte[41], name = Encoding.ASCII.GetBytes("aerotui.exe");
            uint compressed = U32(local, 18), crc = U32(local, 14);
            var date = new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc).AddSeconds(artifact.Epoch);
            uint time = (uint)((date.Hour << 11) | (date.Minute << 5) | (date.Second / 2));
            uint day = (uint)(((date.Year - 1980) << 9) | (date.Month << 5) | date.Day);
            Put(expected, 0, 0x04034b50, 4); Put(expected, 4, 20, 2); Put(expected, 8, 8, 2);
            Put(expected, 10, time, 2); Put(expected, 12, day, 2); Put(expected, 14, crc, 4);
            Put(expected, 18, compressed, 4); Put(expected, 22, (uint)artifact.ExecutableSize, 4); Put(expected, 26, 11, 2); name.CopyTo(expected, 30);
            Require(Equal(local, expected) && input.Length == 41L + compressed + 57 + 22, "Noncanonical ZIP local header or length");
            input.Position = 41L + compressed;
            byte[] central = new byte[57]; Put(central, 0, 0x02014b50, 4); Put(central, 4, 0x0314, 2);
            Buffer.BlockCopy(expected, 4, central, 6, 26); Put(central, 38, 0x81ed0000, 4); name.CopyTo(central, 46);
            Require(Equal(Bytes(input, 57), central), "Unsafe ZIP member or central metadata");
            byte[] end = new byte[22]; Put(end, 0, 0x06054b50, 4); Put(end, 8, 1, 2); Put(end, 10, 1, 2);
            Put(end, 12, 57, 4); Put(end, 16, 41 + compressed, 4);
            Require(Equal(Bytes(input, 22), end), "ZIP has extra members or trailer metadata");
            input.Position = 41;
            DeflateBoundary.Check(input, compressed, artifact.ExecutableSize);
            input.Position = 41;
            using (var bounded = new SliceStream(input, compressed))
            using (var inflate = new DeflateStream(bounded, CompressionMode.Decompress, true))
            using (var hash = SHA256.Create())
            using (var dest = String.IsNullOrEmpty(output) ? null : new FileStream(output, FileMode.CreateNew, FileAccess.Write, FileShare.None)) {
                var buffer = new byte[65536]; var dos = new byte[64]; var pe = new byte[26];
                long total = 0, peOffset = -1; uint actualCrc = 0xffffffff;
                while (true) {
                    int read = inflate.Read(buffer, 0, buffer.Length); if (read == 0) break;
                    Require(total + read <= artifact.ExecutableSize, "ZIP decompressed size exceeds limit");
                    if (total < 64) Buffer.BlockCopy(buffer, 0, dos, (int)total, (int)Math.Min(read, 64 - total));
                    if (total + read >= 64 && peOffset < 0) {
                        peOffset = U32(dos, 60);
                        Require(dos[0] == 'M' && dos[1] == 'Z' && peOffset >= 64 && peOffset <= artifact.ExecutableSize - 26, "Invalid Windows executable DOS header");
                    }
                    if (peOffset >= 0) {
                        long from = Math.Max(total, peOffset), to = Math.Min(total + read, peOffset + 26);
                        if (to > from) Buffer.BlockCopy(buffer, (int)(from - total), pe, (int)(from - peOffset), (int)(to - from));
                    }
                    hash.TransformBlock(buffer, 0, read, buffer, 0);
                    for (int i = 0; i < read; i++) actualCrc = CrcTable[(actualCrc ^ buffer[i]) & 255] ^ (actualCrc >> 8);
                    if (dest != null) dest.Write(buffer, 0, read); total += read;
                }
                hash.TransformFinalBlock(new byte[0], 0, 0);
                Require(total == artifact.ExecutableSize && (actualCrc ^ 0xffffffff) == crc && Hex(hash.Hash) == artifact.ExecutableSha256, "Executable size, CRC or SHA-256 mismatch");
                Require(peOffset >= 0 && U32(pe, 0) == 0x00004550 && BitConverter.ToUInt16(pe, 4) == 0x8664 && BitConverter.ToUInt16(pe, 24) == 0x20b &&
                    (BitConverter.ToUInt16(pe, 22) & 0x2002) == 2, "PE file is not a Windows x64 executable");
                if (dest != null) dest.Flush(true);
            }
        }
    }
    internal sealed class SliceStream : Stream {
        readonly Stream stream; long remaining;
        public SliceStream(Stream value, long size) { stream = value; remaining = size; }
        public override int Read(byte[] buffer, int offset, int count) { int read = stream.Read(buffer, offset, (int)Math.Min(count, remaining)); remaining -= read; return read; }
        public override bool CanRead { get { return true; } } public override bool CanSeek { get { return false; } } public override bool CanWrite { get { return false; } }
        public override long Length { get { throw new NotSupportedException(); } } public override long Position { get { throw new NotSupportedException(); } set { throw new NotSupportedException(); } }
        public override void Flush() { } public override long Seek(long offset, SeekOrigin origin) { throw new NotSupportedException(); }
        public override void SetLength(long value) { throw new NotSupportedException(); } public override void Write(byte[] buffer, int offset, int count) { throw new NotSupportedException(); }
    }
}
}
// RFC 1951 boundary validation, independent of DeflateStream read-ahead.
namespace AeroTuiInstaller_a4218e508d24ccb5 {
using System;
using System.Collections.Generic;
using System.IO;

internal sealed class DeflateBoundary {
    readonly Stream input; readonly long length, expected;
    long used, produced; uint bits; int available;
    DeflateBoundary(Stream stream, long compressed, long size) { input = stream; length = compressed; expected = size; }
    static InvalidDataException Error() { return new InvalidDataException("Invalid, oversized or trailing ZIP deflate data"); }
    int Read(int count) {
        while (available < count) {
            if (used >= length) throw Error(); int value = input.ReadByte(); if (value < 0) throw Error();
            used++; bits |= (uint)value << available; available += 8;
        }
        int result = (int)(bits & ((1u << count) - 1)); bits >>= count; available -= count; return result;
    }
    void Align() { if (bits != 0) throw Error(); available = 0; }
    void Add(int count) { produced += count; if (produced > expected) throw Error(); }
    sealed class Tree {
        readonly Dictionary<int, int> values = new Dictionary<int, int>();
        public Tree(int[] lengths) {
            var counts = new int[16]; var next = new int[16]; int slots = 1, code = 0;
            foreach (int n in lengths) { if (n < 0 || n > 15) throw Error(); if (n != 0) counts[n]++; }
            for (int n = 1; n <= 15; n++) { slots = slots * 2 - counts[n]; if (slots < 0) throw Error(); code = (code + counts[n - 1]) << 1; next[n] = code; }
            for (int i = 0; i < lengths.Length; i++) if (lengths[i] != 0) values.Add((1 << lengths[i]) | next[lengths[i]]++, i);
        }
        public int Decode(DeflateBoundary reader) {
            int code = 0, result;
            for (int n = 1; n <= 15; n++) { code = (code << 1) | reader.Read(1); if (values.TryGetValue((1 << n) | code, out result)) return result; }
            throw Error();
        }
    }
    static readonly int[] LengthBase = { 3,4,5,6,7,8,9,10,11,13,15,17,19,23,27,31,35,43,51,59,67,83,99,115,131,163,195,227,258 };
    static readonly int[] LengthBits = { 0,0,0,0,0,0,0,0,1,1,1,1,2,2,2,2,3,3,3,3,4,4,4,4,5,5,5,5,0 };
    static readonly int[] DistanceBase = { 1,2,3,4,5,7,9,13,17,25,33,49,65,97,129,193,257,385,513,769,1025,1537,2049,3073,4097,6145,8193,12289,16385,24577 };
    static readonly int[] DistanceBits = { 0,0,0,0,1,1,2,2,3,3,4,4,5,5,6,6,7,7,8,8,9,9,10,10,11,11,12,12,13,13 };
    void Huffman(Tree literals, Tree distances) {
        while (true) {
            int symbol = literals.Decode(this);
            if (symbol < 256) { Add(1); continue; }
            if (symbol == 256) return;
            if (symbol > 285) throw Error(); int slot = symbol - 257;
            int count = LengthBase[slot] + Read(LengthBits[slot]);
            int distance = distances.Decode(this); if (distance > 29) throw Error();
            int back = DistanceBase[distance] + Read(DistanceBits[distance]); if (back > produced) throw Error(); Add(count);
        }
    }
    void Blocks() {
        bool final;
        do {
            final = Read(1) != 0; int kind = Read(2);
            if (kind == 0) {
                Align(); int size = Read(16); if ((size ^ Read(16)) != 65535) throw Error();
                Add(size); for (int i = 0; i < size; i++) Read(8);
            } else if (kind == 1) {
                var literals = new int[288]; var distances = new int[32];
                for (int i = 0; i < 288; i++) literals[i] = i < 144 ? 8 : i < 256 ? 9 : i < 280 ? 7 : 8;
                for (int i = 0; i < 32; i++) distances[i] = 5;
                Huffman(new Tree(literals), new Tree(distances));
            } else if (kind == 2) {
                int literalCount = Read(5) + 257, distanceCount = Read(5) + 1, codeCount = Read(4) + 4;
                if (literalCount > 286) throw Error();
                var order = new [] { 16,17,18,0,8,7,9,6,10,5,11,4,12,3,13,2,14,1,15 };
                var codes = new int[19]; for (int i = 0; i < codeCount; i++) codes[order[i]] = Read(3);
                var tree = new Tree(codes); var lengths = new int[literalCount + distanceCount]; int written = 0;
                while (written < lengths.Length) {
                    int value = tree.Decode(this);
                    if (value < 16) lengths[written++] = value;
                    else {
                        int count, fill = 0;
                        if (value == 16) { if (written == 0) throw Error(); fill = lengths[written - 1]; count = Read(2) + 3; }
                        else if (value == 17) count = Read(3) + 3;
                        else if (value == 18) count = Read(7) + 11;
                        else throw Error();
                        if (written + count > lengths.Length) throw Error();
                        while (count-- > 0) lengths[written++] = fill;
                    }
                }
                var literals = new int[literalCount]; var distances = new int[distanceCount];
                Array.Copy(lengths, 0, literals, 0, literalCount); Array.Copy(lengths, literalCount, distances, 0, distanceCount);
                if (literals[256] == 0) throw Error(); Huffman(new Tree(literals), new Tree(distances));
            } else throw Error();
        } while (!final);
        Align(); if (used != length || produced != expected) throw Error();
    }
    public static void Check(Stream input, long compressed, long size) { new DeflateBoundary(input, compressed, size).Blocks(); }
}
}
namespace AeroTuiInstaller_a4218e508d24ccb5 {
using System;
using System.IO;
public static class FileOperations {
    public static byte[] ReadBounded(string source, int maximum) {
        using (var input = File.OpenRead(source)) {
            if (input.Length < 1 || input.Length > maximum) throw new InvalidDataException("Input file exceeds size bounds");
            var bytes = new byte[(int)input.Length]; int offset = 0;
            while (offset < bytes.Length) { int read = input.Read(bytes, offset, bytes.Length - offset); if (read == 0) throw new InvalidDataException("Input file was truncated"); offset += read; }
            if (input.ReadByte() != -1) throw new InvalidDataException("Input file grew while reading"); return bytes;
        }
    }
    public static void CopyBounded(string source, string destination, long maximum) {
        using (var input = File.OpenRead(source)) {
            if (input.Length < 1 || input.Length > maximum) throw new InvalidDataException("Input file exceeds size bounds");
            using (var output = new FileStream(destination, FileMode.CreateNew, FileAccess.Write, FileShare.None)) {
                var bytes = new byte[65536]; long length = 0; int read;
                while ((read = input.Read(bytes, 0, bytes.Length)) != 0) {
                    length += read; if (length > maximum) throw new InvalidDataException("Input file grew beyond its size limit"); output.Write(bytes, 0, read);
                }
                output.Flush(true);
            }
        }
    }
    public static void Replace(string source, string destination, string previous, bool keepPrevious) {
        // PowerShell coerces $null to an empty string for ordinary string args.
        // Construct the null backup path here so repair preserves the old backup.
        File.Replace(source, destination, keepPrevious ? previous : null);
    }
}
}
namespace AeroTuiInstaller_a4218e508d24ccb5 {
using System;
using System.Collections;
using System.Collections.Generic;
using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.Win32.SafeHandles;

// Start suspended, assign a kill-on-close job, then resume: descendants cannot
// race job assignment. The inherited handle list contains only stdin/out/err.
public static class NativeProbe {
    [StructLayout(LayoutKind.Sequential)] struct SecurityAttributes { public int Length; public IntPtr Descriptor; public int Inherit; }
    [StructLayout(LayoutKind.Sequential)] struct StartupInfo {
        public int Size; public IntPtr Reserved, Desktop, Title;
        public uint X,Y,XSize,YSize,XChars,YChars,Fill,Flags; public ushort Show,ReservedSize;
        public IntPtr ReservedBytes,Input,Output,Error;
    }
    [StructLayout(LayoutKind.Sequential)] struct StartupInfoEx { public StartupInfo Startup; public IntPtr Attributes; }
    [StructLayout(LayoutKind.Sequential)] struct ProcessInfo { public IntPtr Process,Thread; public uint Pid,Tid; }
    [StructLayout(LayoutKind.Sequential)] struct BasicLimit {
        public long ProcessTime,JobTime; public uint Flags; public UIntPtr MinimumWorkingSet,MaximumWorkingSet;
        public uint ActiveProcessLimit; public UIntPtr Affinity; public uint PriorityClass,SchedulingClass;
    }
    [StructLayout(LayoutKind.Sequential)] struct IoCounters { public ulong ReadOps,WriteOps,OtherOps,ReadBytes,WriteBytes,OtherBytes; }
    [StructLayout(LayoutKind.Sequential)] struct ExtendedLimit {
        public BasicLimit Basic; public IoCounters Io; public UIntPtr ProcessMemory,JobMemory,PeakProcessMemory,PeakJobMemory;
    }
    [StructLayout(LayoutKind.Sequential)] struct Accounting {
        public long UserTime,KernelTime,PeriodUserTime,PeriodKernelTime;
        public uint Faults,TotalProcesses,ActiveProcesses,TerminatedProcesses;
    }
    [DllImport("kernel32.dll", SetLastError=true, CharSet=CharSet.Unicode)] static extern IntPtr CreateJobObjectW(IntPtr attributes, string name);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool SetInformationJobObject(IntPtr job, int kind, ref ExtendedLimit limits, uint length);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool QueryInformationJobObject(IntPtr job, int kind, out Accounting info, uint length, IntPtr returned);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool TerminateJobObject(IntPtr job, uint code);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool TerminateProcess(IntPtr process, uint code);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool CreatePipe(out IntPtr read, out IntPtr write, ref SecurityAttributes attributes, uint size);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool SetHandleInformation(IntPtr handle, uint mask, uint flags);
    [DllImport("kernel32.dll", SetLastError=true, CharSet=CharSet.Unicode)] static extern IntPtr CreateFileW(string path, uint access, uint sharing, ref SecurityAttributes attributes, uint disposition, uint flags, IntPtr template);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool InitializeProcThreadAttributeList(IntPtr list, int count, uint flags, ref IntPtr size);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool UpdateProcThreadAttribute(IntPtr list, uint flags, IntPtr attribute, IntPtr value, IntPtr size, IntPtr previous, IntPtr returned);
    [DllImport("kernel32.dll")] static extern void DeleteProcThreadAttributeList(IntPtr list);
    [DllImport("kernel32.dll", SetLastError=true, CharSet=CharSet.Unicode)] static extern bool CreateProcessW(string app, StringBuilder args, IntPtr processAttributes, IntPtr threadAttributes, bool inherit, uint flags, IntPtr environment, string directory, ref StartupInfoEx startup, out ProcessInfo process);
    [DllImport("kernel32.dll", SetLastError=true)] static extern uint ResumeThread(IntPtr thread);
    [DllImport("kernel32.dll", SetLastError=true)] static extern uint WaitForSingleObject(IntPtr handle, uint timeout);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool GetExitCodeProcess(IntPtr process, out uint code);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool CloseHandle(IntPtr handle);
    static void Check(bool valid) { if (!valid) throw new Win32Exception(Marshal.GetLastWin32Error()); }
    static void Close(ref IntPtr handle) { if (handle != IntPtr.Zero && handle != new IntPtr(-1)) CloseHandle(handle); handle = IntPtr.Zero; }
    sealed class Capture {
        public int Overflow; public string Text;
        public void Read(IntPtr handle) {
            using (var safe = new SafeFileHandle(handle, false))
            using (var input = new FileStream(safe, FileAccess.Read))
            using (var output = new MemoryStream()) {
                var buffer = new byte[1024]; int read;
                while ((read = input.Read(buffer, 0, buffer.Length)) != 0) {
                    int retained = (int)Math.Min(read, Math.Max(0, 4096 - output.Length));
                    if (retained < read) Interlocked.Exchange(ref Overflow, 1);
                    output.Write(buffer, 0, retained);
                }
                Text = new UTF8Encoding(false, true).GetString(output.ToArray());
            }
        }
    }
    static IntPtr EnvironmentBlock(string storage) {
        var values = new SortedDictionary<string,string>(StringComparer.OrdinalIgnoreCase);
        foreach (DictionaryEntry row in Environment.GetEnvironmentVariables()) values[(string)row.Key] = (string)row.Value;
        foreach (string name in new [] { "AEROTUI_HOME", "XDG_CONFIG_HOME", "XDG_CACHE_HOME", "XDG_STATE_HOME", "XDG_DATA_HOME", "TMPDIR", "TEMP", "TMP" }) values[name] = storage;
        var result = new StringBuilder(); foreach (var row in values) result.Append(row.Key).Append('=').Append(row.Value).Append('\0'); result.Append('\0');
        return Marshal.StringToHGlobalUni(result.ToString());
    }
    static void Settle(IntPtr job) {
        Check(TerminateJobObject(job, 125)); var timer = Stopwatch.StartNew();
        do {
            Accounting accounting; Check(QueryInformationJobObject(job, 1, out accounting, (uint)Marshal.SizeOf(typeof(Accounting)), IntPtr.Zero));
            if (accounting.ActiveProcesses == 0) return; Thread.Sleep(20);
        } while (timer.ElapsedMilliseconds < 3000);
        throw new IOException("Installer-owned native process job did not settle");
    }
    public static void Verify(string executable, string version, string storage) {
        if (Environment.OSVersion.Platform != PlatformID.Win32NT) throw new PlatformNotSupportedException("Native Windows probe requires Windows");
        Artifacts.CheckVersion(version);
        if (!Path.IsPathRooted(executable) || executable.IndexOf('"') >= 0) throw new ArgumentException("Expected an absolute executable path");
        IntPtr job = IntPtr.Zero, outputRead = IntPtr.Zero, outputWrite = IntPtr.Zero, errorRead = IntPtr.Zero, errorWrite = IntPtr.Zero, input = IntPtr.Zero;
        IntPtr attributes = IntPtr.Zero, handles = IntPtr.Zero, environment = IntPtr.Zero;
        bool initialized = false, assigned = false, settled = false; var process = new ProcessInfo(); Task stdoutTask = null, stderrTask = null;
        var stdout = new Capture(); var stderr = new Capture();
        try {
            job = CreateJobObjectW(IntPtr.Zero, null); Check(job != IntPtr.Zero);
            var limits = new ExtendedLimit(); limits.Basic.Flags = 0x2000;
            Check(SetInformationJobObject(job, 9, ref limits, (uint)Marshal.SizeOf(typeof(ExtendedLimit))));
            var security = new SecurityAttributes { Length = Marshal.SizeOf(typeof(SecurityAttributes)), Inherit = 1 };
            Check(CreatePipe(out outputRead, out outputWrite, ref security, 0)); Check(SetHandleInformation(outputRead, 1, 0));
            Check(CreatePipe(out errorRead, out errorWrite, ref security, 0)); Check(SetHandleInformation(errorRead, 1, 0));
            input = CreateFileW("NUL", 0x80000000, 3, ref security, 3, 0, IntPtr.Zero); Check(input != new IntPtr(-1));
            IntPtr size = IntPtr.Zero; InitializeProcThreadAttributeList(IntPtr.Zero, 1, 0, ref size);
            attributes = Marshal.AllocHGlobal(size); Check(InitializeProcThreadAttributeList(attributes, 1, 0, ref size)); initialized = true;
            handles = Marshal.AllocHGlobal(IntPtr.Size * 3);
            Marshal.WriteIntPtr(handles, 0, input); Marshal.WriteIntPtr(handles, IntPtr.Size, outputWrite); Marshal.WriteIntPtr(handles, IntPtr.Size * 2, errorWrite);
            Check(UpdateProcThreadAttribute(attributes, 0, new IntPtr(0x20002), handles, new IntPtr(IntPtr.Size * 3), IntPtr.Zero, IntPtr.Zero));
            var startup = new StartupInfoEx(); startup.Startup.Size = Marshal.SizeOf(typeof(StartupInfoEx)); startup.Startup.Flags = 0x100;
            startup.Startup.Input = input; startup.Startup.Output = outputWrite; startup.Startup.Error = errorWrite; startup.Attributes = attributes;
            environment = EnvironmentBlock(storage);
            Check(CreateProcessW(executable, new StringBuilder("\"" + executable + "\" --version"), IntPtr.Zero, IntPtr.Zero, true,
                0x08080404, environment, storage, ref startup, out process));
            Check(AssignProcessToJobObject(job, process.Process)); assigned = true;
            Close(ref outputWrite); Close(ref errorWrite); Close(ref input);
            stdoutTask = Task.Factory.StartNew(delegate { stdout.Read(outputRead); });
            stderrTask = Task.Factory.StartNew(delegate { stderr.Read(errorRead); });
            Check(ResumeThread(process.Thread) != UInt32.MaxValue); var timer = Stopwatch.StartNew();
            uint wait;
            while ((wait = WaitForSingleObject(process.Process, 50)) == 258) {
                if (timer.ElapsedMilliseconds >= 15000 || stdout.Overflow != 0 || stderr.Overflow != 0 || stdoutTask.IsFaulted || stderrTask.IsFaulted)
                    throw new IOException("Native version probe exceeded its time or output limit");
            }
            Check(wait == 0); uint exit; Check(GetExitCodeProcess(process.Process, out exit));
            Settle(job); settled = true;
            if (!Task.WaitAll(new [] { stdoutTask, stderrTask }, 3000)) throw new IOException("Native output readers did not settle");
            if (exit != 0 || stdout.Overflow != 0 || stderr.Overflow != 0 ||
                (stdout.Text != "AeroTUI v" + version + "\n" && stdout.Text != "AeroTUI v" + version + "\r\n"))
                throw new IOException("Native executable version verification failed");
        } finally {
            try {
                if (process.Process != IntPtr.Zero && !assigned) { Check(TerminateProcess(process.Process, 125)); Check(WaitForSingleObject(process.Process, 3000) == 0); }
                if (assigned && !settled) Settle(job);
            } finally {
                Close(ref job); Close(ref process.Thread); Close(ref process.Process); Close(ref outputWrite); Close(ref errorWrite); Close(ref input);
                // Closing the job kills descendants even if an exceptional cleanup path fails.
                if (stdoutTask != null && stderrTask != null) {
                    try { Task.WaitAll(new [] { stdoutTask, stderrTask }, 3000); } catch (AggregateException) { }
                }
                Close(ref outputRead); Close(ref errorRead);
                if (initialized) DeleteProcThreadAttributeList(attributes);
                if (attributes != IntPtr.Zero) Marshal.FreeHGlobal(attributes);
                if (handles != IntPtr.Zero) Marshal.FreeHGlobal(handles);
                if (environment != IntPtr.Zero) Marshal.FreeHGlobal(environment);
            }
        }
    }
}
}
namespace AeroTuiInstaller_a4218e508d24ccb5 {
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
public static class PrivateDirectory {
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool IsWow64Process2(IntPtr process, out ushort processMachine, out ushort nativeMachine);
    public static bool IsNativeX64() {
        ushort processMachine, nativeMachine;
        if (!IsWow64Process2(new IntPtr(-1), out processMachine, out nativeMachine)) throw new Win32Exception(Marshal.GetLastWin32Error());
        return nativeMachine == 0x8664 && IntPtr.Size == 8;
    }
    [StructLayout(LayoutKind.Sequential)] struct Attributes { public int Size; public IntPtr Descriptor; public int Inherit; }
    [DllImport("advapi32.dll", CharSet=CharSet.Unicode, SetLastError=true)] static extern bool ConvertStringSecurityDescriptorToSecurityDescriptorW(string sddl, uint revision, out IntPtr descriptor, IntPtr size);
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)] static extern bool CreateDirectoryW(string path, ref Attributes attributes);
    [DllImport("kernel32.dll")] static extern IntPtr LocalFree(IntPtr handle);
    public static void Create(string path, string userSid) {
        if (!System.Text.RegularExpressions.Regex.IsMatch(userSid, "\\AS-1-[0-9-]+\\z")) throw new ArgumentException("Invalid user SID");
        IntPtr descriptor;
        if (!ConvertStringSecurityDescriptorToSecurityDescriptorW("D:P(A;OICI;FA;;;" + userSid + ")(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)", 1, out descriptor, IntPtr.Zero)) throw new Win32Exception(Marshal.GetLastWin32Error());
        try {
            var attributes = new Attributes { Size = Marshal.SizeOf(typeof(Attributes)), Descriptor = descriptor };
            if (!CreateDirectoryW(path, ref attributes)) throw new Win32Exception(Marshal.GetLastWin32Error());
        } finally { LocalFree(descriptor); }
    }
}
}
namespace AeroTuiInstaller_a4218e508d24ccb5 {
using System;
using System.Diagnostics;
using System.IO;
using System.Net.Http;
using System.Threading;
using System.Threading.Tasks;

public static class Transport {
    static T Await<T>(Task<T> task, Stopwatch clock) {
        int remaining = (int)Math.Max(1, 300000 - clock.ElapsedMilliseconds);
        if (clock.ElapsedMilliseconds >= 300000 || !task.Wait(remaining)) throw new IOException("Release download exceeded its time limit");
        return task.GetAwaiter().GetResult();
    }
    public static void CheckUrl(string value) {
        Uri uri;
        if (!Uri.TryCreate(value, UriKind.Absolute, out uri) || uri.Scheme != "https" || uri.Port != 443 || uri.UserInfo != "" || uri.Fragment != "" ||
            (uri.Host != "github.com" && uri.Host != "release-assets.githubusercontent.com" && uri.Host != "objects.githubusercontent.com"))
            throw new InvalidDataException("Download redirect is outside the HTTPS GitHub release hosts");
    }
    public static void Download(string url, string destination, long maximum) {
        if (maximum < 1 || maximum > Artifacts.MaxArchive) throw new ArgumentOutOfRangeException("maximum");
        var clock = Stopwatch.StartNew();
        using (var cancellation = new CancellationTokenSource(TimeSpan.FromSeconds(300)))
        using (var handler = new HttpClientHandler { AllowAutoRedirect = false, UseCookies = false, SslProtocols = System.Security.Authentication.SslProtocols.Tls12 })
        using (var client = new HttpClient(handler)) {
            client.Timeout = TimeSpan.FromSeconds(300); client.DefaultRequestHeaders.UserAgent.ParseAdd("AeroTUI-Installer/1");
            for (int redirects = 0; redirects <= 5; redirects++) {
                CheckUrl(url);
                using (var request = new HttpRequestMessage(HttpMethod.Get, url))
                using (var response = Await(client.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, cancellation.Token), clock)) {
                    int status = (int)response.StatusCode;
                    if (status >= 300 && status <= 399) {
                        if (redirects == 5 || response.Headers.Location == null) throw new IOException("Release download exceeded redirect limit");
                        url = new Uri(new Uri(url), response.Headers.Location).AbsoluteUri; continue;
                    }
                    if (status != 200) throw new IOException("Release download returned HTTP " + status);
                    if (response.Content.Headers.ContentLength.HasValue && response.Content.Headers.ContentLength.Value > maximum) throw new IOException("Release download exceeds its size limit");
                    using (var source = Await(response.Content.ReadAsStreamAsync(), clock))
                    using (var output = new FileStream(destination, FileMode.CreateNew, FileAccess.Write, FileShare.None)) {
                        byte[] buffer = new byte[65536]; long length = 0;
                        while (true) {
                            int read = Await(source.ReadAsync(buffer, 0, buffer.Length, cancellation.Token), clock);
                            if (read == 0) break; length += read;
                            if (length > maximum) throw new IOException("Release download exceeds its size limit");
                            output.Write(buffer, 0, read);
                        }
                        if (length == 0) throw new IOException("Empty release download"); output.Flush(true);
                    }
                    return;
                }
            }
        }
        throw new IOException("Release download failed");
    }
}
}
'@
if (-not ('AeroTuiInstaller_a4218e508d24ccb5.Artifacts' -as [type])) {
    if ($PSVersionTable.PSEdition -eq 'Desktop') {
        Add-Type -TypeDefinition $helperSource -ReferencedAssemblies 'System.dll','System.Core.dll','System.Net.Http.dll','System.IO.Compression.dll'
    } else {
        Add-Type -TypeDefinition $helperSource
    }
}
if (-not $VerifyOnly) {
    try { $nativeX64 = [AeroTuiInstaller_a4218e508d24ccb5.PrivateDirectory]::IsNativeX64() }
    catch { throw 'This installer requires Windows 10 version 1709 or newer, with native architecture detection available.' }
    if (-not $nativeX64) { throw 'Native Windows x64 is required; ARM64 and emulated targets need separate qualification.' }
}

function Assert-RegularFile([string]$LiteralPath, [long]$Maximum) {
    $item = Get-Item -LiteralPath $LiteralPath -Force -ErrorAction Stop
    if ($item -isnot [IO.FileInfo] -or $item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0 -or $item.Length -gt $Maximum) {
        throw "Expected a bounded regular file without a link: $LiteralPath"
    }
    $parent = $item.Directory
    while ($null -ne $parent) {
        if (($parent.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) { throw "Linked input directory is refused: $($parent.FullName)" }
        $parent = $parent.Parent
    }
    return $item.FullName
}
function Read-SelectedArtifact([string]$LiteralPath, [string]$Requested, [bool]$Remote) {
    $path = Assert-RegularFile $LiteralPath 1048576
    return [AeroTuiInstaller_a4218e508d24ccb5.Artifacts]::ReadManifest([AeroTuiInstaller_a4218e508d24ccb5.FileOperations]::ReadBounded($path, 1048576), $Requested, $Remote)
}
if ($VerifyOnly) {
    $selected = Read-SelectedArtifact $Manifest $Version $false
    $archivePath = Assert-RegularFile $Archive ([AeroTuiInstaller_a4218e508d24ccb5.Artifacts]::MaxArchive)
    [AeroTuiInstaller_a4218e508d24ccb5.Artifacts]::VerifyArchive($archivePath, $selected, $null)
    [pscustomobject]@{ verified = $true; nativeExecution = $false; target = 'bun-windows-x64'; version = $selected.Version;
        executableSha256 = $selected.ExecutableSha256; archiveSha256 = $selected.ArchiveSha256 } | ConvertTo-Json -Compress
    return
}

$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
try {
    $script:userSid = $identity.User.Value
    $script:trustedSids = @($script:userSid, 'S-1-5-18', 'S-1-5-32-544')
    $script:ownerSid = if ($null -ne $identity.Owner -and $script:trustedSids -contains $identity.Owner.Value) { $identity.Owner.Value } else { $script:userSid }
    $script:allowedOwners = @($script:userSid, $script:ownerSid)
} finally { $identity.Dispose() }
function Assert-DirectoryAcl([string]$LiteralPath, [bool]$Private) {
    $acl = Get-Acl -LiteralPath $LiteralPath
    if ($Private -and $script:allowedOwners -notcontains $acl.GetOwner([Security.Principal.SecurityIdentifier]).Value) { throw "Directory must belong to this user: $LiteralPath" }
    $dangerous = [Security.AccessControl.FileSystemRights]::DeleteSubdirectoriesAndFiles -bor [Security.AccessControl.FileSystemRights]::ChangePermissions -bor [Security.AccessControl.FileSystemRights]::TakeOwnership
    if ($Private) {
        $dangerous = $dangerous -bor [Security.AccessControl.FileSystemRights]::WriteData -bor [Security.AccessControl.FileSystemRights]::AppendData -bor [Security.AccessControl.FileSystemRights]::WriteAttributes -bor [Security.AccessControl.FileSystemRights]::WriteExtendedAttributes -bor [Security.AccessControl.FileSystemRights]::Delete
    }
    foreach ($rule in $acl.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier])) {
        if (($rule.PropagationFlags -band [Security.AccessControl.PropagationFlags]::InheritOnly) -ne 0) { continue }
        if ($rule.AccessControlType -eq [Security.AccessControl.AccessControlType]::Allow -and $script:trustedSids -notcontains $rule.IdentityReference.Value -and ($rule.FileSystemRights -band $dangerous) -ne 0) {
            throw "Another user/group can change the installation directory: $LiteralPath"
        }
    }
}
function Assert-DestinationPath([string]$LiteralPath) {
    $current = [IO.DirectoryInfo]::new($LiteralPath)
    while ($null -ne $current) {
        if (Test-Path -LiteralPath $current.FullName) {
            $item = Get-Item -LiteralPath $current.FullName -Force
            if (($item -isnot [IO.DirectoryInfo]) -or (-not $item.PSIsContainer) -or (($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0)) { throw "Linked or non-directory destination is refused: $($current.FullName)" }
            Assert-DirectoryAcl $current.FullName $false
        }
        $current = $current.Parent
    }
}
function New-PrivateDirectory([string]$LiteralPath) {
    Assert-DestinationPath $LiteralPath
    if (-not (Test-Path -LiteralPath $LiteralPath)) {
        $parent = [IO.Path]::GetDirectoryName($LiteralPath)
        if (-not (Test-Path -LiteralPath $parent)) { New-PrivateDirectory $parent }
        [AeroTuiInstaller_a4218e508d24ccb5.PrivateDirectory]::Create($LiteralPath, $script:userSid)
    }
    Assert-DirectoryAcl $LiteralPath $true
}
function Assert-ManagedFile([string]$LiteralPath, [long]$Maximum) {
    $resolved = Assert-RegularFile $LiteralPath $Maximum
    Assert-DirectoryAcl ([IO.Path]::GetDirectoryName($resolved)) $true
    $acl = Get-Acl -LiteralPath $resolved
    if ($script:allowedOwners -notcontains $acl.GetOwner([Security.Principal.SecurityIdentifier]).Value) { throw "Managed file must belong to this user: $resolved" }
    $dangerous = [Security.AccessControl.FileSystemRights]::Write -bor [Security.AccessControl.FileSystemRights]::Delete -bor [Security.AccessControl.FileSystemRights]::ChangePermissions -bor [Security.AccessControl.FileSystemRights]::TakeOwnership
    foreach ($rule in $acl.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier])) {
        if ($rule.AccessControlType -eq [Security.AccessControl.AccessControlType]::Allow -and $script:trustedSids -notcontains $rule.IdentityReference.Value -and ($rule.FileSystemRights -band $dangerous) -ne 0) { throw "Another user/group can change a managed file: $resolved" }
    }
}
function Assert-PrivateTree([string]$LiteralPath) {
    if (-not (Test-Path -LiteralPath $LiteralPath)) { return }
    # Inspect before recursively removing; never traverse a junction/reparse point.
    $queue = [Collections.Generic.Queue[string]]::new(); $queue.Enqueue($LiteralPath)
    while ($queue.Count -gt 0) {
        $directory = $queue.Dequeue(); Assert-DestinationPath $directory; Assert-DirectoryAcl $directory $true
        foreach ($child in Get-ChildItem -LiteralPath $directory -Force) {
            if (($child.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) { throw "Linked managed entry was preserved: $($child.FullName)" }
            if ($child.PSIsContainer) { $queue.Enqueue($child.FullName) }
            else { Assert-ManagedFile $child.FullName ([AeroTuiInstaller_a4218e508d24ccb5.Artifacts]::MaxArchive) }
        }
    }
}
function Remove-PrivateTree([string]$LiteralPath) {
    if (-not (Test-Path -LiteralPath $LiteralPath)) { return }
    Assert-PrivateTree $LiteralPath
    Remove-Item -LiteralPath $LiteralPath -Recurse -Force
}

if (-not $Prefix) { $Prefix = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'Programs\AeroTUI' }
$Prefix = $Prefix.Replace('/', '\').TrimEnd('\')
if ($Prefix -cnotmatch '\A[A-Za-z]:\\[^\x00-\x1f"<>|?*:]+\z' -or $Prefix.Length -gt 140) { throw 'Prefix must be a local absolute Windows drive path of at most 140 characters, without device, UNC or stream syntax.' }
foreach ($part in $Prefix.Substring(3).Split('\')) {
    if (-not $part -or $part -match '[. ]$' -or $part -in @('.', '..') -or $part -match '\A(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)') { throw 'Prefix contains a reserved or ambiguous Windows path component.' }
}
if ([IO.Path]::GetFullPath($Prefix) -cne $Prefix) { throw 'Prefix must be a canonical absolute path.' }
$drive = [IO.DriveInfo]::new([IO.Path]::GetPathRoot($Prefix))
if ($drive.DriveType -ne [IO.DriveType]::Fixed -or $drive.DriveFormat -ne 'NTFS') { throw 'Use a local NTFS drive for atomic installation and rollback.' }
Assert-DestinationPath $Prefix
$bin = Join-Path $Prefix 'bin'; $runtime = Join-Path $Prefix 'runtime'; $entry = Join-Path $bin 'aerotui.exe'
$marker = Join-Path $runtime 'managed-layout.txt'; $previous = Join-Path $runtime 'previous.exe'; $releases = Join-Path $runtime 'releases'
$operation = if ($Rollback) { 'rollback' } elseif ($Uninstall) { 'uninstall' } else { 'install' }
Write-Host "AeroTUI: $operation (Windows x64)"
Write-Host "Destination: $entry"
Write-Host 'Privileges: current user; no administrator elevation'
if ($Version) { Write-Host "Version: $Version" }
Write-Host 'Student data and optional solvers are preserved. Shell profiles and PATH are unchanged.'
if ($Plan) { return }
if (-not $Yes) { if ((Read-Host 'Continue? [y/N]') -notin @('y', 'Y')) { return } }

if (Test-Path -LiteralPath $runtime) {
    Assert-DirectoryAcl $runtime $true
    Assert-ManagedFile $marker 128
    if ([IO.File]::ReadAllText($marker) -cne "AeroTUI Windows installer layout 1`n") { throw 'Unrecognized installation directory was preserved.' }
} elseif ((Test-Path -LiteralPath $entry) -or $Rollback -or $Uninstall) {
    throw 'No recognized managed installation exists; existing files were preserved.'
}
New-PrivateDirectory $Prefix; New-PrivateDirectory $bin; New-PrivateDirectory $runtime
$lockPath = Join-Path $runtime '.lock'; $lock = $null; $stage = $null; $removeRuntime = $false
try {
    try { $lock = [IO.FileStream]::new($lockPath, [IO.FileMode]::CreateNew, [IO.FileAccess]::ReadWrite, [IO.FileShare]::None) }
    catch { throw "Another installer owns $lockPath. After a power loss, confirm no installer is active before removing only this lock." }
    if (-not (Test-Path -LiteralPath $marker)) { [IO.File]::WriteAllText($marker, "AeroTUI Windows installer layout 1`n", [Text.UTF8Encoding]::new($false)) }
    if (Test-Path -LiteralPath $entry) { Assert-ManagedFile $entry ([AeroTuiInstaller_a4218e508d24ccb5.Artifacts]::MaxExecutable) }
    if (Test-Path -LiteralPath $previous) { Assert-ManagedFile $previous ([AeroTuiInstaller_a4218e508d24ccb5.Artifacts]::MaxExecutable) }
    if ($Uninstall) {
        if (Test-Path -LiteralPath $entry) { [IO.File]::Delete($entry) }
        $removeRuntime = $true
        Write-Host 'AeroTUI application removed. Student data, settings and optional tools are preserved.'
        return
    }
    New-PrivateDirectory $releases
    $stage = Join-Path $runtime ('.stage-' + [Guid]::NewGuid().ToString('N')); New-PrivateDirectory $stage
    $storage = Join-Path $stage 'probe-data'; New-PrivateDirectory $storage
    $candidate = Join-Path $stage 'aerotui.exe'
    function Read-CachedIdentity([string]$Binary) {
        Assert-ManagedFile $Binary ([AeroTuiInstaller_a4218e508d24ccb5.Artifacts]::MaxExecutable)
        $hash = [AeroTuiInstaller_a4218e508d24ccb5.Artifacts]::HashFile($Binary)
        $recordPath = Join-Path (Join-Path $releases $hash) 'identity.txt'
        Assert-ManagedFile $recordPath 128
        $recordVersion = [IO.File]::ReadAllText($recordPath).TrimEnd("`n")
        [void][AeroTuiInstaller_a4218e508d24ccb5.Artifacts]::CheckVersion($recordVersion)
        $metadata = Join-Path (Join-Path $releases $hash) 'manifest.json'
        Assert-ManagedFile $metadata 1048576
        $identity = Read-SelectedArtifact $metadata $recordVersion $false
        if ($identity.ExecutableSha256 -cne $hash -or (Get-Item -LiteralPath $Binary).Length -ne $identity.ExecutableSize) { throw 'Retained executable identity mismatch; reinstall the reviewed archive.' }
        return $identity
    }
    $currentValid = $false
    if (Test-Path -LiteralPath $entry) {
        try { $currentIdentity = Read-CachedIdentity $entry; $currentValid = $true }
        catch { Write-Host 'The current executable needs repair; the retained rollback copy will be preserved.' }
    }
    if ($Rollback) {
        if (-not (Test-Path -LiteralPath $previous)) { throw 'No rollback copy is available; reinstall the intended reviewed archive.' }
        $selected = Read-CachedIdentity $previous
        [IO.File]::Copy($previous, $candidate, $false)
    } else {
        $stagedManifest = Join-Path $stage 'manifest.json'
        if ($Manifest) {
            $manifestPath = Assert-RegularFile $Manifest 1048576
            [AeroTuiInstaller_a4218e508d24ccb5.FileOperations]::CopyBounded($manifestPath, $stagedManifest, 1048576)
        } else {
            [AeroTuiInstaller_a4218e508d24ccb5.Transport]::Download([AeroTuiInstaller_a4218e508d24ccb5.Artifacts]::ReleaseUrl($Version, 'release-manifest.json'), $stagedManifest, 1048576)
        }
        $selected = Read-SelectedArtifact $stagedManifest $Version (-not [bool]$Manifest)
        $stagedArchive = Join-Path $stage 'archive.zip'
        if ($Archive) {
            $archivePath = Assert-RegularFile $Archive $selected.ArchiveSize
            [AeroTuiInstaller_a4218e508d24ccb5.FileOperations]::CopyBounded($archivePath, $stagedArchive, $selected.ArchiveSize)
        } else {
            [AeroTuiInstaller_a4218e508d24ccb5.Transport]::Download($selected.ArchiveUrl, $stagedArchive, $selected.ArchiveSize)
        }
        [AeroTuiInstaller_a4218e508d24ccb5.Artifacts]::VerifyArchive($stagedArchive, $selected, $candidate)
    }
    [AeroTuiInstaller_a4218e508d24ccb5.NativeProbe]::Verify($candidate, $selected.Version, $storage)
    if ([AeroTuiInstaller_a4218e508d24ccb5.Artifacts]::HashFile($candidate) -cne $selected.ExecutableSha256) { throw 'Candidate changed during native verification.' }
    if (-not $Rollback) {
        $releaseDirectory = Join-Path $releases $selected.ExecutableSha256
        $cacheValid = $false
        if (Test-Path -LiteralPath $releaseDirectory) {
            Assert-PrivateTree $releaseDirectory
            try {
                $cached = Read-CachedIdentity (Join-Path $releaseDirectory 'aerotui.exe')
                $cacheValid = $cached.Version -ceq $selected.Version
            } catch { Write-Host 'Repairing the retained release from the verified archive.' }
        }
        if (-not $cacheValid) {
            $newRelease = Join-Path $stage 'release'; New-PrivateDirectory $newRelease
            [IO.File]::Copy($candidate, (Join-Path $newRelease 'aerotui.exe'), $false)
            [IO.File]::Copy($stagedManifest, (Join-Path $newRelease 'manifest.json'), $false)
            [IO.File]::WriteAllText((Join-Path $newRelease 'identity.txt'), $selected.Version + "`n", [Text.UTF8Encoding]::new($false))
            $retired = Join-Path $stage 'retired-release'
            if (Test-Path -LiteralPath $releaseDirectory) { [IO.Directory]::Move($releaseDirectory, $retired) }
            try { [IO.Directory]::Move($newRelease, $releaseDirectory) }
            catch {
                if ((Test-Path -LiteralPath $retired) -and -not (Test-Path -LiteralPath $releaseDirectory)) { [IO.Directory]::Move($retired, $releaseDirectory) }
                throw
            }
        }
    }
    if ($currentValid -and $currentIdentity.ExecutableSha256 -ceq $selected.ExecutableSha256) {
        Write-Host "AeroTUI $($selected.Version) is already installed and verified."
    } elseif (Test-Path -LiteralPath $entry) {
        # ReplaceFile preserves the former executable as part of replacement.
        # A corrupted current executable must not overwrite a known rollback copy.
        try { [AeroTuiInstaller_a4218e508d24ccb5.FileOperations]::Replace($candidate, $entry, $previous, $currentValid) }
        catch { throw "Could not activate AeroTUI. Close the running app and retry. Retained releases remain in $releases. $($_.Exception.Message)" }
    } else {
        [IO.File]::Move($candidate, $entry)
    }
    Write-Host "Installed AeroTUI $($selected.Version). Start it from PowerShell with:"
    Write-Host ("& '" + $entry.Replace("'", "''") + "'")
    Write-Host 'Open Setup inside AeroTUI when you need optional solvers.'
} finally {
    try { if ($stage) { Remove-PrivateTree $stage } }
    finally {
        if ($null -ne $lock) { $lock.Dispose(); [IO.File]::Delete($lockPath) }
    }
    if ($removeRuntime) {
        Remove-PrivateTree $runtime
        if ((Get-ChildItem -LiteralPath $bin -Force | Measure-Object).Count -eq 0) { [IO.Directory]::Delete($bin) }
        if ((Get-ChildItem -LiteralPath $Prefix -Force | Measure-Object).Count -eq 0) { [IO.Directory]::Delete($Prefix) }
    }
}
