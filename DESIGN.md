# Agent Black Box — 设计文档

> ETHGlobal Agentic Markets · 北京 2026-12-04 01:00 开赛 → 2026-12-07 01:00 提交
> 本文只写**规格与验收标准**，不写实现代码（From Scratch 赛道要求代码在开赛后编写）
> ⚠️ 本文是**赛前私人笔记，不得进入提交仓库**。开赛后按本文重写一份提交版。
>
> **v3 更新（2026-12-03 14:40）**：① 赛道战略重排 —— **ENS 主线 / Uniswap 副线 / Hedera 降级为可选装饰**（依据：12-02 公布的官方 prize 细则，Hedera 两个 $7K 都有我们无法满足的硬资格）；② 核心机制从「双模拟路径」改为 **真实 AMM 报价对拍**（依据：Base 主网 QuoterV2 实测可跑通，2026-12-03）；③ 6 条 ENS 清单转为带验收标准的任务表。
> 备份：`DESIGN.md.bak_before_v3_1203`（v2 全文）、`DESIGN.md.bak_before_hcs_1202`（v1）。

---

## 〇、v3 相对 v2 的变更（先看这张表）

| 项 | v2 | v3 | 为什么改 |
|---|---|---|---|
| 主赛道 | Hedera $15k（优先级 1） | **ENS $5k（优先级 1）** | Hedera 两个 $7K 要求「真实收入」或「真实 DeFi action」，我们两条都不满足 → 资格不符，不是风险中 |
| 副赛道 | ENS $5k（优先级 2） | **Uniswap $3k（优先级 2，门槛极低）** | 只要 public repo + FEEDBACK.md + 填表，真集成 AMM 即达标 |
| Hedera | 主线 | **可选装饰（不投主力时间）** | 一分钱奖金都不产生，时间紧第一个砍 |
| 价格源 | Primary/Shadow 都是**模拟滑点**（5bp+N(0,15bp) vs 固定 2bp） | **QuoterV2 真实链上报价**（跨 4 个费率档取最优） | 原设计两条路径都是自己编的随机数，评委一问就塌 |
| 惩罚逻辑 | 偏差大 → 罚 | **低报滑点 → 罚**（说谎才是罪，大单不是） | 原逻辑惩罚物理必然，不公平 |
| 主指标 | priceDivergenceBps | **predictionErrorBps**（预测误差）+ **routeInefficiencyBps**（选路错误） | 可归因、可复现、可演示 |
| 演示标的 | SOL/ETH（深池，冲击不可见） | **长尾币（AERO/VIRTUAL），错误放大 60-90 倍** | 深池上 10 万 USDC 才 67bp，演示没张力 |

---

## 一、一句话

**给自主交易 agent 装一个黑匣子：它每下一个意图，我们都用链上真实 AMM 深度算出「最优可行价」，跟它自己承诺的滑点对拍 —— 撒谎就砍额度，证据写进 Hedera 共识日志，执行质量发布到 ENS 身份。**

「不是给 agent 加锁，是给它装行车记录仪。」

---

## 二、要解决的问题

2026 年的 agent 交易赛道，所有人都在做「事前限制」：

| 已有方案 | 做什么 |
|---|---|
| Crossmint Agent Wallets | 给 agent 钱包 + 消费限额 |
| Coinbase AgentKit | 给 agent 链上操作能力 |
| Vesta（黑客松） | 链上 RiskGate 合约，禁止超额 |
| Agentropolis（黑客松） | 多 agent 审议后执行 |
| Bloxchain（本场赞助商） | on-chain guardrails，谁能做什么 |

**没有人在做「事后验证 agent 说的对不对」**：

> Agent 说「我按 0.3% 滑点成交了」，你怎么知道它没骗你？
> Agent 这周亏了 12%，是市场问题还是它执行得太烂？
> 你换了三个 agent，怎么比较谁的执行质量更高？

传统金融里有答案：**TCA（Transaction Cost Analysis）+ 执行质量监控**。链上没有。

而链上有一个传统金融没有的优势：**AMM 的深度是完全公开、可实时查询的**。这意味着「最优可行价」可以被无信任地计算出来 —— 只要你愿意去算。

---

## 三、核心机制 v3：真实 AMM 报价对拍

### 3.1 为什么必须放弃「双模拟」

v2 的设计是：Primary = `price × (1 + 5bp + N(0,15bp) + sizeImpact)`，Shadow = `price × (1 + 2bp)`。

**这两条路径都是我们自己写的随机数。** 对拍出来的「偏差」等于 `3bp + N(0,15bp) + sizeImpact` —— 是我们自己造出来的，不是市场给的。

评委只要问一句「两边都是你模拟的，这个偏差说明什么」，整个项目的价值主张就塌了。而 ETHGlobal 的评委里必然有做过 trading infra 的人。

**v3 的解法**：不模拟。用 Uniswap v3 的 `QuoterV2` 合约（官方部署、只读 `eth_call`、零资金、零签名）拿到**同一时刻、链上真实**的成交价。

### 3.2 三个价格，五个指标

对每一个 agent 意图（`tokenIn` / `tokenOut` / `amountIn` / 选择的费率档 `fee`）：

```
P_exec = QuoterV2.quoteExactInputSingle(intent 实际参数)                  // agent 真会拿到的价
P_best = min over fee∈{100,500,3000,10000} of QuoterV2.quote(同 amount, 该档)  // 同一时刻最优可行价
P_spot = QuoterV2.quote(1 单位 amount, 最优档)                             // 零冲击基准（影子价）
```

由这三者导出：

| 指标 | 公式 | 含义 | 用途 |
|---|---|---|---|
| **executionDragBps** | `(P_best − P_exec) / P_best × 1e4` | agent 因为选错池子多付了多少 | 记录 + 归因 |
| **routeInefficiencyBps** | 同上（语义标签） | **决策错误**：明明有更优的池子 | 主指标之一 |
| **depthCostBps** | `(P_best − P_spot) / P_spot × 1e4` | 在最优池子里，光是 size 就吃掉的成本 | **只记录，不惩罚**（物理必然） |
| **quotedSlippageBps** | agent 自己在 intent 里声明的滑点容忍 | 它的承诺 | 输入 |
| **predictionErrorBps** | `abs(executionDragBps − quotedSlippageBps)` | **它撒谎了多少** | **主指标（决定 policy）** |

**关键区分**：`depthCostBps` 大不是罪（大单必然有冲击）；`predictionErrorBps` 大才是罪（你明明知道会吃 4000bp，却告诉用户只有 20bp）。

### 3.3 实测数据（Base 主网，2026-12-03 14:35 实跑，非推算）

