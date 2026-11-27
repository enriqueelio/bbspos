Option Explicit

Dim fso, shell, baseDir, scriptPath, logDir, logPath, cmd

Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")

baseDir = fso.GetParentFolderName(WScript.ScriptFullName)
scriptPath = fso.BuildPath(baseDir, "bbspos-tray.ps1")

logDir = fso.BuildPath(shell.ExpandEnvironmentStrings("%LOCALAPPDATA%"), "bbspos")
If Not fso.FolderExists(logDir) Then fso.CreateFolder(logDir)
logPath = fso.BuildPath(logDir, "tray-error.log")

If Not fso.FileExists(scriptPath) Then
    MsgBox "No se encontro bbspos-tray.ps1 en:" & vbCrLf & baseDir, 16, "BBSPOS"
    WScript.Quit 1
End If

shell.CurrentDirectory = baseDir
cmd = "cmd /c powershell.exe -NoProfile -ExecutionPolicy Bypass -Sta -File """ & scriptPath & """ > """ & logPath & """ 2>&1"
shell.Run cmd, 0, False
