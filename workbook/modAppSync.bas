Attribute VB_Name = "modAppSync"
'==============================================================================
' modAppSync: copies entries made in the Leo-Ahema app/website into tblEntries.
'
' - Run SyncFromApp (button "Sync from app", or Alt+F8). It also runs quietly
'   when the workbook opens, once the sync key has been entered.
' - Each app entry is written once, identified by its reference in the
'   "App Ref" column. If the owner corrects an entry in the app, the same row
'   is updated; if the owner voids it, the row is removed.
' - The workbook is saved BEFORE the app is told the entries were copied, so
'   nothing is lost if Excel closes unexpectedly.
' - The sync key (made on the app's "Excel workbook" page) can only read entries
'   and mark them as copied. It is kept on a hidden sheet in this workbook.
'==============================================================================
Option Explicit

Private Const API_URL As String = "https://zpkavnrffeolryyuasmd.supabase.co/rest/v1/rpc/"
Private Const API_KEY As String = "sb_publishable_FErYkE4DLVBWntsYkIo9uw_49v_ZbHN"   ' public key, safe to share
Private Const KEY_SHEET As String = "AppSyncKey"
Private Const LOG_SHEET As String = "App Sync Log"
Private Const REF_COL As String = "App Ref"
Private Const BATCH As Long = 200

Public Sub Auto_Open()
    ' Runs when the workbook is opened. Quiet: no message unless something was copied.
    If Len(GetSyncKey()) = 0 Then Exit Sub
    On Error Resume Next
    RunSync True
End Sub

Public Sub SyncFromApp()
    RunSync False
End Sub

Public Sub ChangeSyncKey()
    Dim k As String
    k = Trim$(InputBox("Paste the workbook sync key from the app (Owner > Excel workbook).", "Leo-Ahema app sync key"))
    If Len(k) = 0 Then Exit Sub
    SaveSyncKey k
    MsgBox "Sync key saved. Press Sync from app to copy entries.", vbInformation
End Sub