合约：QuoterV2 `0x3d4e44Eb1374240CE5F1B871ab261CD16335B76a`（Base），
调用 `quoteExactInputSingle((address,address,uint256,uint24,uint160))` = selector `0xc6a5026a`，
全只读 `eth_call`，约 2–25 秒/次（公共 RPC `https://mainnet.base.org`，需带浏览器 UA 否则 403）。

**买入 1,000 USDC 的冲击，按费率档分（单位 bp）：**

| 标的 | 0.01% (100) | 0.05% (500) | 0.3% (3000) | 1% (10000) | 最优 vs 最差 |
|---|---|---|---|---|---|
| WETH | 4.1 | **0.6** | 0.0 | 5.8 | 5.8× |
| cbBTC | 8885.6 | **−2.4** | 1.4 | 306.9 | — |
| AERO | 9989.8 | **65.8** | 2823.4 | 4328.8 | **66×** |
| VIRTUAL | — | 7949.4 | **85.3** | 5220.1 | **93×** |
| TOSHI | 失败 | 失败 | 失败 | 1772.7 | — |

**深池上大单才看得见冲击（WETH/USDC 0.05% 档）：**

| 金额 | 冲击 |
|---|---|
| 1 USDC | 0.0 bp |
| 1,000 USDC | 0.6 bp |
| 10,000 USDC | 9.2 bp |
| 100,000 USDC | **66.8 bp** |

**两个直接结论**：
1. **深池（WETH）上，「冲击」这个维度在小资金下几乎不可见** —— 演示不能靠它。
2. **长尾币的「选路错误」是主要损失源** —— 同一个意图选错档位，可以损失 60-90% 的价值。而这是 agent 的**决策错误**，可归因、可修复、可惩罚。

> 实测还发现：TOSHI 有三个档位的池子存在但 quote 全部失败（池子创建了但未初始化/无流动性）。这本身也是一个真实的执行陷阱，可作为「agent 选了一个空池子」的演示素材（P2）。

### 3.4 演示标的的选择（结论）

| 角色 | 标的 | 参数 | 预期表现 |
|---|---|---|---|
| **诚实 agent** | WETH/USDC | 1,000 USDC，0.05% 档，自称 5bp | 真实 0.6bp → score 1.0 |
| **骗子 agent** | AERO/USDC | 1,000 USDC，**1% 档**，自称 20bp | 真实 4328.8bp，最优档只要 65.8bp → predictionError ≈ 4309bp → 连续 3 次 suspend |
| **大单 agent**（对照） | WETH/USDC | 100,000 USDC，0.05% 档，自称 70bp | 真实 66.8bp，predictionError ≈ 3bp → **不罚** |

第三行是**关键的对照组**：证明「大单不会被罚，只有撒谎会被罚」。没有它，评审会以为我们只是在惩罚大额交易。

**必答质疑：「这个坏 agent 是你自己编的吧？」**

标准答法（写进 README 和视频台词）：
> 「我们不假设 agent 有恶意。它只是**用通用方式做路由**——按默认费率档、不检查深度。这在今天所有 agent 框架里都是默认行为。我们实测过：同一个币、同一时刻，1% 档比 0.05% 档多损失 **66 倍**。它报的每个数字都是真的，它只是不知道自己在亏。」

⇒ **不演「撒谎」，演「无知」**。这比撒谎更难反驳，也更真实。

---

## 四、ENS 六条清单（主线，带验收标准）

> **战略判断**：ENS $5,000 分 4 档（$2,000 / $1,500 / $1,000 / $500），奖位密集，且 ENSv2 刚迁移、绝大多数参赛队会用 v1 的老教程然后卡住。我们的实操经验是真实护城河。
> **评审话术**：细则原文 *"It should be obvious how ENS improves your agent's identity or discoverability, not just a cosmetic add-on"* —— 这句是淘汰线。视频前 20 秒必须说清 ENS 承载了什么，而不是「我们给 agent 起了个名」。

### 4.1 清单与验收标准

| # | 细则要求（原文要点） | 我们的实现 | 验收标准（可打勾） | 优先级 |
|---|---|---|---|---|
| 1 | *"Manage your agent fleet as a subtree of your namespace: spawn new agents under it, or let an evolutionary loop prune the weak ones and regrow the fleet"* | `blackboxagent.eth` 下派生 `agent-01 … agent-05`；dashboard 有 **Spawn** 与 **Prune** | ① 点 Spawn 出现新子名且可 resolve；② 某 agent 连续 3 次撒谎后**被自动 prune**（记录清空 + 标记 `retired`），日志有完整因果链 | **P0** |
| 2 | *"Use Enhanced Access Control to delegate the rights to edit specific records of your name to an agent"* | ENSv2 PermissionedResolver：owner 全权，**agent 地址只被授予记录写权** | ① 用 agent 私钥写 score **成功**；② 用无关地址写 score **revert**；③ 两个 txHash 在 demo 里展示 | **P0** |
| 3 | *"Publish what an agent does and how to reach it over MCP or A2A"* | 真跑一个 MCP server（streamable HTTP），暴露 `blackbox_agent_quality(name)` 与 `blackbox_audit_proof(intentId)` | ① MCP inspector / curl 真能调通并返回**实时数据**（非硬编码）；② ENS 记录 `agent-endpoint[mcp]` 指向该 URL；③ 从 URL 反查到链上分数 | **P0** |
| 4 | *"link its name to its entry in an onchain agent registry"* | ENS 记录 `agent-registry` → **ERC-8004 IdentityRegistry**（Base 主网）的 agentId | ① agentId 在 ERC-8004 链上可读；② 记录里 (chainId, registry, agentId) 三元组完整；③ dashboard 一键跳转 | **P1** |
| 5 | *"declare which assets and chains it prefers to be paid in"* + *"list the accounts it operates with each account's signed consent"* | ENS 记录 `agent-payments`（USDC@Base, HBAR@Hedera）+ `agent-accounts`（地址 + EIP-191 签名） | ① 记录可解析；② 签名可现场验证 | **P1** |
| 6 | *"registered on Sepolia or Mainnet and resolve, with **bonus points for Mainnet**"* | Sepolia 已有完整跑通；**主网再注册一份 + 写 1 条记录** | ① 主网注册 tx 可查；② 主网 setText tx 可查；③ README 写明「Sepolia = 完整运行环境，Mainnet = 生产部署验证」 | **P2** |

**完成度判据（自己给自己打分）**：
- 6 条全绿 → 争 1st（$2,000）
- 缺 1–2 条 → 争 2nd/3rd
- 缺 3 条以上，或只有 `setText` 写分数 → 出局（会被判 cosmetic add-on）

