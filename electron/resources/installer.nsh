; Additions to the Windows installer (electron-builder.yml, nsis.include).

; While a downloaded update installs, the installer runs silently (/S --updated), so nothing would be
; on screen until the new version starts. This shows a small window for as long as the installer
; runs; it goes away with the installer. An installer run by hand is not silent and never shows it.
;
; --force-run means the app starts again afterwards (Restart now). Without it the app has been quit
; and stays closed (install on quit).
;
; An all-users update runs the installer twice, the second time elevated; only the first one, which
; waits for the second, shows the window.
;
; The window is NSIS's Banner plugin: control 76 is its first line, control 1030 its second, each a
; single line of about 30 characters. The last argument is its title, which has no title bar to show
; it in, but names the window in the taskbar and to screen readers.
!macro customInit
  ${If} ${Silent}
  ${AndIf} ${isUpdated}
  ${AndIfNot} ${UAC_IsInnerInstance}
    ${If} ${isForceRun}
      Banner::show /set 76 "Updating Boxelino to ${VERSION}…" /set 1030 "It will open again when done." "Updating Boxelino"
    ${Else}
      Banner::show /set 76 "Installing Boxelino ${VERSION}…" /set 1030 "" "Installing Boxelino update"
    ${EndIf}
  ${EndIf}
!macroend
