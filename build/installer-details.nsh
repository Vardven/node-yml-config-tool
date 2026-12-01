; 强制展开安装/卸载的明细列表：逐行显示删除了哪个文件、释放了哪个文件。
; 必须走 customHeader 宏：electron-builder 模板的 common.nsh 把
; ShowInstDetails 写死为 nevershow，普通顶层写法排在它前面会被覆盖；
; customHeader 在模板里是 nevershow 之后预留的覆盖点，后写者生效。
!macro customHeader
  ShowInstDetails show
  ShowUninstDetails show
!macroend
