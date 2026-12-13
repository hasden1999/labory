; ==============================================================================
; Labryo LIMS Universal Edition - Custom NSIS Installer Script
; يدعم كافة أنظمة ويندوز (Windows 7 / 8 / 8.1 / 10 / 11) للنواتين 32-bit و 64-bit
; ==============================================================================

!macro customInit
  ; إغلاق سريع وفوري لأي نسخة شغالة دون استخدام PowerShell البطيء على الأنظمة القديمة
  nsExec::Exec 'taskkill /F /IM "LabryoLIMS.exe"'
  nsExec::Exec 'taskkill /F /IM "Labryo LIMS.exe"'
  nsExec::Exec 'taskkill /F /IM "Labryo LIMS Legacy - نظام لابريو للأنظمة القديمة.exe"'
  nsExec::Exec 'taskkill /F /IM "Labryo LIMS - نظام لابريو لإدارة المختبرات الطبية.exe"'
  nsExec::Exec 'taskkill /F /IM "Labryo.exe"'

  ; إغلاق أي عملية محرك سابقة عالقة على المنفذ 8080 والمنافذ الاحتياطية قبل نسخ الملفات لتجنب أخطاء قفل node.exe على ويندوز 7
  nsExec::Exec 'cmd.exe /C "for %p in (8080 8085 8088 8090 8180 3080 3880) do for /f \"tokens=5\" %a in (\'netstat -aon ^| findstr :%p ^| findstr LISTENING\') do taskkill /f /pid %a"'
  nsExec::Exec 'cmd.exe /C "for /f \"tokens=5\" %a in (\'netstat -aon ^| findstr :8080 ^| findstr LISTENING\') do taskkill /f /pid %a"'
  Sleep 1000
!macroend

