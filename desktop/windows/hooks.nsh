; Installer hooks of Weft.exe (bundle.windows.nsis.installerHooks in tauri.conf.json).
;
; Weft.exe was an Electron app (electron-builder, one click, for the one user) until phase 5a of the rewrite. Its
; Start menu and desktop shortcuts have the names this installer writes, so it goes first. An open one is asked to
; close as ✕ does (its window then writes weft-export.json, which src/moved.rs takes in on the first start) and gets
; 20 s; still open, or its uninstaller failing, stops this installation with a message and changes nothing more.
; Then its own uninstaller runs the way electron-builder runs it on an update (silent, in place, KEEP_APP_DATA): its
; profile folder %APPDATA%\Správy stays. The way back is its installer from the release windows-electron, which finds
; the same profile.
!macro NSIS_HOOK_PREINSTALL
  IfFileExists "$LOCALAPPDATA\Programs\Weft\Uninstall Weft.exe" 0 weft_no_electron
    DetailPrint "Closing the Electron Weft if it is open"
    nsExec::ExecToLog `powershell -NoProfile -ExecutionPolicy Bypass -Command "$$d = Join-Path $$env:LOCALAPPDATA 'Programs\Weft\'; $$p = @(Get-Process -ErrorAction SilentlyContinue | Where-Object { $$_.Path -and $$_.Path.StartsWith($$d, [StringComparison]::OrdinalIgnoreCase) }); if (-not $$p) { exit 0 }; foreach ($$x in $$p) { [void]$$x.CloseMainWindow() }; $$end = (Get-Date).AddSeconds(20); while ((Get-Date) -lt $$end) { if (-not @(Get-Process -Id $$p.Id -ErrorAction SilentlyContinue)) { exit 0 }; Start-Sleep -Milliseconds 300 }; exit 1"`
    Pop $0
    StrCmp $0 "0" 0 weft_electron_open
    DetailPrint "Removing the Electron Weft (its profile stays)"
    ; an uninstaller Windows cannot start sets the error flag and leaves $0 as it was: both are checked
    StrCpy $0 "nespustil sa"
    ClearErrors
    ExecWait '"$LOCALAPPDATA\Programs\Weft\Uninstall Weft.exe" /S /currentuser /KEEP_APP_DATA _?=$LOCALAPPDATA\Programs\Weft' $0
    IfErrors weft_uninstall_failed
    StrCmp $0 "0" 0 weft_uninstall_failed
    Delete "$LOCALAPPDATA\Programs\Weft\Uninstall Weft.exe"
    RMDir "$LOCALAPPDATA\Programs\Weft"
    Goto weft_no_electron
  weft_electron_open:
    MessageBox MB_ICONSTOP "Starý Weft sa nezavrel. Zavri ho a spusti inštaláciu znova." /SD IDOK
    Abort
  weft_uninstall_failed:
    MessageBox MB_ICONSTOP "Starý Weft sa nepodarilo odinštalovať (kód $0). Odinštaluj ho v Nastavenia → Aplikácie a spusti inštaláciu znova." /SD IDOK
    Abort
  weft_no_electron:
!macroend
