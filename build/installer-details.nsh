; 安装/卸载明细：展开列表 + 阶段日志。
; 1) customHeader 在模板 common.nsh 的 ShowInstDetails nevershow 之后覆盖，强制展开明细框。
; 2) 模板在安装段开头用 SetDetailsPrint none 关掉了全部明细打印，且程序文件是整包
;    解压、没有逐文件操作可列；customInstall 在安装收尾重新打开打印，把阶段补进明细框
;    （会在安装快结束时集中出现）。卸载同理走 customUnInstall（不能用 customRemoveFiles，
;    定义它会接管模板的文件删除逻辑）。
!macro customHeader
  ShowInstDetails show
  ShowUninstDetails show
!macroend

!macro customInstall
  SetDetailsPrint both
  DetailPrint "----------------------------------------"
  DetailPrint "安装阶段汇总（整包解压安装，没有逐文件记录）："
  DetailPrint "1. 旧版本程序文件已移除（覆盖安装时）"
  DetailPrint "2. 新版程序文件已释放到 $INSTDIR"
  DetailPrint "3. 开始菜单与桌面快捷方式已创建"
  DetailPrint "4. 卸载信息已登记"
  DetailPrint "${PRODUCT_NAME} ${VERSION} 安装完成。"
!macroend

!macro customUnInstall
  DetailPrint "正在卸载 ${PRODUCT_NAME} ${VERSION}：程序文件将从 $INSTDIR 整体移除……"
!macroend
