import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const BUILDER_VERSION = '2.5.5-client-exe-v2';

interface CachedExe {
  key: string;
  buffer: Buffer;
}

let cachedExe: CachedExe | null = null;

function toBase64Utf8(text: string): string {
  return Buffer.from(text, 'utf8').toString('base64');
}

// Opaque runtime file probe so Next.js standalone tracer (@vercel/nft) never tries to glob C:\Windows during build.
function runtimeFileExists(filePath: string): boolean {
  try {
    const stat = Reflect.apply(fs.statSync, fs, [filePath]) as fs.Stats;
    return stat.isFile();
  } catch {
    return false;
  }
}

export function findWindowsCscCompiler(): string | null {
  if (process.platform !== 'win32') return null;
  const env = process.env;
  const winDir = env['WINDIR'] || env['SystemRoot'];
  if (!winDir) return null;
  const subPaths = [
    ['Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'],
    ['Microsoft.NET', 'Framework', 'v4.0.30319', 'csc.exe'],
  ];
  for (const parts of subPaths) {
    const candidate = [winDir, ...parts].join(path.sep);
    if (runtimeFileExists(candidate)) return candidate;
  }
  return null;
}

export function resolveOfficialFaviconPath(): string | null {
  const cwd = process.cwd();
  const candidates = [
    [cwd, 'public', 'favicon.ico'].join(path.sep),
    [cwd, 'apps', 'web', 'public', 'favicon.ico'].join(path.sep),
    path.resolve(cwd, '..', 'desktop', 'assets', 'app.ico'),
    [cwd, 'apps', 'desktop', 'assets', 'app.ico'].join(path.sep),
  ];
  for (const candidate of candidates) {
    if (runtimeFileExists(candidate)) return candidate;
  }
  return null;
}

/**
 * Generates pure-ASCII C# source (UTF-8 Arabic strings encoded as Base64) for the dual-mode
 * native Windows client installer + launcher (Install_Labryo_LIMS.exe / LabryoLIMS.exe).
 *
 * - Embeds Labryo's official favicon.ico as its own Win32 EXE icon via /win32icon.
 * - Installer mode (launched outside %LOCALAPPDATA%\LabryoClient\LabryoLIMS.exe):
 *   installs itself cleanly, saves server URLs & favicon.ico, creates Desktop + Start Menu
 *   shortcuts pointing to LabryoLIMS.exe (NOT msedge.exe) with all 4 AppUserModel properties,
 *   launches Labryo LIMS immediately, and shows a clear Arabic confirmation.
 * - Launcher mode (every daily click from Desktop, Start Menu, or pinned Taskbar):
 *   restores an existing Labryo window or launches Edge/Chrome in standalone --app mode,
 *   then stamps PKEY_AppUserModel_ID + RelaunchCommand + RelaunchDisplayNameResource +
 *   RelaunchIconResource on the live app window so pinning to the Taskbar ALWAYS keeps
 *   the official Labryo logo and NEVER turns into the Microsoft Edge icon.
 */
