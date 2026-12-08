# 巡检随手记

巡检员在厂区离线记录设备检查、隐患拍照和读数抄表，回到办公区后核对本机留存的巡检日志。

界面使用 Vue 3 + Vite + TypeScript。业务数据由
`frontend/src/data/` 下的本地数据层提供：首次打开用示例数据播种，之后的登记、筛选与状态流转
结果都持久化在浏览器 `localStorage` 里，刷新或重开浏览器都还在。dev server 已关掉自动打开页面，
启动后按终端打印的地址手工打开。

## 目录结构

```text
.
├── frontend/                 Vue 3 + Vite + TypeScript 前端（唯一运行单元）
│   ├── src/views/WorkbenchView.vue|tsx  全部模块共享工作台
│   ├── src/views/recon/                日报核对包专用页面（原班办理台 / 接班核对台 / 包明细弹窗）
│   ├── src/domain/           每个模块独立数据计算与状态逻辑（含 recheck 复测清单）
│   ├── src/recon/                      日报核对包领域模型、纯逻辑、本地状态与服务
│   ├── src/api/local-service.ts   本地数据服务：列表、筛选、动作流转、导出
│   ├── src/data/             模块元数据 / 示例数据 / localStorage 持久化
│   └── vite.config.ts        dev server 配置（open: false，无 /api 代理）
├── .gitignore
└── docker-compose.yml
```

## 启动

```bash
cd frontend
npm ci
npm run dev
```

前端默认监听 `http://127.0.0.1:5173/`，dev server 不会自动打开浏览器，需要自己访问。

生产构建：

```bash
cd frontend
npm run build
```

## 业务模块

| 模块 | 目录 | 业务对象 | 主要字段 |
| --- | --- | --- | --- |
| 巡检区域 | `area` | 巡检区域 | 区域编号、区域名称、所属厂区 |
| 巡检路线 | `route` | 巡检路线 | 路线名称、起始点位、终点点位 |
| 设备清册 | `equipment` | 设备 | 设备编号、设备名称、型号规格 |
| 签到记录 | `checkin` | 签到记录 | 签到时间、签到位点、巡检人员 |
| 读数抄表 | `reading` | 读数记录 | 抄表时间、仪表编号、当前读数 |
| 缺陷登记 | `defect` | 缺陷记录 | 发现时间、缺陷部位、严重等级 |
| 现场拍照 | `photo` | 照片索引 | 拍摄时间、拍摄对象、所在区域 |
| 温度记录 | `temp` | 温度记录 | 测量时间、测点位置、温度数值 |
| 振动检测 | `vibration` | 振动检测 | 检测时间、测点编号、振动值 |
| 润滑记录 | `lubrication` | 润滑记录 | 润滑时间、润滑点号、油脂型号 |
| 清洁记录 | `clean` | 清洁记录 | 清洁时间、清洁对象、清洁方式 |
| 备件核对 | `spare` | 备件核对 | 核对时间、备件编号、账面数量 |
| 工具借还 | `tool` | 工具借还 | 工具编号、借出时间、借出人员 |
| 随手笔记 | `note` | 随手笔记 | 记录时间、记录地点、简要描述 |
| 离线草稿 | `draft` | 离线草稿 | 草稿标题、创建时间、关联区域 |
| 日志复核 | `review` | 日志复核 | 记录编号、复核人员、复核意见 |
| 巡检日报 | `report` | 巡检日报 | 日报日期、巡检区域、异常项数 |
| 班次交接 | `handover` | 班次交接 | 交出人员、接班人员、未完成项 |
| 复测清单 | `recheck` | 复测派工 | 领单号、签发号、批号、异常编号、仪表、异常区间、开单读数、依据文件、复测人、交回状态 |
| 告警推送 | `alert` | 告警推送 | 告警级别、告警内容、涉及设备 |
| 巡检汇总 | `bundle` | 巡检汇总 | 汇总日期、覆盖区域、完成率 |

## 约定

- 所有模块共享 `frontend/src/views/WorkbenchView.vue|tsx`，读写统一走
  `frontend/src/api/local-service.ts`。
- 字段、状态、动作与流转目标集中在 `frontend/src/data/modules.ts`；示例数据在
  `frontend/src/data/seed.ts`。
- 状态流转由 `local-service.ts` 统一落盘，模块级字段校验和动作规则在
  `frontend/src/domain/<模块>.ts`，共享页面不写业务判断。
- 想回到初始数据：清掉浏览器里 `patrol-notes:entries` 这一项，或调用 `resetModule(模块)`。

## 日报核对包（`/recon`）

抄表人散班前把夜班日报交给复测人：领班打包原始抄表行并异常签发，生成可离开厂区网络逐笔派工的
**日报核对包 JSON 文件**；接班复测人在手机上打开文件、挑中异常仪表领取复测，领单带签发号并冻结
开单读数，再把领单交回原班；原班办理更正时按 **新增 / 撤回 / 修订** 分行列出，生成补签与新版本包，
旧包永久封存不覆盖。

- 入口：侧边栏「日报核对包」（路由 `/recon`），页内分「原班办理台」与「接班核对台」两个角色页签；
  签发结果同时回写通用「复测清单」模块（路由 `/recheck`，`recheck`）。
- 核心代码：`src/recon/types.ts`（领域模型）、`src/recon/logic.ts`（确定性判定 / 逐项算回 / 封包 /
  更正 diff / 领单冻结 / 派工视图）、`src/recon/seed.ts`（固定剧情播种）、`src/recon/store.ts`
  （localStorage 键 `patrol-notes:recon:v1` 的 reactive 状态）、`src/recon/service.ts`
  （打包中断恢复、导入导出、领取交回、迟到到达、核验、更正、复测清单回写）、
  `src/views/recon/`（三个视图组件）。
- 内置剧情：2026-12-07 夜班两次原签 `QF-20261207-01/02`（批号 `PC-20261207-01/02`，
  共 5 项异常），三笔迟到行 `R-20261207-013/014/015` 未入首包；接班复测人陈立已从
  `PKG-PC-20261207-01-V1` 领走 `YC-20261207-003`（MTR-2102，142 m³/h，领单
  `LD-20261208-001`）。页内「重置演示数据」可回到该剧情。
- 关键不变量（均有界面留痕与脚本自检）：
  - 包内 `anomalyCount` 必须等于附带 `rows` 按阈值规则逐项算出的数量（`countCheck.matched`），
    导入文件时再次校验；
  - 批号与签发一一对应、包 ID 含版本；重复导出同次签发得到完全相同内容，打包中断后凭原批号恢复，
    同一批号只保留一个任务/包；
  - 包只追加不改写：更正生成 `V2` + 补签号 `QF-...-B1` 与更正单，旧 `V1` 的签字、数值、行、摘要
    原样可查；
  - 领取即冻结 `ClaimSnapshot`（读数/区间/来源文件名/包摘要），之后迟到读数到达或更正换版都不改变
    已领复测的开单所见；再次进入核对页，已领项通过「指回依据文件」打开原包并高亮对应行；
  - 核对包/领单/迟到读数均为自描述 JSON（带 `format` 标识），可通过页面文件选择器跨设备导入；
    服务在 `window.__RECON__` 暴露了 `state / pack / interrupt / resume / claim / correction /
    arrive / dispatch / recompute / reset` 便于脚本化核验。

## 工作台使用

移动入口 /desk/index.html。使用 HTTPS 或 localhost 首次在线打开。草稿存于 localStorage，确认的日志存于 IndexedDB。支持定位、离线重开及 JSON 导出，数据按设备及站点保留。
