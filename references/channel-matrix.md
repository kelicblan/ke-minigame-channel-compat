# 全渠道（Android / iOS / HarmonyOS）音频、渲染与系统差异速查表

> 本文档覆盖国内主流小游戏与快游戏渠道，按「超级 App 小游戏」「手机厂商快游戏」「跨系统底层机制」「iOS 抖音无声音专题排查」四个维度整理，作为统一兼容层 `ChannelCompat` 的规则依据。

---

## 一、超级 App 小游戏渠道（同时覆盖 Android & iOS）

| 渠道 | 全局对象与识别 | 音频核心机制与坑点 | 渲染、性能与内存坑点 | 生命周期、安全区与系统 API |
| :--- | :--- | :--- | :--- | :--- |
| **抖音小游戏** | `tt`<br>（`sys.Platform.BYTEDANCE_MINI_GAME`，注意部分容器含 `wx` 垫片，必须先判 `tt`） | **iOS 重点**：<br>1. `obeyMuteSwitch` 默认 `true`，静音键开启直接全静音；必须**同时**调用 `tt.setInnerAudioOption({ obeyMuteSwitch: false, mixWithOther: true })`（基础库 ≥ 2.4.0）+ 实例级 `ctx.obeyMuteSwitch = false`。<br>2. 若引擎走 WebAudio（`createWebAudioContext` / `useWebAudioImplement: true`），iOS 下需在真实手势（`touchend`/`click`）唤醒 `AudioContext.resume()`，并处理 iOS 特有的 `state === 'interrupted'` 状态；部分旧基础库 `useWebAudioImplement: true` 存在静音键桥接 Bug，必要时对 BGM 关闭该选项。<br>3. 激励视频/插屏广告、切后台、来电返回后常重置 `AVAudioSession`，必须重申 `setInnerAudioOption` + 真正 `pause()`/`play()`。<br>4. 音频格式严禁 `.ogg`，统一 CBR `.mp3` / `.m4a(AAC)` / 标准采样率（22.05k / 44.1kHz）`.wav`。<br>**Android**：并发约 8~10 路，短音效池化（≤5）+ 防抖（≥25ms）。 | **iOS**：<br>1. 普通模式无 JIT，可配置 `enableIOSHighPerformanceMode`（WKWebView，vConsole 蓝色）或 `enableIOSHighPerformanceModePlus`（双线程，vConsole 红色，降内存 150~300MB、修 WebGL2 兼容）。<br>2. 内存红线极严：2GB RAM 机型上限 ~1GB，3GB 机型 ~1.4GB，建议常驻 < 800MB。<br>3. iOS < 15.5 WebGL2 驱动有缺陷，需保留 WebGL1 降级；3x 屏限 DPR ≤ 1.5；慎用持续录屏（极易 OOM/掉帧）。<br>**Android**：WebGL2 多数可用，低端机保留 WebGL1 兜底。 | `tt.onShow` / `tt.onHide`<br>`tt.onAudioInterruptionBegin` / `End`<br>`tt.onMemoryWarning`<br>`tt.setPreferredFramesPerSecond`<br>`tt.triggerGC`<br>`tt.getSystemInfoSync`<br>`tt.getMenuButtonBoundingClientRect`（右上角胶囊区）<br>首包 ≤ 4MB |
| **微信小游戏** | `wx`<br>（`sys.Platform.WECHAT_GAME`，**必须放在识别链末尾**，防止误判快手/B站/抖音） | **iOS**：<br>1. 必须 `wx.setInnerAudioOption({ obeyMuteSwitch: false, mixWithOther: true })` + 实例级 `obeyMuteSwitch = false`。<br>2. `createInnerAudioContext({ useWebAudioImplement: true })` 适合高频短音效（零延迟、绕过实例上限），长 BGM 建议默认 `false` 省内存。<br>3. 中断（`onAudioInterruptionEnd`）与广告关闭后必须手动 `play()` 恢复。<br>**Android**：`InnerAudioContext` 并发上限约 10 路，超限报 `Too many InnerAudioContext instance`。 | **iOS**：<br>1. `game.json` 支持 `iOSHighPerformance` / `iOSHighPerformance+`。<br>2. 高性能模式 + WebGL2 下开启 GPU Instancing 时，Uniform/Instance Props 过多会导致模型闪烁或消失，需精简 Shader 变体或切高性能+模式。<br>3. 严格监听 `wx.onMemoryWarning` 降画质 + `wx.triggerGC()`。<br>**Android**：低端机动态降渲染分辨率。 | `wx.getWindowInfo` / `wx.getDeviceInfo` / `wx.getAppBaseInfo`（推荐替代已废弃的 `getSystemInfoSync`）<br>`wx.getMenuButtonBoundingClientRect`<br>`wx.setPreferredFramesPerSecond`<br>`wx.restartMiniProgram`<br>首包 ≤ 4MB |
| **快手小游戏** | `ks`<br>（可能注入 `wx` 垫片，识别必须早于 `wx`） | 对齐微信规范：支持 `ks.setInnerAudioOption`、`ks.createInnerAudioContext`、`ks.onAudioInterruptionBegin/End`。<br>**iOS**：默认 `obeyMuteSwitch = true`，切后台/中断后不自动恢复。<br>**Android**：并发上限约 8~10 路，必须池化复用 + 高频节流。 | iOS 内存敏感、高 DPR 填充率压力大（限 DPR ≤ 1.5）；Android 保留 WebGL1/2 兼容；避免在渲染高峰期并发解码大量音频。 | `ks.onShow` / `ks.onHide`<br>`ks.onMemoryWarning`<br>`ks.setPreferredFramesPerSecond`<br>`ks.getSystemInfoSync`<br>`ks.getMenuButtonBoundingClientRect` |
| **B站小游戏** | `bl`<br>（可能注入 `wx` 垫片，识别必须早于 `wx`） | 对齐微信规范：支持 `bl.setInnerAudioOption({ obeyMuteSwitch: false, mixWithOther: true })`、`bl.createInnerAudioContext`、`bl.onAudioInterruptionBegin/End`。<br>**iOS**：需显式关闭 `obeyMuteSwitch`，首次手势解锁 + 中断续播。 | 表现接近微信/抖音；通常由引擎适配插件封装 WebGL；安全区优先读 `bl.getSystemInfoSync().safeArea` 与胶囊区。 | `bl.onShow` / `bl.onHide`<br>`bl.onMemoryWarning`<br>`bl.getSystemInfoSync`<br>`bl.getMenuButtonBoundingClientRect` |
| **支付宝小游戏** | `my`<br>（`sys.Platform.ALIPAY_MINI_GAME`，识别早于 `wx`） | **关键差异**：<br>1. 支付宝小游戏 **没有全局 `my.setInnerAudioOption`**，必须通过拦截 `my.createInnerAudioContext()` 给每个实例单独设置 `ctx.obeyMuteSwitch = false`！<br>2. iOS 端对通道并发较敏感，频繁创建销毁易导致“越玩声音越少”，必须严格池化。<br>3. 音频路径需遵守沙箱与 HTTPS 域名白名单；`.mp3` 兼容性最佳。 | **iOS**：新版支付宝（≥ 10.6 / 10.8.6+）支持高性能/高性能+模式，旧版容器 WebGL 与多媒体 Bug 较多。<br>**Android**：部分旧容器 WebGL2 支持不完整，必须保留 WebGL1 兜底，默认 DPR ≤ 1.25~1.5。 | `my.onShow` / `my.onHide`<br>`my.onAudioInterruptionBegin` / `End`（判空）<br>`my.getSystemInfoSync`<br>`my.getMenuButtonBoundingClientRect`（判空） |
| **QQ 小游戏** | `qq`<br>（识别早于 `wx`） | 对齐微信规范：`qq.setInnerAudioOption`、`qq.createInnerAudioContext`、`qq.onAudioInterruptionBegin/End`，iOS 同样需关闭 `obeyMuteSwitch`。 | 同微信小游戏，注意低端 Android 机型占比偏高，保守 DPR 与特效档位。 | `qq.onShow` / `qq.onHide`<br>`qq.onMemoryWarning`<br>`qq.getSystemInfoSync` |

