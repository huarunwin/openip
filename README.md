# OpenIP

**Beta · IP 质量检测与网络诊断**　[项目源码](https://github.com/huarunwin/openip) · [MIT 许可证](LICENSE) · [查询与隐私](#查询与隐私) · [本地运行](#本地运行) · [自行部署](#自行部署) · [维护与验证](#维护与验证)

OpenIP 帮你查看网页出口、核对 IP 归属地与 ASN，并检测当前网络的 DNS、WebRTC 和连通性。界面支持中文、英文与深色模式。输入一个公网 IPv4 或 IPv6 后，结果和操作面板都在仪表盘内展开。

| 想知道什么 | 如何查看 | 怎样理解结果 |
| --- | --- | --- |
| 这个 IP 的归属地是否可靠 | 展开「多库对照」 | 查看两份定位快照的地区、日期和分歧。登记信息与网络归属单列 |
| 为什么这个 IP 被扣分 | 打开「IP 质量分」明细 | 核对名单、同网段记录、网络类型与地区差异。可手动核验实时名单 |
| 浏览器还会暴露哪些地址 | 在当前出口点击「查看检测项」和「一键检测」 | 查看双栈出口、DNS 解析器、WebRTC 额外公网地址及各项扣分 |
| 网速是否稳定 | 在「网络检测」里单独启动测速 | 比较各轮的中位数与范围，选择 7、8 或 24 MB 测试载荷 |

**Beta 范围**　页面入口为 `/ip`，主站未添加导航入口。知道地址的人可以访问。IPv6 暂不提供质量分。浏览器隐藏本地端点或未取得有效回声时，NAT 映射或丢包率会显示未知。测试覆盖和待验证项见[发布前验证](#发布前验证)。

[前端](src/)、[Cloudflare Worker](worker/)、[D1 表结构](schema.sql)、[数据导入和更新脚本](scripts/)、[自动化工作流](.github/workflows/) 与 [测试](tests/) 均开源。MIT 许可证适用于 OpenIP 自有代码。第三方软件、地理数据库、风险名单和网络服务各自适用上游条款。构建时随页面发布依赖许可声明。仓库不分发原始数据库、密钥或用户检测记录。

## 查询与隐私

**不收集任何用户行为数据，服务端不保存查询历史。** OpenIP 不加载访问统计或广告脚本，不设置跟踪 Cookie，不建立用户画像，也不把访客地址、查询内容或检测结果写入应用日志或 D1。

- **必要处理** 默认检测需要读取当前连接的出口 IP。手动和批量查询通过同源 `/ip` 的 POST 请求提交，不将目标地址写入页面 URL。普通查询仅在 D1 快照中读取对应的区间，不向外部数据供应商发送待查地址。
- **服务边界** Cloudflare 负责连接、托管和限流。Worker 向限流器提交基于独立密钥的 HMAC 临时标识，每小时轮换。托管平台仍需处理网络请求。浏览器本地预览的出口检测方式见下文。
- **主动联网** 多库对照只读取本次查询的结果。多出口对照、实时黑名单、注册信息和网络测试只在用户明确启动后访问对应服务。这些服务可以看到请求来源或所查内容，适用各自的隐私政策。点击 GitHub 链接才会打开 GitHub，页面不嵌入第三方徽章或脚本。
- **本机保存** 只有主动确认保存才会把历史记录写入当前浏览器。清空操作不会删除该站点的其他存储项。

## 访问与路由

- 当前出口采用 Cloudflare 的连接头。拒绝私网、回环、文档网段等特殊地址。浏览器可切换中英文、明暗模式及查看评分依据。
- Worker 校验来源、请求头、内容和大小。限流按客户端 IP 配置为每分钟 48 次，边缘限流为近似值。来源校验和 `noindex` 均不能提供身份认证。
- 两条生产路由仅匹配 HTTPS 下的 `/ip` 和 `/ip/*`。`/ip/` 规范化到 `/ip`，`/ip/assets/*` 直接交给静态资源层。其他子路径返回 404。没有查询参数入口、独立公开 API、workers.dev 及版本预览。
- 动态响应设置 `no-store, no-transform`、`X-Robots-Tag` 和 CSP。页面无第三方脚本。图标和底图由构建生成或复制到 `dist/client/ip/assets/`，清单为 `dist/assets.sha256.json`。

## 功能与数据流

仪表盘的网络检测、多库对照和注册查询会在操作栏下方展开，再点同一按钮可收起。保存后在当前页提示结果，查看历史记录可使用侧栏或手机底部导航。

- **多库对照** 对照本站 DB-IP City Lite 与 sapics user-country 的国家或地区。只有两库都有结果时才判断是否一致。城市来自 DB-IP，RIR 登记地和 OpenASN 网络信息分别列出，均标注快照日期。打开面板无需再次查询，也不会把目标地址发给第三方定位接口。
- **实时黑名单** 在「查看明细」或「多库对照」中点击「核验黑名单」后，浏览器才通过 Cloudflare DNS over HTTPS 查询 SpamCop、DroneBL 和 Blocklist.de。查询域名包含顺序反转的 IPv4 地址，可还原为目标地址。Cloudflare 可看到浏览器出口和查询内容，名单服务可能收到对应域名。切换或重新查询地址会清除本次核验结果。
- **多出口对照** 查看当前出口时，点击仪表盘的「对照出口」可就地比较本站连接和两个外部服务的 IPv4、IPv6 结果。只比较同一协议的有效响应，出现差异时提示可能分流。手动查询其他地址时隐藏此项。
- **网络检测** 当前出口的仪表盘分别显示 IP 质量分和网络隐私分。点击「查看检测项」只在原页面展开说明。点击「一键检测」后重新获取本机出口、运行下表前四项检测并在浏览器计算隐私分。测速需单独启动。手动查询的 IP 不参与本机测试，出口变化会清空上一组测量。时区、浏览器语言、平台和屏幕信息仅在本机处理。各项可以单独重测或停止。
- **历史记录** 浏览器默认不保存查询。点击「保存到本机」并确认后，将地址、评分版本、结果摘要及已完成测试的时间等保存在当前站点的 localStorage（`openip:snapshots:v1`，最多 20 条）。如已核验黑名单，还会保存各来源的结果和时间。本机检测记录可能包含网络隐私分、DNS 解析器和 WebRTC 公网地址，手动查询不会附上这些信息。可以对比任意两条、复查地址、删除或清空。共用设备和同源脚本可能读取这些数据。
- **工具箱** 使用 RDAP 查询 IP、ASN 和域名的注册资料，ASN 额外查询 RIPEstat。浏览器从 ARIN、Verisign 或 rdap.org 发起，跳转受 CSP 白名单限制，部分域名注册局没有可用的跨域接口。批量查询会去重，单次最多 10 个地址，并发 2 个。子网计算器支持 IPv4、IPv6 及内网地址，使用 BigInt 在本机计算。

| 检测 | 连接的服务 | 结果含义 |
| --- | --- | --- |
| 双栈出口 | ipify、icanhazip 各自的 IPv4 和 IPv6 端点 | 同一协议可能出现多个出口。未响应只说明本次请求未取得结果 |
| DNS | [dnsleak.dev](https://dnsleak.dev/api) | Worker 用固定接口创建会话和读取结果。浏览器解析 12 个一次性域名。按服务方说明，结果保留 10 分钟。后续 HTTPS 连接失败仍可能观测到 DNS 查询。忽略 Worker 所在地和上游的客户端判定，按观测到的 ASN 汇总解析地址及地区，缺少 ASN 时按机构名归组。同一服务商可能使用多个 ASN。未知网络单独显示 |
| WebRTC | Cloudflare、Google、[Twilio](https://www.twilio.com/docs/stun-turn/api)、BlackBerry STUN | 各自建立独立连接，另用同一条 ICE 连接向四个服务观测 NAT 映射。相同公网地址合并来源。仅有本机候选不算 STUN 响应。局域网地址去重后只计数，另列 mDNS 掩码情况。无需摄像头或麦克风 |
| 网站连通性 | Google、YouTube、GitHub、Cloudflare、ChatGPT、Claude | 每站请求限时 4.2 秒。失败后间隔 200 毫秒重试一次，Google 从同域的 /generate_204 换到 /robots.txt，其余重试原资源。标出首轮失败类型和重试情况，显示成功请求的耗时。跨域响应可能包含错误页，无法据此判断能否登录或使用服务 |
| 测速 | [Cloudflare](https://speed.cloudflare.com/) 和 [WebTransport Day](https://webtransport.day/) | 预热后最多采集 7 个 HTTP 样本。延迟取中位数，抖动取相邻耗时差绝对值的中位数。下载、上传各最多 4 轮，测速前可选择流量档位。展示有效样本的中位数、范围和成功传输量，慢速或失败时可能提前结束 |

### 如何读懂 NAT 映射

联合探测只比较同一连接、同一本地 UDP 地址和端口、同一 ICE 组件，在至少两个可识别的 STUN 服务上观测到的公网地址和端口。显示「映射一致」或「映射随目标变化」。不同连接的端口不能相互比较。浏览器可能[隐藏本地端点](https://developer.mozilla.org/en-US/docs/Web/API/RTCIceCandidate/relatedAddress)，或将相同候选合并。证据不足时显示「无法判定」。测试未执行 [RFC 5780 的入站过滤检测](https://www.rfc-editor.org/rfc/rfc5780.html#section-4.4)，不能确认完整 NAT 类型。原始端口和本地地址不会出现在检测结果或历史记录中，映射特征不参与评分。

### 测速流量与采样

| 档位 | 每轮下载 | 每轮上传 | 合计上限 |
| --- | ---: | ---: | ---: |
| 轻量（默认） | 1.25 MB | 0.5 MB | 7 MB |
| 对照 | 1 MB | 1 MB | 8 MB |
| 大文件 | 4 MB | 2 MB | 24 MB |

选择档位不会联网。点击测速后按本次选择运行，完成结果保留实际使用的档位。每个方向分别计算吞吐量中位数，最高样本超过最低样本两倍时提示波动较大。每个方向不足两次成功时提示样本不足。上表只计 HTTP 测试载荷，另有协议开销。小文件测速受延迟和路径影响。丢包测试先发送最多两个 WebTransport 预热数据报，确认回声后再发送 20 个带序号的 QUIC 数据报，统计限时内去重后的往返丢包率。浏览器不支持、预热失败、传输中断或正式样本没有有效回声时显示未知。HTTP 请求失败不计为丢包。

DNS 与 WebRTC 测试可能让相应服务看到不同于网页出口的解析器或网络地址。浏览器不向 OpenIP 上传 WebRTC 候选地址、隐私分或测速结果。固定请求目标和 CSP 见 `shared/targets.ts`。Worker 只通过同一路径处理查询和 DNS 会话，不能转发用户提供的 URL。

## 数据来源与解释

| 数据 | 上游 | 使用方式 |
| --- | --- | --- |
| 城市 | [IP Geolocation by DB-IP](https://db-ip.com/) 的 [City Lite](https://db-ip.com/db/download/ip-to-city-lite)，[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | 月度 CSV，提取地区、城市和参考坐标，转换为压缩区间索引 |
| 国家或地区 | [sapics user-country](https://github.com/sapics/ip-location-db/tree/main/user-country)，[PDDL](https://opendatacommons.org/licenses/pddl/1-0/) | 每日检查 IPv4 和 IPv6 的 CSV，使用发布文件的 UTC 更新时间。只用于国家或地区对照 |
| 自治系统与网络类型 | [OpenASN Core](https://github.com/openasn/openasn) 和 [ipverse](https://github.com/ipverse/as-metadata) | 读取 SQLite 的 IPv4、IPv6 区间，机构名缺失时用 ipverse 补充 |
| 地址登记 | [五大区域互联网注册机构](https://www.nro.net/about/rirs/statistics/) | 读取 delegated extended，忽略歧义重叠，显示五份快照中最早的日期 |
| 信誉 | [IPsum](https://github.com/stamparm/ipsum) | 仅 IPv4，保留每个地址的原始名单命中数和同一 /24 下其他被标记地址数 |
| 实时黑名单 | [SpamCop](https://www.spamcop.net/bl.shtml)、[DroneBL](https://dronebl.org/docs/howtouse)、[Blocklist.de](https://www.blocklist.de/en/rbldns.html) | 按需查询 IPv4，每个来源独立验证阳性、阴性对照和目标响应，标注核验时间 |
| 地图 | [world-atlas](https://github.com/topojson/world-atlas) 的 Natural Earth 陆地轮廓 | 构建时生成静态 SVG 点阵 |

### 快照时效与降级

查询服务、更新脚本和健康检查共用[有效期配置](shared/max-age-days.json)。从数据发布日期的 UTC 零点起算，达到下表天数即过期。来源时间最多允许领先一天。

| 数据 | 有效天数 | 过期时的表现 |
| --- | ---: | --- |
| DB-IP City Lite | 45 | 隐藏该库定位与地图标记，暂停质量评分 |
| sapics user-country | 7 | 退出地区对照和对应扣分，其余质量规则继续生效 |
| OpenASN | 10 | 隐藏该库的 ASN 和机构信息，暂停质量评分 |
| RIR | 8 | 隐藏登记地与注册机构，暂停质量评分 |
| IPsum | 4 | 暂停质量评分，保留可用的定位与网络资料 |

新查询会在仪表盘标出过期来源和发布日期。单一定位库无法得出「两库一致」的结论。更新失败时，旧快照只在有效期内继续使用。新快照通过校验并发布后，重新查询即可恢复。

### 如何读懂质量分

OpenIP v2 分开展示名单分、基础质量分和手动联网核验后的分数。「查看明细」列出每项扣分及其来源，快照显示发布日期，实时核验显示查询时间。[评分代码](shared/quality.ts) 和 [名单规则](worker/query.ts) 随项目公开。分数越高表示按这些规则扣分越少，最低为 0 分。分数不能证明地址安全、属于家庭宽带或能访问某项服务。

1. **名单分** 从 100 分起，IPsum 记录命中 1、2、3–4、至少 5 份名单时分别扣 20、40、65、85 分。同一 `/24` 下的其他标记地址达到 5、20、64 个时分别扣 3、8、15 分。每项只取最高档。保留这个分数方便与 v1 比较。
2. **基础质量分** 从名单分中扣除网络类型和地区差异两类分数。网络类型只取一项，VPN 扣 20 分，数据中心、CDN 或已识别的公共 Anycast DNS 扣 15 分，企业网关扣 4 分，其余不扣。DB-IP 与登记国家或地区不同时扣 5 分，与 sapics 不同时再扣 4 分。CDN 与已识别的 Anycast 地址可在多地提供服务，免除这两项地区扣分。缺失的地区不参与比较，过期的 sapics 数据也不参与。
3. **联网核验** 每个有效命中的实时来源另扣 12 分。命中一个时最高 65 分，命中两个或三个时最高 40 分。每个来源限时 8 秒，超时、对照失败或响应异常显示无法核验。未核验或无法核验的来源不影响分数，也不算作未命中。名单可能重叠，命中次数不代表独立事件数。

[实时核验代码](src/blocklists.ts) 每个来源先验证固定的阳性和阴性对照。SpamCop 和 DroneBL 的阴性必须带有对应区域的 SOA。Blocklist.de 关注近期的网络滥用报告，本次实测阳性对照返回 127.0.0.2，官方示例为 127.0.0.15。只允许这两个对照码，并额外核对该服务测试地址的 TXT 内容。仅此来源允许无 SOA 的明确 NXDOMAIN，此时还需有效的递归标志且没有错误说明。目标的返回码须符合来源规则，多个合法返回码只算该来源一次。对照失效、超时或格式异常一律显示无法核验。IPsum 只提供聚合数量，无法排除来源重叠。

IPsum 仅覆盖 IPv4。IPv6、任一关键快照过期，或既没有 ASN 也没有当前地址命中记录时，不给出质量分。仍可查看有效的定位和网络资料。

公共 DNS 的识别范围只包含 [Google](https://developers.google.com/speed/public-dns/docs/using/)、[Cloudflare](https://developers.cloudflare.com/1.1.1.1/ip-addresses/) 和 [Quad9](https://quad9.net/service/addresses-and-features/) 公布的部分解析地址，逐个精确匹配，未覆盖全部 Anycast 服务。相同 ASN 下其他地址沿用 OpenASN 的网络信息。登记地、定位和接入类型各有局限，不能由此确定单次请求的物理节点或个人住址。

### 如何读懂网络隐私分

[隐私评分](src/privacy.ts) 按预期使用单一出口的场景从 100 分起算。每项最多扣一次，与 IP 质量分独立。

| 本轮观测 | 扣分 |
| --- | ---: |
| WebRTC 公网候选与已知的同协议网页出口都不同，且有同协议外部探针可对照 | 50 |
| 浏览器返回明文局域网候选地址，仅出现 mDNS 掩码时不扣分 | 20 |
| IPv4 或 IPv6 内部出现多个网页出口 | 15 |
| 有解析器的国家或地区与 DB-IP、sapics 提供的所有已知出口地区均不同 | 15 |

WebRTC 匹配任一已知同协议出口时，不扣额外公网地址的 50 分。出现额外公网地址或明文局域网地址会提示「疑似泄露」，无法由此确认家庭地址。跨区 DNS 和分流可能符合你的配置。高分不能保证匿名。结果只适用于本轮能对照的协议，未测得的 IPv6 仍然未知。

只有同一轮「一键检测」的结果才合并计分。需要本站出口及同协议外部探针、12 次 DNS 观测和可比较的地区、至少一个 STUN 公网响应，并且每个公网候选都有同协议参考。DNS 记录截断或部分地区缺失时，已观测到的跨区差异仍可作为扣分依据，无法确认地区一致时不出分。证据不足仍展示具体观测。单独重测出口、DNS 或 WebRTC 后，旧隐私分失效。连通性、测速和浏览器环境不参与评分。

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
cat schema.sql data/bootstrap/{geo,asn,reg,risk,country}.sql > data/bootstrap.sql
npx wrangler d1 execute ipx --local --file data/bootstrap.sql
npm run dev -- --port 4000 --no-show-interactive-dev-session
```

访问 [本地预览](http://localhost:4000/ip)。本地回环连接没有 Cloudflare 生产连接头，浏览器通过同品牌的 `https://huarun.win/cdn-cgi/trace` 获取真实出口，再由本地 D1 查询。失败时显示错误，仍可输入公网地址。前端修改后重新执行 `npm run build` 并刷新。已有数据的实例不要重复导入建库 SQL。数据文件、构建产物和密钥均不应入库。

另开终端运行以下检查。浏览器基础测试会比对实际出口、验证默认不连接额外检测站点。本地附加测试用真实 D1 和受控的外部响应覆盖双栈、切换网络、限流、取消操作、工具和历史记录，不会自动启动真实测速。

```sh
npm run test:assets -- http://localhost:4000
npm run test:browser -- http://localhost:4000
```

### 发布前验证

先启动带本地 D1 的开发服务。兼容性测试使用现有 Chrome 和 Playwright 的 Firefox、WebKit，模拟固定出口和一次 HTTP 503，随后向本地 Worker 查询真实快照。并发测试只接受本机地址，四轮各 8 个并发请求，逐条核对地址、ASN 和评分状态。

本地各测试共用每分钟 48 次的查询额度。连续执行浏览器、兼容性和并发测试时，建议每组间隔 60 秒。遇到 HTTP 429 时，等一个限流周期后再运行该组。

```sh
npx playwright-core install firefox webkit
sleep 60
npm run test:compat -- http://localhost:4000
sleep 60
npm run test:concurrency -- http://localhost:4000
```

| 验证范围 | Beta 验证结果 |
| --- | --- |
| Chrome、Firefox、WebKit | 1360、390、320 像素共 9 组，覆盖中英文切换、深色界面、原地展开、联网失败后重试、IPv4 和 IPv6 查询 |
| 移动端 | Chrome 和 WebKit 含触控模拟。另用 iPhone 16e 模拟器的 Safari 检查了首屏和滚动布局 |
| 并发查询 | 本地 Worker 和 D1 通过 32 次混合查询。生产容量仍需按实际流量单独评估 |
| 定时更新 | 以 [Actions 运行记录](https://github.com/huarunwin/openip/actions/workflows/data.yml) 中事件为 `schedule` 的成功记录为准。首次成功前，健康检查会提示仍待确认 |

正式推广前还应在实体 iPhone 和 Android 手机上分别用移动网络和 Wi-Fi 复测。建议核对双栈出口、检测中断后重试和流量档位，记录浏览器版本与现象即可。提交公开反馈前请遮住公网地址、DNS 解析器和 WebRTC 候选地址。

## 自行部署

1. 在 Cloudflare 创建自己的 D1 数据库，修改 `wrangler.jsonc` 的 Worker 名称、D1 名称与 ID、限流命名空间和域名路由。保留绑定名 `DB`、`ASSETS`、`QUERIES` 和路径 `/ip`。同步替换 `worker/index.ts` 中的生产来源、`shared/targets.ts` 中的本地出口检测地址、`scripts/update.py` 中的数据发布目标和 `tests/production.mjs` 中的站点地址。请在配置自动更新密钥前确认目标指向你控制的域名。
2. 对全新空库，用 `npx wrangler d1 execute <数据库名> --remote --file data/bootstrap.sql` 导入前面生成的 SQL。已初始化的库只需增量更新。
3. 为 Worker 分别生成两个互相独立的随机密钥，每个使用 32 字节随机数的十六进制形式。将下表中的两个 Worker 密钥放入仓库外、权限为 0600 的 JSON 文件。首次部署用 `npx wrangler deploy --secrets-file /绝对路径/worker-secrets.json` 配置。后续部署保留已有密钥。
4. 如要启用每日更新，修改[数据更新](.github/workflows/data.yml)及[健康检查](.github/workflows/health.yml)中的仓库名和分支限制，将同步密钥保存为自己仓库的 Actions Secret。不要把任何密钥、Cloudflare 账户令牌或数据快照提交到 Git。

| Worker Secret | 用途 | GitHub Actions |
| --- | --- | --- |
| `RATE_LIMIT_KEY` | 计算按小时轮换的限流标识，仅线上需要 | 无需提供 |
| `SYNC_KEY` | 验证数据更新请求 | `OPENIP_SYNC_KEY`，工作流兼容原有 `IPX_SYNC_KEY` |

## 维护与验证

代码与数据分开发布。推送主分支会运行检查，代码由维护者独立部署。以下命令用于已有密钥的正式实例，自行部署时将测试地址换成自己的站点。

```sh
npm run build && npm test
npx wrangler deploy --dry-run
npx wrangler deploy --keep-vars
npm run test:assets -- https://huarun.win
npm run test:browser -- https://huarun.win
npm run test:live
```

### 数据更新与告警

| 工作流 | 执行时间 | 检查内容 |
| --- | --- | --- |
| [代码检查](.github/workflows/test.yml) | 向 main 推送或提交拉取请求 | 安装锁定依赖、构建、资源校验、Node 和 Python 测试 |
| [数据更新](.github/workflows/data.yml) | 每日 05:23 UTC，即新加坡时间 13:23，支持手动运行 | 逐来源准备和发布快照。部分更新失败时继续核验线上结果，并保留失败状态 |
| [健康检查](.github/workflows/health.yml) | 每 6 小时一次，即 UTC 00:17、06:17、12:17、18:17，支持手动运行 | 检查页面、JS、CSS、查询结果、数据时效和每日调度记录 |

[健康检查脚本](scripts/health.py) 无需同步密钥，也不新增站点接口。它通过现有 `/ip` 请求两个固定的公开 IPv4、IPv6 样本，验证 ASN、评分状态，以及五组数据的日期、记录数和版本格式。网络错误、5xx 或无效返回会在 5 秒、10 秒后依次重试。4xx 直接报告失败。可以单独运行 `python3 scripts/health.py` 核查部署目标。

检查最近 100 次主分支数据任务时，只要已有定时成功记录，就从最近一次定时成功的启动时间起计算，超过 36 小时无新成功即报错。首次定时运行前用最早一条手动成功记录作为临时起点，期间显示警告。没有成功记录时直接报错。

告警通过 GitHub Actions 失败状态和错误注解显示。邮件提醒取决于个人 GitHub 通知设置。两个工作流共用 GitHub Actions，平台停止调度时无法自行告警。未配置外部消息机器人。

### 更新过程与恢复

当前月份的城市库已存在时跳过下载。Actions 在单独的步骤中用任务自带的只读令牌获取 sapics 的公开发布信息。下载脚本只读取元数据文件，数据本身从固定地址匿名下载。本地运行时默认匿名读取发布信息。校验来源日期、记录数、区间顺序、OpenASN 与 sapics 发布文件的 SHA-256、解压后 DB-IP 的 SHA-1。某个来源失败时保留其旧数据，其他通过校验的来源可以独立更新，工作流会标记失败。

已有四组数据的实例应先部署兼容四组和五组数据的 v2 Worker，再手动运行一次数据工作流。五组数据全部生效后，健康检查才会通过。无需重建数据库。首次同步时，新的国家库在校验完成前不参与查询，完成后可在「数据来源」检查 sapics 的日期和记录数。

每组数据使用两个槽位，页按地址族和固定宽度的十六进制起点排序。Worker 在一条 SQL 中取得当前版本和五组候选页，再按区间查找。发布任务只把有变化的压缩页写入备用槽，逐页验 SHA-256，最后核对完整版本摘要、总页数和记录数，再原子切换该组数据。首次填充备用槽可能上传全部页。上传中断可重跑。

若某一来源报错，先在 Actions 核对失败步骤，再查看仪表盘的「数据来源」。上游恢复后可手动重跑数据更新，核验页面日期和健康检查状态。页面或查询持续失败时先检查最新部署与 D1 状态。开始写入第五组数据后，代码只能回滚至已验证且兼容五组数据的版本。v1 要求恰好四组数据，回滚到 v1 会导致查询失败。若已经切换了错误的数据，先暂停更新，再查验 D1 Time Travel 的恢复时间点。备用槽可能已部分更新，不能盲目切换。数据库恢复影响全部五组数据，需要另行确认。
