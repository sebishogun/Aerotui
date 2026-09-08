namespace AeroTuiInstaller {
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
