; Runs inside the NSIS installer and uninstaller. The engine runs as its own process
; (xpando-engine.exe) and would keep its file locked, so stop it before files are replaced.
; Windows lets go of an exe a moment after its process ends (a virus scanner may also still be
; looking at it), so wait briefly; without it the first copy can fail with a Retry prompt.
!macro NSIS_HOOK_PREINSTALL
  nsExec::Exec 'taskkill /F /IM xpando-engine.exe'
  Sleep 2000
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  nsExec::Exec 'taskkill /F /IM xpando-engine.exe'
  Sleep 2000
!macroend
