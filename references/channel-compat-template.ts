import { game, sys } from 'cc';

/**
 * Cocos Creator 3.x 全渠道（抖音/微信/快手/B站/支付宝/QQ/华为/鸿蒙/荣耀/vivo/OPPO/小米/Web/Native）
 * 与跨系统（iOS / Android / HarmonyOS / Desktop）统一兼容层参考模板（v2）。
 *
 * 接入顺序（严格遵守）：
 * 1. 入口脚本 start() 第一行调用 ChannelCompat.init()（必须严格早于任何 audio.preload() 与 Screen.init()）
 * 2. AudioMgr 订阅 ChannelCompat.onAudioInterrupt(...) 与 onVisibility(...)，并使用 audioProfile
 *    - 若自建了 Web AudioContext，调用 ChannelCompat.registerWebAudioContext(ctx) 统一托管唤醒
 * 3. 输入层在 TOUCH_START / TOUCH_END / MOUSE_UP 均调用 ChannelCompat.unlockAudioOnGesture() + audio.unlock()
 * 4. 广告封装层在激励视频/插屏展示前后调用 ChannelCompat.notifyAdState(true / false)
 * 5. Screen 使用 ChannelCompat.getSafeAreaCss(W, H)、getMenuButtonRect(W, H)、renderProfile、
 *    onWindowResize(...) 与 onMemoryWarning(...)
 * 6. WebGL 画布接入 ChannelCompat.bindWebGLContextEvents(canvas, onLost, onRestored)
 */

export type ChannelId =
    | 'douyin' | 'wechat' | 'kuaishou' | 'bilibili' | 'alipay' | 'qq'
    | 'huawei' | 'honor' | 'vivo' | 'oppo' | 'xiaomi' | 'quickgame'
    | 'web' | 'native' | 'unknown';

export type OsKind = 'ios' | 'android' | 'ohos' | 'desktop' | 'unknown';

export interface SafeInsets { left: number; right: number; top: number; bottom: number; }
export interface MenuButtonRect { left: number; top: number; width: number; height: number; right: number; bottom: number; }

export interface AudioProfile {
    /** 短音效并发池大小（快游戏 4、小游戏 5、Web 8） */
    poolSize: number;
    /** 高频同名短音效最小间隔（ms） */
    sfxMinIntervalMs: number;
    /** 是否需要显式关闭 iOS 静音键跟随 */
    disableMuteSwitch: boolean;
    /** 切回前台/中断结束/广告关闭后是否重申音频会话并重播 */
    reassertOnResume: boolean;
    /** 短音效是否优先启用 useWebAudioImplement（仅微信等稳定支持渠道建议开启） */
    preferWebAudioForSfx: boolean;
}

export interface RenderProfile {
    /** 默认画质档位：0 最高 ~ 3 最低 */
    defaultQLevel: number;
    /** 最大渲染 DPR 上限 */
    maxDpr: number;
    /** 目标帧率（高刷屏统一锁 60fps 防发热与 dt 异常） */
    targetFps: number;
    /** 是否处于 iOS 高性能模式（内存红线更严） */
    iosHighPerformance: boolean;
    /** 是否处于 iOS 高性能+模式 */
    iosHighPerformancePlus: boolean;
    /** 推荐首选纹理压缩格式 */
    preferredTextureFormat: 'astc' | 'etc2' | 'png';
}

const PATCHED_FLAG = '__minigameInnerAudioPatched_v2';

class ChannelCompatImpl {
    channel: ChannelId = 'unknown';
    os: OsKind = 'unknown';
    host: any = null;
    sysInfo: any = null;
    audioProfile: AudioProfile = {
        poolSize: 8,
        sfxMinIntervalMs: 15,
        disableMuteSwitch: false,
        reassertOnResume: false,
        preferWebAudioForSfx: false,
    };
    renderProfile: RenderProfile = {
        defaultQLevel: 0,
        maxDpr: 2,
        targetFps: 60,
        iosHighPerformance: false,
        iosHighPerformancePlus: false,
        preferredTextureFormat: 'png',
    };

