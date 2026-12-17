; 安装/卸载明细：展开列表 + 逐文件明细。
;
; electron-builder 的默认 NSIS 模板把程序打包成 7z 整包解压，并在安装段开头执行
; SetDetailsPrint none 关闭明细打印，所以以前安装界面里看不到文件级操作。
; 这里通过模板预留的钩子补上：
;   1) customHeader：强制展开安装/卸载明细框（ShowInstDetails show）。
;   2) customInit（.onInit 内、卸载旧版本之前）：递归扫描旧安装目录，把旧版
;      文件清单写到临时文件，供后面在明细框里列出「被删除的旧版文件」。
;   3) customFiles_x64 / customFiles_arm64 / customFiles_ia32（新版文件释放完成
;      后立即执行）：重新打开 SetDetailsPrint both，打印旧版文件删除清单、新版
;      文件写入清单（含每个文件的大小）与数量汇总。
;   4) customInstall：安装收尾汇总（快捷方式、卸载信息等）。
;   5) customUnInstall：卸载时展开明细并输出卸载说明。
!include "LogicLib.nsh"

!ifndef BUILD_UNINSTALLER
Var /GLOBAL gYmlListFile
Var /GLOBAL gYmlBaseDir
Var /GLOBAL gYmlListPrefix
Var /GLOBAL gYmlListCount
Var /GLOBAL gYmlListBytes
Var /GLOBAL gYmlOldListFile
Var /GLOBAL gYmlOldScanDir
Var /GLOBAL gYmlOldCount
Var /GLOBAL gYmlOldBytes
Var /GLOBAL gYmlNewCount
Var /GLOBAL gYmlNewBytes
!endif

!macro customHeader
  ShowInstDetails show
  ShowUninstDetails show
!macroend

!ifndef BUILD_UNINSTALLER
; 把字节数格式化成可读字符串：输入为栈顶字节数，输出为栈顶字符串
Function YmlFormatSize
  Exch $R0
  Push $R1
  Push $R2
  ${If} $R0 >= 1048576
    IntOp $R1 $R0 / 1048576
    IntOp $R2 $R0 % 1048576
    IntOp $R2 $R2 * 10
    IntOp $R2 $R2 / 1048576
    StrCpy $R0 "$R1.$R2 MB"
  ${ElseIf} $R0 >= 1024
    IntOp $R1 $R0 / 1024
    StrCpy $R0 "$R1 KB"
  ${Else}
    StrCpy $R0 "$R0 B"
  ${EndIf}
  Pop $R2
  Pop $R1
  Exch $R0
FunctionEnd

; 递归扫描目录，将文件逐行追加到 $gYmlListFile：
;   格式："<前缀><相对路径>  [大小]"
; 参数（栈顶）：相对子目录；首次调用传 ""
Function YmlScanDir
  Exch $R0
  Push $R1
  Push $R2
  Push $R3
  Push $R4
  Push $R5
  Push $R6
  Push $R7
  Push $R8
  Push $R9

  ${If} $R0 == ""
    StrCpy $R1 "$gYmlBaseDir\*.*"
  ${Else}
    StrCpy $R1 "$gYmlBaseDir\$R0\*.*"
  ${EndIf}
  FindFirst $R2 $R3 "$R1"
  yml_loop:
    StrCmp $R3 "" yml_done
    StrCmp $R3 "." yml_next
    StrCmp $R3 ".." yml_next
    ${If} $R0 == ""
      StrCpy $R4 "$R3"
    ${Else}
      StrCpy $R4 "$R0\$R3"
    ${EndIf}
    StrCpy $R5 "$gYmlBaseDir\$R4"

    ; GetFileAttributes 判断是否目录：0xFFFFFFFF 无效，0x10 为目录属性
    System::Call 'kernel32::GetFileAttributes(t "$R5") i .R1'
    IntCmp $R1 -1 yml_is_file
    IntOp $R1 $R1 & 0x10
    IntCmp $R1 0 yml_is_file
    Push $R4
    Call YmlScanDir
    Pop $R4
    Goto yml_next
  yml_is_file:
    ; 文件：取大小、计数并追加一行清单
    FileOpen $R8 "$gYmlListFile" a
    FileOpen $R9 "$R5" r
    FileSeek $R9 0 END $R1
    FileClose $R9
    IntOp $gYmlListBytes $gYmlListBytes + $R1
    IntOp $gYmlListCount $gYmlListCount + 1
    Push $R1
    Call YmlFormatSize
    Pop $R1
    FileWrite $R8 "$gYmlListPrefix$R4  [$R1]$\r$\n"
    FileClose $R8
  yml_next:
    ClearErrors
    FindNext $R2 $R3
    Goto yml_loop
  yml_done:
    FindClose $R2

  Pop $R9
  Pop $R8
  Pop $R7
  Pop $R6
  Pop $R5
  Pop $R4
  Pop $R3
  Pop $R2
  Pop $R1
  Exch $R0
FunctionEnd

