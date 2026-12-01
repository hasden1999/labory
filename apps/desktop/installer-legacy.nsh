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

  ; فتح منافذ الشبكة المحلية في جدار الحماية (قواعد Private الأساسية + قواعد remoteip=localsubnet عبر private,public لتفادي حجب Public/Unidentified)
  nsExec::Exec 'netsh advfirewall firewall delete rule name="Labryo LIMS LAN Server (8080)"'
  nsExec::Exec 'netsh advfirewall firewall add rule name="Labryo LIMS LAN Server (8080)" dir=in action=allow protocol=TCP localport=8080 profile=private'
  nsExec::Exec 'netsh advfirewall firewall delete rule name="Labryo LIMS LAN Server Subnet (8080-Fallback)"'
  nsExec::Exec 'netsh advfirewall firewall add rule name="Labryo LIMS LAN Server Subnet (8080-Fallback)" dir=in action=allow protocol=TCP localport=8080,8085,8088,8090,8180,3080,3880 profile=private,public remoteip=localsubnet'
  nsExec::Exec 'netsh advfirewall firewall delete rule name="Labryo Medical Analyzers Listener (5000)"'
  nsExec::Exec 'netsh advfirewall firewall add rule name="Labryo Medical Analyzers Listener (5000)" dir=in action=allow protocol=TCP localport=5000 profile=private'
  nsExec::Exec 'netsh advfirewall firewall delete rule name="Labryo Medical Analyzers Subnet (5000)"'
  nsExec::Exec 'netsh advfirewall firewall add rule name="Labryo Medical Analyzers Subnet (5000)" dir=in action=allow protocol=TCP localport=5000 profile=private,public remoteip=localsubnet'
  nsExec::Exec 'netsh advfirewall firewall delete rule name="Labryo LIMS LAN Discovery (41234)"'
  nsExec::Exec 'netsh advfirewall firewall add rule name="Labryo LIMS LAN Discovery (41234)" dir=in action=allow protocol=UDP localport=41234 profile=private'
  nsExec::Exec 'netsh advfirewall firewall delete rule name="Labryo LIMS LAN Discovery Subnet (41234)"'
  nsExec::Exec 'netsh advfirewall firewall add rule name="Labryo LIMS LAN Discovery Subnet (41234)" dir=in action=allow protocol=UDP localport=41234 profile=private,public remoteip=localsubnet'

  ; تأكيد عدم المساس بمجلد بيانات المستخدم (%APPDATA%\@lab-manager\desktop\data)
  DetailPrint "Customer database and data directories preserved untouched."
!macroend

!macro customUnInstall
  ; عند إلغاء التثبيت: إغلاق العمليات مع الإبقاء التام على بيانات المختبر
  nsExec::Exec 'taskkill /F /IM "LabryoLIMS.exe"'
  nsExec::Exec 'taskkill /F /IM "Labryo LIMS.exe"'
  nsExec::Exec 'taskkill /F /IM "Labryo LIMS Legacy - نظام لابريو للأنظمة القديمة.exe"'
  nsExec::Exec 'taskkill /F /IM "Labryo LIMS - نظام لابريو لإدارة المختبرات الطبية.exe"'
  nsExec::Exec 'cmd.exe /C "for %p in (8080 8085 8088 8090 8180 3080 3880) do for /f \"tokens=5\" %a in (\'netstat -aon ^| findstr :%p ^| findstr LISTENING\') do taskkill /f /pid %a"'
!macroend
