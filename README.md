# 顺路歇一站

**给外卖和快递骑手的驿站规划工具。** 输入取送地点，看看沿途哪里能喝水、歇脚、给手机充电或换电，以及停下来之后还能剩几分钟。

[![Check](https://github.com/Waysyou/rider-rest-stop/actions/workflows/check.yml/badge.svg)](https://github.com/Waysyou/rider-rest-stop/actions/workflows/check.yml)
[![MIT](https://img.shields.io/badge/license-MIT-222426)](LICENSE)
[![Node.js 24](https://img.shields.io/badge/Node.js-24-222426)](https://nodejs.org/)

![深色界面，左侧设置行程，中间对比路线，右侧筛选驿站和计算配送余量](docs/overview.png)

## 先试一条路线

需要 **Node.js 24** 和 npm。首次安装需要联网。默认使用虚构街区，不需要账号、地图密钥或外部底图。

```sh
git clone https://github.com/Waysyou/rider-rest-stop.git
cd rider-rest-stop
npm ci
npm run dev
```

打开 [本地页面](http://127.0.0.1:4178/)。Windows PowerShell 若限制运行脚本，可把 `npm` 写成 `npm.cmd`。

1. 默认从科创街地铁站到湖畔街区，直达要 15 分钟。经停绿廊驿站多骑 4 分钟，休息 3 分钟，共 22 分钟。还有 25 分钟要送达，余量为 3 分钟。
2. 勾选「手机充电」，推荐切换到滨河驿站。点地图上的编号，也可以查看其他站点的绕行时间和未入选原因。
3. 把绕行上限收紧到 3 分钟。若放宽上限即可找到站点，页面会给出最低可用档位。把剩余配送时间改为 20 分钟，查看超时提醒。
4. 清除配送时限，即可只按设施、开放时间和绕行上限选择。不需要重新请求路线。

<details>
<summary>手机布局与浅色模式</summary>

<p>
  <img src="docs/phone-settings.png" alt="手机行程设置" width="31%">
  <img src="docs/phone-route.png" alt="手机路线和耗时对比" width="31%">
  <img src="docs/phone-stops.png" alt="手机驿站列表和配送时限" width="31%">
</p>

![浅色模式](docs/daylight.png)
</details>

<a id="live"></a>
## 实时规划

从 [高德开放平台](https://lbs.amap.com/) 获取自己有权使用的服务凭证。将 [配置模板](.env.example) 复制为根目录下的 `.env`，按需填写，重启后点击「实时规划」。所有凭证只在服务端使用。

| 环境变量 | 实际用途 |
| --- | --- |
| `AMAP_WEB_KEY` | 推荐配置。使用 Web 服务地点搜索、周边搜索、电动车路径规划和静态地图。请核对相应服务权限及额度。 |
| `QIANYU_API_KEY` | 可单独使用。启用千舆 MCP 地点检索。只配这一项时，通过逆地理编码和城市内搜索找附近站点，使用自行车算路。 |
| `AMAP_STATIC_KEY` | 可选。单独指定高德静态地图服务凭证。默认复用 `AMAP_WEB_KEY`。 |

分别搜索并选中起点和终点，再点击「查找沿途驿站」。有两类凭证时优先使用电动车算路。遇到特定配额限制时会尝试千舆自行车路线，界面显示实际骑行方式。直达与经停的骑行方式不一致时，该站不参与耗时比较。没有可用底图时只展示已有的路线几何。

### 截图识别和隐私

- 支持 PNG、JPEG、WebP，单张不超过 12 MB。先裁掉姓名、电话、门牌和取餐码等无关信息。
- Tesseract.js 在浏览器中识别取送地址，识别引擎与中英文模型由当前站点提供。截图及整段 OCR 文本不上传。版式复杂、多单混排或字迹模糊时需人工校正。
- 「填入行程」只回填表单。点击搜索或按回车后，地点文本会发到你的 Node 服务和地点服务商。算路和底图请求会使用坐标。服务端在进程内缓存搜索及路线结果，过期时间为 20 分钟。不要在公开 Issue 中附真实订单。
- 示例模式的地址和路线固定。若未配置实时服务，仍可本地识别、核对文字，无法用新地址发起算路。

### 如何推荐

沿直达路线按距离抽取 1–3 个采样点，搜索附近驿站、便利店和换电设施。去重后最多选取 4 个候选分别计算「起点到站」和「到站后去终点」两段路线。仅比较有结果的候选，无法保证覆盖沿途所有站点。

```text
绕行时间 = 两段骑行时间之和 − 直达时间
预计送达 = 出发时间 + 两段骑行时间之和 + 停留时间
配送余量 = 出发时剩余时间 − 两段骑行时间之和 − 停留时间
```

按秒计算，页面时刻显示到分钟。服务设施需全部匹配，且停留全程在开放时段内。通过筛选的站点按绕行时间升序排列。配送余量未计入等餐、上楼、交接或中途等待。

[郑州高新区补充站点](server/stations.ts) 逐条标明公开资料来源及日期。其他地点的设施根据类别推断，未经核实的营业时段会列为「待核实」。实际开放、服务和换电兼容性请向站点确认。示例地图仅供交互演示，请勿用于导航。

## 构建与部署

```sh
npm test
npm run build
npm start
```

也可在仓库根目录使用 Docker。要启用实时规划，在 `docker run` 的镜像名之前加上 `--env-file .env`，并确保容器内的 `HOST` 为 `0.0.0.0`。

```sh
docker build -t rider-rest-stop .
docker run --rm -p 127.0.0.1:4178:4178 -e HOST=0.0.0.0 rider-rest-stop
```

一个 Node 进程同时提供前端、API 和 OCR 资源。默认监听 `127.0.0.1:4178`，可用 `HOST`、`PORT` 调整。访问 `/api/config` 可确认服务模式。公网部署请使用生产构建、HTTPS、访问控制和调用配额限制。只在确认反向代理拓扑后设置 `TRUST_PROXY_HOPS`。静态托管缺少后端和模型服务。

## 代码结构

| 路径 | 职责 |
| --- | --- |
| [app](app) | React、Leaflet 地图、时间对比图、订单识别和响应式布局 |
| [shared/model.ts](shared/model.ts) | 营业窗口、跨日、设施、绕行及配送时限判定 |
| [shared/sample.ts](shared/sample.ts) | 虚构行程和反向路线 |
| [server/amap.ts](server/amap.ts) | 地点检索、沿途候选筛选、算路、缓存与降级 |
| [server/index.ts](server/index.ts) | Express 服务、参数校验、限流和本地模型资源 |
| [tests](tests) | Node 内置测试，使用固定数据或模拟接口，无需真实密钥 |

欢迎通过 Issue 反馈识别版式、补充带来源和日期的驿站信息。提交修改前请运行 `npm test` 和 `npm run build`。

## 许可

本项目代码按 [MIT](LICENSE) 许可。Inter 与 JetBrains Mono 使用 SIL OFL 1.1，前端依赖许可见 [第三方声明](public/licenses)。高德数据及服务使用遵循其平台条款，参考[静态地图文档](https://lbs.amap.com/api/webservice/guide/api/staticmaps)。第三方站点资料归原发布者所有。