---

## 二、手机厂商快游戏渠道（Android / HarmonyOS，`qg` 联盟标准）

> 注：vivo、OPPO、小米、荣耀已逐步对齐快游戏联盟标准（`.minigame` / `@quick-game/cli`）；华为同时覆盖 Android 快游戏与 HarmonyOS 快游戏。

| 渠道 | 识别特征 | 音频核心机制与坑点 | 渲染与性能坑点 | 生命周期、屏幕与审核注意 |
| :--- | :--- | :--- | :--- | :--- |
| **华为快游戏 / 鸿蒙快游戏** | `sys.Platform.HUAWEI_QUICK_GAME` 或 `qg` + `brand/manufacturer` 含 `huawei`；鸿蒙 `platform === 'ohos'` | 1. 无 `setInnerAudioOption`，仅 `qg.createInnerAudioContext()`。<br>2. 并发上限严（建议 SFX 池 ≤ 4），用完复用或 `destroy()` 防闪退。<br>3. 旧版 `currentTime` 偶发返回 `string`，需强转 `Number(...) \|\| 0`。<br>4. 相对路径沙箱校验严，使用标准路径或 CDN URL。<br>5. 切后台/来电必须真正 `pause()`，恢复时手动 `play()`。 | 1. 中低端机与旧版 Runtime 存在 WebGL2 黑屏，必须保留 WebGL1 降级。<br>2. 高刷屏（90/120Hz）不锁帧会严重发热且 `dt` 异常，务必调 `qg.setPreferredFramesPerSecond(60)`。<br>3. 部分 GPU 片元着色器 `mediump` 花屏，自定义 Shader 做好 `highp` 声明与降级。<br>4. 纹理压缩优先 **ETC2**；默认 DPR ≤ 1.25。 | 1. **折叠屏/平板多**：必须监听 `onWindowResize` 动态更新画布与安全区。<br>2. 必须监听 `webglcontextlost / restored`。<br>3. 关注 `minPlatformVersion` 基线；切后台不暂停音画极易审核驳回。 |
| **荣耀快游戏** | `qg` + `brand/manufacturer` 含 `honor` | 同快游戏联盟标准：SFX 池 ≤ 4、高频防抖 ≥ 30ms、切后台 `pause()`、回前台 `play()`。 | 锁 60fps、默认 DPR ≤ 1.25 + 动态帧率降级、保留 WebGL1/2 双后端、优先 ETC2 纹理。 | 关注折叠屏（Magic V 系列）`onWindowResize` 适配；`qg.onShow/onHide`。 |
| **vivo 快游戏** | `sys.Platform.VIVO_MINI_GAME` 或 `qg` + `vivo/iqoo` | 1. 频繁创建销毁 `InnerAudioContext` 极易**底层 MediaPlayer 句柄泄漏**导致无声或崩溃，必须单例池化（≤ 4）且复用前 `offEnded()`。<br>2. `currentTime` 强转数值，监听 `onError` 防御。 | 千元机占比高：保守 DPR ≤ 1.25、禁用高开销实时阴影、保留 WebGL1 兜底与 `webglcontextlost` 恢复。 | 合理配置 `manifest.json` 的 `minPlatformVersion`；`qg.onShow/onHide`、`qg.onMemoryWarning`（判空）。 |
| **OPPO 快游戏** | `sys.Platform.OPPO_MINI_GAME` 或 `qg` + `oppo/realme/oneplus` | 并发受限（≤ 4）、短音效节流（≥ 30ms）、复用前清理事件监听防泄漏、切后台暂停、回前台续播。 | 部分 ColorOS 旧版 Runtime 对复杂 WebGL2 特性支持一般，Shader 兼容 WebGL1/2；高刷屏（一加/OPPO 120Hz）锁 60fps。 | `qg.onShow/onHide`、`qg.onMemoryWarning`（判空）、`qg.setPreferredFramesPerSecond`。 |
| **小米快游戏** | `sys.Platform.XIAOMI_QUICK_GAME` 或 `qg` + `xiaomi/redmi/poco` | 同快游戏联盟标准：SFX 池 ≤ 4、切后台停音、复用清理监听。 | 同快游戏联盟标准：保留 WebGL1/2、DPR ≤ 1.25、高刷屏锁 60fps。 | `qg.onShow/onHide`、关注 `minPlatformVersion`。 |

