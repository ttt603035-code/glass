# Study Hub — v4：系统原生 Liquid Glass 标签栏（SwiftUI TabView）+ 原生 Liquid Glass 胶囊行

## 现在的架构
```
LGRootViewController（SceneDelegate 里作为 rootViewController，替换原来的 CAPBridgeViewController）
 ├─ iOS 26+ ：SwiftUI TabView ← 系统标签栏（Liquid Glass 由 iOS 绘制，不是 HTML/CSS）
 │             Home / Study / Practice / Planner，每个 Tab 的内容 = 同一个 WKWebView
 │             每个 Tab 容器上再叠一层 LGSubBarController ← 胶囊行（.glassEffect(.regular, in: .capsule)，系统材质）
 └─ iOS < 26：直接显示 WKWebView，沿用 HTML 底部栏 + HTML 胶囊行（单独的降级方案）
```
- 全 App 只有 1 个 CAPBridgeViewController / 1 个 WKWebView。切换 Tab 时只是把它的 view 移到新的 Tab 容器里，
  网页对象、JS 状态、页面都不会重建、不会刷新。
- 网页 → 原生：`webkit.messageHandlers.lgNative.postMessage({type:'group', group:'practice'})`
  网页里任何导航（侧边栏、子页面按钮、搜索、日历）一变，原生选中的 Tab 就跟着变。
- 系统标签栏跟随 App 主题色：强调色或浅/深色模式一变，网页就发 `{type:'theme', color:'#RRGGBB'}`，
  原生用 `.tint()` 套到 TabView 上（不发就是系统默认蓝色）。
- 原生 → 网页：点系统 Tab → `window.__lgShell.goNative('practice')`，复用原来 HTML 栏用的同一个跳转函数；
  Practice / Planner 会回到你上次停留的子页面。
- 原生把真实安全区（状态栏/灵动岛 + 系统标签栏 + Home 条）通过 `window.__lgSetInsets` 交给页面，
  页面用同一套 `--safe-*` 变量留白，所以内容不会被标签栏盖住。
- Safari / 主屏幕网页版：没有原生标志位，行为与之前完全一致（HTML 底部栏照常）。

## 胶囊行（Study 学科 / Practice / Planner 的二级切换）
- **App（iOS 26+）**：这一行由 iOS 用系统 Liquid Glass 材质绘制（SwiftUI `.glassEffect(.regular, in: .capsule)`），
  和顶部/底部系统标签栏是同一种系统材质。网页里的 `#lgSubnav` 只留一个占位（透明、不接收点击），
  原生行叠在它正上方；页面用 `{type:'subbar', …}` 把胶囊文字、选中项、颜色、位置告诉原生，
  原生点击后用 `window.__lgShell.subbarTap(id)` 让网页执行和原来 HTML 胶囊完全一样的跳转。
- **外观和系统标签栏一致**：整行是系统玻璃胶囊；选中的那一项和系统标签栏选中的 Tab 一样——浅灰色小胶囊 + 主题色文字
  （不再用实心主题色块）。材质就是系统标签栏那一种（`.regular`，不加自定义 tint）。
- **不固定**：行就在内容顶部，往下滑会跟着列表一起滚出屏幕（`position: relative`，不再是 sticky）。
  原生行每帧跟随占位的位置，滚到内容区上沿之外就被裁掉。
- **不挡弹窗**：原生行画在整个网页之上，所以页面打开任何面板/弹窗（设置、Colours 取色器、Review 详情等）盖住这一行时，
  网页会通知原生把玻璃行隐藏，关掉面板后自动恢复（`elementsFromPoint` 检查，不靠类名白名单）。
- **降级**：iOS < 26、浏览器、主屏幕网页版没有 `window.__lgGlassRow` 标志，胶囊行仍是 HTML/CSS 版本（选中样式同样改成灰色胶囊 + 主题色文字）。
- 已知限制：原生行是原生横向滚动视图，手指正好按在这一行上往上下滑时，列表不会跟着滚（按在行以外的地方照常）。

