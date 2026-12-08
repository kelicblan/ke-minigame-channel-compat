---
name: ke-minigame-channel-compat
description: >-
  全渠道小游戏与快游戏（抖音 tt、微信 wx、快手 ks、B站 bl、支付宝 my、QQ qq、华为/鸿蒙/荣耀/vivo/OPPO/小米 qg、Web/H5）
  在 Android、iOS 与 HarmonyOS 三端的兼容性排查、审计与统一适配治理方案。
  适用于排查或预防 iOS 抖音/微信/支付宝无声音（静音键 obeyMuteSwitch、WebAudio suspended/interrupted 未唤醒、
  切后台/激励视频广告/来电中断后无声、音频通道并发超限与句柄泄漏、音频编码不兼容）、
  WebGL1/WebGL2 渲染黑屏花屏、iOS 高性能/高性能+模式 OOM 闪退与 GPU Instancing 异常、
  高刷屏锁帧、DPR/帧率自适应、刘海屏与胶囊安全区/折叠屏适配、以及多渠道生命周期与重启兜底。
  支持 Cocos Creator 3.x 与 Web/小游戏项目。
---

# 全渠道（Android / iOS / HarmonyOS）兼容性检查与统一处理 Skill

本 Skill 用于对多渠道小游戏 / 快游戏项目进行系统性的 **兼容性审计（Audit）** 与 **统一兼容层落地（Remediation）**，覆盖：
- **超级 App 小游戏（Android + iOS）**：抖音（`tt`）、微信（`wx`）、快手（`ks`）、B站（`bl`）、支付宝（`my`）、QQ（`qq`）
- **手机厂商快游戏（Android / HarmonyOS）**：华为/鸿蒙（`qg`）、荣耀（`qg`）、vivo（`qg`）、OPPO（`qg`）、小米（`qg`）
- **Web / H5 预览与兜底**：iOS Safari / Android Chrome / Desktop

> 详细渠道差异矩阵与「iOS 抖音无声音 7 大根因速查表」见 [channel-matrix.md](./references/channel-matrix.md)；Cocos Creator 3.x 统一兼容层模板见 [channel-compat-template.ts](./references/channel-compat-template.ts)。

---

## 一、执行流程（4 步法）

收到用户反馈某渠道/某系统的音画异常（如“苹果打开抖音没声音”“华为快游戏黑屏”“iOS 微信闪退”）或要求做全渠道上线前兼容体检时，严格按以下 4 步执行：

### Step 1：现状扫描（Audit）
在修改任何代码前，先扫描目标工程并逐项核对以下 5 大模块：

1. **音频系统审计**
   - **全局 + 实例双保险**：是否调用 `setInnerAudioOption({ obeyMuteSwitch: false, mixWithOther: true })`（抖音 `tt` / 微信 `wx` / 快手 `ks` / B站 `bl` / QQ `qq`），**且**拦截 `createInnerAudioContext()` 为每个实例注入 `obeyMuteSwitch = false`（支付宝 `my` 无全局 `setInnerAudioOption`，且引擎底层新建的实例需要实例级兜底）。
   - **WebAudio 状态唤醒与自建音频引擎**：若引擎或业务使用 WebAudio（`AudioContext` / `createWebAudioContext` / `useWebAudioImplement: true`），必须同时处理 `'suspended'` 与 **iOS 特有的 `'interrupted'`** 状态；且在小游戏环境中**严禁仅依赖 `window.addEventListener("pointerdown/touchend")`**（小游戏无完整 DOM 或不派发给 `window`），必须在引擎输入桥（如 Cocos `TOUCH_START` / `TOUCH_END` / `MOUSE_UP`）中显式调用 `ChannelCompat.unlockAudioOnGesture()` + `audio.resume()`；避免 `volume = 0` 时直接 `play()` 循环音乐。
   - **中断与广告恢复**：切后台（`onHide`/`onShow`）、激励视频/插屏广告关闭、系统音频中断（`onAudioInterruptionBegin`/`End`）时，是否**真正调用 `pause()` 并重申 `setInnerAudioOption` + 重新 `play()`**（仅改音量在 iOS 上会永久无声）。
   - **并发通道与句柄泄漏**：并发是否超过小游戏硬上限（~10 路，建议 SFX 池 ≤ 5）或快游戏稳定上限（≤ 4）；复用前是否注销旧 `onEnded` 监听防 vivo/OPPO/华为句柄泄漏；空闲循环声源（如持续刮擦/引擎音）是否在音量衰减至 `< 0.005` 时主动 `pause()` 释放通道。
   - **格式与采样率**：严禁 `.ogg`（iOS 不兼容）及非标采样率（如 96kHz）/异常 VBR；统一使用 CBR `44.1kHz / 22.05kHz` `.mp3` / `.m4a(AAC)` 或 16-bit `.wav`。