export function generateClientLauncherCSharpSource(primaryUrl: string, fallbackUrl: string): string {
  const primaryB64 = toBase64Utf8(primaryUrl);
  const fallbackB64 = toBase64Utf8(fallbackUrl);

  const installOkMsgB64 = toBase64Utf8(
    'تم تثبيت أيقونة برنامج Labryo LIMS على سطح المكتب وفي قائمة ابدأ بنجاح، وتم فتح النظام الآن.\n\n' +
      'لتثبيت البرنامج على شريط المهام (أسفل الشاشة):\n' +
      'انقر بزر الفأرة الأيمن على أيقونة Labryo LIMS على سطح المكتب (أو في شريط المهام) واختر «تثبيت على شريط المهام» (Pin to taskbar) — سيبقى بشعار Labryo الرسمي دائماً.\n\n' +
      'ملاحظة: إذا كانت هناك أيقونة قديمة مثبتة مسبقاً بشعار متصفح Edge فقم بإلغاء تثبيتها أولاً.'
  );
  const installOfflineMsgB64 = toBase64Utf8(
    'تم تثبيت أيقونة برنامج Labryo LIMS على سطح المكتب وفي قائمة ابدأ بنجاح.\n\n' +
      'ملاحظة: لم يتمكن هذا الجهاز من الوصول إلى الجهاز الرئيسي حالياً. تأكد من تشغيل البرنامج على الجهاز الرئيسي واتصال الجهازين بنفس شبكة الواي فاي/الراوتر، ثم افتح أيقونة Labryo LIMS من سطح المكتب.'
  );
  const noBrowserMsgB64 = toBase64Utf8(
    'تم إنشاء أيقونة Labryo LIMS على سطح المكتب، ولكن لم يتم العثور على متصفح Microsoft Edge أو Google Chrome، لذلك سيفتح النظام في المتصفح الافتراضي.'
  );
  const titleArB64 = toBase64Utf8('Labryo LIMS - نظام إدارة المختبرات');
  const descArB64 = toBase64Utf8('Labryo LIMS - نظام إدارة المختبرات الطبية');

  return `using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;

[assembly: AssemblyTitle("Labryo LIMS")]
[assembly: AssemblyDescription("Labryo LIMS - Lab Management System Client")]
[assembly: AssemblyCompany("Labryo Clinical LIMS")]
[assembly: AssemblyProduct("Labryo LIMS")]
[assembly: AssemblyVersion("2.5.4.0")]
[assembly: AssemblyFileVersion("2.5.4.0")]

namespace LabryoClientApp
{
    internal static class NativeShell
    {
        public const string AppUserModelId = "Labryo.LIMS.Client";
        public const string DisplayName = "Labryo LIMS";

        private static readonly Guid FormatIdAppUserModel = new Guid("9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3");
        private const uint PidRelaunchCommand = 2;
        private const uint PidRelaunchIcon = 3;
        private const uint PidRelaunchDisplayName = 4;
        private const uint PidAppUserModelId = 5;

        private const uint VT_LPWSTR = 31;
        private const uint GW_OWNER = 4;
        private const int SW_RESTORE = 9;
        private const int SHCNE_ASSOCCHANGED = 0x08000000;
        private const uint SHCNF_IDLIST = 0x0000;

        [StructLayout(LayoutKind.Sequential, Pack = 4)]
        public struct PROPERTYKEY
        {
            public Guid fmtid;
            public uint pid;
        }

        // Exact native PROPVARIANT size: 16 bytes on x86, 24 bytes on x64 (pwszVal always at offset 8).
        [StructLayout(LayoutKind.Sequential)]
        public struct PROPVARIANT
        {
            public ushort vt;
            public ushort wReserved1;
            public ushort wReserved2;
            public ushort wReserved3;
            public IntPtr ptr;
            public IntPtr pad;
        }

        [ComImport, Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        public interface IPropertyStore
        {
            [PreserveSig] int GetCount(out uint cProps);
            [PreserveSig] int GetAt(uint iProp, out PROPERTYKEY pkey);
            [PreserveSig] int GetValue(ref PROPERTYKEY key, out PROPVARIANT pv);
            [PreserveSig] int SetValue(ref PROPERTYKEY key, ref PROPVARIANT pv);
            [PreserveSig] int Commit();
        }

        [ComImport, Guid("0000010b-0000-0000-C000-000000000046"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        public interface IPersistFile
        {
            [PreserveSig] int GetClassID(out Guid pClassID);
            [PreserveSig] int IsDirty();
            [PreserveSig] int Load([MarshalAs(UnmanagedType.LPWStr)] string pszFileName, uint dwMode);
            [PreserveSig] int Save([MarshalAs(UnmanagedType.LPWStr)] string pszFileName, [MarshalAs(UnmanagedType.Bool)] bool fRemember);
            [PreserveSig] int SaveCompleted([MarshalAs(UnmanagedType.LPWStr)] string pszFileName);
            [PreserveSig] int GetCurFile([MarshalAs(UnmanagedType.LPWStr)] out string ppszFileName);
        }

        [ComImport, Guid("00021401-0000-0000-C000-000000000046")]
        private class CShellLink { }

        public delegate bool EnumWindowsProc(IntPtr hwnd, IntPtr lParam);

        [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
        public static extern int SetCurrentProcessExplicitAppUserModelID(string appId);

        [DllImport("shell32.dll")]
        private static extern int SHGetPropertyStoreForWindow(IntPtr hwnd, ref Guid riid, [MarshalAs(UnmanagedType.Interface)] out IPropertyStore propStore);

        [DllImport("shell32.dll")]
        public static extern void SHChangeNotify(int wEventId, uint uFlags, IntPtr dwItem1, IntPtr dwItem2);

        [DllImport("ole32.dll")]
        private static extern int PropVariantClear(ref PROPVARIANT pvar);

        [DllImport("user32.dll")]
        public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);

        [DllImport("user32.dll")]
        public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

        [DllImport("user32.dll")]
        public static extern bool IsWindow(IntPtr hWnd);

        [DllImport("user32.dll")]
        public static extern bool IsWindowVisible(IntPtr hWnd);

        [DllImport("user32.dll")]
        public static extern IntPtr GetWindow(IntPtr hWnd, uint uCmd);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        public static extern int GetClassNameW(IntPtr hWnd, StringBuilder lpClassName, int nMaxCount);

        [DllImport("user32.dll")]
        public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

        [DllImport("user32.dll")]
        public static extern bool SetForegroundWindow(IntPtr hWnd);

        private static PROPERTYKEY MakeKey(uint pid)
        {
            PROPERTYKEY k = new PROPERTYKEY();
            k.fmtid = FormatIdAppUserModel;
            k.pid = pid;
            return k;
        }

        private static bool SetPropString(IPropertyStore store, uint pid, string value)
        {
            if (string.IsNullOrEmpty(value)) return true;
            PROPERTYKEY key = MakeKey(pid);
            PROPVARIANT pv = new PROPVARIANT();
            pv.vt = (ushort)VT_LPWSTR;
            pv.ptr = Marshal.StringToCoTaskMemUni(value);
            try
            {
                return store.SetValue(ref key, ref pv) == 0;
            }
            finally
            {
                PropVariantClear(ref pv);
            }
        }

        public static string GetWindowAumid(IntPtr hwnd)
        {
            if (hwnd == IntPtr.Zero) return null;
            Guid iid = typeof(IPropertyStore).GUID;
            IPropertyStore store;
            if (SHGetPropertyStoreForWindow(hwnd, ref iid, out store) != 0 || store == null) return null;
            try
            {
                PROPERTYKEY key = MakeKey(PidAppUserModelId);
                PROPVARIANT pv;
                if (store.GetValue(ref key, out pv) != 0) return null;
                try
                {
                    return pv.vt == VT_LPWSTR && pv.ptr != IntPtr.Zero ? Marshal.PtrToStringUni(pv.ptr) : null;
                }
                finally
                {
                    PropVariantClear(ref pv);
                }
            }
            catch
            {
                return null;
            }
            finally
            {
                Marshal.ReleaseComObject(store);
            }
        }

        public static bool StampWindowProperties(IntPtr hwnd, string relaunchExe, string iconResource)
        {
            if (hwnd == IntPtr.Zero || !IsWindow(hwnd)) return false;
            Guid iid = typeof(IPropertyStore).GUID;
            IPropertyStore store;
            if (SHGetPropertyStoreForWindow(hwnd, ref iid, out store) != 0 || store == null) return false;
            try
            {
                bool ok = SetPropString(store, PidAppUserModelId, AppUserModelId);
                ok = SetPropString(store, PidRelaunchCommand, "\\"" + relaunchExe + "\\"") && ok;
                ok = SetPropString(store, PidRelaunchDisplayName, DisplayName) && ok;
                ok = SetPropString(store, PidRelaunchIcon, iconResource) && ok;
                return store.Commit() == 0 && ok;
            }
            catch
            {
                return false;
            }
            finally
            {
                Marshal.ReleaseComObject(store);
            }
        }

        public static bool CreateAndStampShortcut(string lnkPath, string targetExe, string workDir, string description, string iconResource)
        {
            try
            {
                Type shellType = Type.GetTypeFromProgID("WScript.Shell");
                if (shellType == null) return false;
                object shell = Activator.CreateInstance(shellType);
                try
                {
                    object sc = shellType.InvokeMember("CreateShortcut", BindingFlags.InvokeMethod, null, shell, new object[] { lnkPath });
                    try
                    {
                        Type scType = sc.GetType();
                        scType.InvokeMember("TargetPath", BindingFlags.SetProperty, null, sc, new object[] { targetExe });
                        scType.InvokeMember("WorkingDirectory", BindingFlags.SetProperty, null, sc, new object[] { workDir });
                        scType.InvokeMember("Description", BindingFlags.SetProperty, null, sc, new object[] { description });
                        scType.InvokeMember("IconLocation", BindingFlags.SetProperty, null, sc, new object[] { iconResource });
                        scType.InvokeMember("Save", BindingFlags.InvokeMethod, null, sc, null);
                    }
                    finally
                    {
                        Marshal.ReleaseComObject(sc);
                    }
                }
                finally
                {
                    Marshal.ReleaseComObject(shell);
                }

                // Stamp all 4 AppUserModel properties onto the .lnk so Desktop, Start Menu, and Taskbar pin all share the exact Labryo identity.
                object link = new CShellLink();
                try
                {
                    IPersistFile pf = (IPersistFile)link;
                    if (pf.Load(lnkPath, 2) != 0) return true;
                    IPropertyStore store = (IPropertyStore)link;
                    SetPropString(store, PidAppUserModelId, AppUserModelId);
                    SetPropString(store, PidRelaunchCommand, "\\"" + targetExe + "\\"");
                    SetPropString(store, PidRelaunchDisplayName, DisplayName);
                    SetPropString(store, PidRelaunchIcon, iconResource);
                    store.Commit();
                    pf.Save(lnkPath, true);
                }
                finally
                {
                    Marshal.ReleaseComObject(link);
                }
                return true;
            }
            catch
            {
                return false;
            }
        }

        public static List<IntPtr> ListTopLevelChromiumWindows(uint filterPid)
        {
            List<IntPtr> results = new List<IntPtr>();
            EnumWindows(delegate(IntPtr h, IntPtr l)
            {
                if (!IsWindowVisible(h)) return true;
                if (GetWindow(h, GW_OWNER) != IntPtr.Zero) return true;
                if (filterPid != 0)
                {
                    uint pid;
                    GetWindowThreadProcessId(h, out pid);
                    if (pid != filterPid) return true;
                }
                StringBuilder sb = new StringBuilder(64);
                if (GetClassNameW(h, sb, sb.Capacity) > 0 && sb.ToString() == "Chrome_WidgetWin_1")
                {
                    results.Add(h);
                }
                return true;
            }, IntPtr.Zero);
            return results;
        }

        public static IntPtr FindExistingLabryoWindow()
        {
            foreach (IntPtr h in ListTopLevelChromiumWindows(0))
            {
                string aumid = GetWindowAumid(h);
                if (string.Equals(aumid, AppUserModelId, StringComparison.OrdinalIgnoreCase))
                {
                    return h;
                }
            }
            return IntPtr.Zero;
        }

        public static void BringToFront(IntPtr hwnd)
        {
            if (hwnd == IntPtr.Zero || !IsWindow(hwnd)) return;
            ShowWindow(hwnd, SW_RESTORE);
            SetForegroundWindow(hwnd);
        }

        public static void NotifyIconRefresh()
        {
            try { SHChangeNotify(SHCNE_ASSOCCHANGED, SHCNF_IDLIST, IntPtr.Zero, IntPtr.Zero); } catch { }
        }
    }

    internal static class Program
    {
        private const string PrimaryUrlB64 = "${primaryB64}";
        private const string FallbackUrlB64 = "${fallbackB64}";
        private const string InstallOkMsgB64 = "${installOkMsgB64}";
        private const string InstallOfflineMsgB64 = "${installOfflineMsgB64}";
        private const string NoBrowserMsgB64 = "${noBrowserMsgB64}";
        private const string TitleArB64 = "${titleArB64}";
        private const string DescArB64 = "${descArB64}";

        private static string Dec(string b64)
        {
            return Encoding.UTF8.GetString(Convert.FromBase64String(b64));
        }

        private static void ShowRtlMessage(string text, MessageBoxIcon icon)
        {
            try
            {
                MessageBox.Show(
                    text,
                    Dec(TitleArB64),
                    MessageBoxButtons.OK,
                    icon,
                    MessageBoxDefaultButton.Button1,
                    MessageBoxOptions.RtlReading | MessageBoxOptions.RightAlign
                );
            }
            catch { }
        }

        private static bool IsServerReady(string baseUrl, int timeoutMs)
        {
            if (string.IsNullOrEmpty(baseUrl)) return false;
            try
            {
                HttpWebRequest req = (HttpWebRequest)WebRequest.Create(baseUrl.TrimEnd('/') + "/ready");
                req.Method = "GET";
                req.Timeout = timeoutMs;
                req.ReadWriteTimeout = timeoutMs;
                req.Proxy = null;
                using (HttpWebResponse resp = (HttpWebResponse)req.GetResponse())
                {
                    return (int)resp.StatusCode == 200;
                }
            }
            catch
            {
                return false;
            }
        }

        // Probes all candidate URLs in parallel on background threads with a hard total timeout so a slow
        // NetBIOS hostname lookup NEVER freezes startup for 10+ seconds when the fallback LAN IP is alive.
        private static string ResolveReachableUrl(List<string> candidates, int totalTimeoutMs, out bool reachable)
        {
            reachable = false;
            if (candidates == null || candidates.Count == 0) return "http://127.0.0.1:8080";

            int count = candidates.Count;
            bool[] ok = new bool[count];
            bool[] done = new bool[count];
            object gate = new object();

            for (int i = 0; i < count; i++)
            {
                int idx = i;
                string url = candidates[idx];
                Thread t = new Thread(delegate()
                {
                    bool res = IsServerReady(url, totalTimeoutMs);
                    lock (gate)
                    {
                        ok[idx] = res;
                        done[idx] = true;
                        Monitor.PulseAll(gate);
                    }
                });
                t.IsBackground = true;
                t.Start();
            }

            Stopwatch sw = Stopwatch.StartNew();
            long fallbackGraceUntil = -1;
            int firstFallbackHit = -1;

            lock (gate)
            {
                while (sw.ElapsedMilliseconds < totalTimeoutMs)
                {
                    if (ok[0])
                    {
                        reachable = true;
                        return candidates[0];
                    }
                    bool allDone = true;
                    for (int i = 0; i < count; i++)
                    {
                        if (!done[i]) allDone = false;
                        if (i > 0 && ok[i] && firstFallbackHit < 0)
                        {
                            firstFallbackHit = i;
                            fallbackGraceUntil = sw.ElapsedMilliseconds + 250;
                        }
                    }
                    if (firstFallbackHit >= 0 && (done[0] || sw.ElapsedMilliseconds >= fallbackGraceUntil))
                    {
                        reachable = true;
                        return candidates[firstFallbackHit];
                    }
                    if (allDone) break;
                    int waitMs = (int)Math.Max(20, Math.Min(100, totalTimeoutMs - sw.ElapsedMilliseconds));
                    Monitor.Wait(gate, waitMs);
                }

                for (int i = 0; i < count; i++)
                {
                    if (ok[i])
                    {
                        reachable = true;
                        return candidates[i];
                    }
                }
            }

            return candidates[0];
        }

        private static bool TryDownloadValidIcon(string baseUrl, string iconPath)
        {
            string tmp = iconPath + ".tmp";
            try
            {
                HttpWebRequest req = (HttpWebRequest)WebRequest.Create(baseUrl.TrimEnd('/') + "/favicon.ico");
                req.Timeout = 3500;
                req.ReadWriteTimeout = 3500;
                req.Proxy = null;
                using (HttpWebResponse resp = (HttpWebResponse)req.GetResponse())
                using (Stream st = resp.GetResponseStream())
                using (MemoryStream ms = new MemoryStream())
                {
                    if (st == null) return false;
                    byte[] buf = new byte[8192];
                    int read;
                    while ((read = st.Read(buf, 0, buf.Length)) > 0) ms.Write(buf, 0, read);
                    byte[] data = ms.ToArray();
                    if (data.Length > 6 && data[0] == 0 && data[1] == 0 && data[2] == 1 && data[3] == 0)
                    {
                        File.WriteAllBytes(tmp, data);
                        File.Copy(tmp, iconPath, true);
                        return true;
                    }
                }
            }
            catch { }
            finally
            {
                try { if (File.Exists(tmp)) File.Delete(tmp); } catch { }
            }
            return false;
        }

        private static string FindChromiumBrowser()
        {
            string[] roots = new string[]
            {
                Environment.GetEnvironmentVariable("ProgramFiles(x86)"),
                Environment.GetEnvironmentVariable("ProgramW6432"),
                Environment.GetEnvironmentVariable("ProgramFiles"),
                Environment.GetEnvironmentVariable("LOCALAPPDATA")
            };
            string[] rels = new string[]
            {
                @"Microsoft\Edge\Application\msedge.exe",
                @"Google\Chrome\Application\chrome.exe"
            };
            foreach (string rel in rels)
            {
                foreach (string root in roots)
                {
                    if (string.IsNullOrEmpty(root)) continue;
                    string full = Path.Combine(root, rel);
                    if (File.Exists(full)) return full;
                }
            }
            return null;
        }

        private static List<string> BuildCandidateUrls(string configPath)
        {
            List<string> urls = new List<string>();
            Action<string> addUnique = delegate(string u)
            {
                if (string.IsNullOrEmpty(u)) return;
                string cleaned = u.Trim().TrimStart('\\uFEFF').TrimEnd('/');
                if (!cleaned.StartsWith("http://", StringComparison.OrdinalIgnoreCase) &&
                    !cleaned.StartsWith("https://", StringComparison.OrdinalIgnoreCase)) return;
                foreach (string existing in urls)
                {
                    if (string.Equals(existing, cleaned, StringComparison.OrdinalIgnoreCase)) return;
                }
                urls.Add(cleaned);
            };
            try
            {
                if (File.Exists(configPath))
                {
                    foreach (string line in File.ReadAllLines(configPath, new UTF8Encoding(false))) addUnique(line);
                }
            }
            catch { }
            addUnique(Dec(PrimaryUrlB64));
            addUnique(Dec(FallbackUrlB64));
            return urls;
        }

        private static void SaveConfig(string configPath, string chosen, string primary, string fallback)
        {
            try
            {
                List<string> lines = new List<string>();
                Action<string> add = delegate(string u)
                {
                    if (string.IsNullOrEmpty(u)) return;
                    string c = u.Trim().TrimEnd('/');
                    foreach (string ex in lines) if (string.Equals(ex, c, StringComparison.OrdinalIgnoreCase)) return;
                    lines.Add(c);
                };
                add(chosen);
                add(primary);
                add(fallback);
                File.WriteAllLines(configPath, lines.ToArray(), new UTF8Encoding(false));
            }
            catch { }
        }

        private static void TryPinTaskbarOnLegacyWindows(string desktopDir, string lnkFileName)
        {
            // Windows 7/8 support shell taskbarpin verb; Windows 10/11 ignore it gracefully.
            if (Environment.OSVersion.Version.Major != 6) return;
            try
            {
                Type shellAppType = Type.GetTypeFromProgID("Shell.Application");
                if (shellAppType == null) return;
                object shellApp = Activator.CreateInstance(shellAppType);
                try
                {
                    object folder = shellAppType.InvokeMember("NameSpace", BindingFlags.InvokeMethod, null, shellApp, new object[] { desktopDir });
                    if (folder == null) return;
                    object item = folder.GetType().InvokeMember("ParseName", BindingFlags.InvokeMethod, null, folder, new object[] { lnkFileName });
                    if (item == null) return;
                    item.GetType().InvokeMember("InvokeVerb", BindingFlags.InvokeMethod, null, item, new object[] { "taskbarpin" });
                }
                finally
                {
                    Marshal.ReleaseComObject(shellApp);
                }
            }
            catch { }
        }

        private static string ResolveDir(string envKey, Environment.SpecialFolder fallbackFolder)
        {
            string envVal = Environment.GetEnvironmentVariable(envKey);
            if (!string.IsNullOrEmpty(envVal)) return envVal;
            return Environment.GetFolderPath(fallbackFolder);
        }

        private static void RunInstaller(string selfPath, string appDir, string installedExe, string iconPath, string profileDir, string configPath, bool silent, bool noLaunch)
        {
            Directory.CreateDirectory(appDir);
            Directory.CreateDirectory(profileDir);

            string primary = Dec(PrimaryUrlB64);
            string fallback = Dec(FallbackUrlB64);
            List<string> candidates = new List<string> { primary, fallback };
            bool serverOnline;
            string chosen = ResolveReachableUrl(candidates, 2200, out serverOnline);
            SaveConfig(configPath, chosen, primary, fallback);

            if (serverOnline)
            {
                TryDownloadValidIcon(chosen, iconPath);
            }

            // Write bytes cleanly so the installed LabryoLIMS.exe carries our embedded icon without a download Zone.Identifier lock.
            if (!string.Equals(selfPath, installedExe, StringComparison.OrdinalIgnoreCase))
            {
                try
                {
                    byte[] exeBytes = File.ReadAllBytes(selfPath);
                    File.WriteAllBytes(installedExe, exeBytes);
                }
                catch
                {
                    try { File.Copy(selfPath, installedExe, true); } catch { }
                }
            }

            string targetExe = File.Exists(installedExe) ? installedExe : selfPath;
            string iconResource = (File.Exists(iconPath) ? iconPath : targetExe) + ",0";
            string desc = Dec(DescArB64);

            string desktopDir = ResolveDir("LABRYO_DESKTOP_DIR", Environment.SpecialFolder.DesktopDirectory);
            string programsDir = ResolveDir("LABRYO_PROGRAMS_DIR", Environment.SpecialFolder.Programs);

            if (!string.IsNullOrEmpty(desktopDir) && Directory.Exists(desktopDir))
            {
                string oldUrl = Path.Combine(desktopDir, "Labryo_LIMS.url");
                try { if (File.Exists(oldUrl)) File.Delete(oldUrl); } catch { }
                NativeShell.CreateAndStampShortcut(Path.Combine(desktopDir, "Labryo LIMS.lnk"), targetExe, appDir, desc, iconResource);
                if (!noLaunch) TryPinTaskbarOnLegacyWindows(desktopDir, "Labryo LIMS.lnk");
            }
            if (!string.IsNullOrEmpty(programsDir) && Directory.Exists(programsDir))
            {
                NativeShell.CreateAndStampShortcut(Path.Combine(programsDir, "Labryo LIMS.lnk"), targetExe, appDir, desc, iconResource);
            }

            NativeShell.NotifyIconRefresh();

            if (!serverOnline)
            {
                if (!silent) ShowRtlMessage(Dec(InstallOfflineMsgB64), MessageBoxIcon.Warning);
                return;
            }

            if (noLaunch) return;

            try
            {
                ProcessStartInfo psi = new ProcessStartInfo(targetExe);
                psi.WorkingDirectory = appDir;
                psi.UseShellExecute = false;
                Process.Start(psi);
            }
            catch
            {
                RunLauncher(targetExe, appDir, iconPath, profileDir, configPath, silent);
            }

            if (!silent)
            {
                Thread.Sleep(600);
                ShowRtlMessage(Dec(InstallOkMsgB64), MessageBoxIcon.Information);
            }
        }

        private static void RunLauncher(string installedExe, string appDir, string iconPath, string profileDir, string configPath, bool silent)
        {
            Directory.CreateDirectory(appDir);
            Directory.CreateDirectory(profileDir);

            // Single-instance behavior: if Labryo LIMS is already open, restore and focus it immediately.
            IntPtr existing = NativeShell.FindExistingLabryoWindow();
            if (existing != IntPtr.Zero)
            {
                NativeShell.BringToFront(existing);
                return;
            }

            List<string> candidates = BuildCandidateUrls(configPath);
            bool online;
            string targetUrl = ResolveReachableUrl(candidates, 1500, out online);
            if (online)
            {
                SaveConfig(configPath, targetUrl, Dec(PrimaryUrlB64), Dec(FallbackUrlB64));
                if (!File.Exists(iconPath)) TryDownloadValidIcon(targetUrl, iconPath);
            }

            string browser = FindChromiumBrowser();
            if (string.IsNullOrEmpty(browser))
            {
                try { Process.Start(new ProcessStartInfo(targetUrl) { UseShellExecute = true }); } catch { }
                if (!silent) ShowRtlMessage(Dec(NoBrowserMsgB64), MessageBoxIcon.Information);
                return;
            }

            HashSet<IntPtr> beforeHwnds = new HashSet<IntPtr>(NativeShell.ListTopLevelChromiumWindows(0));
            string browserArgs = "--app=" + targetUrl + " --user-data-dir=\\"" + profileDir + "\\" --no-first-run --no-default-browser-check";
            Process proc = null;
            try
            {
                ProcessStartInfo psi = new ProcessStartInfo(browser, browserArgs);
                psi.WorkingDirectory = Path.GetDirectoryName(browser);
                psi.UseShellExecute = false;
                proc = Process.Start(psi);
            }
            catch
            {
                try { Process.Start(new ProcessStartInfo(targetUrl) { UseShellExecute = true }); } catch { }
                return;
            }

            IntPtr appHwnd = IntPtr.Zero;
            uint targetPid = proc != null ? (uint)proc.Id : 0;
            for (int i = 0; i < 100 && appHwnd == IntPtr.Zero; i++)
            {
                Thread.Sleep(150);
                if (targetPid != 0)
                {
                    List<IntPtr> owned = NativeShell.ListTopLevelChromiumWindows(targetPid);
                    if (owned.Count > 0)
                    {
                        appHwnd = owned[0];
                        break;
                    }
                }
                bool exited = false;
                try { exited = (proc == null || proc.HasExited); } catch { exited = true; }
                if (exited)
                {
                    foreach (IntPtr h in NativeShell.ListTopLevelChromiumWindows(0))
                    {
                        if (!beforeHwnds.Contains(h))
                        {
                            appHwnd = h;
                            break;
                        }
                    }
                }
            }

            if (appHwnd != IntPtr.Zero)
            {
                string iconResource = (File.Exists(iconPath) ? iconPath : installedExe) + ",0";
                NativeShell.StampWindowProperties(appHwnd, installedExe, iconResource);

                // Re-stamp briefly after Edge finishes initializing the window frame so Labryo's Relaunch
                // identity and icon always stick when the user pins the running window to the taskbar.
                int[] delays = new int[] { 700, 1400, 2000 };
                foreach (int d in delays)
                {
                    Thread.Sleep(d);
                    if (!NativeShell.IsWindow(appHwnd)) break;
                    NativeShell.StampWindowProperties(appHwnd, installedExe, iconResource);
                }
            }
        }

        [STAThread]
        private static void Main(string[] args)
        {
            try { NativeShell.SetCurrentProcessExplicitAppUserModelID(NativeShell.AppUserModelId); } catch { }

            bool forceInstall = false;
            bool silent = false;
            bool noLaunch = false;
            if (args != null)
            {
                foreach (string a in args)
                {
                    if (string.Equals(a, "--install", StringComparison.OrdinalIgnoreCase)) forceInstall = true;
                    if (string.Equals(a, "--silent", StringComparison.OrdinalIgnoreCase)) silent = true;
                    if (string.Equals(a, "--no-launch", StringComparison.OrdinalIgnoreCase)) noLaunch = true;
                }
            }

            string selfPath = Path.GetFullPath(Assembly.GetExecutingAssembly().Location);
            string appDir = Environment.GetEnvironmentVariable("LABRYO_CLIENT_DIR");
            if (string.IsNullOrEmpty(appDir))
            {
                appDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "LabryoClient");
            }
            string installedExe = Path.GetFullPath(Path.Combine(appDir, "LabryoLIMS.exe"));
            string iconPath = Path.Combine(appDir, "labryo.ico");
            string profileDir = Path.Combine(appDir, "Profile");
            string configPath = Path.Combine(appDir, "server.conf");

            bool isInstalledLocation = string.Equals(selfPath, installedExe, StringComparison.OrdinalIgnoreCase);
            if (!isInstalledLocation || forceInstall)
            {
                RunInstaller(selfPath, appDir, installedExe, iconPath, profileDir, configPath, silent, noLaunch);
            }
            else
            {
                RunLauncher(installedExe, appDir, iconPath, profileDir, configPath, silent);
            }
        }
    }
}
`;
}

