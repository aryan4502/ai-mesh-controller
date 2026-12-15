!macro NSIS_HOOK_PREINSTALL
  ; Ensure any running instance is stopped before upgrading binaries
  nsExec::ExecToStack '"$SYSDIR\taskkill.exe" /F /T /IM ai-mesh-controller.exe'
  Pop $0
  Sleep 600
!macroend

!macro NSIS_HOOK_POSTINSTALL
  ; Allow incoming Tailscale / local phone connections to Windows Storage port 8791
  nsExec::ExecToStack '"$SYSDIR\netsh.exe" advfirewall firewall delete rule name="AI-Mesh-Storage-8791"'
  Pop $0
  nsExec::ExecToStack '"$SYSDIR\netsh.exe" advfirewall firewall add rule name="AI-Mesh-Storage-8791" dir=in action=allow program="$INSTDIR\ai-mesh-controller.exe" protocol=TCP localport=8791 profile=any'
  Pop $0
  CreateShortCut "$DESKTOP\AI Mesh Controller.lnk" "$INSTDIR\ai-mesh-controller.exe"
!macroend