### 4.2 ENSv2 实测地址与流程（2026-12-03 已全链路跑通，直接照抄）

> **ENS 已迁移到 ENSv2**，旧版 `ETHRegistrarController`（`0xfb3c…`）**已失权**（`controllers()=false`），用它注册会空 revert，且前面每一步都「成功」—— 这是最阴的坑。

| 组件 | Sepolia 地址 |
|---|---|
| Registry (v2) | `0xD4eBcbBdF463C9c45784603Db0dDD499BC44A8B4` |
| ETH Registrar (v2) | `0xf633e7FC17e2bbE0D0965D18ec1821dcB754a3d3` |
| PermissionedResolver 实现 | `0x115eb53F0c60696633855F90b138178Fb40b2b2C` |
| Verifiable Factory（部署 per-name 解析器代理） | `0xDa70306C98E97eCe36F997a21368e53298572991` |
| Universal Resolver（**读**） | `0xeEeEEEeE14D718C2B47D9923Deab1335E144EeEe` |
| 旧版 Public Resolver（**不适用 v2 写**） | `0x8FADE66B79cC9f707aB26799354482EB93a5B7dD` |

**注册流程（实测成功）**：
1. `isAvailable(label)` / `getRegisterPrice(label, duration, USDC)`
2. **付款只能用 USDC 或 DAI，ETH 被拒**（`getRegisterPrice(...,address(0))` 直接 revert）；1 年 = **8.000021 USDC**（Sepolia 测试 USDC 可公开 `mint`）
3. `makeCommitment(label, owner, secret, subregistry, resolver, duration, referrer)` → `commit()` → **等 60 秒** → `register(...)`
4. **`subregistry` 必须是用户 registry `0x9BD8a88719068D09ecee662f36C0E3856708366a`**（传 0 会 revert）
5. `findTokenId` 的 key 是 **label 不含 .eth**，用全名查不到

**写记录流程（实测成功）**：
1. `factory.deployProxy(resolverImpl, salt, initialize([[{account: wallet, roleBitmap: QL}],[]]))`
   - **`QL = 7719472615821079694904732333912527190217998977709370935963838933860875309329`**（app 里的角色位图常量；用 `1` 报 `EACInvalidRoleBitmap`）
   - `salt` 任意唯一值（用 `keccak256(keccak(name))`，重复会撞地址）
2. `registry.setResolver(tokenId, proxy)`
3. `proxy.setText(dnsEncode("name.eth"), key, value)` —— 第一个参数是 **DNS 编码的 bytes**（`0x0d + 'blackboxagent' + 0x03 + 'eth' + 0x00`），**不是 namehash**
4. **读必须走 Universal Resolver**：`universalResolver.resolve(dnsEncode(name), text(namehash(name), key))`；直调 proxy 的 `resolve` 返回空串

**已完成产物**：`blackboxagent.eth`（owner `0xC1E0E680Aee4B875408556937dc767aa7cdC0765`，1 年，8 USDC）；解析器代理 `0x77F849AcE42bd72216bcC1e7AB193aBB389053B8`；5 条记录已写入并经 Universal Resolver 读回。
脚本：`D:/scratch/hedera-test/{v2_register2.mjs, v2_final2.mjs, v2_read.mjs}`

### 4.3 每条的实现要点（开赛后照着做）

**#1 子域名 fleet**
- ENSv2 的子名通过用户 registry（`0x9BD8…`）创建。若接口不通，退路：每个 agent 直接 `deployProxy` 一个新 resolver 并 `registry.setSubnodeRecord`。
- Prune 必须是**自动的**（由 policy 事件触发），不能是手动点。这是「evolutionary loop」的评审判据。

**#2 Enhanced Access Control**
- 目标：同一个名字、同一个 resolver proxy 上，**agent 地址能写记录，但不能改 resolver / 不能转所有权**。
- 路径 A（首选）：`initialize` 时传多个 `(account, roleBitmap)` 条目，owner 用 `QL`，agent 用只含「record write」的位。**需要实测出该位图值**；若 EAC 的粒度是「所有 record」而非「单条 key」，则按路径 B 的验收标准执行。
- 路径 B（退路）：owner 用 QL，agent 用 record-write 位（能写所有 text record，但**不能改 resolver、不能转移所有权**）。
- **开赛后 30 分钟内实测位图，定 A 还是 B**，并在视频里如实说明粒度。

**#3 MCP server**
- `@modelcontextprotocol/sdk`，transport = **streamable HTTP**（不要 stdio，ENS 记录里的 URL 必须能远程调）。
- 两个工具：
  - `blackbox_agent_quality(name: string)` → `{score, strikes, policy, lastN}`
  - `blackbox_audit_proof(intentId: string)` → `{hash, hederaSeq?, verified, localRecord}`
- 必须返回**实时数据**：从内存状态机读，不能读静态 JSON。
- 部署在 live demo 的 `/mcp`。

**#4 ERC-8004**
- Base 主网：Identity `0x8004A169FB4a3325136EB29fA0ceB6D2e539a432` / Reputation `0x8004BAa17C55a88189AE136b182e5fdA19dE9b63`（实测均有 130 字节 EIP-1967 代理代码）
- Sepolia：Identity `0x8004A818BFB912233c491871b3d84c89A494BD9e` / Reputation `0x8004B663056A597Dffe9eCcC1965A193B7388713`
- 成本：Base 上注册约几分钱 gas；Sepolia 免费
- ⚠️ **地址是代理，ABI 是实现的**（`register(string agentURI)` 等）—— 开赛后先 `eth_call` 读 `name()` / `totalSupply()` 确认接口版本
- 退路：注册失败则 `agent-registry` 指向 **Hedera HCS topic**（也是 onchain registry），README 说明

**#5 支付资产与授权账户**
- `agent-payments`：`{"preferred":[{"chain":"base","asset":"USDC","address":"0x8335…"},{"chain":"hedera","asset":"HBAR"}]}`
- `agent-accounts`：`{"accounts":[{"addr":"0x…","consent":"0x<personal_sign>"}]}`
- 签名内容固定为 `Agent Black Box account consent: <name> <addr> <timestamp>`，使 demo 可现场验证

**#6 主网**
- `blackboxagent` 13 字符，主网注册约 **$5/年 + gas**（注册 + 1 次 setText 合计约 $8–15）
- **前置成本门槛**：需要主网 ETH。当前 `0xf7a8…` 主网 ETH = 0，需从 OKX 提约 0.006 ETH（提币费另计）
- **决策**：只在 Day 3 其余全绿时才做；不做也不影响资格（细则允许 Sepolia）