---

## 三、iOS vs Android vs HarmonyOS 底层机制对比

| 维度 | iOS | Android | HarmonyOS（鸿蒙） |
| :--- | :--- | :--- | :--- |
| **静音键与音频会话** | 默认 `AVAudioSessionCategoryAmbient` 受物理静音键影响；需 `obeyMuteSwitch: false` 切至 `Playback`。 | 无物理静音键拦截，但受硬件音频通道并发上限限制。 | 遵循快游戏/元服务音频焦点规范，切后台与中断必须暂停。 |
| **自动播放与 WebAudio** | 严格要求真实用户手势（部分容器仅 `touchend`/`click` 放行）；`AudioContext.state` 存在 `suspended` 和 iOS 特有 **`interrupted`** 两种挂起态，均需 `resume()`。 | 相对宽松，但仍建议统一在首次手势后启动 BGM。 | 建议统一在首次手势后启动 BGM，避免冷启动卡顿。 |
| **音频格式与采样率** | **严禁 `.ogg`**；统一 CBR `.mp3` / `.m4a(AAC)` 或 22.05k/44.1kHz 16-bit `.wav`。 | `.mp3` 最稳，低端机避免过高码率与非标采样率。 | `.mp3` / `.aac` 通用。 |
| **内存与显存** | 极度敏感（高性能模式 2GB 机型 < 1GB 红线），控 DPR ≤ 1.5、ASTC 压缩、监听 `onMemoryWarning` + `triggerGC`。 | 碎片化严重，关注句柄泄漏、WebGL1 兜底与 DrawCall/填充率。 | 关注多端流转与折叠屏分辨率切换时的显存释放。 |
| **渲染与纹理压缩** | 优先 ASTC；注意 iOS < 15.5 WebGL2 缺陷及高性能模式 GPU Instancing 限制。 | 优先 ETC2（低端机回退）；注意 `mediump` 精度与高刷屏（90/120Hz）锁帧。 | 优先 ETC2 / ASTC；注意折叠屏 `onWindowResize` 动态视口。 |
| **广告返回后状态** | 激励视频/插屏结束后经常重置音频会话或挂起 BGM，必须重申 `setInnerAudioOption` + `resume()` + 重新 `play()`。 | 部分渠道广告切回触发 `onShow`，需防 BGM 重复叠加播放。 | 同 Android，切回后统一按状态机恢复单实例 BGM。 |

