!macro NSIS_HOOK_POSTINSTALL
  ; Apply Tailscale firewall rule for Pixel Mesh Gateway (port 8791)
  IfFileExists "$INSTDIR\pixel-mesh\Allow-Pixel-Firewall.ps1" 0 +3
    nsExec::ExecToStack '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$INSTDIR\pixel-mesh\Allow-Pixel-Firewall.ps1"'
    Goto _fw_done
  IfFileExists "$INSTDIR\resources\pixel-mesh\Allow-Pixel-Firewall.ps1" 0 +2
    nsExec::ExecToStack '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$INSTDIR\resources\pixel-mesh\Allow-Pixel-Firewall.ps1"'
  _fw_done:
  Pop $0
  StrCmp $0 "0" +2
    DetailPrint "Pixel firewall rule could not be applied. Run Allow-Pixel-Firewall.ps1 as Administrator."
  CreateShortCut "$DESKTOP\AI Mesh Controller.lnk" "$INSTDIR\ai-mesh-controller.exe"
!macroend