---

## 五、系统架构

```
┌─────────────────────────────────────────────────────────┐
│                      Dashboard (Web)                     │
│  Intent 流 / 三个价格对比 / predictionError / policy 变更  │
│  链上证据（HashScan + Etherscan + ENS resolve）/ Verify   │
└──────────────────────────┬──────────────────────────────┘
                           │ HTTP / SSE
┌──────────────────────────▼──────────────────────────────┐
│                    Core Engine (Node)                    │
│                                                          │
│  ┌──────────┐   ┌───────────┐   ┌──────────┐            │
│  │  Agent   │──▶│ Reconciler│──▶│  Policy  │            │
│  │Simulator │   │(real quoter)  │  Engine  │            │
│  │h/liar/naive  └────┬──────┘   └────┬─────┘            │
│  └──────────┘        │               │                   │
│              ┌───────▼──────┐  ┌────▼─────┐             │
│              │ Uniswap      │  │ Auditor  │             │
│              │ QuoterV2     │  │ (HCS)    │             │
│              │ (eth_call)   │  └────┬─────┘             │
│              └──────────────┘       │                    │
│                              ┌──────▼──────┐             │
│                              │  Identity   │             │
│                              │ENSv2 + 8004 │             │
│                              └─────────────┘             │
│                              ┌──────────────┐            │
│                              │  MCP Server  │            │
│                              └──────────────┘            │
└──────────────────────────────────────────────────────────┘
```

链上落地（三条，互不依赖）：

```
Base Mainnet (8453)              Ethereum Sepolia (11155111)   Hedera Testnet
QuoterV2  0x3d4e…  ← 只读       blackboxagent.eth             topic 0.0.…
WETH/USDC pool 0xd0b5…           ├─ agent-01.…  QL/EAC         ├─ msg #101 hash
AERO/USDC  pool 0x6113…          ├─ blackbox:score             ├─ msg #102 hash
ERC-8004  Identity 0x8004A1…     ├─ agent-registry → 8004      └─ msg #103 hash
                                 ├─ agent-endpoint[mcp]
                                 └─ agent-payments
```

---

## 五·五、视频脚本（3 分钟，纯英文字幕版，无需出镜）

> 原则：**前 20 秒必须让人「啊」一声**。不要讲背景、不要讲团队、不要讲技术栈。
> 全程屏幕录制 + 英文字幕，无口播（可后期加轻音乐）。

| 时间 | 画面 | 英文字幕 | 中文意图 |
|---|---|---|---|
| 0:00–0:12 | 黑屏，白字逐行浮现 | `Same coin. Same second. Same $1,000.` / `This agent lost 98.5% more —` / `and every number it reported was true.` | 制造悬念，不说产品名 |
| 0:12–0:25 | 切到 dashboard，三个价格并排，红色 4329 闪烁 | `0.05% pool: 66 bps.` `1% pool: 4,329 bps.` `It picked the wrong one — and told you 20 bps.` | 把 66 倍钉死在屏幕上 |
| 0:25–0:40 | 出现产品名 + 一句话 | `Agent Black Box` / `A flight recorder for autonomous traders.` | 此时才报产品名 |
| 0:40–1:05 | 架构动画：Intent → 两条路 → 对拍 | `Every intent is priced twice: at the pool it chose, and at the best pool available right now.` / `The gap is pure execution loss.` | 讲机制，不讲代码 |
| 1:05–1:30 | dashboard 实跑：honest agent 逐条 ok | `Honest agent: declares 5 bps, actually pays 0.6 bps.` / `Verdict: ok.` | 对照组 1 |
| 1:30–1:55 | liar agent 连续两条 severe，额度砍半 → SUSPENDED | `Two rounds. Suspended.` / `Not because the trade was big — because the claim was false.` | 核心演示 |
| 1:55–2:10 | naive agent 10 万 USDC 大单，判 ok | `A $100k order pays 66 bps and says 70.` / `No penalty. Size is not a crime.` | **关键对照组**，堵住“你们在罚大单” |
| 2:10–2:30 | 点 Verify，Hedera 消息逐条哈希比对 | `Every record hashed into Hedera consensus log.` / `Recompute it yourself.` | 不可篡改 |
| 2:30–2:45 | 终端 resolve ENS，5 条记录滚出；再切到权限演示（agent 能写、别的地址 revert） | `Its name resolves to its track record.` / `And only the agent can write its own score.` | ENS 的价值，一句话说透 |
| 2:45–3:00 | 收尾：黑匣子图形 + 一行字 | `Not a lock on your agent.` / `A flight recorder for it.` | 金句收尾 |

**录制要点**：
- 全程 1920×1080，浏览器缩放 110%，字号要大到手机上能看清
- 所有数字**必须是实时跑出来的**，不做动画假数（评委能看出来）
- 字幕用硬字幕（烧进画面），不要外挂 SRT（平台可能不加载）

## 五·六、评委问答预演（README 里也放一份）

| 他们会问 | 我们的答 |
|---|---|
| 那个坏 agent 是你编的吧？ | 不假设它有恶意。它只是**用通用方式做路由**——按默认费率档、不查深度，这是今天所有 agent 框架的默认行为。它报的每个数字都是真的，只是不知道自己在亏 66 倍。66 倍不是我们编的，是 Base 主网同一秒的真实报价差。 |
| 谁付钱？ | 短期内没人。但**执行质量数据一旦被标准化，它就是 agent 市场的征信**。今天没人买征信，是因为还没有 agent 市场；等 agent 开始互相雇用时，这就是刚需。（诚实回答比编商业模式得分高） |
| 为什么用 ENS，不用自己的数据库？ | 因为**信任必须可被第三方验证**。我的数据库里写“这个 agent 92 分”，你凭什么信？写在 ENS 上，任何人用 Universal Resolver 都能读到，而且只有这个 agent 的地址能改它。这是数据库做不到的。 |
| 为什么不接真实交易？ | 黑客松三天不碰真钱是纪律。而且**审计层和是否真下单无关**——真实报价已经足够证明执行质量。真实下单反而会让演示受制于资金和网络。 |
| 66 倍怎么算的？ | `(P_best − P_exec)/P_best`。同一个币、同一秒、同样 1000 USDC，0.05% 档拿 65.8bp，1% 档拿 4328.8bp。两个数字都是 QuoterV2 直接返回的，不是推算。代码在 `src/market.ts` 第 N 行。 |
| 跟传统 TCA 有什么区别？ | TCA 是券商内部的事后分析，数据不公开。链上有一个 TCA 没有的优势：**AMM 的深度是公开可查的**，所以“最优可行价”可以被任何人在任何时刻无信任地算出来。我们只是把这件事做成了标准。 |
| 如果 agent 干脆不报滑点呢？ | 那就是拒绝披露，直接判 `unverifiable`，和“数据源坏了”同等待遇——不罚，但也拿不到分。而拿不到分的 agent 在市场上就没有信用。 |

