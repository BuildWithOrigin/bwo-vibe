; Included by electron-builder. Claude Desktop runs the app's own program as a bridge (src/main/desktop-bridge.cjs), which would keep it from being replaced or removed:
; the file "maj" asks it to leave, for a few minutes.
!macro askBridgeToLeave
  ${If} ${FileExists} "$APPDATA\BWO Vibe\claude-desktop\acces.json"
    FileOpen $0 "$APPDATA\BWO Vibe\claude-desktop\maj" w
    FileWrite $0 "1"
    FileClose $0
    Sleep 1500
  ${EndIf}
!macroend
!macro customInit
  !insertmacro askBridgeToLeave
!macroend
!macro customUnInit
  !insertmacro askBridgeToLeave
!macroend
