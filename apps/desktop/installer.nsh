; ==============================================================================
; Labryo LIMS - Custom NSIS Installer Script
; يضمن إغلاق التطبيق والخدمات بأمان ومنع الملفات المقفلة وحماية بيانات المستخدم
; ==============================================================================

!macro customInit
  ; 0. التحقق الصارم من متطلبات النظام الأساسية (معمارية 64-bit وإصدار ويندوز 10 فما فوق)
  ${IfNot} ${RunningX64}
    MessageBox MB_ICONSTOP|MB_OK "عذراً، هذا الإصدار يتطلب نظام تشغيل ويندوز بمعمارية 64-bit.$\r$\n$\r$\nللأنظمة بمعمارية 32-bit، يرجى استخدام نسخة (Labryo Legacy Edition) المخصصة لذلك."
    Abort
  ${EndIf}

  ${IfNot} ${AtLeastWin10}
    MessageBox MB_ICONSTOP|MB_OK "عذراً، هذا الإصدار يتطلب نظام Windows 10 أو أحدث.$\r$\n$\r$\nلتشغيل النظام على Windows 7 أو Windows 8، يرجى تثبيت نسخة (Labryo Legacy Edition) المخصصة للأنظمة القديمة."
    Abort
  ${EndIf}

  ; 1. إغلاق أي نسخة شغالة من التطبيق (شاملاً العملية الفرعية ELECTRON_RUN_AS_NODE=1) فوراً قبل بدء الاستبدال
  DetailPrint "Checking and closing running instances of Labryo LIMS..."
  nsExec::Exec 'taskkill /F /T /IM "Labryo LIMS - نظام لابريو لإدارة المختبرات الطبية.exe"'
  nsExec::Exec 'taskkill /F /T /IM "Labryo LIMS Legacy - نظام لابريو للأنظمة القديمة.exe"'
  nsExec::Exec 'taskkill /F /T /IM "مختبر الرضا - إدارة المختبرات الطبية.exe"'
  nsExec::Exec 'taskkill /F /T /IM "LabryoLIMS.exe"'
  nsExec::Exec 'taskkill /F /T /IM "Labryo.exe"'

  ; 2. تحرير منفذ الخادم المحلي والمنافذ الاحتياطية وإيقاف أي عملية محرك قديمة (ترقية آمنة من الإصدارات السابقة)
  DetailPrint "Stopping internal backend engine processes by port..."
  nsExec::Exec 'powershell -NoProfile -Command "netstat -ano -p tcp | ForEach-Object { if ($$_ -match $\':8080\s+.*LISTENING\s+(\d+)$\') { Stop-Process -Id $$Matches[1] -Force -ErrorAction SilentlyContinue } }"'
  nsExec::Exec 'powershell -NoProfile -Command "netstat -ano -p tcp | ForEach-Object { if ($$_ -match $\':(8085|8088|8090|8180|3080|3880)\s+.*LISTENING\s+(\d+)$\') { Stop-Process -Id $$Matches[2] -Force -ErrorAction SilentlyContinue } }"'
  nsExec::Exec 'powershell -NoProfile -Command "Get-Process -Name node -ErrorAction SilentlyContinue | Where-Object { $$_.Path -like $\'*\resources\engine\*$\' } | Stop-Process -Force -ErrorAction SilentlyContinue"'
  
  ; 3. إيقاف أي خدمة ويندوز مرتبطة بالنظام بأمان في حال كانت قيد التشغيل
  DetailPrint "Stopping Windows Services if running..."
  nsExec::Exec 'powershell -NoProfile -Command "Get-Service -Name LabryoLIMS, LabryoService, LabManager -ErrorAction SilentlyContinue | Where-Object { $$_.Status -eq \"Running\" } | Stop-Service -Force -ErrorAction SilentlyContinue"'

  ; مهلة ثانية واحدة للتأكد من تحرير كافة مقابض الملفات (File Handles) في الويندوز
  Sleep 1000
!macroend

!macro customInstall
  DetailPrint "Updating application shortcuts and registry..."
  
  ; تشغيل خدمة الويندوز إن كانت مثبتة ومضبوطة للعمل التلقائي
  DetailPrint "Starting active Windows Services if installed..."
  nsExec::Exec 'powershell -NoProfile -Command "Get-Service -Name LabryoLIMS, LabryoService, LabManager -ErrorAction SilentlyContinue | Where-Object { $$_.StartType -ne \"Disabled\" } | Start-Service -ErrorAction SilentlyContinue"'

  ; تأكيد عدم المساس بمجلد بيانات المستخدم (%APPDATA%\@lab-manager\desktop\data)
  ; تأكيد عدم المساس بمجلد بيانات المستخدم (%APPDATA%\@lab-manager\desktop\data)
  DetailPrint "Customer database and data directories preserved untouched."

  ; 4. فتح منافذ الشبكة المحلية تلقائياً في جدار الحماية:
  ;    - الإبقاء على قواعد الشبكة الخاصة (Private) الأساسية
  ;    - إضافة قواعد محصورة بالشبكة الفرعية المحلية فقط (remoteip=localsubnet) عبر (private,public)
  ;      لتفادي حجب الربط عند تصنيف شبكة المختبر كـ Public أو شبكة جهاز التحليل المباشر كـ Unidentified Network
  DetailPrint "Configuring Windows Firewall (Private + LocalSubnet) for LAN Multi-PC, Discovery & Medical Analyzer connectivity..."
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
!macroend

!macro customUnInstall
  ; عند إلغاء التثبيت: إغلاق العمليات (شاملاً ELECTRON_RUN_AS_NODE=1 والمنفذ 8080 والمنافذ الاحتياطية) والخدمات مع الإبقاء التام على بيانات المختبر
  nsExec::Exec 'taskkill /F /T /IM "Labryo LIMS - نظام لابريو لإدارة المختبرات الطبية.exe"'
  nsExec::Exec 'taskkill /F /T /IM "Labryo LIMS Legacy - نظام لابريو للأنظمة القديمة.exe"'
  nsExec::Exec 'taskkill /F /T /IM "LabryoLIMS.exe"'
  nsExec::Exec 'powershell -NoProfile -Command "netstat -ano -p tcp | ForEach-Object { if ($$_ -match $\':8080\s+.*LISTENING\s+(\d+)$\') { Stop-Process -Id $$Matches[1] -Force -ErrorAction SilentlyContinue } }"'
  nsExec::Exec 'powershell -NoProfile -Command "netstat -ano -p tcp | ForEach-Object { if ($$_ -match $\':(8085|8088|8090|8180|3080|3880)\s+.*LISTENING\s+(\d+)$\') { Stop-Process -Id $$Matches[2] -Force -ErrorAction SilentlyContinue } }"'
  nsExec::Exec 'powershell -NoProfile -Command "Get-Process -Name node -ErrorAction SilentlyContinue | Where-Object { $$_.Path -like $\'*\resources\engine\*$\' } | Stop-Process -Force -ErrorAction SilentlyContinue"'
  nsExec::Exec 'powershell -NoProfile -Command "Get-Service -Name LabryoLIMS, LabryoService, LabManager -ErrorAction SilentlyContinue | Where-Object { $$_.Status -eq \"Running\" } | Stop-Service -Force -ErrorAction SilentlyContinue"'
!macroend
