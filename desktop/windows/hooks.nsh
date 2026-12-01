; Installer hooks of Weft.exe (bundle.windows.nsis.installerHooks in tauri.conf.json).
;
; Weft.exe was an Electron app (electron-builder, one click, for the one user) until phase 5a of the rewrite. Its
; Start menu and desktop shortcuts have the names this installer writes, so it goes first: its own uninstaller, run
; the way electron-builder runs it on an update (silent, in place, KEEP_APP_DATA). Its profile folder %APPDATA%\Správy
; stays, with weft-export.json if that Electron wrote one (src/moved.rs takes it in on the first start). The way back
; is its installer from the release windows-electron, which finds the same profile.
!macro NSIS_HOOK_PREINSTALL
  IfFileExists "$LOCALAPPDATA\Programs\Weft\Uninstall Weft.exe" 0 weft_no_electron
    DetailPrint "Removing the Electron Weft (its profile stays)"
    ExecWait '"$LOCALAPPDATA\Programs\Weft\Uninstall Weft.exe" /S /currentuser /KEEP_APP_DATA _?=$LOCALAPPDATA\Programs\Weft'
    Delete "$LOCALAPPDATA\Programs\Weft\Uninstall Weft.exe"
    RMDir "$LOCALAPPDATA\Programs\Weft"
  weft_no_electron:
!macroend