## 液态玻璃「⋯」按钮（手机顶栏）
- **App（iOS 26+）**：手机顶栏右上角的 `⋯`（`#lgMoreBtn`，由 `nav-shell.js` 生成）由 iOS 用系统 Liquid Glass 画在网页之上
  （`LGGlassButtonController` / `LGGlassButtonView`，`.glassEffect(.regular.interactive(), in: .circle)`）。
  网页发 `{type:'glassBtn', visible, x, y, w, h, dark}` 告诉原生按钮在哪；原生回 `glassBtnOn('more', true|false)`，
  网页只在玻璃按钮**真的在屏幕上**时才把自己的按钮变成透明（`html.lg-glass-on`，`opacity: 0`，仍然占位、仍然能点）。
  点玻璃按钮 → `glassBtnTap('more')` → 网页切换原来的弹出菜单。按钮被遮住（抽屉遮罩、弹窗）或没显示（iPad）时玻璃按钮自动让开。
- **降级**：没有 `window.__lgGlassBtn` 标志时就是原来的 HTML 按钮。

## 安全区域（状态栏 / 系统标签栏）
- 原生壳把真实的 inset（状态栏/灵动岛 + 系统标签栏）写进 `--safe-top/right/bottom/left`（`window.__lgSetInsets`）。
- 网页自己的固定面板原先贴到屏幕最边上，在 App 里会被状态栏和标签栏盖住：
  - 资源详情（`.rc-inspector`）：手机上顶部留出状态栏的高度（关闭按钮不再落在状态栏/控制中心手势区里点不到），底部留出标签栏的高度；
  - 所有底部面板（`.sheet`：Study Suggest、设置等）：底部留出标签栏的高度，最后一行不再被标签栏挡住。
- 浏览器里这些值是 0（或主屏幕网页版的真实 inset），不影响桌面/普通网页的显示。

## 手机上的几个布局修正（`src/index.html`）
- Quiz Hub / Reading 的 `Quiz Set` 一行：手机上原来每个子元素各占一整行；现在「标签 + 下拉框」一行，`+ New / Rename / Delete` 三个按钮共用下一行。
- Home 的 `Go to Weekly Planner`：手机上的通用 `.apple-btn` 规则把它拉成了竖着的长椭圆；加上 `home-start-btn` 后和 iPad 一样是正常胶囊按钮。

## 界面布局（设置 → 外观 → 界面布局）
- 三个选项，保存在 `localStorage['studyhub_layout_mode']`：
  - **全屏**（`fullscreen`）：不显示侧边栏，内容铺满；顶部/底部标签栏保留。
  - **侧边栏**（`sidebar`）：只显示侧边栏；网页发 `{type:'layout', mode:'sidebar'}`，原生隐藏系统标签栏（浏览器里隐藏 HTML 栏）。
  - **共同显示**（`both`，默认）：侧边栏 + 标签栏，和之前一样。
- 布局通过 `html[data-layout]` 生效（`scripts/apply-shell.mjs` 注入的启动脚本在首屏前就设好，不会闪一下）。
- **全屏时设置入口**：侧边栏被隐藏后，设置（原本在侧边栏 System → Settings）会从顶栏的 **Settings** 按钮打开，
  按钮排在 Sync 前面，只在全屏布局下出现（`#lgTopbarSettings`，`src/index.html`）。

## 主题色（强调色）
- 设置 → 外观里可选：默认（黑色）+ 10 个柔和浅色：灰雾薰衣草 `#D8C8D8`、奶雾豆沙 `#D9BFC0`、鼠尾草绿 `#C7D3CA`、
  雾霾蓝 `#C5D2DC`、燕麦奶茶 `#E5D4C1`、裸杏粉 `#E5D5C9`、灰调橄榄 `#D8D5C5`、羊绒灰棕 `#D8CFC5`、奶油黄 `#E9DFC3`、雾霾紫 `#CFC9DC`。
  保存在 `localStorage['studyhub_accent_color']`；旧版 5 个颜色（blue/purple/pink/green/brown）会自动映射到最接近的新色。
- **自选任意颜色**：色板最后一个彩色圆点是一个真正的 `<input type="color">`，iOS 上点它会打开系统自带的取色器
  （Grid / Spectrum / Sliders，和 Subject 颜色用的是同一个系统控件）。选中的颜色存到 `localStorage['studyhub_accent_custom']`
  （一个 JSON：`base / hover / ink / text` 以及深色模式用的 `baseDark / hoverDark / inkDark / textDark`），
  `studyhub_accent_color` 记为 `custom`；四个 `--accent*` 变量由页面按对比度自动推导（文字色保证 ≥ 4.5:1）。