Private Sub RunSync(ByVal quiet As Boolean)
    Dim key As String, body As String, lines() As String, f() As String
    Dim lo As ListObject, added As Long, updated As Long, removed As Long, rounds As Long
    Dim acks As String, i As Long, prevCalc As Long, errMsg As String

    key = GetSyncKey()
    If Len(key) = 0 Then
        If quiet Then Exit Sub
        ChangeSyncKey
        key = GetSyncKey()
        If Len(key) = 0 Then Exit Sub
    End If

    Set lo = ThisWorkbook.Worksheets("Records").ListObjects("tblEntries")
    EnsureRefColumn lo

    prevCalc = Application.Calculation
    Application.ScreenUpdating = False
    Application.EnableEvents = False
    Application.Calculation = xlCalculationManual
    On Error GoTo Failed

    Do
        rounds = rounds + 1
        body = CallApi("workbook_sync_pull", "{""p_key"":""" & key & """,""p_limit"":" & BATCH & "}", errMsg)
        If Len(errMsg) > 0 Then GoTo Failed
        If Len(body) = 0 Then Exit Do

        acks = ""
        lines = Split(body, vbLf)
        For i = LBound(lines) To UBound(lines)
            If Len(lines(i)) > 0 Then
                f = Split(lines(i), vbTab)
                If UBound(f) >= 12 Then
                    Select Case ApplyEntry(lo, f)
                        Case 1: added = added + 1
                        Case 2: updated = updated + 1
                        Case 3: removed = removed + 1
                    End Select
                    acks = acks & IIf(Len(acks) > 0, ",", "") & f(0) & ":" & f(1)
                    WriteLog f
                End If
            End If
        Next i

        ' Save first, then tell the app these entries are safely in the workbook.
        Application.Calculation = prevCalc
        SortEntries lo
        ThisWorkbook.Save
        If Len(acks) > 0 Then
            CallApi "workbook_sync_ack", "{""p_key"":""" & key & """,""p_items"":""" & acks & """}", errMsg
            If Len(errMsg) > 0 Then GoTo Failed
        End If
        Application.Calculation = xlCalculationManual
    Loop While rounds < 25

    Application.Calculation = prevCalc
    Application.EnableEvents = True
    Application.ScreenUpdating = True
    If Not quiet Or added + updated + removed > 0 Then
        MsgBox "Sync from app finished." & vbCrLf & vbCrLf & _
               "New entries added: " & added & vbCrLf & _
               "Corrected entries updated: " & updated & vbCrLf & _
               "Voided entries removed: " & removed, vbInformation, "Leo-Ahema app"
    End If
    Exit Sub

Failed:
    If Len(errMsg) = 0 Then errMsg = Err.Description
    Application.Calculation = prevCalc
    Application.EnableEvents = True
    Application.ScreenUpdating = True
    If Not quiet Then
        If InStr(1, errMsg, "Invalid workbook sync key", vbTextCompare) > 0 Then
            MsgBox "The app did not accept the sync key. Make a new key in the app (Owner > Excel workbook), then run ChangeSyncKey.", vbExclamation, "Leo-Ahema app"
        Else
            MsgBox "Sync from app stopped: " & errMsg & vbCrLf & vbCrLf & _
                   "Entries already copied are saved. Nothing is lost; press Sync from app again when online.", vbExclamation, "Leo-Ahema app"
        End If
    End If
End Sub

' f: 0 id, 1 version, 2 status, 3 reference, 4 date, 5 time, 6 business, 7 type,
'    8 category, 9 description, 10 payment method, 11 amount, 12 employee code
' Returns 1 added, 2 updated, 3 removed, 0 nothing to do.
Private Function ApplyEntry(lo As ListObject, f() As String) As Long
    Dim ref As String, r As Range, hit As Variant, amtCol As String
    amtCol = "Amount (GH" & ChrW(8373) & ")"
    ref = f(3): If Len(ref) = 0 Then ref = f(0)

    hit = Empty
    If Not lo.DataBodyRange Is Nothing Then hit = Application.Match(ref, lo.ListColumns(REF_COL).DataBodyRange, 0)

    If f(2) = "voided" Then
        If Not IsError(hit) And Not IsEmpty(hit) Then
            lo.ListRows(CLng(hit)).Delete
            ApplyEntry = 3
        End If
        Exit Function
    End If

    If Not IsError(hit) And Not IsEmpty(hit) Then
        Set r = lo.ListRows(CLng(hit)).Range
        ApplyEntry = 2
    ElseIf lo.ListRows.Count > 0 And lo.ListColumns("Date").DataBodyRange.Cells(lo.ListRows.Count).Value = "" Then
        Set r = lo.ListRows(lo.ListRows.Count).Range
        ApplyEntry = 1
    Else
        Set r = lo.ListRows.Add.Range
        ApplyEntry = 1
    End If

    r.Cells(1, lo.ListColumns("Date").Index).Value = DateSerial(CInt(Left$(f(4), 4)), CInt(Mid$(f(4), 6, 2)), CInt(Mid$(f(4), 9, 2)))
    r.Cells(1, lo.ListColumns("Time Recorded").Index).Value = TimeSerial(CInt(Left$(f(5), 2)), CInt(Mid$(f(5), 4, 2)), CInt(Mid$(f(5), 7, 2)))
    r.Cells(1, lo.ListColumns("Business").Index).Value = f(6)
    r.Cells(1, lo.ListColumns("Type").Index).Value = f(7)
    r.Cells(1, lo.ListColumns("Category").Index).Value = f(8)
    r.Cells(1, lo.ListColumns("Description").Index).Value = f(9)
    r.Cells(1, lo.ListColumns("Payment Method").Index).Value = f(10)
    r.Cells(1, lo.ListColumns(amtCol).Index).Value = Val(f(11))   ' Val always reads "." as the decimal point
    r.Cells(1, lo.ListColumns(REF_COL).Index).Value = ref
End Function

Private Sub EnsureRefColumn(lo As ListObject)
    Dim c As ListColumn
    For Each c In lo.ListColumns
        If c.Name = REF_COL Then Exit Sub
    Next c
    Set c = lo.ListColumns.Add   ' added at the right-hand end; existing columns and formulas are untouched
    c.Name = REF_COL
End Sub

Private Sub SortEntries(lo As ListObject)
    If lo.DataBodyRange Is Nothing Then Exit Sub
    With lo.Sort
        .SortFields.Clear
        .SortFields.Add Key:=lo.ListColumns("Date").DataBodyRange, Order:=xlDescending
        .SortFields.Add Key:=lo.ListColumns("Time Recorded").DataBodyRange, Order:=xlDescending
        .Header = xlYes
        .Apply
    End With
End Sub

Private Sub WriteLog(f() As String)
    Dim ws As Worksheet, n As Long
    On Error Resume Next
    Set ws = ThisWorkbook.Worksheets(LOG_SHEET)
    On Error GoTo 0
    If ws Is Nothing Then
        Set ws = ThisWorkbook.Worksheets.Add(After:=ThisWorkbook.Worksheets(ThisWorkbook.Worksheets.Count))
        ws.Name = LOG_SHEET
        ws.Range("A1:H1").Value = Array("Copied at", "App Ref", "Action", "Date", "Business", "Type", "Amount", "Recorded by")
        ws.Range("A1:H1").Font.Bold = True
        ws.Visible = xlSheetHidden
    End If
    n = ws.Cells(ws.Rows.Count, 1).End(xlUp).Row + 1
    ws.Cells(n, 1).Value = Now
    ws.Cells(n, 2).Value = IIf(Len(f(3)) > 0, f(3), f(0))
    ws.Cells(n, 3).Value = IIf(f(2) = "voided", "voided", IIf(CLng(Val(f(1))) > 1, "added/updated v" & f(1), "added"))
    ws.Cells(n, 4).Value = f(4)
    ws.Cells(n, 5).Value = f(6)
    ws.Cells(n, 6).Value = f(7)
    ws.Cells(n, 7).Value = Val(f(11))
    ws.Cells(n, 8).Value = f(12)
End Sub

Private Function GetSyncKey() As String
    Dim ws As Worksheet
    On Error Resume Next
    Set ws = ThisWorkbook.Worksheets(KEY_SHEET)
    On Error GoTo 0
    If ws Is Nothing Then Exit Function
    GetSyncKey = Trim$(CStr(ws.Range("A1").Value))
End Function

Private Sub SaveSyncKey(ByVal k As String)
    Dim ws As Worksheet
    On Error Resume Next
    Set ws = ThisWorkbook.Worksheets(KEY_SHEET)
    On Error GoTo 0
    If ws Is Nothing Then
        Set ws = ThisWorkbook.Worksheets.Add(After:=ThisWorkbook.Worksheets(ThisWorkbook.Worksheets.Count))
        ws.Name = KEY_SHEET
    End If
    ws.Range("A1").NumberFormat = "@"
    ws.Range("A1").Value = k
    ws.Visible = xlSheetVeryHidden
End Sub

' POSTs to a database function and returns its text result. errMsg is set on failure.
Private Function CallApi(ByVal fn As String, ByVal json As String, ByRef errMsg As String) As String
    Dim http As Object, txt As String
    errMsg = ""
    Set http = CreateObject("MSXML2.ServerXMLHTTP.6.0")
    http.setTimeouts 10000, 10000, 30000, 60000
    http.Open "POST", API_URL & fn, False
    http.setRequestHeader "apikey", API_KEY
    http.setRequestHeader "Content-Type", "application/json"
    http.setRequestHeader "Accept", "application/json"
    On Error Resume Next
    http.send json
    If Err.Number <> 0 Then errMsg = "no connection to the app (" & Err.Description & ")": Exit Function
    On Error GoTo 0
    txt = http.responseText
    If http.Status < 200 Or http.Status >= 300 Then
        errMsg = "the app replied " & http.Status & ": " & JsonField(txt, "message")
        Exit Function
    End If
    CallApi = JsonString(txt)
End Function

' Decodes a JSON string value such as "a\tb\nc". Numbers/null come back as plain text.
Private Function JsonString(ByVal s As String) As String
    Dim i As Long, ch As String, out As String, n As Long
    s = Trim$(s)
    If s = "null" Or Len(s) = 0 Then Exit Function
    If Left$(s, 1) <> """" Then JsonString = s: Exit Function
    n = Len(s) - 1
    i = 2
    Do While i <= n
        ch = Mid$(s, i, 1)
        If ch = "\" Then
            i = i + 1
            Select Case Mid$(s, i, 1)
                Case "n": out = out & vbLf
                Case "t": out = out & vbTab
                Case "r": out = out & vbCr
                Case "b": out = out & Chr$(8)
                Case "f": out = out & Chr$(12)
                Case "u": out = out & ChrW(CLng("&H" & Mid$(s, i + 1, 4))): i = i + 4
                Case Else: out = out & Mid$(s, i, 1)   ' \" \\ \/
            End Select
        Else
            out = out & ch
        End If
        i = i + 1
    Loop
    JsonString = out
End Function

Private Function JsonField(ByVal s As String, ByVal name As String) As String
    Dim p As Long, q As Long
    p = InStr(1, s, """" & name & """:""")
    If p = 0 Then JsonField = Left$(s, 200): Exit Function
    p = p + Len(name) + 4
    q = InStr(p, s, """")
    If q > p Then JsonField = Mid$(s, p, q - p)
End Function
