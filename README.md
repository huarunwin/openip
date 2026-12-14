# OpenIP

**IP 质量检测与网络诊断** · [项目源码](https://github.com/huarunwin/openip) · [MIT 许可证](LICENSE) · [隐私说明](#查询与隐私) · [自行部署](#自行部署)

OpenIP 是一款完全开源的网页工具。可以查看公网出口、查询 IP 归属地与 ASN、核对公开风险名单，或从当前浏览器检测双栈出口、DNS、WebRTC 和网络质量。界面支持中文、英文和深色模式。

仓库包含 [前端](src/)、[Cloudflare Worker](worker/)、[D1 表结构](schema.sql)、[数据导入和更新脚本](scripts/)、[自动化工作流](.github/workflows/) 与 [测试](tests/)。MIT 许可证适用于 OpenIP 自有代码。第三方软件、地理数据库、风险名单和网络服务各自适用上游条款。构建时随页面发布依赖许可声明。仓库不分发原始数据库、密钥或用户检测记录。

## 查询与隐私

**不收集任何用户行为数据，服务端不保存查询历史。** OpenIP 不加载访问统计或广告脚本，不设置跟踪 Cookie，不建立用户画像，也不把访客地址、查询内容或检测结果写入应用日志或 D1。

- **必要处理** 默认检测需要读取当前连接的出口 IP。手动和批量查询通过同源 `/ip` 的 POST 请求提交，不将目标地址写入页面 URL。普通查询仅在 D1 快照中读取对应的区间，不向外部数据供应商发送待查地址。
- **服务边界** Cloudflare 负责连接、托管和限流。Worker 向限流器提交基于独立密钥的 HMAC 临时标识，每小时轮换。托管平台仍需处理网络请求。浏览器本地预览的出口检测方式见下文。
- **主动联网** 下列对照、注册信息和网络测试只在用户明确启动后访问对应服务。这些服务可以看到请求来源或所查内容，适用各自的隐私政策。点击 GitHub 链接才会打开 GitHub，页面不嵌入第三方徽章或脚本。
- **本机保存** 只有主动确认保存才会把历史记录写入当前浏览器。清空操作不会删除该站点的其他存储项。

## 访问与路由

- 当前出口采用 Cloudflare 的连接头。拒绝私网、回环、文档网段等特殊地址。浏览器可切换中英文、明暗模式及查看评分依据。
- Worker 校验来源、请求头、内容和大小。限流按客户端 IP 配置为每分钟 48 次，边缘限流为近似值。来源校验和 `noindex` 均不能提供身份认证。
- 两条生产路由仅匹配 HTTPS 下的 `/ip` 和 `/ip/*`。`/ip/` 规范化到 `/ip`，`/ip/assets/*` 直接交给静态资源层。其他子路径返回 404。没有查询参数入口、独立公开 API、workers.dev 及版本预览。
- 动态响应设置 `no-store, no-transform`、`X-Robots-Tag` 和 CSP。页面无第三方脚本。图标和底图由构建生成或复制到 `dist/client/ip/assets/`，清单为 `dist/assets.sha256.json`。

## 功能与数据流

仪表盘的网络检测、多库对照和注册查询会在操作栏下方展开，再点同一按钮可收起。保存后在当前页提示结果，查看历史记录可使用侧栏或手机底部导航。

- **多库对照** 展开后先显示 DB-IP、OpenASN、本地质量分析。点击「开始对照」才将目标地址分别发给 ipwho.is 和 ipapi.is。服务失败不影响本地数据，地区、城市名称和 ASN 各自比较，少于两个有效结果就显示来源不足。城市译名、网络调度和数据更新时间都会影响结果。
- **网络检测** 重新获取本机出口，手动查询的 IP 不参与本机测试。出口变化会清空上一组测量。一键检测覆盖下面表格的前四项，测速需单独启动。时区、浏览器语言、平台和屏幕信息仅在本机处理。各项可以单独重测或停止。
- **历史记录** 浏览器默认不保存查询。点击「保存到本机」并确认后，将地址、结果摘要及已完成测试的时间等保存在当前站点的 localStorage（`openip:snapshots:v1`，最多 20 条）。本机检测记录可能包含 DNS 解析器和 WebRTC 公网地址，手动查询不会附上这些信息。可以对比任意两条、复查地址、删除或清空。共用设备和同源脚本可能读取这些数据。
- **工具箱** 使用 RDAP 查询 IP、ASN 和域名的注册资料，ASN 额外查询 RIPEstat。浏览器从 ARIN、Verisign 或 rdap.org 发起，跳转受 CSP 白名单限制，部分域名注册局没有可用的跨域接口。批量查询会去重，单次最多 10 个地址，并发 2 个。子网计算器支持 IPv4、IPv6 及内网地址，使用 BigInt 在本机计算。

| 检测 | 连接的服务 | 结果含义 |
| --- | --- | --- |
| 双栈出口 | ipify、icanhazip 各自的 IPv4 和 IPv6 端点 | 同一协议可能出现多个出口。未响应只说明本次请求未取得结果 |
| DNS | [dnsleak.dev](https://dnsleak.dev/api) | Worker 用固定接口创建会话和读取结果。浏览器解析 12 个一次性域名，后续 HTTPS 连接失败仍可能观测到 DNS 查询。忽略 Worker 所在地和上游的客户端判定，仅展示解析器信息 |
| WebRTC | Cloudflare、Google STUN | 仅建立 ICE 数据通道，比较同协议的公网候选地址。局域网地址只计数，不请求摄像头或麦克风。未获取公网候选时结论未知 |
| 网站连通性 | Google、YouTube、GitHub、Cloudflare、ChatGPT、Claude | 浏览器 HTTPS 请求耗时。跨域响应可能包含错误页，无法据此判断能否登录或使用服务 |
| 测速 | [Cloudflare](https://speed.cloudflare.com/) 和 [WebTransport Day](https://webtransport.day/) | 预热后最多采集 7 个 HTTP 样本，显示中位数与相邻耗时差绝对值的平均值。传输最多 5 MB 下载和 2 MB 上传测试数据，用最后成功的样本估算吞吐。20 个独立 QUIC 数据报按序号去重，统计限时往返丢包率。不支持 WebTransport 或无有效回声时显示未知 |

DNS 与 WebRTC 测试可能让相应服务看到不同于网页出口的解析器或网络地址。地区或地址差异本身不足以判定隐私泄露。固定请求目标和 CSP 见 `shared/targets.ts`。Worker 只通过同一路径处理查询和 DNS 会话，不能转发用户提供的 URL。

## 数据来源与解释

| 数据 | 上游 | 使用方式 |
| --- | --- | --- |
| 城市 | [IP Geolocation by DB-IP](https://db-ip.com/) 的 [City Lite](https://db-ip.com/db/download/ip-to-city-lite)，[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | 月度 CSV，提取地区、城市和参考坐标，转换为压缩区间索引 |
| 自治系统与网络类型 | [OpenASN Core](https://github.com/openasn/openasn) 和 [ipverse](https://github.com/ipverse/as-metadata) | 读取 SQLite 的 IPv4、IPv6 区间，机构名缺失时用 ipverse 补充 |
| 地址登记 | [五大区域互联网注册机构](https://www.nro.net/about/rirs/statistics/) | 读取 delegated extended，忽略歧义重叠，显示五份快照中最早的日期 |
| 信誉 | [IPsum](https://github.com/stamparm/ipsum) | 仅 IPv4，保留每个地址的原始名单命中数和同一 /24 下其他被标记地址数 |
| 地图 | [world-atlas](https://github.com/topojson/world-atlas) 的 Natural Earth 陆地轮廓 | 构建时生成静态 SVG 点阵 |

地址登记、网络类型、IP 定位是独立的估计依据。三者无法证明物理住址、原生 IP 或住宅接入。OpenIP v1 信誉分从 100 分起，当前地址命中 1、2、3–4、至少 5 份名单，分别扣 20、40、65、85 分。同一 /24 其他标记地址达到 5、20、64 个分别扣 3、8、15 分，各项只取最高档。机房属性不扣分。IPv6、名单日期超过四天或证据不足时不显示分数。分数只用于解读公开名单。

## 本地运行

使用 Node.js 24、Python 3.12+、curl。浏览器测试使用本机 Chrome。构建和单元测试无需云账户或真实数据。

```sh
git clone https://github.com/huarunwin/openip.git
cd openip
npm ci
npm run build
npm test
```

现有生产 Worker 和 D1 沿用改名前的资源名 `ipx`，以下命令使用同一绑定。首次本地联调只向空的本地 D1 写入，下载与打包可能需要数分钟。

```sh
python3 scripts/update.py prepare --seed --dir data/bootstrap
cat schema.sql data/bootstrap/{geo,asn,reg,risk}.sql > data/bootstrap.sql
npx wrangler d1 execute ipx --local --file data/bootstrap.sql
npm run dev -- --port 4000 --no-show-interactive-dev-session
```

访问 [本地预览](http://localhost:4000/ip)。本地回环连接没有 Cloudflare 生产连接头，浏览器通过同品牌的 `https://huarun.win/cdn-cgi/trace` 获取真实出口，再由本地 D1 查询。失败时显示错误，仍可输入公网地址。前端修改后重新执行 `npm run build` 并刷新。已有数据的实例不要重复导入建库 SQL。数据文件、构建产物和密钥均不应入库。

另开终端运行以下检查。浏览器基础测试会比对实际出口、验证默认不连接额外检测站点。本地附加测试用真实 D1 和受控的外部响应覆盖双栈、切换网络、限流、取消操作、工具和历史记录，不会自动启动真实测速。

```sh
npm run test:assets -- http://localhost:4000
npm run test:browser -- http://localhost:4000
```

## 自行部署

1. 在 Cloudflare 创建自己的 D1 数据库，修改 `wrangler.jsonc` 的 Worker 名称、D1 名称与 ID、限流命名空间和域名路由。保留绑定名 `DB`、`ASSETS`、`QUERIES` 和路径 `/ip`。同步替换 `worker/index.ts` 中的生产来源、`shared/targets.ts` 中的本地出口检测地址、`scripts/update.py` 中的数据发布目标和 `tests/production.mjs` 中的站点地址。请在配置自动更新密钥前确认目标指向你控制的域名。
2. 对全新空库，用 `npx wrangler d1 execute <数据库名> --remote --file data/bootstrap.sql` 导入前面生成的 SQL。已初始化的库只需增量更新。
3. 为 Worker 分别生成两个互相独立的随机密钥，每个使用 32 字节随机数的十六进制形式。将下表中的两个 Worker 密钥放入仓库外、权限为 0600 的 JSON 文件。首次部署用 `npx wrangler deploy --secrets-file /绝对路径/worker-secrets.json` 配置。后续部署保留已有密钥。
4. 如要启用每日更新，修改 [数据工作流](.github/workflows/data.yml) 中的仓库名和分支限制，将同步密钥保存为自己仓库的 Actions Secret。不要把任何密钥、Cloudflare 账户令牌或数据快照提交到 Git。

| Worker Secret | 用途 | GitHub Actions |
| --- | --- | --- |
| `RATE_LIMIT_KEY` | 计算按小时轮换的限流标识，仅线上需要 | 无需提供 |
| `SYNC_KEY` | 验证数据更新请求 | `OPENIP_SYNC_KEY`，工作流兼容原有 `IPX_SYNC_KEY` |

## 维护与验证

代码与数据分开发布。推送主分支会运行检查，代码由维护者独立部署。以下命令用于已有密钥的正式实例，自行部署时将测试地址换成自己的站点。

```sh
npm run build && npm test
npx wrangler deploy --dry-run
npx wrangler deploy
npm run test:assets -- https://huarun.win
npm run test:browser -- https://huarun.win
npm run test:live
```

[数据工作流](.github/workflows/data.yml) 每日 05:23 UTC 调度，也可在 Actions 中手动执行。当前月份的城市库已存在时跳过下载。校验来源日期、记录数、区间顺序、OpenASN SHA-256 和解压后 DB-IP SHA-1。某个来源失败时保留其旧数据，其他通过校验的来源可以独立更新，工作流会标记失败。

每组数据使用两个槽位，页按地址族和固定宽度的十六进制起点排序。Worker 在一条 SQL 中取得当前版本和四组候选页，再按区间查找。发布任务只把有变化的压缩页写入备用槽，逐页验 SHA-256，最后核对完整版本摘要、总页数和记录数，再原子切换该组数据。首次填充备用槽可能上传全部页。上传中断可重跑。

生产异常时先检查最近一次工作流和页面数据版本。代码可通过 Cloudflare 的部署记录回滚至已验证的 OpenIP 版本。若已经切换了错误的数据，先暂停更新，再查验 D1 Time Travel 的恢复时间点。备用槽可能已部分更新，不能盲目切换。数据库恢复影响全部四组数据，需要另行确认。