---

## 四、专题：苹果打开抖音小游戏没有声音（7 大根因速查表）

当发行或测试反馈「iPhone 打开抖音小游戏没有声音」时，按以下 7 条逐一排查（99% 的线上无声问题均落在此范围内）：

| 编号 | 常见现象 | 底层根因 | 统一兼容层修复手段 |
| :--- | :--- | :--- | :--- |
| **1** | 手机开了侧边静音键，完全没声音；关静音键就有声 | `tt` 默认 `obeyMuteSwitch = true`（`Ambient` 模式） | 启动最早阶段调用 `tt.setInnerAudioOption({ obeyMuteSwitch: false, mixWithOther: true })` **并**拦截 `tt.createInnerAudioContext` 给每个实例注入 `ctx.obeyMuteSwitch = false`。 |
| **2** | 进游戏首屏没声，或点了按钮依然没声 | iOS 禁止无手势自动播放；或仅在 `TOUCH_START` 解锁而容器只在 `TOUCH_END/CLICK` 放行；或起播时 `volume = 0` 被系统忽略 | 在 `TOUCH_START` / `TOUCH_END` / `MOUSE_UP` 均触发幂等 `unlock()`；首播音量 ≥ `0.01`；唤醒所有 `AudioContext.resume()`。 |
| **3** | 引擎用 WebAudio，静音键开着没声或切后台回来没声 | WebAudio `AudioContext` 处于 `suspended` 或 iOS 特有的 `interrupted` 状态；或旧基础库 `useWebAudioImplement: true` 未正确切换 `AVAudioSession` | 同时监听并恢复 `suspended` 与 `interrupted` 状态；手势解锁时重申 `setInnerAudioOption`；若某旧基础库持续无声，BGM 降级为 `InnerAudioContext`（`useWebAudioImplement: false`）。 |
| **4** | 看完激励视频/插屏广告回来，游戏彻底哑巴 | 广告组件关闭后重置了 iOS 音频会话，或只改了音量未重新 `play()` | 广告 `onClose` 调用 `ChannelCompat.notifyAdState(false)`，内部重申 `setInnerAudioOption` + 唤醒 WebAudio + 强制重新 `play()` BGM。 |
| **5** | 切后台、下拉控制中心、接电话回来没声音 | 未监听 `tt.onAudioInterruptionBegin/End` 和 `tt.onHide/onShow`，或切后台只改 `volume = 0` 没真正 `pause()` | 切后台/中断开始真正 `pause()` 循环音、`stop()` 短音效；回前台/中断结束重申选项并重新 `play()`。 |
| **6** | 玩着玩着突然没声音（尤其是连击/收集音效后） | 并发超过通道上限（~10 路），或空闲循环声源（如持续刮擦音）以 `volume = 0` 空转占满通道 | 池化复用（小游戏 ≤ 5、快游戏 ≤ 4）+ 同名短音效防抖（25~30ms）+ 静音循环音自动 `pause()` 释放通道。 |
| **7** | 只有某几个音效/BGM 没声音，其他有声音 | 文件为 `.ogg`（iOS 不支持），或 MP3 为非标采样率（如 96kHz）/异常 VBR 编码导致 iOS 解码静默失败 | 全量音频统一转为 CBR `44.1kHz`（或 `22.05kHz`）`.mp3` / `.m4a` 或标准 16-bit `.wav`。 |
