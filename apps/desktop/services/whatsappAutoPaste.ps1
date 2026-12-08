# ==============================================================================
# Labryo LIMS - WhatsApp Smart Auto-Paste Automation Script (v9.0 - MSIX WebView2 Image+Caption Verified Send)
#
# Critical Capabilities:
# 1) Enables Per-Monitor V2 DPI awareness so GetWindowRect / WorkingArea / SetCursorPos
#    always align accurately at 100%, 125%, 150%, and 200% Windows display scaling.
# 2) Uses pure in-memory clipboard image formats (CF_DIB/CF_BITMAP via SetImage + spec-valid "PNG")
#    with ZERO CF_HDROP dependency — bypassing Microsoft Store MSIX AppContainer %TEMP%
#    virtualization blocks in WhatsApp.Root (WebView2) and handling multi-page reports via
#    sequential in-memory pastes into WhatsApp's media preview carousel.
# 3) Uses Win32 SendInput with MapVirtualKey hardware scan codes (Ctrl=0x1D, V=0x2F, Enter=0x1C)
#    so Ctrl+V and verified Send work reliably across Arabic (ar-IQ) and English keyboard layouts.
# 4) Pixel-verifies that WhatsApp's Media Preview Overlay actually opened with the report image(s)
#    before pasting the Arabic caption directly into "Add a caption" and dispatching the message.
#    NEVER blindly presses Enter if the image did not attach (zero text-only accidents).
# 5) Supports modern WebView2 WhatsApp Desktop (WhatsApp.Root / ApplicationFrameHost)
#    and classic desktop builds by matching largest visible window (>=400x300).
# 6) Uses AttachThreadInput + SetForegroundWindow so Windows Foreground Lock
#    never blocks Ctrl+V from reaching WhatsApp.
# 7) Targets horizontal center (winW / 2) above the WorkingArea taskbar, landing
#    inside the compose input box in both LTR and RTL layouts (never on the sidebar).
# ==============================================================================
param(
    [string]$Phone = "",
    [string]$ImagePath = "",
    [string]$ImagePaths = "",
    [string]$CaptionFile = "",
    [string]$Caption = "",
    [switch]$SkipProtocolLaunch,
    [switch]$NoAutoSend
)

$ErrorActionPreference = "SilentlyContinue"
$debugLoggingEnabled = ($env:LABRYO_WA_DEBUG -eq "1")
$logFile = Join-Path $env:TEMP "labryo-whatsapp-paste-status.log"
function LogStatus($code) {
    if (-not $debugLoggingEnabled) { return }
    try {
        $line = "[{0}] {1}" -f (Get-Date -Format "HH:mm:ss.fff"), $code
        Add-Content -Path $logFile -Value $line -Encoding UTF8
    } catch {}
}

LogStatus "STATUS=START"

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

Add-Type -ReferencedAssemblies System.Drawing, System.Windows.Forms @"
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;