    private inited = false;
    private adShowing = false;
    private interruptListeners: Array<(interrupted: boolean) => void> = [];
    private visibilityListeners: Array<(hidden: boolean) => void> = [];
    private memoryListeners: Array<() => void> = [];
    private resizeListeners: Array<(w: number, h: number) => void> = [];
    private webAudioContexts: Set<any> = new Set();

    get isMiniOrQuickGame(): boolean {
        return this.channel !== 'web' && this.channel !== 'native' && this.channel !== 'unknown';
    }
    get isQuickGame(): boolean {
        return this.channel === 'huawei' || this.channel === 'honor'
            || this.channel === 'vivo' || this.channel === 'oppo'
            || this.channel === 'xiaomi' || this.channel === 'quickgame';
    }
    get isSuperAppMiniGame(): boolean {
        return this.channel === 'douyin' || this.channel === 'wechat'
            || this.channel === 'kuaishou' || this.channel === 'bilibili'
            || this.channel === 'alipay' || this.channel === 'qq';
    }
    get isIOS(): boolean { return this.os === 'ios'; }
    get isAdShowing(): boolean { return this.adShowing; }

    init(): void {
        if (this.inited) return;
        this.inited = true;
        this.detectChannelAndHost();
        this.sysInfo = this.readSystemInfo();
        this.refineQuickGameBrand();
        this.detectOs();
        this.buildProfiles();

        // 音频双保险：全局选项 + 拦截 createInnerAudioContext 实例级属性
        this.applyAudioSessionOption();
        this.patchCreateInnerAudioContext();

        // 生命周期、音频中断、内存警告、折叠屏/窗口缩放
        this.bindAudioInterruption();
        this.bindHostLifecycle();
        this.bindMemoryWarning();
        this.bindWindowResize();

        // 锁定目标帧率（防止华为/荣耀/OPPO/vivo 120Hz 高刷屏发热与物理 dt 抖动）
        this.applyPreferredFps(this.renderProfile.targetFps);
    }

    onAudioInterrupt(fn: (interrupted: boolean) => void): () => void {
        this.interruptListeners.push(fn);
        return () => { const i = this.interruptListeners.indexOf(fn); if (i >= 0) this.interruptListeners.splice(i, 1); };
    }
    onVisibility(fn: (hidden: boolean) => void): () => void {
        this.visibilityListeners.push(fn);
        return () => { const i = this.visibilityListeners.indexOf(fn); if (i >= 0) this.visibilityListeners.splice(i, 1); };
    }
    onMemoryWarning(fn: () => void): () => void {
        this.memoryListeners.push(fn);
        return () => { const i = this.memoryListeners.indexOf(fn); if (i >= 0) this.memoryListeners.splice(i, 1); };
    }
    onWindowResize(fn: (w: number, h: number) => void): () => void {
        this.resizeListeners.push(fn);
        return () => { const i = this.resizeListeners.indexOf(fn); if (i >= 0) this.resizeListeners.splice(i, 1); };
    }

    /** 注册自建的 Web AudioContext，便于在手势/切前台/中断结束/广告关闭时统一唤醒 */
    registerWebAudioContext(ctx: any): void {
        if (ctx && typeof ctx.resume === 'function') this.webAudioContexts.add(ctx);
    }

    /** 设置/重申小游戏全局音频会话选项（核心修复 iOS 抖音/微信/快手/B站/QQ 无声音；支付宝自动降级走实例补丁） */
    applyAudioSessionOption(): void {
        const h = this.host;
        if (!h || typeof h.setInnerAudioOption !== 'function') return;
        try {
            h.setInnerAudioOption({ obeyMuteSwitch: false, mixWithOther: true, speakerOn: true });
        } catch (e) { /* ignore */ }
    }