- 三个变量（`src/shell/nav-shell.css` 定义，浅色/深色通用）：
  `--accent` 背景色本身；`--accent-ink` 压在强调色背景上的文字（浅色系用深色字）；`--accent-text` 普通背景上的强调色文字
  （浅色模式用同色相的加深色，保证可读；深色模式就是主题色本身）。
- 原生标签栏的 tint 用的是 `--accent-text`（浅色玻璃栏上直接用浅色会几乎看不见），网页里改一行即可换成 `--accent`。

## 我研究 Kumone 得到的结论（以及没做到的）
- 读到：README 和各版本发布说明。iOS 26+ 用系统原生 Liquid Glass 标签栏（SwiftUI TabView）；
  iOS 16–25 完全不用 TabView，而是自绘玻璃栏（因为 TabView 后面会叠出第二个系统标签栏）；
  迷你播放器用 `tabViewBottomAccessory`，随列表下滑与标签栏一起收纳；要求 Xcode 26+；IPA 为未签名。
- 没读到：它的 Swift 源码（GitHub 源码页被我的工具拦截），所以结构是按上面的信息和 Apple 文档自己设计的，没有参考或复制它的代码。
  它是 LGPL-3.0，本项目没有引入其代码。
- `tabViewBottomAccessory`：为音乐迷你播放器设计，本项目没有常驻底部控件，未使用。
- 滚动收纳（`tabBarMinimizeBehavior`）：系统只能感知原生 UIScrollView，而你的页面是在 HTML 元素里滚动，
  所以设为 `.never`，目前不会收纳。要做到需要把页面改成整页滚动，这是大改，没有擅自做。

## 具体冲突与解决方案
1. **一个 WKWebView 不能同时放进 4 个 Tab** → 只保留 1 个，哪个 Tab 即将显示就把它挂到哪个容器（viewWillAppear）。
2. **Capacitor 的 view 就是 WKWebView 本身，且按文档应通过 storyboard 子类化** → 用文档里的方式把初始页面换成 LGRootViewController。
3. **系统标签栏会盖住网页底部** → 原生测量真实位置，把留白通过 `--safe-bottom` 交给页面（iPad 的系统标签栏在顶部，同理）。
4. **双向同步容易死循环** → 记录"这次是网页要求的"，原生不回传；网页同理。
5. **iOS 26 以下没有系统 Liquid Glass** → 自动走 HTML 栏（降级，单独实现）。
6. **iPad**：iPadOS 26 的系统标签栏在顶部（系统行为），已关闭系统侧边栏切换，仍使用你原来的 HTML 侧边栏。

## 需要上传到 GitHub 的文件（update-files-native.zip 里已按路径放好）
新增 3 个：native/ios/LGNativeShell.swift、scripts/ci/ci.sh、scripts/ci/ci_tools.py
覆盖 3 个：src/shell/nav-shell.js、src/shell/nav-shell.css、.github/workflows/build-ipa.yml
（.github 是隐藏文件夹：先把 build-ipa.yml 传到仓库根目录，再点铅笔改文件名为 `.github/workflows/build-ipa.yml`。
 其余文件同理，可先传根目录再改名带路径。）

## 运行后你会得到什么（不是我现在就有的）
Actions 跑完后：
- `StudyDashboard-ipa`：StudyDashboard-native-tabs-unsigned.ipa（原生版）；原生版编译失败时自动改出 StudyDashboard-web-nav-unsigned.ipa（旧版 HTML 栏）。
- `build-logs`：完整 xcodebuild 日志（build-native-device.log 等）。
- `native-verification`：在 **iOS 26 模拟器**里安装并启动后，App 自己检查并写出的报告 native-report.json、两张截图、PASS/FAIL 表。
  检查内容：真实 UITabBar 存在且 4 个 Tab 顺序正确、原生→网页、网页→原生四步同步、HTML 栏已隐藏、页面从未重新加载、内容没有被标签栏遮住。
- 运行页和 Release 说明里有 BUILD-SUMMARY（写明实际构建的是哪个版本、验证通过与否）。
这是模拟器验证，不等于你的真机；真机上的玻璃质感请你自己确认。
