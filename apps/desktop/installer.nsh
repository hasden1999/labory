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

  ; تأكيد عدم المساس بمجلد بيانات المستخدم وتشديد صلاحيات NTFS ACLs على مجلد البيانات والأسرار باستخدام SID المستخدم (AUD-42)
  DetailPrint "Preserving customer database and applying NTFS ACLs to sensitive lab data directories..."
  nsExec::Exec 'powershell -NoProfile -ExecutionPolicy Bypass -Command "$$sid = [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value; if ($$sid -match $\'\AS-1-\d+(?:-\d+)+\z$\') { $$root = Join-Path (Join-Path (Join-Path $$env:APPDATA $\'@lab-manager$\') $\'desktop$\') $\'data$\'; foreach ($$sub in @($\'$\', $\'secrets$\', $\'backups$\', $\'archives$\', $\'whatsapp_auth$\', $\'outbox_media$\')) { $$d = if ($$sub) { Join-Path $$root $$sub } else { $$root }; if (Test-Path -LiteralPath $$d -PathType Container) { $$grants = @($\'*S-1-5-18:(OI)(CI)F$\', $\'*S-1-5-32-544:(OI)(CI)F$\', ($\'*$\' + $$sid + $\':(OI)(CI)F$\')); try { $$ownerSid = (Get-Acl -LiteralPath $$d).GetOwner([System.Security.Principal.SecurityIdentifier]).Value; if ($$ownerSid -match $\'\AS-1-(?:5-21|12-1)(?:-\d+)+\z$\' -and $$ownerSid -ne $$sid) { $$grants += ($\'*$\' + $$ownerSid + $\':(OI)(CI)F$\') } } catch {}; & icacls $$d /inheritance:r /grant:r $$grants | Out-Null } } }"'

  ; 4. فتح منافذ الشبكة المحلية تلقائياً في جدار الحماية (مقيّدة حصراً بالشبكة المحلية remoteip=localsubnet / RFC1918 — AUD-90):
  ;    - الإبقاء على قواعد الشبكة الخاصة (Private) مقيّدة بـ remoteip=localsubnet
  ;    - إضافة قواعد محصورة بالشبكة الفرعية المحلية فقط (remoteip=localsubnet) عبر (private,public)
  ;      لتفادي حجب الربط عند تصنيف شبكة المختبر كـ Public أو شبكة جهاز التحليل المباشر كـ Unidentified Network
  DetailPrint "Configuring Windows Firewall (Private + LocalSubnet + RFC1918) for LAN Multi-PC, Discovery & Medical Analyzer connectivity..."
  ; إزالة أي قواعد حظر (Block) تلقائية ينشئها ويندوز ضد البرنامج على الشبكات العامة (Public) لأن قاعدة Block تتفوق على قواعد السماح وتقطع ربط أجهزة التحليل
  nsExec::Exec 'netsh advfirewall firewall delete rule name="Labryo LIMS - نظام لابريو لإدارة المختبرات الطبية" dir=in'
  nsExec::Exec 'netsh advfirewall firewall delete rule name="Labryo LIMS Legacy - نظام لابريو للأنظمة القديمة" dir=in'
  nsExec::Exec 'netsh advfirewall firewall delete rule name="LabryoLIMS" dir=in'
  nsExec::Exec 'powershell -NoProfile -ExecutionPolicy Bypass -Command "Get-NetFirewallRule -Action Block -ErrorAction SilentlyContinue | Where-Object { $$_.DisplayName -match $\'Labryo|لابريو$\' } | Remove-NetFirewallRule -ErrorAction SilentlyContinue"'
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
  ; قواعد دعم تعدد الراوترات والمقويات داخل المختبر (RFC 1918 Private LAN) + منفذ الأجهزة 5000 + قاعدة البرنامج نفسه لمنع حجب Public/Double-Router
  nsExec::Exec 'netsh advfirewall firewall delete rule name="Labryo LIMS Multi-Router LAN (RFC1918)"'
  nsExec::Exec 'netsh advfirewall firewall add rule name="Labryo LIMS Multi-Router LAN (RFC1918)" dir=in action=allow protocol=TCP localport=8080,8085,8088,8090,8180,3080,3880 profile=private,public,domain remoteip=192.168.0.0/16,10.0.0.0/8,172.16.0.0/12,localsubnet'
  nsExec::Exec 'netsh advfirewall firewall delete rule name="Labryo LIMS Multi-Router Analyzers (5000-RFC1918)"'
  nsExec::Exec 'netsh advfirewall firewall add rule name="Labryo LIMS Multi-Router Analyzers (5000-RFC1918)" dir=in action=allow protocol=TCP localport=5000 profile=private,public,domain remoteip=192.168.0.0/16,10.0.0.0/8,172.16.0.0/12,localsubnet'
  nsExec::Exec 'netsh advfirewall firewall delete rule name="Labryo LIMS Multi-Router Discovery (RFC1918)"'
  nsExec::Exec 'netsh advfirewall firewall add rule name="Labryo LIMS Multi-Router Discovery (RFC1918)" dir=in action=allow protocol=UDP localport=41234 profile=private,public,domain remoteip=192.168.0.0/16,10.0.0.0/8,172.16.0.0/12,localsubnet'
  nsExec::Exec 'netsh advfirewall firewall delete rule name="Labryo LIMS Host Program (RFC1918)"'
  nsExec::Exec 'netsh advfirewall firewall add rule name="Labryo LIMS Host Program (RFC1918)" dir=in action=allow program="$INSTDIR\Labryo LIMS - نظام لابريو لإدارة المختبرات الطبية.exe" profile=private,public,domain remoteip=192.168.0.0/16,10.0.0.0/8,172.16.0.0/12,localsubnet'
  ; 5. إنشاء مهمة إقلاع ويندوز موثوقة (Task Scheduler) للتشغيل التلقائي بعد انقطاع الكهرباء مع تأخير 30 ثانية واسترداد ذاتي (AUD-21)
  DetailPrint "Registering Windows Task Scheduler auto-start task (LabryoLIMSAutoStart)..."
  nsExec::Exec 'powershell -NoProfile -ExecutionPolicy Bypass -Command "$$exe = Join-Path \"$INSTDIR\" \"Labryo LIMS - نظام لابريو لإدارة المختبرات الطبية.exe\"; if (-not (Test-Path $$exe)) { $$exe = (Get-ChildItem -Path \"$INSTDIR\" -Filter \"*Labryo*.exe\" -File -ErrorAction SilentlyContinue | Select-Object -First 1).FullName }; if ($$exe -and (Test-Path $$exe)) { $$action = New-ScheduledTaskAction -Execute $$exe -Argument \"--hidden\"; $$t1 = New-ScheduledTaskTrigger -AtStartup; $$t1.Delay = \"PT30S\"; $$t2 = New-ScheduledTaskTrigger -AtLogOn; $$t2.Delay = \"PT10S\"; $$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -MultipleInstances IgnoreNew; Register-ScheduledTask -TaskName \"LabryoLIMSAutoStart\" -Action $$action -Trigger @($$t1,$$t2) -Settings $$settings -Description \"Labryo LIMS 24/7 Server Auto-Start\" -Force -ErrorAction SilentlyContinue | Out-Null }"'
  nsExec::Exec 'powershell -NoProfile -Command "$$legacy = Join-Path $$env:APPDATA \"Microsoft\Windows\Start Menu\Programs\Startup\Labryo_LIMS.url\"; if (Test-Path $$legacy) { Remove-Item $$legacy -Force -ErrorAction SilentlyContinue }"'
  ; 6. إضافة استثناءات Windows Defender تلقائياً لتسريع الإقلاع البارد وفتح البرنامج (تجنب فحص آلاف ملفات standalone/node_modules عند كل تشغيل)
  DetailPrint "Configuring Windows Defender exclusions for fast cold startup..."
  nsExec::Exec 'powershell -NoProfile -ExecutionPolicy Bypass -Command "$$exe = Join-Path \"$INSTDIR\" \"Labryo LIMS - نظام لابريو لإدارة المختبرات الطبية.exe\"; if (-not (Test-Path -LiteralPath $$exe)) { $$found = Get-ChildItem -LiteralPath \"$INSTDIR\" -Filter \"*Labryo*.exe\" -File -ErrorAction SilentlyContinue | Where-Object { $$_.Name -notlike \"Uninstall*\" } | Select-Object -First 1; if ($$found) { $$exe = $$found.FullName } }; $$appDataRoot = Join-Path $$env:APPDATA \"@lab-manager\"; try { Add-MpPreference -ExclusionPath \"$INSTDIR\" -ErrorAction SilentlyContinue } catch {}; try { if ($$appDataRoot) { Add-MpPreference -ExclusionPath $$appDataRoot -ErrorAction SilentlyContinue } } catch {}; try { if ($$exe) { Add-MpPreference -ExclusionProcess $$exe -ErrorAction SilentlyContinue } } catch {}"'