public class WaMasterAutomator {
  [DllImport("user32.dll", SetLastError = true)] public static extern bool SetProcessDpiAwarenessContext(IntPtr dpiContext);
  [DllImport("user32.dll", SetLastError = true)] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll", SetLastError = true)] public static extern IntPtr OpenWindowStation(string lpszWinSta, bool fInherit, uint dwDesiredAccess);
  [DllImport("user32.dll", SetLastError = true)] public static extern bool SetProcessWindowStation(IntPtr hWinSta);
  [DllImport("user32.dll", SetLastError = true)] public static extern IntPtr OpenDesktop(string lpszDesktop, uint dwFlags, bool fInherit, uint dwDesiredAccess);
  [DllImport("user32.dll", SetLastError = true)] public static extern bool SetThreadDesktop(IntPtr hDesktop);
  [DllImport("user32.dll", SetLastError = true)] public static extern bool EnumDesktopWindows(IntPtr hDesktop, EnumProc lpfn, IntPtr lParam);
  [DllImport("user32.dll", SetLastError = true)] public static extern bool EnumWindows(EnumProc lpfn, IntPtr lParam);
  public delegate bool EnumProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
  [DllImport("user32.dll", SetLastError = true)] public static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);
  [DllImport("user32.dll", SetLastError = true)] public static extern bool BringWindowToTop(IntPtr hWnd);
  [DllImport("user32.dll", SetLastError = true)] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll", SetLastError = true)] public static extern void SwitchToThisWindow(IntPtr hWnd, bool fAltTab);
  [DllImport("user32.dll", SetLastError = true)] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll", SetLastError = true)] public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
  [DllImport("user32.dll", SetLastError = true)] public static extern bool SetCursorPos(int X, int Y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, uint dx, uint dy, uint dwData, int dwExtraInfo);
  [DllImport("user32.dll")] public static extern uint MapVirtualKey(uint uCode, uint uMapType);
  [DllImport("user32.dll", SetLastError = true)] public static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);
  [DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, int dwExtraInfo);

  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }

  [StructLayout(LayoutKind.Sequential)]
  public struct INPUT {
    public uint type;
    public InputUnion U;
  }

  [StructLayout(LayoutKind.Explicit)]
  public struct InputUnion {
    [FieldOffset(0)] public MOUSEINPUT mi;
    [FieldOffset(0)] public KEYBDINPUT ki;
    [FieldOffset(0)] public HARDWAREINPUT hi;
  }

  [StructLayout(LayoutKind.Sequential)]
  public struct MOUSEINPUT {
    public int dx;
    public int dy;
    public uint mouseData;
    public uint dwFlags;
    public uint time;
    public IntPtr dwExtraInfo;
  }

  [StructLayout(LayoutKind.Sequential)]
  public struct KEYBDINPUT {
    public ushort wVk;
    public ushort wScan;
    public uint dwFlags;
    public uint time;
    public IntPtr dwExtraInfo;
  }

  [StructLayout(LayoutKind.Sequential)]
  public struct HARDWAREINPUT {
    public uint uMsg;
    public ushort wParamL;
    public ushort wParamH;
  }

  const uint INPUT_KEYBOARD = 1;
  const uint KEYEVENTF_KEYUP = 0x0002;
  const uint MOUSEEVENTF_LEFTDOWN = 0x02;
  const uint MOUSEEVENTF_LEFTUP = 0x04;
  const int SW_RESTORE = 9;
  const int SW_SHOW = 5;

  public static void EnablePerMonitorDpiAwareness() {
    try {
      // DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2 = (DPI_AWARENESS_CONTEXT)-4
      if (SetProcessDpiAwarenessContext(new IntPtr(-4))) {
        return;
      }
    } catch {
      // Older Windows (e.g., Windows 7/8/10 < 1703) without SetProcessDpiAwarenessContext
    }
    try {
      SetProcessDPIAware();
    } catch {}
  }

  private static void SendVirtualKey(byte vk, bool keyUp) {
    ushort scan = (ushort)MapVirtualKey(vk, 0);
    if (scan == 0) {
      if (vk == 0x11) scan = 0x1D; // Left Ctrl hardware scan code
      else if (vk == 0x56) scan = 0x2F; // Physical V key hardware scan code (layout-independent)
      else if (vk == 0x0D) scan = 0x1C; // Enter hardware scan code
    }
    uint flags = keyUp ? KEYEVENTF_KEYUP : 0u;

    INPUT[] inputs = new INPUT[1];
    inputs[0].type = INPUT_KEYBOARD;
    inputs[0].U.ki = new KEYBDINPUT {
      wVk = vk,
      wScan = scan,
      dwFlags = flags,
      time = 0,
      dwExtraInfo = IntPtr.Zero
    };

    uint sent = SendInput(1, inputs, Marshal.SizeOf(typeof(INPUT)));
    if (sent == 0) {
      keybd_event(vk, (byte)scan, flags, 0);
    }
  }

  public static void SendKeyCombination(byte mod, byte key) {
    SendVirtualKey(mod, false);
    Thread.Sleep(60);
    SendVirtualKey(key, false);
    Thread.Sleep(90);
    SendVirtualKey(key, true);
    Thread.Sleep(60);
    SendVirtualKey(mod, true);
  }

  private static void SendVerifiedReturnKey() {
    SendVirtualKey(0x0D, false);
    Thread.Sleep(70);
    SendVirtualKey(0x0D, true);
  }

  public static void LeftClick(int x, int y) {
    SetCursorPos(x, y);
    Thread.Sleep(90);
    mouse_event(MOUSEEVENTF_LEFTDOWN, 0, 0, 0, 0);
    Thread.Sleep(90);
    mouse_event(MOUSEEVENTF_LEFTUP, 0, 0, 0, 0);
  }

  private static bool IsBrowserOrSelfProcess(string procName) {
    if (string.IsNullOrEmpty(procName)) return false;
    return procName.Equals("chrome", StringComparison.OrdinalIgnoreCase) ||
           procName.Equals("msedge", StringComparison.OrdinalIgnoreCase) ||
           procName.Equals("firefox", StringComparison.OrdinalIgnoreCase) ||
           procName.Equals("brave", StringComparison.OrdinalIgnoreCase) ||
           procName.Equals("opera", StringComparison.OrdinalIgnoreCase) ||
           procName.IndexOf("Labryo", StringComparison.OrdinalIgnoreCase) >= 0;
  }

  private static IntPtr FindWhatsAppWindow(IntPtr hDesk) {
    IntPtr bestDirect = IntPtr.Zero;
    long bestDirectArea = 0;
    IntPtr bestFrame = IntPtr.Zero;
    long bestFrameArea = 0;
    IntPtr bestTitle = IntPtr.Zero;
    long bestTitleArea = 0;

    EnumProc collector = (h, l) => {
      if (!IsWindowVisible(h)) return true;
      RECT r;
      if (!GetWindowRect(h, out r)) return true;
      int w = r.Right - r.Left;
      int ht = r.Bottom - r.Top;
      if (w < 400 || ht < 300) return true;
      long area = (long)w * (long)ht;

      uint pid = 0;
      GetWindowThreadProcessId(h, out pid);
      string proc = "";
      try { proc = Process.GetProcessById((int)pid).ProcessName; } catch {}

      StringBuilder sb = new StringBuilder(256);
      GetWindowText(h, sb, sb.Capacity);
      string title = sb.ToString();

      if (proc.IndexOf("WhatsApp", StringComparison.OrdinalIgnoreCase) >= 0) {
        if (area > bestDirectArea) {
          bestDirectArea = area;
          bestDirect = h;
        }
      } else if (proc.Equals("ApplicationFrameHost", StringComparison.OrdinalIgnoreCase) &&
                 title.IndexOf("WhatsApp", StringComparison.OrdinalIgnoreCase) >= 0) {
        if (area > bestFrameArea) {
          bestFrameArea = area;
          bestFrame = h;
        }
      } else if (!IsBrowserOrSelfProcess(proc) &&
                 title.IndexOf("WhatsApp", StringComparison.OrdinalIgnoreCase) >= 0) {
        if (area > bestTitleArea) {
          bestTitleArea = area;
          bestTitle = h;
        }
      }
      return true;
    };

    if (hDesk != IntPtr.Zero) {
      EnumDesktopWindows(hDesk, collector, IntPtr.Zero);
    } else {
      EnumWindows(collector, IntPtr.Zero);
    }

    if (bestDirect != IntPtr.Zero) return bestDirect;
    if (bestFrame != IntPtr.Zero) return bestFrame;
    return bestTitle;
  }

  private static void ForceForegroundWindow(IntPtr target) {
    if (target == IntPtr.Zero) return;
    if (IsIconic(target)) {
      ShowWindow(target, SW_RESTORE);
    } else {
      ShowWindow(target, SW_SHOW);
    }

    IntPtr fg = GetForegroundWindow();
    uint curThread = GetCurrentThreadId();
    uint fgPid = 0;
    uint fgThread = (fg != IntPtr.Zero) ? GetWindowThreadProcessId(fg, out fgPid) : 0;
    uint targetPid = 0;
    uint targetThread = GetWindowThreadProcessId(target, out targetPid);

    bool attachedFg = false;
    bool attachedTarget = false;
    try {
      if (fgThread != 0 && fgThread != curThread) {
        attachedFg = AttachThreadInput(curThread, fgThread, true);
      }
      if (targetThread != 0 && targetThread != curThread) {
        attachedTarget = AttachThreadInput(curThread, targetThread, true);
      }
      BringWindowToTop(target);
      SetForegroundWindow(target);
      SwitchToThisWindow(target, true);
    } finally {
      if (attachedTarget) AttachThreadInput(curThread, targetThread, false);
      if (attachedFg) AttachThreadInput(curThread, fgThread, false);
    }
  }

  private static Bitmap LoadDetachedBitmap(byte[] rawBytes) {
    using (var ms = new MemoryStream(rawBytes))
    using (var temp = new Bitmap(ms)) {
      return new Bitmap(temp);
    }
  }

  private static byte[] EnsureValidPngBytes(Image img, byte[] rawBytes) {
    if (rawBytes != null && rawBytes.Length >= 8 &&
        rawBytes[0] == 0x89 && rawBytes[1] == 0x50 && rawBytes[2] == 0x4E && rawBytes[3] == 0x47 &&
        rawBytes[4] == 0x0D && rawBytes[5] == 0x0A && rawBytes[6] == 0x1A && rawBytes[7] == 0x0A) {
      return rawBytes;
    }
    using (var pngStream = new MemoryStream()) {
      img.Save(pngStream, ImageFormat.Png);
      return pngStream.ToArray();
    }
  }

  // Pure in-memory clipboard write (CF_DIB/CF_BITMAP + genuine "PNG" stream).
  // Deliberately avoids CF_HDROP because Microsoft Store MSIX AppContainer WhatsApp.Root
  // virtualizes %TEMP% and cannot read host %TEMP% file paths from CF_HDROP.
  public static bool PutSingleImageOnClipboard(Image img, byte[] pngBytes) {
    if (img == null && (pngBytes == null || pngBytes.Length == 0)) return false;
    for (int attempt = 0; attempt < 6; attempt++) {
      try {
        var dataObj = new DataObject();
        if (img != null) {
          dataObj.SetImage(img);
        }
        if (pngBytes != null && pngBytes.Length > 0) {
          dataObj.SetData("PNG", new MemoryStream(pngBytes));
        }
        Clipboard.SetDataObject(dataObj, true, 5, 60);
        return true;
      } catch {
        Thread.Sleep(100);
      }
    }
    return false;
  }

  public static bool PutUnicodeTextOnClipboard(string text) {
    if (string.IsNullOrEmpty(text)) return false;
    for (int attempt = 0; attempt < 6; attempt++) {
      try {
        var dataObj = new DataObject();
        dataObj.SetText(text, TextDataFormat.UnicodeText);
        Clipboard.SetDataObject(dataObj, true, 5, 60);
        return true;
      } catch {
        Thread.Sleep(80);
      }
    }
    return false;
  }

  private static bool DetectWhatsAppRtlLayout(IntPtr hDesk) {
    bool isRtl = false;
    EnumProc checker = (h, l) => {
      if (!IsWindowVisible(h)) return true;
      StringBuilder sb = new StringBuilder(256);
      GetWindowText(h, sb, sb.Capacity);
      string title = sb.ToString();
      if (string.IsNullOrEmpty(title)) return true;
      if (title.IndexOf("واتساب", StringComparison.OrdinalIgnoreCase) >= 0) {
        isRtl = true;
        return false;
      }
      uint pid = 0;
      GetWindowThreadProcessId(h, out pid);
      string proc = "";
      try { proc = Process.GetProcessById((int)pid).ProcessName; } catch {}
      if (proc.IndexOf("WhatsApp", StringComparison.OrdinalIgnoreCase) >= 0) {
        for (int i = 0; i < title.Length; i++) {
          char c = title[i];
          if (c >= '\u0590' && c <= '\u06FF') {
            isRtl = true;
            return false;
          }
        }
      }
      return true;
    };
    if (hDesk != IntPtr.Zero) EnumDesktopWindows(hDesk, checker, IntPtr.Zero);
    else EnumWindows(checker, IntPtr.Zero);
    return isRtl;
  }

  // Samples an 8x8 pixel grid inside the active chat pane (excluding the sidebar) to visually verify
  // that Ctrl+V actually opened WhatsApp's Media Preview Overlay (prevents blind Enter sends).
  private static int[] CaptureChatPaneVisualGrid(RECT r, bool isRtl) {
    try {
      int winW = r.Right - r.Left;
      int winH = r.Bottom - r.Top;
      if (winW < 300 || winH < 240) return null;
      // In RTL, chat pane is on the left (~2%..54% of window width); in LTR, on the right (~44%..96%).
      int sampleX = isRtl ? (r.Left + (int)(winW * 0.04)) : (r.Left + (int)(winW * 0.45));
      int sampleY = r.Top + (int)(winH * 0.22);
      int sampleW = Math.Max(120, (int)(winW * 0.48));
      int sampleH = Math.Max(120, (int)(winH * 0.56));
      using (var bmp = new Bitmap(sampleW, sampleH)) {
        using (var g = Graphics.FromImage(bmp)) {
          g.CopyFromScreen(sampleX, sampleY, 0, 0, new Size(sampleW, sampleH));
        }
        int[] samples = new int[64];
        int idx = 0;
        for (int gy = 0; gy < 8; gy++) {
          int py = Math.Min(sampleH - 1, (gy * sampleH) / 8 + (sampleH / 16));
          for (int gx = 0; gx < 8; gx++) {
            int px = Math.Min(sampleW - 1, (gx * sampleW) / 8 + (sampleW / 16));
            samples[idx++] = bmp.GetPixel(px, py).ToArgb();
          }
        }
        return samples;
      }
    } catch {
      return null;
    }
  }

  private static int CountVisualGridChanges(int[] before, int[] after) {
    if (before == null || after == null || before.Length != after.Length) return -1;
    int changed = 0;
    for (int i = 0; i < before.Length; i++) {
      int c1 = before[i];
      int c2 = after[i];
      int dr = Math.Abs(((c1 >> 16) & 0xFF) - ((c2 >> 16) & 0xFF));
      int dg = Math.Abs(((c1 >> 8) & 0xFF) - ((c2 >> 8) & 0xFF));
      int db = Math.Abs((c1 & 0xFF) - (c2 & 0xFF));
      if (dr + dg + db > 28) {
        changed++;
      }
    }
    return changed;
  }

  private static bool IsValidDigitsPhone(string phone) {
    if (string.IsNullOrEmpty(phone) || phone.Length < 7 || phone.Length > 15) return false;
    for (int k = 0; k < phone.Length; k++) {
      if (phone[k] < '0' || phone[k] > '9') return false;
    }
    return true;
  }

  public static bool Run(string[] imagePaths, string caption, string phone, bool skipLaunch, bool noAutoSend) {
    bool success = false;
    Thread t = new Thread(() => {
      Bitmap primaryBitmap = null;
      byte[] primaryPngBytes = null;
      try {
        EnablePerMonitorDpiAwareness();

        IntPtr hWinsta = OpenWindowStation("WinSta0", false, 0x037F);
        if (hWinsta != IntPtr.Zero) SetProcessWindowStation(hWinsta);
        IntPtr hDesk = OpenDesktop("Default", 0, false, 0x01FF);
        if (hDesk != IntPtr.Zero) SetThreadDesktop(hDesk);

        // Collect all valid existing report image paths
        var validPaths = new List<string>();
        if (imagePaths != null) {
          foreach (var p in imagePaths) {
            if (!string.IsNullOrEmpty(p) && File.Exists(p)) {
              validPaths.Add(p);
            }
          }
        }

        // 1. Load primary image into standalone memory and place pure in-memory image on clipboard immediately
        if (validPaths.Count > 0) {
          byte[] rawPrimary = File.ReadAllBytes(validPaths[0]);
          primaryBitmap = LoadDetachedBitmap(rawPrimary);
          primaryPngBytes = EnsureValidPngBytes(primaryBitmap, rawPrimary);
          PutSingleImageOnClipboard(primaryBitmap, primaryPngBytes);
        }

        // 2. Launch WhatsApp protocol safely via ShellExecute (digits-only phone, never cmd.exe).
        //    When images are present, open phone-only URI so the caption is pasted directly into
        //    WhatsApp's Media Preview "Add a caption" input instead of staying orphaned in chat compose.
        if (!skipLaunch && IsValidDigitsPhone(phone)) {
          string targetUri = "whatsapp://send?phone=" + phone;
          if (validPaths.Count == 0 && !string.IsNullOrEmpty(caption)) {
            string encodedCap = Uri.EscapeDataString(caption);
            if (encodedCap.Length <= 900) {
              targetUri = "whatsapp://send?phone=" + phone + "&text=" + encodedCap;
            }
          }
          Process.Start(new ProcessStartInfo {
            FileName = targetUri,
            UseShellExecute = true
          });
        }

        // 3. Find main WhatsApp Desktop window (supports WhatsApp.Root WebView2 & ApplicationFrameHost)
        //    Wait up to 18s; if minimized/hidden in tray after 4s, re-nudge via whatsapp://send?phone=
        IntPtr root = IntPtr.Zero;
        int foundTick = -1;
        bool nudged = false;
        for (int i = 0; i < 72; i++) {
          Thread.Sleep(250);
          root = FindWhatsAppWindow(hDesk);
          if (root != IntPtr.Zero) {
            foundTick = i;
            break;
          }
          if (!nudged && i == 16 && IsValidDigitsPhone(phone)) {
            nudged = true;
            try {
              Process.Start(new ProcessStartInfo {
                FileName = "whatsapp://send?phone=" + phone,
                UseShellExecute = true
              });
            } catch {}
          }
        }

        if (root == IntPtr.Zero) return;

        // 4. Bring WhatsApp reliably to the foreground and wait for WebView2 chat to settle.
        //    Cold wake-ups from system tray (foundTick >= 4) get extra hydration time.
        bool wasIconic = IsIconic(root);
        ForceForegroundWindow(root);
        int settleMs = (foundTick >= 4 || wasIconic) ? 3800 : 2500;
        Thread.Sleep(settleMs);

        if (IsIconic(root)) {
          ForceForegroundWindow(root);
          Thread.Sleep(400);
        }

        RECT r;
        GetWindowRect(root, out r);
        Rectangle workArea = Screen.FromHandle(root).WorkingArea;

        int effectiveLeft = Math.Max(r.Left, workArea.Left);
        int effectiveRight = Math.Min(r.Right, workArea.Right);
        int effectiveBottom = Math.Min(r.Bottom, workArea.Bottom);
        int winW = Math.Max(400, effectiveRight - effectiveLeft);

        // 5. Compute safe compose-box click coordinates for BOTH RTL (Arabic) and LTR (English) layouts.
        //    At narrow widths (e.g. 800x600 Arabic RTL), winW / 2 lands on the Emoji/Attach buttons,
        //    whereas winW * 0.27 (RTL) / winW * 0.68 (LTR) lands dead-center inside the text input box.
        bool isRtl = DetectWhatsAppRtlLayout(hDesk);
        int inputX = effectiveLeft + (winW / 2);
        if (isRtl) {
          inputX = effectiveLeft + (int)(winW * 0.27);
        } else {
          inputX = effectiveLeft + (int)(winW * 0.68);
        }
        int inputY = effectiveBottom - 48;

        int totalImgs = validPaths.Count;
        bool previewVerified = false;

        if (totalImgs > 0 && primaryBitmap != null && primaryPngBytes != null) {
          // Paste first image and visually verify that WhatsApp's Media Preview Overlay opened
          for (int firstTry = 0; firstTry < 2 && !previewVerified; firstTry++) {
            PutSingleImageOnClipboard(primaryBitmap, primaryPngBytes);
            Thread.Sleep(180);
            ForceForegroundWindow(root);
            Thread.Sleep(180);

            LeftClick(inputX, inputY);
            Thread.Sleep(320);

            // Capture chat-pane grid AFTER clicking compose box and RIGHT BEFORE Ctrl+V,
            // so ONLY the Media Preview Overlay opening can cause a large pixel change.
            int[] beforeGrid = CaptureChatPaneVisualGrid(r, isRtl);

            // Send Ctrl+V using hardware scan codes (SendInput + MapVirtualKey)
            SendKeyCombination(0x11, 0x56);
            Thread.Sleep(totalImgs > 1 ? 1500 : 1200);

            int[] afterGrid = CaptureChatPaneVisualGrid(r, isRtl);
            int diffCount = CountVisualGridChanges(beforeGrid, afterGrid);
            if (diffCount >= 18) {
              previewVerified = true;
            } else if (firstTry == 0) {
              Thread.Sleep(900);
            }
          }

          // Append subsequent report pages into the open Media Preview carousel
          if (previewVerified && totalImgs > 1) {
            for (int idx = 1; idx < totalImgs; idx++) {
              Bitmap curBitmap = null;
              try {
                byte[] rawBytes = File.ReadAllBytes(validPaths[idx]);
                curBitmap = LoadDetachedBitmap(rawBytes);
                byte[] curPngBytes = EnsureValidPngBytes(curBitmap, rawBytes);
                if (!PutSingleImageOnClipboard(curBitmap, curPngBytes)) {
                  continue;
                }
                Thread.Sleep(180);
                ForceForegroundWindow(root);
                Thread.Sleep(160);
                SendKeyCombination(0x11, 0x56);
                Thread.Sleep(1150);
              } finally {
                if (curBitmap != null) {
                  try { curBitmap.Dispose(); } catch {}
                }
              }
            }
          }

          // Paste Arabic/Unicode caption directly into WhatsApp Media Preview's "Add a caption" input
          // ONLY after confirming the Media Preview Overlay actually opened with the report image(s).
          if (previewVerified && !string.IsNullOrEmpty(caption)) {
            if (PutUnicodeTextOnClipboard(caption)) {
              Thread.Sleep(160);
              ForceForegroundWindow(root);
              Thread.Sleep(160);
              // Click directly inside the "Add a caption" field (sits ~145px above bottom edge of Media Preview)
              int captionY = effectiveBottom - 145;
              LeftClick(inputX, captionY);
              Thread.Sleep(220);
              SendKeyCombination(0x11, 0x56);
              Thread.Sleep(450);
            }
          }

          // Verified send: ONLY press Enter when previewVerified is strictly true (zero blind Enter!).
          if (previewVerified && !noAutoSend) {
            ForceForegroundWindow(root);
            Thread.Sleep(150);
            SendVerifiedReturnKey();
            Thread.Sleep(900);
          }

          // Restore primary report image to pure in-memory clipboard as safety net if manual Ctrl+V is needed
          PutSingleImageOnClipboard(primaryBitmap, primaryPngBytes);
          success = previewVerified;
        } else {
          success = true;
        }
      } catch {}
      finally {
        if (primaryBitmap != null) { try { primaryBitmap.Dispose(); } catch {} }
      }
    });

    t.SetApartmentState(ApartmentState.STA);
    t.Start();
    t.Join();
    return success;
  }
}
"@

