// RFC 1951 boundary validation, independent of DeflateStream read-ahead.
namespace AeroTuiInstaller {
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