2. **渲染、性能与内存审计**
   - **WebGL1/2 双后端**：检查引擎模块/构建配置（如 `settings/v2/packages/engine.json`），全渠道发行必须同时保留 `gfx-webgl` 与 `gfx-webgl2`（防止老旧 iOS < 15.5、支付宝旧容器与中低端快游戏黑屏）。
   - **iOS 高性能/高性能+模式与内存红线**：检查 `enableIOSHighPerformanceMode` / `iOSHighPerformance` 配置；iOS 2GB 机型内存上限约 1GB，需监听 `onMemoryWarning` 主动降画质 + `triggerGC()`，慎用抖音持续录屏；注意微信 iOS 高性能模式 + WebGL2 下 GPU Instancing 的 Uniform 限制。
   - **DPR、高刷锁帧与纹理压缩**：限制最大 DPR（iOS/小游戏 ≤ `1.5`，快游戏/低端 Android ≤ `1.25`）；调用 `setPreferredFramesPerSecond(60)` 防止华为/荣耀/OPPO/vivo 90/120Hz 高刷屏发热与 `dt` 异常；纹理压缩按平台区分（iOS 优先 ASTC，Android/快游戏优先 ETC2）。
   - **Shader 与上下文丢失**：排查片元着色器 `mediump` 精度花屏、三元分支采样求导伪影、除零未保护；监听 `webglcontextlost / restored`，无 `location.reload()` 时走 `restartMiniProgram / exitMiniProgram / exitApplication`。

3. **生命周期、安全区与折叠屏审计**
   - `onHide / onShow` 同时对接引擎与宿主事件，确保切后台必存档、必停音、必停帧率统计（否则华为/快游戏审核易驳回）。
   - 刘海屏/挖孔屏安全区优先 `sys.getSafeAreaRect()`，全 0 时回退宿主 `getWindowInfo / getSystemInfoSync().safeArea / statusBarHeight`。
   - 超级 App 小游戏右上角必须避让平台胶囊区，优先读 `getMenuButtonBoundingClientRect()`。
   - 华为/荣耀/vivo/OPPO 折叠屏与平板需监听 `onWindowResize` 动态重算视口与安全区。

4. **渠道识别优先级审计**
   - 抖音（`tt`）、快手（`ks`）、B站（`bl`）、支付宝（`my`）、QQ（`qq`）部分环境会注入 `wx` 兼容垫片，**严禁先判 `window.wx`**。
   - 正确探测优先级：`sys.platform` 精准匹配 → `tt` / `ks` / `bl` / `my` / `qq` 专有全局对象 → `qg`（再按 `brand / manufacturer` 细分 `huawei / honor / vivo / oppo / xiaomi`）→ `wx` → `web / native`。

5. **分包与打包配置审计**
   - 微信/抖音/快手/B站/支付宝主包 ≤ 4MB，音频与重资源拆分为本地分包；快游戏关注 `manifest.json` 的 `minPlatformVersion` 与快游戏联盟统一规范（`@quick-game/cli`）。

---

### Step 2：落地统一兼容层（`ChannelCompat`）
在项目核心目录（如 `assets/scripts/core/ChannelCompat.ts`）建立单一事实来源的跨渠道兼容层（直接复用 [channel-compat-template.ts](./references/channel-compat-template.ts)）：

