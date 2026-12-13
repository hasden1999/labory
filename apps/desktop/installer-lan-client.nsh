; ==============================================================================
; Labryo LIMS LAN Thin Client - Custom NSIS Installer Script
; يثبّت عميل الشبكة المحلي فقط دون المساس بالخادم الرئيسي أو قاعدة البيانات أو المنفذ 8080
; ==============================================================================

!macro customInit
  ; إغلاق أي نسخة شغالة من عميل الشبكة فقط (دون لمس تطبيق السيرفر الرئيسي)
  DetailPrint "Closing running instances of Labryo LIMS Client..."
  nsExec::Exec 'taskkill /F /T /IM "LabryoClient.exe"'
  Sleep 500
!macroend

!macro customInstall
  DetailPrint "Configuring LAN Discovery & Multi-Router RFC1918 firewall rules..."
  ; إزالة أي قواعد حظر (Block) تلقائية ينشئها ويندوز ضد عميل الشبكة على الشبكات العامة (Public)
  nsExec::Exec 'netsh advfirewall firewall delete rule name="LabryoClient" dir=in'
  nsExec::Exec 'netsh advfirewall firewall delete rule name="Labryo LIMS Client" dir=in'
  ; فتح منفذ اكتشاف السيرفر UDP 41234 + سماح لبرنامج LabryoClient.exe عبر كافة نطاقات الشبكات الداخلية الخاصة (RFC 1918)
  nsExec::Exec 'netsh advfirewall firewall delete rule name="Labryo LIMS Client Discovery (41234)"'
  nsExec::Exec 'netsh advfirewall firewall add rule name="Labryo LIMS Client Discovery (41234)" dir=in action=allow protocol=UDP localport=41234 profile=private,public,domain remoteip=192.168.0.0/16,10.0.0.0/8,172.16.0.0/12,localsubnet'
  nsExec::Exec 'netsh advfirewall firewall delete rule name="Labryo LIMS Client Program (RFC1918)"'
  nsExec::Exec 'netsh advfirewall firewall add rule name="Labryo LIMS Client Program (RFC1918)" dir=in action=allow program="$INSTDIR\LabryoClient.exe" profile=private,public,domain remoteip=192.168.0.0/16,10.0.0.0/8,172.16.0.0/12,localsubnet'
  DetailPrint "Labryo LIMS Thin Client installed cleanly (preserves pairing & lan-client.json)."
  ; إضافة استثناءات Windows Defender لعميل الشبكة لتسريع الإقلاع البارد على الحاسبات الفرعية
  nsExec::Exec 'powershell -NoProfile -ExecutionPolicy Bypass -Command "$$exe = Join-Path \"$INSTDIR\" \"LabryoClient.exe\"; $$clientData = Join-Path $$env:APPDATA \"Labryo LIMS Client\"; try { Add-MpPreference -ExclusionPath \"$INSTDIR\" -ErrorAction SilentlyContinue } catch {}; try { if ($$clientData) { Add-MpPreference -ExclusionPath $$clientData -ErrorAction SilentlyContinue } } catch {}; try { Add-MpPreference -ExclusionProcess $$exe -ErrorAction SilentlyContinue } } catch {}"'
!macroend

!macro customUnInstall
  nsExec::Exec 'taskkill /F /T /IM "LabryoClient.exe"'
  nsExec::Exec 'netsh advfirewall firewall delete rule name="Labryo LIMS Client Discovery (41234)"'
  nsExec::Exec 'netsh advfirewall firewall delete rule name="Labryo LIMS Client Program (RFC1918)"'
  nsExec::Exec 'powershell -NoProfile -ExecutionPolicy Bypass -Command "$$exe = Join-Path \"$INSTDIR\" \"LabryoClient.exe\"; try { Remove-MpPreference -ExclusionPath \"$INSTDIR\" -ErrorAction SilentlyContinue } catch {}; try { Remove-MpPreference -ExclusionProcess $$exe -ErrorAction SilentlyContinue } catch {}"'
!macroend