    /**
     * 唤醒所有挂起的 Web AudioContext（同时覆盖标准 'suspended' 与 iOS 特有的 'interrupted' 状态）
     */
    resumeWebAudioContexts(): void {
        const candidates: any[] = Array.from(this.webAudioContexts);
        const g = globalThis as any;
        // 兼容 Cocos 内部可能挂载的 AudioContext 引用
        if (g.__audioSupport?.context) candidates.push(g.__audioSupport.context);
        for (const ctx of candidates) {
            try {
                if (ctx && (ctx.state === 'suspended' || ctx.state === 'interrupted')) {
                    const p = ctx.resume?.();
                    if (p && typeof p.catch === 'function') p.catch(() => {});
                }
            } catch (e) { /* ignore */ }
        }
    }

    /** 用户真实手势（TOUCH_START / TOUCH_END / MOUSE_UP）时调用，确保 iOS 音频彻底解锁 */
    unlockAudioOnGesture(): void {
        if (this.audioProfile.disableMuteSwitch) this.applyAudioSessionOption();
        this.resumeWebAudioContexts();
    }

    /**
     * 广告（激励视频 / 插屏）展示前后调用：
     * - showing = true：通知音频系统暂停 BGM 与音效
     * - showing = false：重申 iOS 音频会话、唤醒 WebAudio、通知音频系统恢复 BGM
     */
    notifyAdState(showing: boolean): void {
        if (this.adShowing === showing) return;
        this.adShowing = showing;
        if (!showing) {
            this.applyAudioSessionOption();
            this.resumeWebAudioContexts();
        }
        this.emitInterrupt(showing);
    }

    applyPreferredFps(fps: number): void {
        const target = Math.max(30, Math.min(60, Math.round(fps)));
        try { game.frameRate = target; } catch (e) { /* ignore */ }
        try { this.host?.setPreferredFramesPerSecond?.(target); } catch (e) { /* ignore */ }
    }

    triggerGC(): void {
        try { this.host?.triggerGC?.(); } catch (e) { /* ignore */ }
    }

    /** 获取刘海屏 / 挖孔屏 / 底部安全区（自动回退宿主 API） */
    getSafeAreaCss(W: number, H: number): SafeInsets {
        const safe: SafeInsets = { left: 0, right: 0, top: 0, bottom: 0 };
        try {
            const r = sys.getSafeAreaRect();
            if (r && r.width > 0 && r.height > 0) {
                safe.left = Math.max(0, r.x);
                safe.bottom = Math.max(0, r.y);
                safe.right = Math.max(0, W - r.x - r.width);
                safe.top = Math.max(0, H - r.y - r.height);
            }
        } catch (e) { /* ignore */ }
        if (safe.top === 0 && safe.bottom === 0 && this.isMiniOrQuickGame) {
            const info = this.readSystemInfo() || this.sysInfo;
            const sa = info?.safeArea;
            if (sa && typeof sa.top === 'number') {
                const sw = info?.windowWidth || info?.screenWidth || W;
                const sh = info?.windowHeight || info?.screenHeight || H;
                safe.top = Math.max(0, Math.round(sa.top * (sh > 0 ? H / sh : 1)));
                safe.left = Math.max(0, Math.round((sa.left || 0) * (sw > 0 ? W / sw : 1)));
                if (typeof sa.bottom === 'number' && sh > 0) safe.bottom = Math.max(0, Math.round((sh - sa.bottom) * (H / sh)));
                if (typeof sa.right === 'number' && sw > 0) safe.right = Math.max(0, Math.round((sw - sa.right) * (W / sw)));
            } else if (typeof info?.statusBarHeight === 'number' && info.statusBarHeight > 0) {
                safe.top = Math.round(info.statusBarHeight);
            }
        }
        return safe;
    }

    /** 获取超级 App 右上角胶囊按钮在设计坐标系 (W x H) 中的避让矩形 */
    getMenuButtonRect(W: number, H: number): MenuButtonRect | null {
        const h = this.host;
        if (!h || typeof h.getMenuButtonBoundingClientRect !== 'function') return null;
        try {
            const rect = h.getMenuButtonBoundingClientRect();
            if (!rect || !rect.width || !rect.height) return null;
            const info = this.readSystemInfo() || this.sysInfo;
            const sw = info?.windowWidth || info?.screenWidth || W;
            const sh = info?.windowHeight || info?.screenHeight || H;
            const sx = sw > 0 ? W / sw : 1;
            const sy = sh > 0 ? H / sh : 1;
            const left = Math.round(rect.left * sx);
            const top = Math.round(rect.top * sy);
            const width = Math.round(rect.width * sx);
            const height = Math.round(rect.height * sy);
            return { left, top, width, height, right: left + width, bottom: top + height };
        } catch (e) {
            return null;
        }
    }