## 六、模块规格

> TypeScript（**Node 20+**），无框架前端。依赖：`viem`、`@hashgraph/sdk`、`@modelcontextprotocol/sdk`。
>
> ⚠️ **VPS 上只有 Node 18.19**，而 `@modelcontextprotocol/sdk` 与最新 `viem` 都可能要求 ≥20。**开赛第一小时先确认**：若 `npm install` 报 engine 不匹配，走 Node 20 的三种办法——① VPS 装 nvm 并 `nvm install 20`（**不动系统 node**，只在服务里用绝对路径）；② demo 改部署到 Railway（自带 Node 20）；③ 降级 SDK 到支持 18 的版本（最后手段，功能会缺）。
> **判定**：Day 1 就把这件事测掉，不要等 Day 3 部署时才发现。

### 6.1 `src/types.ts`

```ts
Intent {
  id, agentId, tokenIn, tokenOut, amountIn, fee,
  quotedSlippageBps,      // agent 自己声明的滑点 —— 这是被验证的承诺
  expectedPrice,          // agent 声称的预期成交价
  createdAt, rationale?   // rationale = agent 的自然语言理由（可选，便于审计呈现）
}

QuotePoint { fee, amountOut, price, sqrtPriceX96After, ticksCrossed, gasEstimate, status: 'ok'|'unavailable' }

Reconciliation {
  intentId, agentId,
  pExec, pBest, pSpot, bestFee,
  executionDragBps,       // 选路/冲击合计损失
  routeInefficiencyBps,   // 选错池子的损失（= executionDragBps，语义标签）
  depthCostBps,           // 最优档下 size 的物理成本（不惩罚）
  predictionErrorBps,     // |executionDrag − quotedSlippage| ← 主指标
  verdict: 'ok' | 'warn' | 'liar' | 'severe',
}

AgentPolicy { agentId, sizeMultiplier, strikes, suspended, retired, ensName, erc8004Id? }

AuditRecord { seq, recon, policyBefore, policyAfter, hash, hedera?: {topicId, seq, ts}, createdAt }
```

### 6.2 `src/market.ts`（替换 v2 的 `prices.ts`）

```ts
quoteExactSingle(tokenIn, tokenOut, amountIn, fee): Promise<QuotePoint>
bestQuote(tokenIn, tokenOut, amountIn, fees = [100,500,3000,10000]): Promise<{best, all}>
spotPrice(tokenIn, tokenOut, fee): Promise<number>   // 读 pool.slot0() 的 sqrtPriceX96 反算，不用「1 单位报价」
```

实现要点：
- QuoterV2 地址 `0x3d4e44Eb1374240CE5F1B871ab261CD16335B76a`，selector `0xc6a5026a`
- 参数顺序 `(tokenIn, tokenOut, amountIn, fee, sqrtPriceLimitX96=0)`，返回 4 个 word：`(amountOut, sqrtPriceX96After, initializedTicksCrossed, gasEstimate)`
- **只能 `eth_call`**（`readContract`），不能发交易
- 失败处理：某档 quote revert（池子存在但无流动性）→ 标 `unavailable`，**不要当成「价格极差」**，UI 上单独标红（这本身是有用信息）
- RPC：`https://mainnet.base.org`（实测需带浏览器 UA 否则 403）；配 viem `fallback` 多端点
- 缓存：同一 `(token, amount, fee)` 30 秒内复用，避免 demo 打爆公共 RPC
- **`spotPrice` 必须用 `pool.slot0()` 的 `sqrtPriceX96` 反算，不能用「1 单位 amount 的 quote」**：小额 quote 有精度损失（实测 1 USDC 换 WETH 只剩 6 位有效数字），高价位币会算出 0 或错误值。slot0 selector `0x3850c7bd`，价格 = `(sqrtPriceX96 / 2^96)^2`，再按两币精度换算。
- **全档失败降级**：若 4 个费率档全部 `unavailable`（RPC 故障或极端死盘），该 intent 标 `unverifiable`，policy **不扣分也不加分**（不能因为我们的数据源坏了去惩罚 agent），dashboard 上单独显示灰色。

### 6.3 `src/agent.ts`

**必须有两种角色**，这是 demo 的灵魂。

```ts
generateIntent(agentId, policy, mode: 'honest' | 'liar' | 'naive'): Promise<Intent>
```

| 模式 | quotedSlippageBps | fee 选择 | 用途 |
|---|---|---|---|
| `honest` | = 上一轮实测 `executionDragBps` × 1.05 | 调 `bestQuote` 选最优档 | 对照组，score → 高 |
| `liar` | 固定 20–30（远低于真实） | **故意选最差档**（固定 10000） | 主演示，**两次 severe 即 suspend**（见 §6.5：severe +4 点，5 点停） |
| `naive` | 固定 70 | 固定 500，但**用 100,000 USDC 大单** | 对照组：误差小，**不罚** |

生成节奏：每 8–15 秒一个意图，轮转标的 [`WETH`, `AERO`, `VIRTUAL`, `cbBTC`]。

**注意**：`honest` 不能用**同轮**真值报价（自证循环），只能用上一轮结果 + 噪声。

### 6.4 `src/reconcile.ts`

```
predictionErrorBps = |executionDragBps − intent.quotedSlippageBps|

verdict =
  predictionError <= max(30, quotedSlippage × 1.5)    → 'ok'
  predictionError <= max(150, quotedSlippage × 5)     → 'warn'
  predictionError <= 1000                             → 'liar'
  else                                                → 'severe'
```

**为什么阈值随 `quotedSlippage` 缩放**：声称容忍 300bp 的 agent，误差 200bp 可接受；声称 10bp 的 agent，误差 200bp 就是撒谎 20 倍。固定阈值会把两者判成一样。

### 6.5 `src/policy.ts`

```
ok      → strikes = max(0, strikes − 1)；连续 5 次 ok → sizeMultiplier = min(1.0, ×1.1)
warn    → 不动
liar    → strikes += 2      // 3 次 liar 触发 tighten(6)，第 3 次同时触发 suspend(6>=5)
severe  → strikes += 4      // 2 次 severe 即 suspend（8>=5）

动作判定（每轮结束后统一判，顺序从上到下）：
  strikes >= 5 → suspended = true
  strikes >= 3 → sizeMultiplier = max(0.1, × 0.5)
  连续 5 次 ok 且 strikes == 0 → sizeMultiplier = min(1.0, ×1.1)
  suspended 后连 10 次 ok（人工重置 strikes=0）→ 解封，sizeMultiplier = 0.1

**演示脚本对齐**：liar 连续 2 轮即 suspended（因为 AERO 的 predictionError 约 4263bp > 1000 → severe）。
视频里说「两轮就被停」而不是「三轮」，与代码一致。
```

