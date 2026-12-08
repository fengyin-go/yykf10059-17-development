/**
 * 日报核对包领域模型。
 *
 * 业务主线：夜班抄表行 → 领班打包 → 两次异常签发（原签）→ 生成可离线传递的核对包文件；
 * 接班复测人在手机上打开文件，逐笔领取异常复测（领单带签发号、冻结开单读数）；
 * 原班办理更正时按 新增 / 撤回 / 修订 列出抄表行变化，生成补签与新版本包，旧包封存不覆盖。
 */

/** 核对包文件格式标识 */
export const PACKAGE_FORMAT = 'PATROL-RECON-PACKAGE'
export const PACKAGE_FORMAT_VERSION = '1.0'

/** 领单文件格式标识 */
export const CLAIM_SLIP_FORMAT = 'PATROL-RECON-CLAIM-SLIP'
export const CLAIM_SLIP_FORMAT_VERSION = '1.0'

/** 迟到读数到达文件格式标识 */
export const LATE_READINGS_FORMAT = 'PATROL-RECON-LATE-READINGS'
export const LATE_READINGS_FORMAT_VERSION = '1.0'

/** 抄表行来源 */
export type RowSource = 'night' | 'late' | 'module' | 'manual'

/** 抄表行状态：已采 / 迟到（尚未到达核对端）/ 已撤回（更正撤回） */
export type RowState = '已采' | '迟到' | '已撤回'

/** 原始抄表行（领班打包的最小事实单元，异常必须能逐项指回它） */
export interface MeterRow {
  /** 稳定行号，如 R-20261207-002 */
  rowId: string
  /** 抄表时间（YYYY-MM-DD HH:mm） */
  readAt: string
  /** 仪表编号，如 MTR-2102 */
  meterCode: string
  /** 仪表名称 */
  meterName: string
  /** 所在区域 / 工位 */
  area: string
  /** 当前读数（数值） */
  value: number
  /** 计量单位 */
  unit: string
  /** 异常上限：value > upperLimit 即落入异常区间 (upperLimit, +∞) */
  upperLimit: number | null
  /** 异常下限：value < lowerLimit 即落入异常区间 (-∞, lowerLimit] */
  lowerLimit: number | null
  /** 抄表人 */
  reader: string
  /** 行来源 */
  source: RowSource
  /** 行状态 */
  state: RowState
  /** 行版本（修订递增） */
  rowVersion: number
  /** 修订所指向的历史行号（同号修订时记录上一版本） */
  revisedAt?: string
  /** 迟到读数实际到达时间 */
  arrivedAt?: string
  /** 备注 */
  note?: string
}

/** 异常项签别：原签（最初两次签发）/ 补签（更正办理产生）/ 迟到补达（离线读数后到） */
export type SigningKind = '原签' | '补签' | '迟到补达'

/** 异常条目：每个异常都由一条抄表行按确定性规则算回，并携带完整抄表依据 */
export interface AnomalyItem {
  /** 异常编号，与行号一一对应：YC-<行号后缀> */
  anomalyId: string
  /** 依据抄表行号 */
  rowId: string
  meterCode: string
  meterName: string
  area: string
  /** 异常发生时的读数快照 */
  value: number
  unit: string
  /** 异常区间文字，如 [1.00, +∞) MPa */
  rangeLabel: string
  /** 判定规则文字 */
  rule: string
  /** 异常原因 */
  reason: string
  upperLimit: number | null
  lowerLimit: number | null
  readAt: string
  reader: string
  /** 所属签发号（迟到补达为 LATE-ARRIVAL） */
  signingNo: string
  /** 签别 */
  signingKind: SigningKind
  /** 关联更正单号（补签异常） */
  correctionNo?: string
  /** 条目在包内的状态 */
  itemStatus: '有效' | '已撤回' | '已修订'
}

/** 签字凭证：原签字、签字时间与内容摘要配套保存 */
export interface Signature {
  signingNo: string
  kind: SigningKind
  signer: string
  role: string
  signedAt: string
  /** 签字文字（手写/姓名签） */
  signatureText: string
  /** 对签发内容的摘要 */
  digest: string
}

/** 签发记录（一次异常签发对应一个批号批次） */
export interface Signing {
  signingNo: string
  /** 第几次签发（同日报内顺序） */
  round: number
  kind: SigningKind
  reportNo: string
  reportDate: string
  shift: string
  /** 批号（与签发一一对应，重复导出不变） */
  batchNo: string
  signer: string
  role: string
  signedAt: string
  /** 本签发采信的行号 */
  rowIds: string[]
  /** 本签发算出的异常号 */
  anomalyIds: string[]
  note?: string
  /** 补签对应的更正单 */
  correctionNo?: string
  /** 补签所依据的原签发号 */
  basedOnSigningNo?: string
  digest: string
}

/** 更正变更类别：必须单独列出 */
export type ChangeKind = '新增' | '撤回' | '修订'

/** 一条更正变更（行级 diff） */
export interface CorrectionChange {
  changeId: string
  kind: ChangeKind
  /** 被变更的行号（新增时为新行号） */
  rowId: string
  meterCode: string
  meterName: string
  /** 变更前行快照（新增为 null） */
  before: MeterRow | null
  /** 变更后行快照（撤回为 null/状态已撤回） */
  after: MeterRow | null
  reason: string
  at: string
}

/** 更正办理单 */
export interface Correction {
  correctionNo: string
  /** 被更正的包版本 */
  basePackageId: string
  batchNo: string
  reportNo: string
  operator: string
  createdAt: string
  reason: string
  /** 三类变更分开存放，便于界面单独列出 */
  added: CorrectionChange[]
  withdrawn: CorrectionChange[]
  revised: CorrectionChange[]
  /** 更正产生的补签号 */
  supplementarySigningNo: string
  /** 更正产生的新版本包 */
  newPackageId: string
}