    /** 统一绑定 WebGL 上下文丢失与恢复事件（小游戏/快游戏无 location.reload 兜底） */
    bindWebGLContextEvents(canvas: any, onLost?: () => void, onRestored?: () => void): void {
        if (!canvas || typeof canvas.addEventListener !== 'function') return;
        canvas.addEventListener('webglcontextlost', (e: any) => {
            try { e?.preventDefault?.(); } catch (_) {}
            if (onLost) onLost();
            else this.restartApp();
        }, false);
        canvas.addEventListener('webglcontextrestored', () => {
            if (onRestored) onRestored();
        }, false);
    }

    restartApp(): void {
        try {
            if (this.host?.restartMiniProgram) { this.host.restartMiniProgram({}); return; }
            if (this.host?.exitMiniProgram) { this.host.exitMiniProgram({}); return; }
            if (this.host?.exitApplication) { this.host.exitApplication({}); return; }
            if (typeof location !== 'undefined' && location.reload) location.reload();
        } catch (e) { /* ignore */ }
    }

    private emitInterrupt(interrupted: boolean): void {
        this.interruptListeners.slice().forEach(fn => { try { fn(interrupted); } catch (e) {} });
    }

    private detectChannelAndHost(): void {
        const g = globalThis as any;
        const p = sys.platform;
        const P = sys.Platform as any;
        if (p === P.BYTEDANCE_MINI_GAME) { this.channel = 'douyin'; this.host = g.tt || null; return; }
        if (p === P.ALIPAY_MINI_GAME) { this.channel = 'alipay'; this.host = g.my || null; return; }
        if (p === P.HUAWEI_QUICK_GAME) { this.channel = 'huawei'; this.host = g.qg || null; return; }
        if (p === P.VIVO_MINI_GAME) { this.channel = 'vivo'; this.host = g.qg || null; return; }
        if (p === P.OPPO_MINI_GAME) { this.channel = 'oppo'; this.host = g.qg || null; return; }
        if (p === P.XIAOMI_QUICK_GAME) { this.channel = 'xiaomi'; this.host = g.qg || null; return; }
        if (p === P.WECHAT_GAME) {
            // 快手 / B站 / QQ 可能复用微信构建模板，必须优先探测其专有全局对象
            if (g.ks?.createInnerAudioContext) { this.channel = 'kuaishou'; this.host = g.ks; return; }
            if (g.bl?.createInnerAudioContext) { this.channel = 'bilibili'; this.host = g.bl; return; }
            if (g.qq?.createInnerAudioContext) { this.channel = 'qq'; this.host = g.qq; return; }
            this.channel = 'wechat'; this.host = g.wx || null; return;
        }
        // 兜底全局对象探测（严格禁止先判 wx）
        if (g.tt?.getSystemInfoSync) { this.channel = 'douyin'; this.host = g.tt; return; }
        if (g.ks?.getSystemInfoSync) { this.channel = 'kuaishou'; this.host = g.ks; return; }
        if (g.bl?.getSystemInfoSync) { this.channel = 'bilibili'; this.host = g.bl; return; }
        if (g.my?.getSystemInfoSync) { this.channel = 'alipay'; this.host = g.my; return; }
        if (g.qq?.getSystemInfoSync) { this.channel = 'qq'; this.host = g.qq; return; }
        if (g.qg?.getSystemInfoSync) { this.channel = 'quickgame'; this.host = g.qg; return; }
        if (g.wx?.getSystemInfoSync || g.wx?.getWindowInfo) { this.channel = 'wechat'; this.host = g.wx; return; }
        this.channel = sys.isBrowser ? 'web' : (sys.isNative ? 'native' : 'unknown');
    }

