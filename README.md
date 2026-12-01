# Huya Live Enhance / 虎牙直播间增强

虎牙直播间前端技术分析与 ScriptCat/Tampermonkey 增强脚本集合。

> 仅用于前端技术研究、自有账号测试与学习交流，与虎牙官方无关。请遵守平台服务条款，不要用于商业分发或批量滥用。

## 功能

- **实时回看试看延长**：将 `matchReplay` 客户端试看额度改写为 7 天/会话。
- **直播间去广告**：L1 DOM/CSS、L2 `adReport`/WUP 空响应、L3 `p.G.tafHandler` 推送过滤 + DOM 兜底。
- **技术分析文档**：回看 `matchReplay` 与广告系统 `huyaAD` 的运行时结构、WUP/TAF 协议、DOM 与状态机分析。

## 文件

| 文件 | 说明 |
| --- | --- |
| `huya-live-enhance.user.js` | **推荐**：合并版脚本（回看试看 + 去广告），只启用这一个 |
| `huya-matchreplay-trial.user.js` | 旧版：仅回看试看延长，保留作参考 |
| `huya-live-adblock.user.js` | 旧版：仅去广告，保留作参考 |
| `虎牙直播间实时回看功能技术分析.md` | `matchReplay` 技术分析 |
| `虎牙直播间广告系统技术分析.md` | 广告系统与去广告可行性分析 |
| `match-replay-dom.html` | 回看进度条 DOM 快照 |
| `live-room-ads-dom.html` | 直播间广告容器 DOM 快照 |

## 安装

1. 安装 [ScriptCat](https://scriptcat.org/) 或 Tampermonkey。
2. 新建脚本，导入 `huya-live-enhance.user.js`。
3. 打开/刷新 `https://www.huya.com/770714`。
4. 控制台检查：

```js
window.__huyaEnhance
// { version: "1.0.0", trial: 604800, adblock: true, ... }
```

只启用合并版；旧的两个脚本请禁用，避免重复 hook。

## 已知边界

- 去广告只覆盖浏览器端可见广告；主播画面内嵌、服务端 SSAI/DRM 广告无法客户端去除。
- `huyaAD` 初始化早于 `TT_ROOM_PLAYER.ready`，脚本用 `window.VPlayer` 前置捕获尽量提前；安装过晚时首批监听可能漏过，靠 DOM 兜底。
- 页面结构、WUP 方法名和 TAF URI 随版本变化，脚本可能需要跟随更新。
- 回看试看额度由服务端下发；脚本只改客户端 `iTrialTime`，服务端行为以实际为准。

## License

[MIT](LICENSE)
