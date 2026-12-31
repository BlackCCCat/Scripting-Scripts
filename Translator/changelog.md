## v3.2.0
- new:适配 macOS，支持快捷键跨应用划词翻译、剪贴板翻译、流式显示译文及引擎与历史记录管理。
- new:macOS 支持框选截图，本地识别文字后在原浮窗中翻译。首次使用请按提示允许录屏。
- macOS 全局快捷键：右键点击脚本卡片，选择「设置全局快捷键」，录制组合键并填写启动参数。保存后点「添加快捷键」配置另一组。参数留空则打开设置页。
- 划词翻译（如 Option+D）：`{"action":"translate"}`
- 截图翻译（如 Option+S）：`{"action":"ocr"}`

## v3.1.7
- fix:scripting assistant无法选择服务商及模型
- fix:相册导入侧转照片时，按钮、识别提示和译文会随文字方向对齐。

## v3.1.6
- improve:相机准备时增加过度页面
- improve:OCR页面UI显示问题调整

## v3.1.5
- new:新增拍照翻译，也可从相册选择图片进行识别
- new:可通过相机控制按钮直接运行拍照翻译

## v3.1.4
- fix:自动检测语言到目标语言无法正常翻译
- improve:Google翻译成功率

## v3.1.3
- fix:内置离线翻译引擎重复自动监测语言导致部分情况下无法正常翻译
- fix:点击翻译自动收起键盘失效
- improve:系统翻译页面并行度优化，避免多翻译引擎启用、大文本内容翻译时崩溃发生
- fix:浮窗翻译滚动时，最后翻译结果没有置于最底部

## v3.1.2
- improve:历史记录现在可以复制（iOS27以上可任意选择文本进行复制）
- improve:google翻译失败时自动进行重试

## v3.1.1
- new:无UI翻译API接入翻译引擎，使用系统离线语言包进行翻译，需在系统设置中提前下载语言包
- improve:设置中更改翻译引擎时，已翻译结果不再重置刷新

## v3.1.0
- new:新增PIP窗口翻译，支持不同大小窗口，滚动显示，同时支持历史记录查看

## v3.0.9
- improve:自定义供应商支持指定User-Agent

## v3.0.8
- improve:系统翻译界面最多2个引擎并行，防止崩溃

## v3.0.7
- improve:增加翻译历史保留及查看
- improve:添加DeepL引擎时可选择pro或free

## v3.0.6
- fix:引擎列表左滑删除时的错误动画
- improve:左滑删除按钮使用红色
- fix:顶部状态栏颜色和背景色一致

## v3.0.5
- new:所有引擎图标使用对应icon素材
- improve:加载动画显示位置调整
- improve:系统翻译效率优化

## v3.0.4
- improve:脚本运行界面输入框三个按钮视觉优化
- improve:输入框任意位置均可唤起键盘进行输入

## v3.0.3
- improve: 翻译引擎Scripting Assistant的模型选择使用新的API（需Scripting tf>=3.3.0(19)）

## v3.0.2
- fix: 部分自定义AI引擎SSE 流无法解析导致翻译结果异常

## v3.0.1
- improve: 重译功能优化，现在长按重译时，只会翻译当前选中的结果

## v3.0.0
- 远程资源链接调整，不再使用release链接，直接使用仓库文件夹链接，请手动更换

## v2.14.12
- 修复Apple Intelligence无法正常翻译App Store长内容

## v2.14.10
- 支持sharesheet翻译
- 支持App Store翻译

## v2.14.9
- 优化翻译速度

## v2.14.1
- 迁移shared storage到脚本私有storage

## v2.13.3
- 全屏由`fullScreen`调整为`overFullScreen`，保持scripting脚本页面滚动状态
## 更早

- 更新说明页面适配低版本系统
- 新增脚本内翻译页面，可直接输入文本并按当前启用的引擎进行翻译。
- 新增更新内容提示，只有当本页内容发生变化时才会再次弹出。

## 说明

- 支持 System Translate、Apple Intelligence、Scripting Assistant、Google Translate。
- 支持添加 AI 接口与 DeepLX 引擎，并按自定义顺序显示结果。
