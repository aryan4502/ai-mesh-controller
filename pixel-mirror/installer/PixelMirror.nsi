Unicode True
!include "MUI2.nsh"

!ifndef APP_EXE
  !error "Pass /DAPP_EXE=<path to pixel-mirror.exe>"
!endif
!ifndef VENDOR_DIR
  !error "Pass /DVENDOR_DIR=<path to vendor/scrcpy>"
!endif
!ifndef WEBVIEW_DLL
  !error "Pass /DWEBVIEW_DLL=<path to WebView2Loader.dll>"
!endif
!ifndef RELEASE_DIR
  !error "Pass /DRELEASE_DIR=<output directory>"
!endif

Name "Pixel Mirror"
OutFile "${RELEASE_DIR}\Pixel Mirror 0.1.0 Setup.exe"
InstallDir "$LOCALAPPDATA\Programs\Pixel Mirror"
RequestExecutionLevel user
SetCompressor /SOLID lzma
Icon "..\src-tauri\icons\icon.ico"
UninstallIcon "..\src-tauri\icons\icon.ico"

!define MUI_ABORTWARNING
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

Section "Pixel Mirror"
  SetOutPath "$INSTDIR"
  File "${APP_EXE}"
  File "${WEBVIEW_DLL}"
  File "..\src-tauri\icons\icon.ico"
  SetOutPath "$INSTDIR\scrcpy"
  File /r "${VENDOR_DIR}\*.*"
  SetOutPath "$INSTDIR"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  CreateDirectory "$SMPROGRAMS\Pixel Mirror"
  CreateShortCut "$SMPROGRAMS\Pixel Mirror\Pixel Mirror.lnk" "$INSTDIR\pixel-mirror.exe" "" "$INSTDIR\icon.ico"
  CreateShortCut "$SMPROGRAMS\Pixel Mirror\Uninstall.lnk" "$INSTDIR\Uninstall.exe"
  CreateShortCut "$DESKTOP\Pixel Mirror.lnk" "$INSTDIR\pixel-mirror.exe" "" "$INSTDIR\icon.ico"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\PixelMirror" "DisplayName" "Pixel Mirror"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\PixelMirror" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\PixelMirror" "DisplayIcon" "$INSTDIR\icon.ico"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\PixelMirror" "DisplayVersion" "0.1.0"
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\PixelMirror" "NoModify" 1
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\PixelMirror" "NoRepair" 1
SectionEnd

Section "Uninstall"
  Delete "$DESKTOP\Pixel Mirror.lnk"
  RMDir /r "$SMPROGRAMS\Pixel Mirror"
  Delete "$INSTDIR\pixel-mirror.exe"
  Delete "$INSTDIR\WebView2Loader.dll"
  Delete "$INSTDIR\icon.ico"
  RMDir /r "$INSTDIR\scrcpy"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\PixelMirror"
SectionEnd