; 把清单文件逐行输出到明细框；文件不存在时静默跳过
Function YmlPrintList
  Exch $R0
  Push $R1
  Push $R2
  FileOpen $R1 "$R0" r
  IfErrors yml_print_end
  yml_print_loop:
    ClearErrors
    FileRead $R1 $R2
    IfErrors yml_print_close
    StrCpy $R2 $R2 -2
    DetailPrint $R2
    Goto yml_print_loop
  yml_print_close:
    FileClose $R1
  yml_print_end:
  Pop $R2
  Pop $R1
  Exch $R0
FunctionEnd

; 安装前（卸载旧版本之前）记录旧目录文件清单
!macro customInit
  StrCpy $gYmlOldScanDir "$INSTDIR"
  StrCpy $gYmlOldListFile "$TEMP\node-yml-config-tool-old-files.txt"
  Delete "$gYmlOldListFile"
  StrCpy $gYmlOldCount 0
  StrCpy $gYmlOldBytes 0
  ${If} ${FileExists} "$gYmlOldScanDir\*.*"
    StrCpy $gYmlListFile "$gYmlOldListFile"
    StrCpy $gYmlBaseDir "$gYmlOldScanDir"
    StrCpy $gYmlListPrefix "  [旧版文件] "
    StrCpy $gYmlListCount 0
    StrCpy $gYmlListBytes 0
    Push ""
    Call YmlScanDir
    Pop $R0
    StrCpy $gYmlOldCount $gYmlListCount
    StrCpy $gYmlOldBytes $gYmlListBytes
  ${EndIf}
!macroend

; 新版文件释放完成后输出逐文件明细（旧版删除 + 新版写入）
Function YmlShowInstallDetails
  Push $R0
  Push $R1

  SetDetailsPrint both
  DetailPrint "=================================================="
  DetailPrint "安装目录：$INSTDIR"
  ${If} $gYmlOldCount > 0
    DetailPrint "旧版本处理：安装前在 $gYmlOldScanDir 发现 $gYmlOldCount 个旧版文件，"
    DetailPrint "            旧版卸载程序已将其整体移除，下方为旧版文件清单与新版写入清单。"
    DetailPrint "            用户数据保存在 %APPDATA% 名下，不受升级影响。"
  ${Else}
    DetailPrint "旧版本处理：未在 $gYmlOldScanDir 发现旧版文件，本次为全新安装。"
  ${EndIf}
  DetailPrint ""

  ; 扫描刚释放到安装目录的新版文件
  StrCpy $gYmlListFile "$TEMP\node-yml-config-tool-new-files.txt"
  Delete "$gYmlListFile"
  StrCpy $gYmlBaseDir "$INSTDIR"
  StrCpy $gYmlListPrefix "  [写入新版] "
  StrCpy $gYmlListCount 0
  StrCpy $gYmlListBytes 0
  Push ""
  Call YmlScanDir
  Pop $R0
  StrCpy $gYmlNewCount $gYmlListCount
  StrCpy $gYmlNewBytes $gYmlListBytes

  ${If} $gYmlOldCount > 0
    DetailPrint "---------------- 旧版文件（已删除） ----------------"
    Push "$gYmlOldListFile"
    Call YmlPrintList
    Pop $R1
  ${EndIf}

  DetailPrint "---------------- 新版文件（已写入） ----------------"
  Push "$gYmlListFile"
  Call YmlPrintList
  Pop $R1

  Push $gYmlOldBytes
  Call YmlFormatSize
  Pop $R0
  Push $gYmlNewBytes
  Call YmlFormatSize
  Pop $R1
  DetailPrint "--------------------------------------------------"
  DetailPrint "文件汇总：删除旧版 $gYmlOldCount 个（约 $R0），写入新版 $gYmlNewCount 个（约 $R1）。"
  DetailPrint "=================================================="

  Delete "$gYmlOldListFile"
  Delete "$gYmlListFile"
  Pop $R1
  Pop $R0
FunctionEnd
!endif ; BUILD_UNINSTALLER

; 各架构的模板钩子：新版文件释放后立即输出明细
!macro customFiles_x64
  Call YmlShowInstallDetails
!macroend
!macro customFiles_arm64
  Call YmlShowInstallDetails
!macroend
!macro customFiles_ia32
  Call YmlShowInstallDetails
!macroend

!macro customInstall
  SetDetailsPrint both
  DetailPrint "----------------------------------------"
  DetailPrint "安装收尾：开始菜单/桌面快捷方式、卸载信息已登记。"
  Push $gYmlOldBytes
  Call YmlFormatSize
  Pop $R0
  Push $gYmlNewBytes
  Call YmlFormatSize
  Pop $R1
  DetailPrint "旧版 $gYmlOldCount 个文件（约 $R0）已移除；新版 $gYmlNewCount 个文件（约 $R1）已安装到 $INSTDIR。"
  DetailPrint "${PRODUCT_NAME} ${VERSION} 安装完成。"
!macroend

!macro customUnInstall
  SetDetailsPrint both
  DetailPrint "正在卸载 ${PRODUCT_NAME} ${VERSION}：程序文件已从 $INSTDIR 移除，用户数据保留。"
!macroend