    private readSystemInfo(): any {
        const h = this.host;
        if (!h) return null;
        const merged: any = {};
        try { if (h.getWindowInfo) Object.assign(merged, h.getWindowInfo()); } catch (e) { /* ignore */ }
        try { if (h.getDeviceInfo) Object.assign(merged, h.getDeviceInfo()); } catch (e) { /* ignore */ }
        try { if (h.getAppBaseInfo) Object.assign(merged, h.getAppBaseInfo()); } catch (e) { /* ignore */ }
        if (!merged.platform || !merged.safeArea) {
            try { if (h.getSystemInfoSync) return Object.assign({}, h.getSystemInfoSync(), merged); } catch (e) { /* ignore */ }
        }
        return Object.keys(merged).length ? merged : null;
    }

    private refineQuickGameBrand(): void {
        if (this.channel !== 'quickgame' && this.channel !== 'huawei') return;
        const b = `${this.sysInfo?.brand || ''} ${this.sysInfo?.manufacturer || ''}`.toLowerCase();
        if (b.includes('honor')) this.channel = 'honor';
        else if (b.includes('huawei')) this.channel = 'huawei';
        else if (b.includes('vivo') || b.includes('iqoo')) this.channel = 'vivo';
        else if (b.includes('oppo') || b.includes('realme') || b.includes('oneplus')) this.channel = 'oppo';
        else if (b.includes('xiaomi') || b.includes('redmi') || b.includes('poco')) this.channel = 'xiaomi';
    }

    private detectOs(): void {
        const plat = String(this.sysInfo?.platform || '').toLowerCase();
        const s = String(this.sysInfo?.system || '').toLowerCase();
        if (plat === 'ios' || /ios|iphone|ipad/.test(s) || sys.os === sys.OS.IOS) { this.os = 'ios'; return; }
        if (plat === 'ohos' || /harmony|openharmony/.test(s)) { this.os = 'ohos'; return; }
        if (plat === 'android' || s.includes('android') || sys.os === sys.OS.ANDROID) { this.os = 'android'; return; }
        this.os = sys.isMobile ? 'android' : 'desktop';
    }

    private buildProfiles(): void {
        const g = globalThis as any;
        const isMobileEnv = this.isMiniOrQuickGame || this.os === 'ios' || this.os === 'android' || this.os === 'ohos';
        const bench = typeof this.sysInfo?.benchmarkLevel === 'number' ? this.sysInfo.benchmarkLevel : -1;
        const isLowEnd = bench > 0 && bench < 20;
        const iosHp = Boolean(this.isIOS && (g.GameGlobal?.isIOSHighPerformanceMode || g.isIOSHighPerformanceMode));
        const iosHpPlus = Boolean(this.isIOS && (g.GameGlobal?.isIOSHighPerformanceModePlus || g.isIOSHighPerformanceModePlus));

        if (this.isQuickGame) {
            this.audioProfile = {
                poolSize: 4,
                sfxMinIntervalMs: 30,
                disableMuteSwitch: false,
                reassertOnResume: true,
                preferWebAudioForSfx: false,
            };
        } else if (this.isSuperAppMiniGame) {
            this.audioProfile = {
                poolSize: 5,
                sfxMinIntervalMs: 25,
                disableMuteSwitch: this.isIOS,
                reassertOnResume: true,
                preferWebAudioForSfx: this.channel === 'wechat',
            };
        } else {
            this.audioProfile = {
                poolSize: isMobileEnv ? 6 : 8,
                sfxMinIntervalMs: 15,
                disableMuteSwitch: this.isIOS,
                reassertOnResume: this.isIOS,
                preferWebAudioForSfx: false,
            };
        }

        const texFmt: 'astc' | 'etc2' | 'png' = this.isIOS ? 'astc' : (isMobileEnv ? 'etc2' : 'png');
        if (!isMobileEnv) {
            this.renderProfile = {
                defaultQLevel: 0, maxDpr: 2, targetFps: 60,
                iosHighPerformance: false, iosHighPerformancePlus: false, preferredTextureFormat: texFmt,
            };
        } else if (this.isQuickGame || isLowEnd) {
            this.renderProfile = {
                defaultQLevel: isLowEnd ? 3 : 2, maxDpr: 1.25, targetFps: 60,
                iosHighPerformance: iosHp, iosHighPerformancePlus: iosHpPlus, preferredTextureFormat: texFmt,
            };
        } else {
            // iOS 普通/高性能模式均限 DPR <= 1.5 防 OOM 与 3x 屏填充率过载
            this.renderProfile = {
                defaultQLevel: iosHp && !iosHpPlus ? 2 : 1, maxDpr: 1.5, targetFps: 60,
                iosHighPerformance: iosHp, iosHighPerformancePlus: iosHpPlus, preferredTextureFormat: texFmt,
            };
        }
    }

