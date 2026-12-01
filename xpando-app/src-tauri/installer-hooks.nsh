; Runs inside the NSIS installer and uninstaller. The engine runs as its own process
; (xpando-engine.exe) and would keep its file locked, so stop it before files are replaced.
; The engine is a daemon with worker processes and the daemon can start a worker again
; right after one is killed, and Windows lets go of an exe a moment after its process ends
; (a virus scanner may also still be looking at it). So kill the whole tree a few times with
; short waits in between; a single kill can leave the file locked and show a Retry prompt.
!macro XPANDO_STOP_ENGINE
  nsExec::Exec 'taskkill /F /T /IM xpando-engine.exe'
  Sleep 1000
  nsExec::Exec 'taskkill /F /T /IM xpando-engine.exe'
  Sleep 1000
  nsExec::Exec 'taskkill /F /T /IM xpando-engine.exe'
  Sleep 1000
!macroend

!macro NSIS_HOOK_PREINSTALL
  !insertmacro XPANDO_STOP_ENGINE
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  !insertmacro XPANDO_STOP_ENGINE
!macroend
