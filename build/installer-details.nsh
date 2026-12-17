; 安装/卸载明细：展开列表 + 实时逐文件明细。
!ifndef YML_DETAILS_INCLUDED
!define YML_DETAILS_INCLUDED
;
; electron-builder 默认把程序打包成 7z 解压到临时目录，再用整目录 CopyFiles
; 复制到安装目录，并在非静默安装时 SetDetailsPrint none 关闭明细打印，所以安装
; 界面看不到逐文件操作。这里配合 scripts/patch-nsis.js 的模板补丁实现：
;   1) customHeader：强制展开安装/卸载明细框（ShowInstDetails show）。
;   2) customInit（.onInit 内、卸载旧版本之前）：递归扫描旧安装目录，把旧版
;      文件清单写到临时文件，供安装阶段列出「已删除的旧版文件」。
;   3) YmlCopyExtractedTree（补丁替换模板中的整目录 CopyFiles 调用）：
;      - 输出旧版文件删除清单；
;      - 把 7z 临时解压目录逐文件复制到安装目录，每写入一个文件立即在明细框
;        打印「[写入新版] 相对路径 [大小]」，并按文件大小提示进度；
;      - 末尾打印文件数量/体积汇总；失败时保留错误标志供模板重试。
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
Var /GLOBAL gYmlSrcRoot
Var /GLOBAL gYmlDstRoot
Var /GLOBAL gYmlCopyFail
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

; 递归逐文件复制 7z 临时解压目录到安装目录，并实时打印每个写入的文件
; 参数（栈顶）：相对子目录；首次调用传 ""
Function YmlCopyDir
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

  ${If} $gYmlCopyFail != 0
    Goto yml_copy_exit
  ${EndIf}

  ${If} $R0 == ""
    StrCpy $R1 "$gYmlSrcRoot\*.*"
  ${Else}
    StrCpy $R1 "$gYmlSrcRoot\$R0\*.*"
  ${EndIf}
  FindFirst $R2 $R3 "$R1"
  yml_copy_loop:
    StrCmp $R3 "" yml_copy_done
    StrCmp $R3 "." yml_copy_next
    StrCmp $R3 ".." yml_copy_next
    ${If} $gYmlCopyFail != 0
      Goto yml_copy_done
    ${EndIf}
    ${If} $R0 == ""
      StrCpy $R4 "$R3"
    ${Else}
      StrCpy $R4 "$R0\$R3"
    ${EndIf}
    StrCpy $R5 "$gYmlSrcRoot\$R4"

    System::Call 'kernel32::GetFileAttributes(t "$R5") i .R1'
    IntCmp $R1 -1 yml_copy_file
    IntOp $R1 $R1 & 0x10
    IntCmp $R1 0 yml_copy_file
    ; 目录：先建目标目录再递归处理子项
    CreateDirectory "$gYmlDstRoot\$R4"
    Push $R4
    Call YmlCopyDir
    Pop $R4
    Goto yml_copy_next

  yml_copy_file:
    ${If} $R0 == ""
      StrCpy $R6 "$gYmlDstRoot"
    ${Else}
      StrCpy $R6 "$gYmlDstRoot\$R0"
    ${EndIf}
    FileOpen $R7 "$R5" r
    FileSeek $R7 0 END $R8
    FileClose $R7
    ClearErrors
    CopyFiles /SILENT "$R5" "$R6"
    IfErrors yml_copy_file_failed
    IntOp $gYmlNewBytes $gYmlNewBytes + $R8
    IntOp $gYmlNewCount $gYmlNewCount + 1
    Push $R8
    Call YmlFormatSize
    Pop $R8
    DetailPrint "  [写入新版] $R4  [$R8]"
    Goto yml_copy_next

  yml_copy_file_failed:
    StrCpy $gYmlCopyFail 1
    DetailPrint "  [写入失败] $R4"

  yml_copy_next:
    ClearErrors
    FindNext $R2 $R3
    Goto yml_copy_loop
  yml_copy_done:
    FindClose $R2
  yml_copy_exit:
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

; 被补丁后的模板在 7z 解压完成后调用：输出旧版文件删除清单，逐文件复制新版并
; 实时打印每个文件与汇总；全部成功时清除错误标志，失败时设置错误标志供模板重试。
Function YmlCopyExtractedTree
  Push $R0
  Push $R1

  SetDetailsPrint both
  DetailPrint "=================================================="
  DetailPrint "安装目录：$OUTDIR"
  ${If} $gYmlOldCount > 0
    DetailPrint "旧版本处理：$gYmlOldCount 个旧版文件已由旧版卸载程序移除："
    Push "$gYmlOldListFile"
    Call YmlPrintList
    Pop $R1
    DetailPrint "            用户数据保存在 %APPDATA% 名下，不受升级影响。"
  ${ElseIf} $gYmlOldCount == 0
    DetailPrint "旧版本处理：未发现旧版文件，本次为全新安装。"
  ${EndIf}
  DetailPrint "---------------- 正在写入新版文件 ----------------"

  StrCpy $gYmlSrcRoot "$PLUGINSDIR\7z-out"
  StrCpy $gYmlDstRoot "$OUTDIR"
  StrCpy $gYmlNewCount 0
  StrCpy $gYmlNewBytes 0
  StrCpy $gYmlCopyFail 0
  Push ""
  Call YmlCopyDir
  Pop $R0

  ${If} $gYmlCopyFail == 0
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
  ${Else}
    DetailPrint "复制新版文件时出错，将重试……"
  ${EndIf}

  ; 清理扫描阶段的临时变量：portable 构建不会展开 customInit 宏，这里赋值也能避免 NSIS -WX 报 6001（变量未使用）
  StrCpy $gYmlListFile ""
  StrCpy $gYmlBaseDir ""
  StrCpy $gYmlListPrefix ""
  StrCpy $gYmlListCount 0
  StrCpy $gYmlListBytes 0
  StrCpy $gYmlOldScanDir ""
  StrCpy $gYmlOldListFile ""
  ; portable 下 customInit 不展开：对旧版统计变量做一次无副作用写操作，满足 NSIS 变量使用检查
  IntOp $gYmlOldCount $gYmlOldCount + 0
  IntOp $gYmlOldBytes $gYmlOldBytes + 0
  Pop $R1
  Pop $R0
  ${If} $gYmlCopyFail == 0
    ClearErrors
  ${Else}
    SetErrors
  ${EndIf}
FunctionEnd
!endif ; BUILD_UNINSTALLER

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
!endif ; YML_DETAILS_INCLUDED
