# 星鉴 · Startrace 界面规范

星鉴是本机模型观测工具。用户进入首页要先知道监测是否在运行、最近一条回复有何依据、下一步能核对什么。型号名、配置、服务报告、行为推测与库外信号须能区分。分数旁保留证据范围和不确定性。涉及发题、权限或用量的操作，把影响和确认放在一起。

## 设计依据

采用 [Fluent 2 Web](https://fluent2.microsoft.design/layout) 的布局、邻近关系、对齐与响应方式。主要用户在 Windows 上长时间阅读中英文数据，常切换浅深主题、并排窗口或用手机核对。现有 React、TypeScript、Vite、原生 CSS 和 ECharts 已能实现。保留[品牌规范](web/brand-spec.md)、轨道图形、暖白赭橙和炭灰杏橙，扩展弹窗共用同一份变量。以下标为星鉴的选择是本项目约定。

开始前读本页、[变量源](web/src/tokens.css)和[前端 Skill](.agents/skills/startrace-frontend-design/SKILL.md)。所有页面、弹窗、空态及加载态都须遵守。改动后完成文末的实际渲染与复核。

## 栅格和响应

外框取可用宽度减两侧页边，最大 1440，居中。相同层级对齐到同一内容边。桌面用 12 列作比例参考，平板 8 列，手机 4 列。实现优先 CSS Grid 的 minmax(0, 1fr)、比例轨道与跨列，或需要换行的 Flex。无需铺设 12 个空单元格。首页的结论、轨道图、候选项组成同一分析区，历史与监测状态约 2:1。设置为索引加内容，复杂表格只允许自身容器横向滚动。

下表第一列取 [Fluent 断点区间](https://fluent2.microsoft.design/layout#breakpoints)。其余是星鉴实现，数值单位为 CSS px，取下界含、上界不含。按窗口和容器可用宽度判断。

|视口宽度|参考列数|单侧页边|标准栏距|布局动作|
|---|---:|---:|---:|---|
|320–479|4|16|12|单列，品牌紧凑，按钮可换行，窄表按行堆叠|
|480–639|4|20|16|保留单列，详情接在结论后面|
|640–1023|8|24|20|结论与图并排，候选项独占下一行，设置改分区选择|
|1024–1365|12|32|24|恢复多栏分析，主题控件保留图标和可访问名称|
|1366–1919|12|48|32|宽屏导航和分栏，增加组间留白|
|≥1920|12|56 起|32|限制阅读宽度，剩余空间在两侧均分|

星鉴额外用 800 作工具栏与密集区的换行点。高度 740、810 仅服务于短窗口体检站和实验区。局部容器只可用 400、480、520、680、800、900，根据实际分配宽度调整表格、列表及详情。命名容器 `toolbar` 还使用相对字宽的 20、50、64 em，默认分别对应 320、800、1024。放大字号时，工具栏会提前折行，主题文字收为有标签的图标，最窄时导航排成两列。

媒体查询不能直接读 CSS 变量，由检查器核对阈值。变更临界点要测边界两侧，包括非整数缩放。先换行、增高、减列、移位，再折叠次要说明。保留当前选项、状态、关键数字和主要操作。

## 变量、尺寸和留白

[Fluent Tokens](https://fluent2.microsoft.design/design-tokens) 分基础值与用途别名。所有尺寸从 `web/src/tokens.css` 取值。先选语义变量，如 `gap: var(--layout-gap)`，再考虑基础刻度。用已存在的角色，新增角色须有复用理由，更新本页及检查用例。禁止给某个页面另造近似值、裸写固定长度、借内联样式绕开检查、用缩放或裁掉内容掩盖溢出。

- **间距**　Fluent 基础步长 4，刻度 0、2、4、6、8、10、12、16、20、24、28、32、36、40、48、52、56。用 `--space-*`，零可写 0。2、6、10 用于修正图标自带空隙。标签与值 4–8，同组操作 8–12，行内边距 12–16，段与段 20–24，模块 24–32，大区 40–56。组内距离小于组间距离。分隔线两侧同级留白相等，避免每段都套卡片。更大的距离用布局别名。
- **对齐**　以文字基线和共同左边界为准。图标在固定槽中居中，标记与文字间距一致。数值用 tabular-nums，比较列按末位或小数点对齐。标题与相邻操作共用对齐线，换行后保留阅读顺序。长型号、英文和路径可断行。让网格子项可收缩，避免固定文字区高度。
- **控件**　常规输入和按钮用 `--control-md` 或 `--control-lg`，密集操作可用 `--control-sm`。指针用 24/32/40 三档，触屏主要目标至少 44×44，扩大标签和热区，图标本身可小。使用 min-height 给文字留伸展空间，键盘焦点须完整可见。
- **形状**　[Fluent Shapes](https://fluent2.microsoft.design/shapes) 对应 `--radius-small/medium/large/xlarge` 为 2/4/8/12。直边栏为 0，常规输入 4，容器 8，独立弹层 12。50% 仅正圆，胶囊只给状态或分段控件。
- **例外**　允许 0、继承、内容自适应、百分比、fr、文本行长 ch、视口占高、由变量参与的计算。数据比例、SVG 坐标、Canvas 绘制、遮罩、阴影、焦点描边与运行时测量属于图形或状态。不得用这类例外控制常规间距或字号。

## 阅读层级与反馈

[Fluent Web 字阶](https://fluent2.microsoft.design/typography) 的字号/行高为 10/14、12/16、14/20、16/22、20/26、24/32、28/36、32/40、40/52、68/92。星鉴用 rem 随默认字号缩放，行高用无单位变量，中文段落允许较宽行距。

|用途|字号变量|默认大小|使用说明|
|---|---|---:|---|
|时间、图例、次要单位|--type-caption|12|限制在辅助信息，不承担唯一的警告|
|正文、表格、操作|--type-body|14|优先显示状态和证据，细节按需展开|
|强调行、表头|--type-strong|16|靠字重和位置区分层次|
|区块标题、页标题|--type-subtitle、--type-title|20、24|同级标题一致，页面只有一个主要标题|
|结论和核心指标|--type-heading、--type-display 及指标别名|28 起|字号随空间调整，避免多处抢夺注意力|

字体走 `--font-ui`、`--display` 与 `--nums`。明暗主题共用 `--bg`、`--panel`、`--ink`、`--muted`、`--line`、`--accent`。状态通过文字加图标或颜色表达。正常、警告、异常分别用 `--live`、`--warn`、`--negative`。保证[可访问性](https://fluent2.microsoft.design/accessibility)，普通文本对比度至少 4.5:1，大字和关键非文本元素至少 3:1。文字放大到 200% 仍可查阅和操作。

[动效](https://fluent2.microsoft.design/motion) 只用于按压、状态变化、展开与视线引导。短反馈 100–200 ms，结构过渡 250–400 ms。减少动态效果模式下跳过按压动画、自动滚动与装饰运动，仍显示完成或错误状态。不得引入远程字体、远程图形或常驻特效依赖。

### 星鉴的动效与操作

|场景|反馈|验收重点|
|---|---|---|
|配对、首次进入与更换候选|粒子沿三维轨道聚合、消散|外圈只表达候选占比。指针经过可预览，确认选择才重新散开。离屏、后台、减少动效时停止连续绘制。|
|手动刷新|监控状态条像灵动岛一样伸展，完成后收拢|接口返回决定成功或失败。刷新中禁止重复点击，保持读屏反馈和最近检查时间。|
|按钮、链接与折叠标题|果冻回弹，长行减小幅度|触摸、鼠标和键盘使用同一激活事件。连续点击先终止旧反馈，不排队，不推迟操作。|
|时间线证据、详情与配对面板|沿侧边或上沿空间折叠|正文与背景分层，关闭立即生效。滚动与键盘焦点保持可用。|
|模型体检、闭卷题库、数字指纹和复测|操作区下方层叠卡片，运行中显示流光边框|空闲、等待与运行按真实任务状态区分。保留轮数、消耗、授权与停止控件。|
|浅色、自动、深色|滑块液态融合，明暗互换时双侧镜像翻转|浏览器不支持视图过渡或用户减少动态效果时直接切换。主题值、选中项与存储值保持一致。|

统一用 `--motion-fast`、`--motion-feedback`、`--motion-transition`、`--motion-reveal` 控制节奏。弹性位移用 `--ease-spring`，透视距离用 `--depth`，焦点边缘与轻底色用 `--surface-rim`、`--surface-wash`。轨道粒子和任务循环可独立计时，界面无需等待。固定栏使用 `--dashboard-height` 实测值，字号或语言变化不应遮挡跳转目标。

## 对照阅读与选择

|官方资料|对星鉴的取舍|
|---|---|
|[Apple HIG Layout](https://developer.apple.com/design/human-interface-guidelines/layout) · [Typography](https://developer.apple.com/design/human-interface-guidelines/typography)|按可用区域排布，用缩进和留白表达从属关系。放大文字后允许控件增高、换行和减少列数。保留 Windows 字体。|
|[Material 3 自适应](https://m3.material.io/foundations/layout/layout-overview/adaptive-design) · [断点](https://m3.material.io/foundations/layout/breakpoints/overview)|参考 600、840、1200、1600 dp 界限与单栏、双栏切换方式。列表和详情共享宽度预算，设备名不决定布局。|
|[Fluent 2 布局](https://fluent2.microsoft.design/layout) · [形状](https://fluent2.microsoft.design/shapes)|作为实现基准，统一 4 px 节奏、Web 字阶、交互热区及响应范围。|
|[Carbon 间距](https://www.carbondesignsystem.com/building-blocks/foundations/spacing/overview) · [2x Grid](https://www.carbondesignsystem.com/building-blocks/foundations/2x-grid/guidelines)|间距从 2 延伸至 160。栏距随密度在 32、16 和 1 像素分隔之间选择。借鉴密集数据的共同对齐线，由父容器管理间隔。|
|[Atlassian 间距](https://atlassian.design/foundations/spacing/) · [网格](https://atlassian.design/foundations/grid/)|基数 8，0–8 用于紧密关系，12–24 用于组件，32–80 用于区域。沿用按关系选择变量的方法，导航、面板和主区各自处理内部对齐。|
|[Ant Design 布局](https://ant.design/docs/spec/layout) · [栅格](https://ant.design/components/grid/)|参考 24 栏比例和 8 的间隔步长。星鉴用 CSS Grid 表达分栏，避免再引入一套 576、768、992、1200、1600、1920 的栅格断点。|
|[React Bits](https://reactbits.dev/get-started/installation) · [Aceternity UI](https://ui.aceternity.com/components)|参考局部反馈和状态按钮，避免动态背景干扰读数。|
|[Motion Primitives](https://motion-primitives.com/docs/installation) · [官方源码](https://github.com/ibelick/motion-primitives) · [Cult UI](https://www.cult-ui.com/docs/installation/manual)|参考展开、选中和过渡的连续性，沿用原生 CSS 和现有交互。|
|[Animate UI](https://animate-ui.com/docs) · [Libraries.dev](https://libraries.dev/introduction)|保留语义和键盘路径，避免引入另一套组件基础库和高开销着色器。|

## 每次前端修改的验收流程

快速自检用 `pnpm --dir web run design:check`。普通 Web 构建也会检查源码，拦截不合规的固定尺寸、未定义变量、共享变量覆盖和任意断点。静态检查无法判断内容是否拥挤，交付前还须执行以下流程。

1. 先读规范和变量，列出受影响路径、状态与原有操作。新增页面或弹层先加入 `web/scripts/design-render.mjs` 的场景和合成数据。不得把真实用户记录、凭据或服务配置放入截图。
2. 在仓库根执行 `pnpm --dir web run design:verify`。它检查样式与负例，执行 TypeScript 检查，在隔离目录构建并用真实浏览器打开页面。使用现有 Edge 或通过 `AMO_BROWSER` 指定本机 Chromium。首次安装使用 `pnpm --dir web install --frozen-lockfile`。
3. 打开本轮 `web/test-results-design/<运行目录>/report.json`、`review.md` 和实际 PNG。至少核对 320、390、768、1440，覆盖中英、明暗、200% 字号及减少动效。检查首屏主次、左右共线、行距和分组、触屏操作、文字截断、固定栏遮挡、焦点、滚动边界和长内容。再走受影响的交互测试。
4. 核对 `report.json` 的 `motion` 和 `failures`。普通模式用桌面和触屏各走一次，检查 `island`、`dust`、`mirror`、`fold`、`progress`。复查动画中途切换、快速重复激活和实时启用减少动效。缺少浏览器能力时注明降级路径。不得向真实服务发起体检。
5. 出现溢出、错位、遮挡、主次不清或误触风险时，直接修正布局和变量，重跑并复看。不得仅凭构建成功、自动测量通过或旧截图作结论。记录最终截图目录、已看场景、修正及仍未覆盖项。