    private patchCreateInnerAudioContext(): void {
        const h = this.host;
        if (!h || typeof h.createInnerAudioContext !== 'function' || h[PATCHED_FLAG]) return;
        const rawCreate = h.createInnerAudioContext.bind(h);
        // 所有超级 App 渠道（尤其无 setInnerAudioOption 的支付宝）与 iOS 均强制注入实例级 obeyMuteSwitch = false
        const disableMuteSwitch = this.isIOS || this.isSuperAppMiniGame;
        const isQg = this.isQuickGame;
        try {
            h.createInnerAudioContext = function (opts?: any) {
                const ctx = opts !== undefined ? rawCreate(opts) : rawCreate();
                if (ctx && typeof ctx === 'object') {
                    if (disableMuteSwitch) {
                        try {
                            if ('obeyMuteSwitch' in ctx || ctx.obeyMuteSwitch !== undefined) {
                                ctx.obeyMuteSwitch = false;
                            } else {
                                ctx.obeyMuteSwitch = false;
                            }
                        } catch (e) { /* ignore */ }
                    }
                    if (isQg) {
                        try {
                            const desc = Object.getOwnPropertyDescriptor(ctx, 'currentTime');
                            if (desc?.configurable && typeof desc.get === 'function') {
                                const origGet = desc.get;
                                Object.defineProperty(ctx, 'currentTime', {
                                    configurable: true,
                                    get() { return Number(origGet.call(this)) || 0; },
                                    set: desc.set,
                                });
                            }
                        } catch (e) { /* ignore */ }
                    }
                }
                return ctx;
            };
            h[PATCHED_FLAG] = true;
        } catch (e) { /* ignore */ }
    }

    private bindAudioInterruption(): void {
        try {
            this.host?.onAudioInterruptionBegin?.(() => this.emitInterrupt(true));
            this.host?.onAudioInterruptionEnd?.(() => {
                this.applyAudioSessionOption();
                this.resumeWebAudioContexts();
                this.emitInterrupt(false);
            });
        } catch (e) { /* ignore */ }
    }

    private bindHostLifecycle(): void {
        try {
            this.host?.onHide?.(() => {
                this.visibilityListeners.slice().forEach(fn => { try { fn(true); } catch (e) {} });
            });
            this.host?.onShow?.(() => {
                this.applyAudioSessionOption();
                this.resumeWebAudioContexts();
                this.visibilityListeners.slice().forEach(fn => { try { fn(false); } catch (e) {} });
            });
        } catch (e) { /* ignore */ }
    }

    private bindMemoryWarning(): void {
        try {
            this.host?.onMemoryWarning?.(() => {
                this.triggerGC();
                this.memoryListeners.slice().forEach(fn => { try { fn(); } catch (e) {} });
            });
        } catch (e) { /* ignore */ }
    }

    private bindWindowResize(): void {
        try {
            this.host?.onWindowResize?.((res: any) => {
                const w = Number(res?.windowWidth || res?.width) || 0;
                const h = Number(res?.windowHeight || res?.height) || 0;
                this.sysInfo = this.readSystemInfo() || this.sysInfo;
                this.resizeListeners.slice().forEach(fn => { try { fn(w, h); } catch (e) {} });
            });
        } catch (e) { /* ignore */ }
    }
}

export const ChannelCompat = new ChannelCompatImpl();
