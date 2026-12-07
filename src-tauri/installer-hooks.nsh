!macro NSIS_HOOK_POSTINSTALL
  ; The script creates a rule for the Pixel IP and the Tailscale address only.
  nsExec::ExecToStack '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$INSTDIR\resources\pixel-mesh\Allow-Pixel-Firewall.ps1"'
  Pop $0
  StrCmp $0 "0" +2
    DetailPrint "Pixel firewall rule could not be applied. Run Allow-Pixel-Firewall.ps1 as Administrator."
  CreateShortCut "$DESKTOP\AI Mesh Controller.lnk" "$INSTDIR\ai-mesh-controller.exe"
!macroend