$finalImagePaths = @()
$tempRootResolved = [System.IO.Path]::GetFullPath($env:TEMP).TrimEnd('\') + '\'

function IsSafeLabryoTempArtifact([string]$candidatePath) {
    if ([string]::IsNullOrWhiteSpace($candidatePath)) { return $false }
    try {
        $full = [System.IO.Path]::GetFullPath($candidatePath)
        if (-not $full.StartsWith($tempRootResolved, [System.StringComparison]::OrdinalIgnoreCase)) {
            return $false
        }
        $leaf = [System.IO.Path]::GetFileName($full)
        return ($leaf -match '^labryo[-_]wa[-_]') -or ($full -match '\\labryo_reports\\')
    } catch {
        return $false
    }
}

try {
    # 1. Use temporary report image paths directly (NEVER copy patient reports to a permanent cache)
    $allRawPaths = @()
    if ($ImagePaths) {
        $allRawPaths = $ImagePaths.Split('|;,', [System.StringSplitOptions]::RemoveEmptyEntries)
    } elseif ($ImagePath) {
        $allRawPaths = @($ImagePath)
    }

    foreach ($p in $allRawPaths) {
        $cleanP = $p.Trim().Trim('"').Trim("'")
        if ($cleanP -and (Test-Path $cleanP)) {
            $finalImagePaths += $cleanP
        }
    }

    # 2. Resolve Caption
    $captionText = $Caption
    if (-not $captionText -and $CaptionFile -and (Test-Path $CaptionFile)) {
        $captionText = [System.IO.File]::ReadAllText($CaptionFile, [System.Text.Encoding]::UTF8)
    }

    # 3. Clean Phone (digits only, never logged)
    $cleanPhone = $Phone -replace '[^0-9]', ''
    if ($cleanPhone.StartsWith("07") -and $cleanPhone.Length -eq 11) { $cleanPhone = "964" + $cleanPhone.Substring(1) }
    elseif ($cleanPhone.StartsWith("7") -and $cleanPhone.Length -eq 10) { $cleanPhone = "964" + $cleanPhone }

    LogStatus ("STATUS=INVOKING imageCount={0} skipLaunch={1} noAutoSend={2}" -f $finalImagePaths.Count, $SkipProtocolLaunch.IsPresent, $NoAutoSend.IsPresent)
    $res = [WaMasterAutomator]::Run([string[]]$finalImagePaths, $captionText, $cleanPhone, $SkipProtocolLaunch.IsPresent, $NoAutoSend.IsPresent)
    LogStatus ("STATUS=COMPLETED ok={0}" -f $res)
    if ($res) { exit 0 } else { exit 3 }
} catch {
    LogStatus "STATUS=ERROR code=4"
    exit 4
} finally {
    # Immediately remove temporary caption file so patient text never lingers on disk
    if ($CaptionFile -and (IsSafeLabryoTempArtifact $CaptionFile) -and (Test-Path $CaptionFile)) {
        Remove-Item -Path $CaptionFile -Force -ErrorAction SilentlyContinue
    }
    # Clipboard carries pure in-memory image data (no CF_HDROP), so only a brief settle delay is needed
    if ($finalImagePaths.Count -gt 0) {
        Start-Sleep -Milliseconds 1500
        foreach ($imgPath in $finalImagePaths) {
            if ((IsSafeLabryoTempArtifact $imgPath) -and (Test-Path $imgPath)) {
                Remove-Item -Path $imgPath -Force -ErrorAction SilentlyContinue
            }
        }
    }
    # Purge any legacy %TEMP%\labryo_reports directory left by earlier versions
    $legacyReportsDir = Join-Path $env:TEMP "labryo_reports"
    if (Test-Path $legacyReportsDir) {
        Remove-Item -Path $legacyReportsDir -Recurse -Force -ErrorAction SilentlyContinue
    }
}
