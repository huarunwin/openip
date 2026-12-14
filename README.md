# IPX

独立的 IP 查询工具，由 Cloudflare Workers、Static Assets 和 D1 运行。当前仓库为私有，生产页面仅通过 [huarun.win/ip](https://huarun.win/ip) 直达。知道地址的人都可以打开。未设置访客登录，主站没有导航或站点地图入口。

## 查询与隐私

页面默认检测本次连接的公网出口，也能手动输入单个公网 IPv4 或 IPv6。页面只向同源 `/ip` 发 POST，不把待查地址放进 URL，不向数据供应商发送查询。IPX 不记录查询历史，不设置统计 Cookie。Cloudflare 仍处理连接和限流信息。

- 当前出口采用 Cloudflare 的连接头。拒绝私网、回环、文档网段等特殊地址。浏览器可切换中英文、明暗模式及查看评分依据。
- Worker 校验来源、请求头、内容和大小。限流按客户端 IP 配置为每分钟 48 次，边缘限流为近似值。来源校验和 `noindex` 均不能提供身份认证。
- 两条生产路由仅匹配 HTTPS 下的 `/ip` 和 `/ip/*`。`/ip/` 规范化到 `/ip`，`/ip/assets/*` 直接交给静态资源层。其他子路径返回 404。没有查询参数入口、独立公开 API、workers.dev 及版本预览。
- 动态响应设置 `no-store, no-transform`、`X-Robots-Tag` 和 CSP。页面无第三方脚本。图标和底图由构建生成或复制到 `dist/client/ip/assets/`，清单为 `dist/assets.sha256.json`。

## 数据来源与解释

| 数据 | 上游 | 使用方式 |
| --- | --- | --- |
| 城市 | [IP Geolocation by DB-IP](https://db-ip.com/) 的 [City Lite](https://db-ip.com/db/download/ip-to-city-lite)，[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | 月度 CSV，提取地区、城市和参考坐标，转换为压缩区间索引 |
| 自治系统与网络类型 | [OpenASN Core](https://github.com/openasn/openasn) 和 [ipverse](https://github.com/ipverse/as-metadata) | 读取 SQLite 的 IPv4、IPv6 区间，机构名缺失时用 ipverse 补充 |
| 地址登记 | [五大区域互联网注册机构](https://www.nro.net/about/rirs/statistics/) | 读取 delegated extended，忽略歧义重叠，显示五份快照中最早的日期 |
| 信誉 | [IPsum](https://github.com/stamparm/ipsum) | 仅 IPv4，保留每个地址的原始名单命中数和同一 /24 下其他被标记地址数 |
| 地图 | [world-atlas](https://github.com/topojson/world-atlas) 的 Natural Earth 陆地轮廓 | 构建时生成静态 SVG 点阵 |

地址登记、网络类型、IP 定位是独立的估计依据。三者无法证明物理住址、原生 IP 或住宅接入。IPX v1 信誉分从 100 分起，当前地址命中 1、2、3–4、至少 5 份名单，分别扣 20、40、65、85 分。同一 /24 其他标记地址达到 5、20、64 个分别扣 3、8、15 分，各项只取最高档。机房属性不扣分。IPv6、名单日期超过四天或证据不足时不显示分数。分数只用于解读公开名单。

## 本地运行

使用 Node.js 24、Python 3.12+、curl。浏览器测试使用本机 Chrome。构建和单元测试无需云账户或真实数据。

```sh
npm ci
npm run build
npm test
```

首次本地联调需要一份空的本地 D1。以下操作只写本地，下载与打包可能需要数分钟。

```sh
python3 scripts/update.py prepare --seed --dir data/bootstrap
cat schema.sql data/bootstrap/{geo,asn,reg,risk}.sql > data/bootstrap.sql
npx wrangler d1 execute ipx --local --file data/bootstrap.sql
npm run dev -- --port 8795
```

另开终端执行 `npm run test:browser`，本地回环连接无法识别公网出口，使用输入框查询。已有数据的实例不要重复导入建库 SQL。数据文件、构建产物和密钥均不应入库。

## 发布与维护

1. `wrangler.jsonc` 绑定独立的 `ipx` 数据库。仅在初始化全新的空库时用 Wrangler 的 `--remote` 导入上面的完整 SQL。正常更新通过下述工作流完成。
2. Worker Secret `SYNC_KEY` 和 GitHub Actions Secret `IPX_SYNC_KEY` 保存同一个专用密钥，格式为 32 个随机字节的十六进制。首次上线将密钥与 Worker 一次发布。轮换时同步替换两端，然后手动运行工作流验证。GitHub 不需要 Cloudflare 账户令牌。
3. 生产代码由维护者在测试通过后独立部署。推送主分支只触发检查，不自动发布代码。主站无需构建或部署。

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

生产异常时先检查最近一次工作流和页面数据版本。代码可通过 Cloudflare 的部署记录回滚至已验证的 IPX 版本。若已经切换了错误的数据，先暂停更新，再查验 D1 Time Travel 的恢复时间点。备用槽可能已部分更新，不能盲目切换。数据库恢复影响全部四组数据，需要另行确认。
