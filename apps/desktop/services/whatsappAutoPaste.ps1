# ==============================================================================
# Labryo LIMS - WhatsApp Smart Auto-Paste Automation Script (v7.0 - WebView2 & Multi-Image Safe)
#
# Critical Capabilities:
# 1) Supports modern WebView2 WhatsApp Desktop (WhatsApp.Root / ApplicationFrameHost)
#    and classic desktop builds by matching largest visible window (>=400x300).
# 2) Uses AttachThreadInput + SetForegroundWindow so Windows Foreground Lock
#    never blocks Ctrl+V from reaching WhatsApp.
# 3) Targets horizontal center (winW / 2) above the WorkingArea taskbar, landing
#    inside the compose input box in both LTR and RTL layouts (never on the sidebar).
# 4) Never blindly presses Enter on unverified paste, preventing accidental
#    text-only (caption-only) sends without attached report images.
# ==============================================================================
param(
    [string]$Phone = "",
    [string]$ImagePath = "",
    [string]$ImagePaths = "",
    [string]$CaptionFile = "",
    [string]$Caption = "",
    [switch]$SkipProtocolLaunch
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
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;

public class WaMasterAutomator {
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
  [DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, int dwExtraInfo);

  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }

  const uint MOUSEEVENTF_LEFTDOWN = 0x02;
  const uint MOUSEEVENTF_LEFTUP = 0x04;
  const int SW_RESTORE = 9;
  const int SW_SHOW = 5;

  public static void SendKeyCombination(byte mod, byte key) {
    keybd_event(mod, 0, 0, 0);
    Thread.Sleep(60);
    keybd_event(key, 0, 0, 0);
    Thread.Sleep(90);
    keybd_event(key, 0, 2, 0);
    Thread.Sleep(60);
    keybd_event(mod, 0, 2, 0);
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

  private static void PutImagesOnClipboard(Image img, byte[] pngBytes, string[] imagePaths) {
    var dataObj = new DataObject();
    var files = new System.Collections.Specialized.StringCollection();
    if (imagePaths != null) {
      foreach (var p in imagePaths) {
        if (!string.IsNullOrEmpty(p) && File.Exists(p)) {
          files.Add(p);
        }
      }
    }
    if (files.Count > 1) {
      // Multi-page report: FileDropList lets WhatsApp Desktop attach all report pages together on one Ctrl+V.
      dataObj.SetFileDropList(files);
    } else {
      if (img != null) {
        dataObj.SetImage(img);
      }
      if (pngBytes != null && pngBytes.Length > 0) {
        dataObj.SetData("PNG", new MemoryStream(pngBytes));
      }
      if (files.Count > 0) {
        dataObj.SetFileDropList(files);
      }
    }
    Clipboard.SetDataObject(dataObj, true);
  }

  public static bool Run(string[] imagePaths, string caption, string phone, bool skipLaunch) {
    bool success = false;
    Thread t = new Thread(() => {
      Image heldImg = null;
      byte[] primaryPngBytes = null;
      try {
        IntPtr hWinsta = OpenWindowStation("WinSta0", false, 0x037F);
        if (hWinsta != IntPtr.Zero) SetProcessWindowStation(hWinsta);
        IntPtr hDesk = OpenDesktop("Default", 0, false, 0x01FF);
        if (hDesk != IntPtr.Zero) SetThreadDesktop(hDesk);

        // 1. Load primary image and place report images on the clipboard immediately
        string primaryPath = (imagePaths != null && imagePaths.Length > 0) ? imagePaths[0] : "";
        if (!string.IsNullOrEmpty(primaryPath) && File.Exists(primaryPath)) {
          primaryPngBytes = File.ReadAllBytes(primaryPath);
          using (var tempStream = new MemoryStream(primaryPngBytes)) {
            heldImg = new Bitmap(tempStream);
          }
          PutImagesOnClipboard(heldImg, primaryPngBytes, imagePaths);
        }

        // 2. Launch WhatsApp protocol safely via ShellExecute (digits-only phone, never cmd.exe)
        if (!skipLaunch && !string.IsNullOrEmpty(phone)) {
          bool digitsOnly = true;
          for (int k = 0; k < phone.Length; k++) {
            if (phone[k] < '0' || phone[k] > '9') { digitsOnly = false; break; }
          }
          if (digitsOnly && phone.Length >= 7 && phone.Length <= 15) {
            string encodedCap = !string.IsNullOrEmpty(caption) ? "&text=" + Uri.EscapeDataString(caption) : "";
            Process.Start(new ProcessStartInfo {
              FileName = "whatsapp://send?phone=" + phone + encodedCap,
              UseShellExecute = true
            });
          }
        }

        // 3. Find main WhatsApp Desktop window (supports WhatsApp.Root WebView2 & ApplicationFrameHost)
        //    Wait up to 18s; if minimized/hidden in tray after 4s, re-nudge via whatsapp://send?phone=
        IntPtr root = IntPtr.Zero;
        bool nudged = false;
        for (int i = 0; i < 72; i++) {
          Thread.Sleep(250);
          root = FindWhatsAppWindow(hDesk);
          if (root != IntPtr.Zero) break;
          if (!nudged && i == 16 && !string.IsNullOrEmpty(phone)) {
            nudged = true;
            try {
              bool digitsOnly = true;
              for (int k = 0; k < phone.Length; k++) {
                if (phone[k] < '0' || phone[k] > '9') { digitsOnly = false; break; }
              }
              if (digitsOnly && phone.Length >= 7 && phone.Length <= 15) {
                Process.Start(new ProcessStartInfo {
                  FileName = "whatsapp://send?phone=" + phone,
                  UseShellExecute = true
                });
              }
            } catch {}
          }
        }

        if (root == IntPtr.Zero) return;

        // 4. Bring WhatsApp reliably to the foreground and wait for WebView2 chat + caption to settle
        ForceForegroundWindow(root);
        Thread.Sleep(3200);

        // Re-assert images on clipboard right before pasting
        if (heldImg != null && primaryPngBytes != null) {
          PutImagesOnClipboard(heldImg, primaryPngBytes, imagePaths);
          Thread.Sleep(150);
        }

        RECT r;
        GetWindowRect(root, out r);
        Rectangle workArea = Screen.FromHandle(root).WorkingArea;

        int effectiveLeft = Math.Max(r.Left, workArea.Left);
        int effectiveRight = Math.Min(r.Right, workArea.Right);
        int effectiveBottom = Math.Min(r.Bottom, workArea.Bottom);
        int winW = Math.Max(400, effectiveRight - effectiveLeft);

        // 5. Click horizontally at window center (winW / 2), which lands inside the chat compose box
        //    in BOTH LTR and RTL WhatsApp Desktop layouts (unlike winW / 3 which hits the LTR sidebar).
        int inputX = effectiveLeft + (winW / 2);
        int inputY = effectiveBottom - 48;

        int totalImgs = (imagePaths != null) ? imagePaths.Length : 0;
        if (totalImgs > 0) {
          ForceForegroundWindow(root);
          Thread.Sleep(150);
          LeftClick(inputX, inputY);
          Thread.Sleep(280);

          // Send Ctrl+V to attach all report images into WhatsApp's media preview.
          // Do NOT blindly press Enter here: if WebView2 is still loading, blind Enter
          // would send only the pre-filled text caption without the report images.
          SendKeyCombination(0x11, 0x56);
          Thread.Sleep(totalImgs > 1 ? 1200 : 800);
        }

        // Keep report images on clipboard so operator can also Ctrl+V manually if needed
        if (heldImg != null && primaryPngBytes != null) {
          PutImagesOnClipboard(heldImg, primaryPngBytes, imagePaths);
        }

        success = true;
      } catch {}
      finally {
        if (heldImg != null) { try { heldImg.Dispose(); } catch {} }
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

    LogStatus ("STATUS=INVOKING imageCount={0} skipLaunch={1}" -f $finalImagePaths.Count, $SkipProtocolLaunch.IsPresent)
    $res = [WaMasterAutomator]::Run([string[]]$finalImagePaths, $captionText, $cleanPhone, $SkipProtocolLaunch.IsPresent)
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
    # Grace delay before purging temporary report PNGs from %TEMP% so WhatsApp WebView2
    # finishes reading FileDropList images from disk before cleanup
    if ($finalImagePaths.Count -gt 0) {
        Start-Sleep -Milliseconds 8000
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