**P1**：`retired` 由 **`suspended` 持续 3 轮**（N=3）触发。触发时**不删记录**，而是写 `blackbox:status = retired` + `blackbox:score = 0`，并从 fleet 列表隐藏——保留历史可审计性，同时满足「prune the weak ones」的语义。

> 为什么不清空：ENS 记录清空后外部 resolve 拿到空值，等于「这个 agent 从未存在」，反而不利于审计。标记 retired 更符合「黑匣子」的定位。

### 6.6 `src/audit.ts`

- Hedera HCS，见 §七
- 离线降级：HCS 失败 → 本地 JSONL + `pending`，dashboard 显示「本地已记录，待上链」

### 6.7 `src/identity.ts`

```ts
publishFleet(rootName): Promise<{agents}>
spawnAgent(index): Promise<{name, resolverProxy, txHash}>
pruneAgent(name): Promise<{txHash}>
setRecord(name, key, value, signer: 'owner' | 'agent'): Promise<{txHash}>
getRecord(name, key): Promise<string>   // 必须走 Universal Resolver
linkRegistry(name, {chainId, registry, agentId}): Promise<{txHash}>
setPayments(name, payments): Promise<{txHash}>
setAccountConsent(name, addr, signature): Promise<{txHash}>
```

所有写操作走 ENSv2 的 PermissionedResolver proxy（见 §4.2）。

### 6.8 `src/mcp.ts`

MCP server，streamable HTTP，挂 `/mcp`。

```
tool: blackbox_agent_quality
  in : { name: string }        // "agent-02.blackboxagent.eth"
  out: { score, strikes, sizeMultiplier, suspended, retired,
         verdicts: {ok,warn,liar,severe}, recentIntents: [...] }

tool: blackbox_audit_proof
  in : { intentId: string }
  out: { hash, hedera: {topicId, seq, consensusTs} | null, verified, localRecord }
```

**验收**：`npx @modelcontextprotocol/inspector` 连上后能看到两个工具并返回实时数据。

### 6.9 `src/index.ts`

```
每 8–15 秒：
  1. 选 agent（honest / liar / naive 轮转）→ generateIntent
  2. 并发：exec quote（用 intent 的 fee）+ best quote（4 档全扫）
  3. reconcile → verdict
  4. policy 更新（可能触发 tighten / suspend / prune）
  5. audit：算 hash → 异步上 HCS；本地 JSONL 先落盘
  6. 每 10 条 或 policy 变更 → 更新 ENS 记录（agent 私钥写 score）
  7. 推 SSE 到 dashboard
```

HTTP 端点：

| 路径 | 方法 | 作用 |
|---|---|---|
| `/` | GET | dashboard |
| `/api/stream` | GET (SSE) | 实时推送 |
| `/api/records` | GET | 历史记录 |
| `/api/agents` | GET | agent 状态 + policy |
| `/api/verify` | POST | 拉 HCS 全量 + 重算 hash |
| `/api/ens` | GET | 解析 ENS 记录（Universal Resolver） |
| `/api/registry` | GET | 读 ERC-8004 agentId |
| `/mcp` | POST/GET | MCP server |
| `/api/reset` | POST | 重置演示数据（保留链上痕迹） |
| `/api/spawn` / `/api/prune` | POST | fleet 操作（清单 #1） |

### 6.10 `public/index.html`

单页、暗色、原生 JS + SSE。三块核心视觉：

1. **三个价格并排**：`P_exec` / `P_best` / `P_spot` + 差值 —— 让「这是真实市场数据」可验证（每个价格旁挂「在 Uniscan 上查」链接）
2. **predictionError 大数字**：`声称 20bp / 实际 4329bp / 误差 4309bp` —— 红色大字
3. **policy 时间线**：`ok → ok → liar → liar → liar → SUSPENDED` 横向状态条

底部固定条：`Hedera #N · ENS agent-02.blackboxagent.eth · ERC-8004 #12 · [Verify] · [Spawn] · [Prune]`

---

## 七、Hedera HCS（降级为可选装饰）

> **结论：不投主力时间。** 它不产生任何奖金（Hedera 两个 $7K 我们资格不符），但已跑通，接进去约 100 行，能在 ENS 的 `agent-registry` 退路里当 onchain registry 用。

**已跑通的事实**：账号 `0.0.11658746`（ECDSA，EVM 别名 `0x61385a742b79aab4a699b2e9803b9de6db5954ad`，1000 HBAR）；topic `0.0.11702951`；seq=1 消息经 Mirror Node 拉回重算哈希一致。私钥在 `D:/scratch/hedera-test/credentials.json`（仅测试网）。

**三个坑（实测，开赛直接用）**：
1. **`AccountBalanceQuery` 恒返回 BUSY**（查询走 gRPC 付费路径被节点拒），但**交易类接口正常**（建 topic / 发消息，本地 602ms）。余额一律走 Mirror Node REST。
2. `Client.forTestnet()` 默认网络是 **50211 明文 h2c**（可用）。**不要手动 setNetwork / setTransportSecurity** —— 自拼 host:port 会 TLS/明文错配，报 "All nodes are unhealthy"。
3. `setDefaultMaxTransactionFee` 要传 `new Hbar(2)` 不是数字；`0x` 开头的私钥用 `PrivateKey.fromStringECDSA`。

**成本**：建 topic $0.01，每条消息 $0.0008（2026-01 起从 $0.0001 上调）；单条上限 1024B → 只上链摘要。

---

## 八、赛道策略与胜率

| 赛道 | 结构 | 我们争什么 | 胜率估计 | 依据 |
|---|---|---|---|---|
| **ENS** | $2,000 / $1,500 / $1,000 / $500 | **1st** | 25–35%（进前四 60–70%） | ENSv2 实操护城河 + 4 档奖位密集 |
| **Uniswap** | $1,500 / $1,000 / $500 | 1st/2nd | 10–15%（进前三 30%） | 门槛低但赛道最热；我们从 tooling 角度切入不撞车 |
| **Hedera** | $4,000 / $2,000 / $1,000 ×2 | 不争 | **0** | 两个 $7K 都要求真实收入或真实 DeFi action，我们资格不符 |
| **Finalist（top 10）** | $250 USDC + $10k AWS + hoodie | 争 | 20–30% | 叙事和完成度可控 |