!macroend

!macro customUnInstall
  ; عند إلغاء التثبيت: إغلاق العمليات (شاملاً ELECTRON_RUN_AS_NODE=1 والمنفذ 8080 والمنافذ الاحتياطية) والخدمات ومهمة الإقلاع مع الإبقاء التام على بيانات المختبر
  nsExec::Exec 'schtasks /Delete /TN "LabryoLIMSAutoStart" /F'
  nsExec::Exec 'netsh advfirewall firewall delete rule name="Labryo LIMS Multi-Router LAN (RFC1918)"'
  nsExec::Exec 'netsh advfirewall firewall delete rule name="Labryo LIMS Multi-Router Analyzers (5000-RFC1918)"'
  nsExec::Exec 'netsh advfirewall firewall delete rule name="Labryo LIMS Multi-Router Discovery (RFC1918)"'
  nsExec::Exec 'netsh advfirewall firewall delete rule name="Labryo LIMS Host Program (RFC1918)"'
  nsExec::Exec 'taskkill /F /T /IM "Labryo LIMS - نظام لابريو لإدارة المختبرات الطبية.exe"'
  nsExec::Exec 'taskkill /F /T /IM "Labryo LIMS Legacy - نظام لابريو للأنظمة القديمة.exe"'
  nsExec::Exec 'taskkill /F /T /IM "LabryoLIMS.exe"'
  nsExec::Exec 'powershell -NoProfile -Command "netstat -ano -p tcp | ForEach-Object { if ($$_ -match $\':8080\s+.*LISTENING\s+(\d+)$\') { Stop-Process -Id $$Matches[1] -Force -ErrorAction SilentlyContinue } }"'
  nsExec::Exec 'powershell -NoProfile -Command "netstat -ano -p tcp | ForEach-Object { if ($$_ -match $\':(8085|8088|8090|8180|3080|3880)\s+.*LISTENING\s+(\d+)$\') { Stop-Process -Id $$Matches[2] -Force -ErrorAction SilentlyContinue } }"'
  nsExec::Exec 'powershell -NoProfile -Command "Get-Process -Name node -ErrorAction SilentlyContinue | Where-Object { $$_.Path -like $\'*\resources\engine\*$\' } | Stop-Process -Force -ErrorAction SilentlyContinue"'
  nsExec::Exec 'powershell -NoProfile -Command "Get-Service -Name LabryoLIMS, LabryoService, LabManager -ErrorAction SilentlyContinue | Where-Object { $$_.Status -eq \"Running\" } | Stop-Service -Force -ErrorAction SilentlyContinue"'
  ; تنظيف استثناءات مجلد التثبيت والملف التنفيذي من Windows Defender عند إلغاء التثبيت (مع الإبقاء على بيانات المختبر سليمة)
  nsExec::Exec 'powershell -NoProfile -ExecutionPolicy Bypass -Command "$$exe = Join-Path \"$INSTDIR\" \"Labryo LIMS - نظام لابريو لإدارة المختبرات الطبية.exe\"; try { Remove-MpPreference -ExclusionPath \"$INSTDIR\" -ErrorAction SilentlyContinue } catch {}; try { Remove-MpPreference -ExclusionProcess $$exe -ErrorAction SilentlyContinue } catch {}"'
!macroend
