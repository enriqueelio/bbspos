Option Explicit

Dim fso, shell, baseDir, root, app, mode, filter, scriptName, logPath, cmd

Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")

If WScript.Arguments.Count < 2 Then
    WScript.Quit 2
End If

app = LCase(WScript.Arguments(0))
mode = LCase(WScript.Arguments(1))

baseDir = fso.GetParentFolderName(WScript.ScriptFullName)
root = fso.GetParentFolderName(baseDir)

Select Case app
    Case "store":  filter = "@bbspos/store"
    Case "admin":  filter = "@bbspos/admin"
    Case "cajero": filter = "@bbspos/cajero"
    Case "mesero": filter = "@bbspos/mesero"
    Case Else:     WScript.Quit 3
End Select

If mode = "prod" Then
    scriptName = "start"
Else
    scriptName = "dev"
End If

If WScript.Arguments.Count >= 3 And Len(WScript.Arguments(2)) > 0 Then
    logPath = WScript.Arguments(2)
Else
    If mode = "prod" Then
        logPath = fso.BuildPath(shell.ExpandEnvironmentStrings("%TEMP%"), "bbspos-" & app & "-prod.log")
    Else
        logPath = fso.BuildPath(shell.ExpandEnvironmentStrings("%TEMP%"), "bbspos-" & app & ".log")
    End If
End If

shell.CurrentDirectory = root
cmd = "cmd /d /s /c ""cd /d """ & root & """ && corepack pnpm --filter " & filter & " " & scriptName & " >> """ & logPath & """ 2>&1"""
shell.Run cmd, 0, False