!macro customInstall
  DetailPrint "Preparing Labryo LIMS engine and shortcuts..."

  ; إزالة أي قواعد حظر (Block) تلقائية ينشئها ويندوز ضد البرنامج على الشبكات العامة (Public) قبل إضافة قواعد السماح
  nsExec::Exec 'netsh advfirewall firewall delete rule name="Labryo LIMS - نظام لابريو لإدارة المختبرات الطبية" dir=in'
  nsExec::Exec 'netsh advfirewall firewall delete rule name="Labryo LIMS Legacy - نظام لابريو للأنظمة القديمة" dir=in'
  nsExec::Exec 'netsh advfirewall firewall delete rule name="LabryoLIMS" dir=in'

  ; فتح منافذ الشبكة المحلية في جدار الحماية (مقيّدة حصراً بـ remoteip=localsubnet / RFC1918 — AUD-90)
  nsExec::Exec 'netsh advfirewall firewall delete rule name="Labryo LIMS LAN Server (8080)"'
  nsExec::Exec 'netsh advfirewall firewall add rule name="Labryo LIMS LAN Server (8080)" dir=in action=allow protocol=TCP localport=8080 profile=private remoteip=localsubnet'
  nsExec::Exec 'netsh advfirewall firewall delete rule name="Labryo LIMS LAN Server Subnet (8080-Fallback)"'
  nsExec::Exec 'netsh advfirewall firewall add rule name="Labryo LIMS LAN Server Subnet (8080-Fallback)" dir=in action=allow protocol=TCP localport=8080,8085,8088,8090,8180,3080,3880 profile=private,public remoteip=localsubnet'
  nsExec::Exec 'netsh advfirewall firewall delete rule name="Labryo Medical Analyzers Listener (5000)"'
  nsExec::Exec 'netsh advfirewall firewall add rule name="Labryo Medical Analyzers Listener (5000)" dir=in action=allow protocol=TCP localport=5000 profile=private remoteip=localsubnet'
  nsExec::Exec 'netsh advfirewall firewall delete rule name="Labryo Medical Analyzers Subnet (5000)"'
  nsExec::Exec 'netsh advfirewall firewall add rule name="Labryo Medical Analyzers Subnet (5000)" dir=in action=allow protocol=TCP localport=5000 profile=private,public remoteip=localsubnet'
  nsExec::Exec 'netsh advfirewall firewall delete rule name="Labryo LIMS LAN Discovery (41234)"'
  nsExec::Exec 'netsh advfirewall firewall add rule name="Labryo LIMS LAN Discovery (41234)" dir=in action=allow protocol=UDP localport=41234 profile=private remoteip=localsubnet'
  nsExec::Exec 'netsh advfirewall firewall delete rule name="Labryo LIMS LAN Discovery Subnet (41234)"'
  nsExec::Exec 'netsh advfirewall firewall add rule name="Labryo LIMS LAN Discovery Subnet (41234)" dir=in action=allow protocol=UDP localport=41234 profile=private,public remoteip=localsubnet'
  ; قواعد دعم تعدد الراوترات والمقويات داخل المختبر (RFC 1918 Private LAN) + منفذ الأجهزة 5000 + قاعدة البرنامج نفسه
  nsExec::Exec 'netsh advfirewall firewall delete rule name="Labryo LIMS Multi-Router LAN (RFC1918)"'
  nsExec::Exec 'netsh advfirewall firewall add rule name="Labryo LIMS Multi-Router LAN (RFC1918)" dir=in action=allow protocol=TCP localport=8080,8085,8088,8090,8180,3080,3880 profile=private,public,domain remoteip=192.168.0.0/16,10.0.0.0/8,172.16.0.0/12,localsubnet'
  nsExec::Exec 'netsh advfirewall firewall delete rule name="Labryo LIMS Multi-Router Analyzers (5000-RFC1918)"'
  nsExec::Exec 'netsh advfirewall firewall add rule name="Labryo LIMS Multi-Router Analyzers (5000-RFC1918)" dir=in action=allow protocol=TCP localport=5000 profile=private,public,domain remoteip=192.168.0.0/16,10.0.0.0/8,172.16.0.0/12,localsubnet'
  nsExec::Exec 'netsh advfirewall firewall delete rule name="Labryo LIMS Multi-Router Discovery (RFC1918)"'
  nsExec::Exec 'netsh advfirewall firewall add rule name="Labryo LIMS Multi-Router Discovery (RFC1918)" dir=in action=allow protocol=UDP localport=41234 profile=private,public,domain remoteip=192.168.0.0/16,10.0.0.0/8,172.16.0.0/12,localsubnet'
  nsExec::Exec 'netsh advfirewall firewall delete rule name="Labryo LIMS Host Program (RFC1918)"'
  nsExec::Exec 'netsh advfirewall firewall add rule name="Labryo LIMS Host Program (RFC1918)" dir=in action=allow program="$INSTDIR\LabryoLIMS.exe" profile=private,public,domain remoteip=192.168.0.0/16,10.0.0.0/8,172.16.0.0/12,localsubnet'

  ; تأكيد عدم المساس بمجلد بيانات المستخدم (%APPDATA%\@lab-manager\desktop\data)
  DetailPrint "Customer database and data directories preserved untouched."

  ; إضافة استثناءات Windows Defender بأمان على الأنظمة التي تدعم Add-MpPreference (Win 8/10/11) مع تخطي صامت على Win 7
  nsExec::Exec 'powershell -NoProfile -ExecutionPolicy Bypass -Command "if (Get-Command Add-MpPreference -ErrorAction SilentlyContinue) { $$exe = Join-Path \"$INSTDIR\" \"LabryoLIMS.exe\"; $$appDataRoot = Join-Path $$env:APPDATA \"@lab-manager\"; try { Add-MpPreference -ExclusionPath \"$INSTDIR\" -ErrorAction SilentlyContinue } catch {}; try { if ($$appDataRoot) { Add-MpPreference -ExclusionPath $$appDataRoot -ErrorAction SilentlyContinue } } catch {}; try { if (Test-Path $$exe) { Add-MpPreference -ExclusionProcess $$exe -ErrorAction SilentlyContinue } } catch {} }"'
!macroend

!macro customUnInstall
  ; عند إلغاء التثبيت: إغلاق العمليات مع الإبقاء التام على بيانات المختبر
  nsExec::Exec 'taskkill /F /IM "LabryoLIMS.exe"'
  nsExec::Exec 'taskkill /F /IM "Labryo LIMS.exe"'
  nsExec::Exec 'taskkill /F /IM "Labryo LIMS Legacy - نظام لابريو للأنظمة القديمة.exe"'
  nsExec::Exec 'taskkill /F /IM "Labryo LIMS - نظام لابريو لإدارة المختبرات الطبية.exe"'
  nsExec::Exec 'cmd.exe /C "for %p in (8080 8085 8088 8090 8180 3080 3880) do for /f \"tokens=5\" %a in (\'netstat -aon ^| findstr :%p ^| findstr LISTENING\') do taskkill /f /pid %a"'
  nsExec::Exec 'powershell -NoProfile -ExecutionPolicy Bypass -Command "if (Get-Command Remove-MpPreference -ErrorAction SilentlyContinue) { $$exe = Join-Path \"$INSTDIR\" \"LabryoLIMS.exe\"; try { Remove-MpPreference -ExclusionPath \"$INSTDIR\" -ErrorAction SilentlyContinue } catch {}; try { Remove-MpPreference -ExclusionProcess $$exe -ErrorAction SilentlyContinue } catch {} }"'
!macroend