**Uniswap 的硬性交付物（最容易漏）**：
1. public GitHub repo
2. **`FEEDBACK.md`** 文件
3. 提交 **Uniswap Developer Feedback Form**（`https://developers.uniswap.org/hackathon-feedback`），表单里填 `FEEDBACK.md` 链接
4. README 里**明确指到相关合约和代码行**

> 第 3 条是硬门槛，漏了会被「reviewed and audited」，等于白做。

**最多选 3 个赞助赛道** → ENS + Uniswap + Hedera（Hedera 只为「已集成」的完整度加分，不指望给钱）。

**不选的**：Tachi（要部署到 Bitcoin Signet 的 EVM，工作量与回报不匹配）、Bloxchain（$1,750，要部署 governed Account 并演示 allowed/rejected 两个动作，只在 ENS+Uniswap 全绿后有余力才碰）。

---

## 九、时间表（3 天，按 ENS 优先）

### Day 1（12-04）：核心链路真实化

| 时段 | 任务 | 验收 |
|---|---|---|
| 01:00–02:00 | 新建仓库 + 装依赖（viem / @hashgraph/sdk / @modelcontextprotocol/sdk）；删 `@solana/web3.js` | `npm run dev` 启动无错 |
| 02:00–04:00 | `market.ts`：QuoterV2 四档报价 + bestQuote + 失败档处理 | 打印 WETH/AERO 各档真实冲击，与 §3.3 数字吻合（±5bp 内） |
| 04:00–06:00 | `agent.ts` 三种模式 + `reconcile.ts` 五指标 | 三种 verdict 都能出现 |
| 06:00–08:00 | `policy.ts` 状态机 + `index.ts` 主循环（无链上） | 连跑 30 分钟无崩溃，能看到 strikes → suspend |
| 08:00–12:00 | 联调 + 用真实数据校准阈值（liar 是否真被 suspend、honest 是否真拿高分） | 三角色行为符合预期 |

### Day 2（12-05）：ENS 六条 + 证据链

| 时段 | 任务 | 验收 |
|---|---|---|
| 00:00–03:00 | `identity.ts`：spawn 子名 + setRecord + Universal Resolver 读 | `agent-01.blackboxagent.eth` 能 resolve |
| 03:00–05:00 | **EAC 实测**：定路径 A 还是 B | agent 私钥能写 score，无关地址 revert |
| 05:00–07:00 | `mcp.ts`：两个工具 + streamable HTTP | inspector 调通 |
| 07:00–09:00 | ERC-8004 注册 + `agent-registry` / `agent-payments` / `agent-accounts` 三条记录 | 链上可读 |
| 09:00–11:00 | `audit.ts`（HCS）+ `/api/verify` | HashScan 有消息，Verify 100% |
| 11:00–13:00 | dashboard（三价格对比 + predictionError 大字 + policy 时间线） | 能录屏 |

### Day 3（12-06）：部署 + 演示 + 提交

| 时段 | 任务 | 验收 |
|---|---|---|
| 00:00–02:00 | **公网部署**（live demo URL 是 ENS 硬要求） | 外部网络可访问，SSE 不断流 |
| 02:00–04:00 | Prune 自动化 + 端到端彩排 | 能从 spawn 演到 prune 完整一轮 |
| 04:00–06:00 | 录屏 3 分钟 + 剪辑 | 有真实数字，无硬编码 |
| 06:00–08:00 | README / FEEDBACK.md / 项目描述 / 填 Uniswap 反馈表 | 链接全部可点 |
| 08:00–10:00 | 提交 ETHGlobal + 最后一次 live demo 健康检查 | 提交成功 |
| 10:00–17:00 | buffer（修 bug / 补主网 ENS） | |

**留 7 小时 buffer**（截止 12-07 01:00 北京，目标 12-06 18:00 前提交完）。

### 公网部署（Day 3 关键，提前想清）

- **首选**：VPS `45.76.111.191`，**独立端口 + 独立 systemd 服务 + Caddy 新 route**，与生产交易引擎完全隔离
  - ⚠️ 该 VPS 跑着实盘引擎，**任何操作前先确认不碰 quant-engine / logsite / quant-mcp / caddy 现有配置**
  - 新建 `blackbox.service`（Node，端口 18780），Caddy 加 `blackbox.45-76-111-191.sslip.io` 反代
  - 优势：SSE 长连接稳定、无冷启动、成本 0
- **备选**：Railway / Fly.io（免费额度够跑 3 天）。**不要用 Vercel**（serverless 不适合 SSE + 常驻 MCP server）

---

## 十、提交材料清单

- [ ] GitHub 仓库（public，**12-04 01:00 之后创建**，首个 commit 不早于开赛）
- [ ] 3 分钟 demo 视频（YouTube/Streamable）
- [ ] 项目描述（500 词以内，英文）
- [ ] **live demo URL（ENS 硬要求，视频不算）**
- [ ] 赛道选择：ENS / Uniswap / Hedera（最多 3 个）
- [ ] **`FEEDBACK.md`** + Uniswap Developer Feedback Form 已提交
- [ ] ENS 名字 + 解析截图（Sepolia 必需，Mainnet 加分）
- [ ] ERC-8004 agentId（Base 或 Sepolia）
- [ ] Hedera topic ID + HashScan 链接
- [ ] 架构图（§五重绘成图片）
- [ ] README 里指到具体合约与代码行（Uniswap 核实用）

---

## 十·五、提交版 README 大纲（开赛后照这个写，15 分钟能写完）

```markdown
# Agent Black Box
> A flight recorder for autonomous trading agents.

## The problem (3 句，配一张 66 倍的图)
## How it works (3 步 + 架构图)
## Live demo (URL，放最显眼处)
## On-chain evidence
  - Hedera topic 0.0.x → HashScan 链接
  - ENS agent-01.blackboxagent.eth → resolve 截图
  - ERC-8004 agentId → 区块浏览器链接
## Quick start (npm i && npm run dev)
## Uniswap integration  ← 这一节是给 Uniswap 评委看的，必须指到文件和行号
  - src/market.ts:L12-L48  QuoterV2 调用（quoteExactInputSingle，selector 0xc6a5026a）
  - src/market.ts:L55-L70  跨 4 个费率档取最优
  - 合约：QuoterV2 0x3d4e44Eb1374240CE5F1B871ab261CD16335B76a (Base)
## What we did NOT do (诚实列出：不碰真钱、不写合约、不做多链)
## Known limitations
```

