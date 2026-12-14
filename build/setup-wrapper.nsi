; Single-file ORBIT installer: unpacks the ORBIT Setup wizard to a temp folder, runs it, cleans up.
; Built by scripts/build-setup.mjs with: makensis /DVERSION=x.y.z /DSRC=<setup folder> /DOUT=<exe> /DICON=<ico>
Unicode true
SetCompressor /SOLID lzma
SetCompressorDictSize 64

Name "ORBIT ${VERSION}"
Caption "ORBIT Setup"
OutFile "${OUT}"
Icon "${ICON}"
RequestExecutionLevel user
ShowInstDetails nevershow
AutoCloseWindow true
BrandingText "ORBIT ${VERSION}"
SubCaption 3 " "

VIProductVersion "${VERSION}.0"
VIAddVersionKey "ProductName" "ORBIT"
VIAddVersionKey "FileDescription" "ORBIT Setup"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "ProductVersion" "${VERSION}"
VIAddVersionKey "CompanyName" "ORBIT"
VIAddVersionKey "LegalCopyright" "ORBIT"

Page instfiles

Section
  DetailPrint "Preparing ORBIT Setup..."
  InitPluginsDir
  SetOutPath "$PLUGINSDIR\setup"
  File /r "${SRC}\*.*"
  HideWindow
  ExecWait '"$PLUGINSDIR\setup\ORBIT Setup.exe"' $0
  ; $PLUGINSDIR (and the unpacked wizard) is deleted automatically when this exits.
  SetOutPath "$TEMP"
SectionEnd
