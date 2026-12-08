# ke-minigame-channel-compat

全渠道小游戏与快游戏（Android / iOS / HarmonyOS 三端）兼容性排查、审计与统一适配治理 Agent Skill，支持 Cocos Creator 3.x 与 Web/小游戏项目。

---

## 覆盖渠道与平台

- **超级 App 小游戏（Android + iOS）**：抖音（`tt`）、微信（`wx`）、快手（`ks`）、B站（`bl`）、支付宝（`my`）、QQ（`qq`）
- **手机厂商快游戏（Android / HarmonyOS）**：华为/鸿蒙、荣耀、vivo、OPPO、小米（`qg`）
- **Web / H5**：iOS Safari、Android Chrome、桌面端

---

## 核心能力

- **音频兼容性治理（重点解决 iOS 抖音/微信/支付宝无声）**：
  - 全局 `setInnerAudioOption({ obeyMuteSwitch: false, mixWithOther: true })` + 实例级 `createInnerAudioContext` 代理双保险（兼容支付宝无全局配置场景）。
  - WebAudio 状态唤醒，同时处理 `'suspended'` 与 iOS 特有的 `'interrupted'` 状态。
  - 切后台、激励视频/插屏广告关闭、系统音频中断后完整执行 `pause()` + 重申配置 + 重新 `play()`。
  - 并发通道池限流、复用前清理 `onEnded` 防句柄泄漏、音频编码与采样率核查（禁用 `.ogg`）。
- **渲染、性能与内存治理**：
  - 保留 WebGL1 / WebGL2 双后端防黑屏，监听 `webglcontextlost / restored`。
  - iOS 高性能模式 OOM 内存告警降画质 + `triggerGC()`，高刷屏（90/120Hz）锁 60fps、DPR 限制与分平台纹理压缩（ASTC / ETC2）。
- **生命周期、安全区与折叠屏**：
  - `onHide / onShow` 切后台必停音与存档；刘海屏安全区、右上角胶囊避让、折叠屏 `onWindowResize` 动态重算。
- **渠道识别优先级与分包规范**：
  - 规避抖音/快手/支付宝注入 `wx` 垫片导致的渠道误判；核查主包 4MB 红线与快游戏 `manifest.json`。

---

## 目录结构

```text
ke-minigame-channel-compat/
├── SKILL.md                               # Skill 主入口、4 步改造流程与真机回归验收清单
├── README.md                              # 项目说明文档
└── references/
    ├── channel-matrix.md                  # 各渠道差异矩阵与「iOS 抖音无声音 7 大根因速查表」
    └── channel-compat-template.ts         # Cocos Creator 3.x 跨渠道统一兼容层代码模板（ChannelCompat）
```

---

## 安装到开发工具

### Antigravity（全局生效）

```powershell
git clone https://github.com/kelicblan/ke-minigame-channel-compat.git "$env:USERPROFILE\.gemini\config\skills\ke-minigame-channel-compat"
```

### 项目级安装

将本仓库克隆或复制到目标项目的 `.agents/skills/ke-minigame-channel-compat` 目录即可。

---

## 使用方式

在游戏项目中直接向 AI 助手描述兼容问题或体检需求，例如：

- “排查苹果手机打开抖音小游戏没声音的问题”
- “给这个 Cocos 项目接入全渠道小游戏/快游戏统一兼容层”
- “上线前做一次微信、抖音、华为快游戏三端兼容性体检”

Agent 将自动触发 `ke-minigame-channel-compat`，按 **现状扫描（Audit） → 落地 `ChannelCompat` → 业务层接入改造 → 多端真机验收清单** 4 步执行。