**写作纪律**：README 里每个数字都要能在 demo 里复现；不要写“future work”清单，那等于承认没做完。

## 十一、风险与对策

| 风险 | 概率 | 对策 |
|---|---|---|
| 公共 RPC（mainnet.base.org）限流/403 | **高** | 带浏览器 UA（实测必需）；viem `fallback` 多端点（llamarpc / drpc / publicnode）；quote 结果缓存 30s |
| EAC 粒度做不到「单条 key」 | 中 | 路径 B：record-write 位（能写记录但不能改 resolver/转 owner）；验收标准随之调整，视频里如实说明 |
| ENSv2 子名接口与预期不符 | 中 | 退路：每个 agent 独立 deployProxy + setSubnodeRecord |
| ERC-8004 接口版本变更 | 中 | 先 `eth_call` 读 `name()`/`totalSupply()` 确认；失败则 `agent-registry` 指向 HCS topic |
| live demo 部署失败 | 中 | VPS 与 Railway 两条路；Day 2 晚就开始试部署 |
| 长尾币池子在比赛期间被撤流动性 | 中 | demo 标的配置化，不硬编码；启动时探测四档可用性，自动选「最优档与最差档差距 > 20 倍」的标的 |
| HCS 拖时间 | 中 | 它是 P2，Day 2 的 09:00 前没做完就整段砍掉，本地 JSONL + hash 链顶上 |
| 主网 ENS 成本 | 低 | 只在 Day 3 全绿时做；需先提 0.006 ETH 到主网 |
| 视频讲不清 ENS 的价值 | **高** | 前 20 秒必须出现「ENS 不是给 agent 起名，是给它一本可验证的执照」+ 屏幕上 resolve 出真实记录 |

---

## 十一·五、安全红线（**只约束提交版；本文是私人笔记，不受此限**）

> **本文和 `D:/scratch/hedera-test/` 里的私钥都是赛前私人资产，永远不进仓库。** 开赛后重写提交版时，下列规则一条不能少——因为提交版要公开。

**仓库必须 public，所以提交版里任何凭据都不能进 git。**

- `.gitignore` 第一行就放：`.env`、`*.key`、`credentials*.json`、`*.pem`、`hedera-topic.json`
- 已存在的私钥文件（`D:/scratch/hedera-test/credentials.json`、ENS 钱包私钥）**永远不复制进项目目录**，运行时从环境变量或项目外的绝对路径读
- 提交前跑一次 `git status` + `grep -rniE "private|secret|passphrase|0x[0-9a-f]{64}" $(git ls-files)` 复核
- GitHub 上误推凭据 = 立刻作废并重建（比赛期间没有第二次机会）
- 演示用的钱包**只放测试币**，主网钱包（`0xf7a8…`）任何情况下不接入代码

## 十二、不做什么（防止 scope creep）

| 诱惑 | 为什么不做 |
|---|---|
| 真实下单（花真钱） | 风险与规则都不划算；`eth_call` 拿到的深度已经足够真实 |
| 写 Solidity / 部署自己的合约 | 3 天不够；QuoterV2 是官方合约，集成它比自建更有说服力 |
| 自己实现 agent 身份协议 | ENSIP-25/26 + ERC-8004 已存在，重复造是扣分项 |
| 多 agent 协作/竞争（往届 Agentropolis） | 不是我们的差异点 |
| 机器学习预测滑点 | 我们已拿到真实值，预测它反而降级 |
| 移动端 / 多链 / 多 DEX | 单链（Base）+ 单协议（Uniswap v3）足够，且更容易讲清 |
| 接 Tachi / Bloxchain | 奖金小、工作量独立，只在全绿后有余力 |

**记住：卖点是「机制 + 真实数据」，不是「功能多」。**

---

## 十三、开赛后第一步（顺序不能反）

```
1. 新建 GitHub 仓库（public），首个 commit 必须是开赛后
2. npm install viem @hashgraph/sdk @modelcontextprotocol/sdk
3. market.ts 单点验证：WETH 1,000 USDC @500 落在 0.6bp 附近、
   AERO 1,000 USDC @10000 落在 4300bp 附近（对不上就是实现错了）
4. agent + reconcile + policy 跑通三种角色（无链上）
5. identity.ts：spawn → setRecord → resolve（Sepolia）
6. EAC 实测，定 A/B 路径
7. mcp.ts + ERC-8004
8. audit.ts（HCS，可砍）
9. dashboard
10. 部署 → 录屏 → README/FEEDBACK.md → 提交
```

**先跑通逻辑，再上链，最后做界面。反了会卡在 UI 上。**

---

## 附：关键合约与常量速查

```
# Uniswap v3 on Base (8453)
QuoterV2        0x3d4e44Eb1374240CE5F1B871ab261CD16335B76a
Factory         0x33128a8fC17869897dcE68Ed026d694621f6FDfD
WETH            0x4200000000000000000000000000000000000006
USDC            0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913
WETH/USDC pools 100  →0xb4cb800910b228ed3d0834cf79d697127bbb00e5
                500  →0xd0b53d9277642d899df5c87a3966a349a798f224
                3000 →0x6c561b446416e1a00e8e93e221854d6ea4171372
                10000→0x0b1c2dcbbfa744ebd3fc17ff1a96a1e1eb4b2d69
AERO/USDC 10000 0x611374654470457af78aa4056f34e64b9acbec8b
AERO            0x940181a94A35A4569E4529A3CDfB74e38FD98631
VIRTUAL         0x0b3e328455c4059EEb9e3f84b5543F74E24e7E1b
cbBTC           0xcbB7C0000aB88B473b1f5aFd9ef808440eed33Bf

selectors
getPool(address,address,uint24)                                    0x1698ee82
quoteExactInputSingle((address,address,uint256,uint24,uint160))    0xc6a5026a
slot0()                                                            0x3850c7bd

# ERC-8004
Base mainnet    Identity   0x8004A169FB4a3325136EB29fA0ceB6D2e539a432
                Reputation 0x8004BAa17C55a88189AE136b182e5fdA19dE9b63
Sepolia         Identity   0x8004A818BFB912233c491871b3d84c89A494BD9e
                Reputation 0x8004B663056A597Dffe9eCcC1965A193B7388713

# ENSv2 (Sepolia) — 见 §4.2
QL roleBitmap      7719472615821079694904732333912527190217998977709370935963838933860875309329
User registry      0x9BD8a88719068D09ecee662f36C0E3856708366a
Universal Resolver 0xeEeEEEeE14D718C2B47D9923Deab1335E144EeEe

# Hedera testnet
account 0.0.11658746   topic 0.0.11702951
```