/**
 * Compiles Install_Labryo_LIMS.exe on Windows using the built-in .NET Framework 4.0 csc.exe
 * with Labryo's official favicon.ico embedded as its native Win32 EXE icon.
 * Results are cached in memory per (primaryUrl, fallbackUrl, iconMtime).
 * Returns null if csc.exe is unavailable (e.g. non-Windows), allowing clean fallback to .cmd.
 */
export function buildClientInstallerExe(primaryUrl: string, fallbackUrl: string): Buffer | null {
  const cscPath = findWindowsCscCompiler();
  if (!cscPath) return null;

  const iconPath = resolveOfficialFaviconPath();
  const iconMtime = iconPath ? String(fs.statSync(iconPath).mtimeMs) : 'none';
  const cacheKey = `${BUILDER_VERSION}|${primaryUrl}|${fallbackUrl}|${iconMtime}`;
  if (cachedExe && cachedExe.key === cacheKey) {
    return cachedExe.buffer;
  }

  const hash = crypto.createHash('sha256').update(cacheKey).digest('hex').slice(0, 16);
  const workDir = path.join(os.tmpdir(), `labryo-client-exe-${hash}-${process.pid}`);
  const csPath = path.join(workDir, 'LabryoClient.cs');
  const exePath = path.join(workDir, 'Install_Labryo_LIMS.exe');

  try {
    fs.mkdirSync(workDir, { recursive: true });
    fs.writeFileSync(csPath, generateClientLauncherCSharpSource(primaryUrl, fallbackUrl), 'utf8');

    const args = [
      '/nologo',
      '/target:winexe',
      '/platform:anycpu',
      '/optimize+',
      '/codepage:65001',
      '/utf8output',
      '/reference:System.dll',
      '/reference:System.Core.dll',
      '/reference:System.Drawing.dll',
      '/reference:System.Windows.Forms.dll',
      `/out:${exePath}`,
    ];
    if (iconPath) {
      args.push(`/win32icon:${iconPath}`);
    }
    args.push(csPath);

    execFileSync(cscPath, args, {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 20_000,
    });

    if (!fs.existsSync(exePath)) return null;
    const buffer = fs.readFileSync(exePath);
    if (buffer.length < 1024 || buffer[0] !== 0x4d || buffer[1] !== 0x5a) {
      return null;
    }

    cachedExe = { key: cacheKey, buffer };
    return buffer;
  } catch (err) {
    console.warn('[Shortcut] Failed compiling Install_Labryo_LIMS.exe via csc.exe, falling back to .cmd:', err);
    return null;
  } finally {
    try {
      fs.rmSync(workDir, { recursive: true, force: true });
    } catch {}
  }
}
