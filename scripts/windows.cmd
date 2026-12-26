@echo off
where cl >nul 2>nul
if errorlevel 1 (
  for /f "usebackq tokens=*" %%i in (`"%ProgramFiles(x86)%\Microsoft Visual Studio\Installer\vswhere.exe" -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath`) do call "%%i\Common7\Tools\VsDevCmd.bat" -arch=x64
)
cl /nologo /EHsc /std:c++20 /O2 /DSPAN_AUDIO native\windows.cpp /Fo:dist\input.obj /Fe:dist\input.exe user32.lib dwmapi.lib shell32.lib ole32.lib oleacc.lib oleaut32.lib uuid.lib