1. **最早期初始化**：入口脚本（如 `GameBoot.start()`）**第一行**调用 `ChannelCompat.init()`，**严格早于任何 `audio.preload()` 与 `Screen.init()`**。
2. **音频双保险 + WebAudio 托管**：
   - 全局调用 `setInnerAudioOption({ obeyMuteSwitch: false, mixWithOther: true, speakerOn: true })`。
   - 幂等代理 `createInnerAudioContext`，自动注入实例级 `obeyMuteSwitch = false`（兼容支付宝与引擎内部新建实例），在 `qg` 快游戏对 `currentTime` 做 `Number(...) || 0` 强转。
   - 提供 `registerWebAudioContext(ctx)` 与 `resumeWebAudioContexts()`，统一处理 `'suspended'` 与 iOS `'interrupted'` 状态。
3. **事件桥接与广告钩子**：统一绑定 `onAudioInterruptionBegin / End`、`onShow / onHide`、`onMemoryWarning`、`onWindowResize`，并提供 `notifyAdState(showing)` 供广告模块在激励视频/插屏前后调用。
4. **策略下发**：按 `(channel, os, benchmarkLevel, iosHighPerformance)` 输出 `audioProfile` 与 `renderProfile`。

---

### Step 3：业务层接入改造
1. **音频管理器（AudioMgr）**：
   - SFX 池大小取 `ChannelCompat.audioProfile.poolSize`（快游戏 `4`、小游戏 `5`、Web `8`），高频同名音效按 `sfxMinIntervalMs` 防抖，复用前清理事件监听。
   - 幂等 `unlock()` 同时绑定 `TOUCH_START`、`TOUCH_END`、`MOUSE_UP` 并调用 `ChannelCompat.unlockAudioOnGesture()`；BGM 起播初始音量 ≥ `0.01`。
   - 订阅 `ChannelCompat.onAudioInterrupt` 与 `onVisibility`：中断/隐藏时真正 `pause()` 循环声源 + `stop()` 短音效；恢复时重新 `play()`。
   - 空闲持续音效（音量 < `0.005`）自动 `pause()` 释放硬件通道。
2. **广告封装层（AdMgr）**：
   - 激励视频/插屏展示前调用 `ChannelCompat.notifyAdState(true)`，关闭回调（无论是否看完）必调 `ChannelCompat.notifyAdState(false)`。
3. **屏幕与渲染管理（Screen / Loop）**：
   - 安全区走 `ChannelCompat.getSafeAreaCss(W, H)`，右上角胶囊避让走 `ChannelCompat.getMenuButtonRect(W, H)`，订阅 `onWindowResize` 适配折叠屏。
   - 渲染 DPR 受 `renderProfile.maxDpr` 约束，订阅 `onMemoryWarning` 降画质并 `triggerGC()`。
   - WebGL 画布接入 `ChannelCompat.bindWebGLContextEvents(canvas, ...)`。

---

### Step 4：多端回归验收清单（Verification）
修改完成后，先完成本地类型检查、构建与冒烟验证，再输出以下真机必测项交给 QA / 发行：

| 必测场景 | 目标设备/渠道 | 预期结果 |
| :--- | :--- | :--- |
| **iOS 静音键开启进游戏** | iPhone + 抖音 / 微信 / 快手 / B站 / 支付宝 | 首次点击屏幕后，BGM 与所有音效正常外放 |
| **切后台 / 下拉控制中心 / 接电话返回** | iOS & Android & 鸿蒙全渠道 | 切后台立即静音停播；返回前台 1 秒内 BGM 自动恢复 |
| **激励视频 / 插屏广告播完返回** | iOS 抖音 / 微信 / 支付宝 | 广告期间游戏静音；广告关闭后游戏 BGM 与音效正常恢复 |
| **高频连续触发音效（连击/金币）** | 华为 / 荣耀 / vivo / OPPO / 小米快游戏 + iOS | 无爆音、无后续永久哑火、无 MediaPlayer 句柄泄漏 |
| **低端 Android 与 iOS 3x 屏长玩 5 分钟** | 千元机 Android + iPhone（含高性能模式） | 帧率平稳（高刷屏锁 60fps 不发烫）、无 WebGL 黑屏花屏、无 OOM 闪退 |
| **刘海屏 / 胶囊区 / 折叠屏切换** | iPhone 灵动岛 + Android 挖孔屏 + 华为/荣耀折叠屏 | 顶部 HUD 与右上角胶囊无重叠；折叠屏展开/折叠画布正常重排 |