/** 逐项算回的单行核对结果 */
export interface RowCountCheck {
  rowId: string
  meterCode: string
  derivedAbnormal: boolean
  rangeLabel: string
  reason: string
}

/** 异常数算回结果：声明数必须等于附带行逐项算出的数量 */
export interface CountCheck {
  declared: number
  recomputed: number
  matched: boolean
  perRow: RowCountCheck[]
}

/** 可离线传递的日报核对包（不可变；换版产生新记录，不覆盖旧包） */
export interface ReconPackage {
  format: typeof PACKAGE_FORMAT
  formatVersion: typeof PACKAGE_FORMAT_VERSION
  /** 包唯一编号（含版本），如 PKG-PC-20261207-01-V1 */
  packageId: string
  /** 批号：同一签发批次重复导出保持不变 */
  batchNo: string
  /** 包版本号，从 1 开始；更正后 +1 */
  version: number
  versionLabel: string
  /** 上一版本包编号（首版为 null） */
  parentPackageId: string | null
  reportNo: string
  reportDate: string
  shift: string
  /** 领班 */
  foreman: string
  createdAt: string
  /** 标准导出文件名 */
  sourceFileName: string
  /** 包内全部签发（原签 + 可能的补签） */
  signings: Signing[]
  /** 与签发配套的签字凭证 */
  signatures: Signature[]
  /** 附带的全部原始抄表行 */
  rows: MeterRow[]
  /** 由 rows 按规则逐项算出的异常 */
  anomalies: AnomalyItem[]
  /** 声明异常数（= anomalies.length） */
  anomalyCount: number
  /** 逐项算回核对 */
  countCheck: CountCheck
  /** 本版本相对上一版的更正（首版为 null） */
  correction: Correction | null
  /** 全包内容摘要 */
  contentDigest: string
  note?: string
}

/** 开单时读数证据快照（领取即冻结，事后行修订不影响已领复测） */
export interface ClaimSnapshot {
  anomalyId: string
  rowId: string
  value: number
  unit: string
  upperLimit: number | null
  lowerLimit: number | null
  rangeLabel: string
  rule: string
  reason: string
  readAt: string
  reader: string
  meterCode: string
  meterName: string
  area: string
  /** 领取时所依据的包 */
  packageId: string
  batchNo: string
  signingNo: string
  packageVersion: number
  sourceFileName: string
  packageDigest: string
}

/** 复测领单（带签发号，交回原班的凭证） */
export interface ClaimSlip {
  claimNo: string
  packageId: string
  batchNo: string
  signingNo: string
  anomalyId: string
  rowId: string
  meterCode: string
  meterName: string
  claimant: string
  claimedAt: string
  /** 冻结的开单读数与依据 */
  snapshot: ClaimSnapshot
  /** 状态流转：已领取 → 已交回 / 已核验 */
  status: '已领取' | '已交回' | '已核验'
  returnedAt?: string
  verifier?: string
  verifiedAt?: string
  verifyResult?: string
  verifyNote?: string
  digest: string
}

/** 现场核验记录（原签 / 补签异常区间同时核验） */
export interface VerifyRecord {
  verifyId: string
  targetKey: string
  packageId: string | null
  anomalyId: string
  signingNo: string
  signingKind: SigningKind
  meterCode: string
  rangeLabel: string
  result: '区间相符' | '区间不符' | '需复查'
  verifier: string
  note: string
  at: string
}

/** 迟到读数到达批次 */
export interface LateArrival {
  arrivalId: string
  rowIds: string[]
  arrivedAt: string
  source: string
  /** 本次采信并进入派工清单的异常号 */
  acceptedAnomalyIds: string[]
  fileName?: string
}

/** 打包批次任务（中断后按原批号恢复） */
export interface PackJob {
  jobId: string
  batchNo: string
  packageId: string
  /** 关联签发号（打包时确定，幂等） */
  signingNo: string
  stage: 'collect' | 'derive' | 'sign' | 'seal' | 'done' | 'interrupted'
  stageIndex: number
  totalStages: number
  status: 'packing' | 'interrupted' | 'done'
  createdAt: string
  updatedAt: string
  log: string[]
  /** 打包草稿（中断恢复时按原批号重跑同一批行） */
  draft?: { signer: string; note?: string; rowIds: string[] }
}

/** 接班手机上打开过的下载文件（导入包的收件箱条目） */
export interface InboxEntry {
  package: ReconPackage
  /** 实际打开的文件名 */
  sourceFileName: string
  importedAt: string
}

/** 领单交回登记（原班侧导入领单文件后留痕） */
export interface SlipReturn {
  claimNo: string
  fileName: string
  importedAt: string
  claimant: string
}

/** 核对包子系统持久化状态 */
export interface ReconState {
  schemaVersion: 1
  reportNo: string
  reportDate: string
  shift: string
  foreman: string
  reader: string
  /** 原班抄表行台账（含三笔迟到行） */
  rows: MeterRow[]
  signings: Signing[]
  /** 包档案：所有版本永久保留，只追加不改写 */
  packages: ReconPackage[]
  packJobs: PackJob[]
  corrections: Correction[]
  /** 本机领取的领单（种子含一条已领取） */
  claims: ClaimSlip[]
  /** 接班端打开的包文件 */
  inbox: InboxEntry[]
  lateArrivals: LateArrival[]
  verifications: VerifyRecord[]
  slipReturns: SlipReturn[]
  counters: {
    signing: number
    correction: number
    claim: number
    verify: number
    arrival: number
    packJob: number
  }
}

/** 动作统一回执 */
export interface ReconResult<T = undefined> {
  ok: boolean
  message: string
  data?: T
}
