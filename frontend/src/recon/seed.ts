/**
 * 日报核对包演示场景播种（固定事实，保证每次重置后剧情一致）：
 * - 2026-12-07 夜班，原班两次异常签发 QF-...-01 / QF-...-02，各打一个批号包；
 * - 三笔夜班读数 R-...-013/014/015 迟到，未进入已送出的包；
 * - 接班复测人陈立于 2026-12-08 08:12 已从 PC-20261207-01 包领走 YC-20261207-003（MTR-2102）。
 */
import type { EntryRow } from '@/data/types'
import {
  anomalyFromRow,
  buildClaimSlip,
  buildPackage,
  buildSignature,
  buildSigning,
  packageIdFor,
} from './logic'
import type { ClaimSlip, MeterRow, PackJob, ReconPackage, ReconState, Signing, Signature } from './types'

export const SCENARIO = {
  reportNo: 'RB-20261207-NIGHT',
  reportDate: '2026-12-07',
  shift: '夜班',
  foreman: '赵岗',
  reader: '林晚',
  successor: '陈立',
  verifier: '王强',
  signing1: 'QF-20261207-01',
  signing2: 'QF-20261207-02',
  batch1: 'PC-20261207-01',
  batch2: 'PC-20261207-02',
  claimedAnomalyId: 'YC-20261207-003',
  claimedRowId: 'R-20261207-003',
  claimNo: 'LD-20261208-001',
  lateRowIds: ['R-20261207-013', 'R-20261207-014', 'R-20261207-015'],
} as const

function row(partial: Omit<MeterRow, 'rowVersion' | 'state' | 'source'> & {
  rowVersion?: number
  state?: MeterRow['state']
  source?: MeterRow['source']
}): MeterRow {
  return { rowVersion: 1, state: '已采', source: 'night', ...partial }
}

/** 第一批抄表行（QF-01 打包时在场的 6 行，其中 3 行异常） */
export const BATCH1_ROWS: MeterRow[] = [
  row({ rowId: 'R-20261207-001', readAt: '2026-12-07 00:42', meterCode: 'MTR-1101', meterName: '1#循环水泵出口压力表', area: '动力车间·水泵房', value: 0.42, unit: 'MPa', upperLimit: 0.6, lowerLimit: null, reader: SCENARIO.reader }),
  row({ rowId: 'R-20261207-002', readAt: '2026-12-07 01:05', meterCode: 'MTR-2101', meterName: '1#蒸汽锅炉压力表', area: '动力车间·锅炉区', value: 1.28, unit: 'MPa', upperLimit: 1.0, lowerLimit: null, reader: SCENARIO.reader, note: '夜班首次异常区间' }),
  row({ rowId: 'R-20261207-003', readAt: '2026-12-07 01:20', meterCode: 'MTR-2102', meterName: '2#循环水流量计', area: '动力车间·循环水站', value: 142.0, unit: 'm³/h', upperLimit: 120, lowerLimit: null, reader: SCENARIO.reader, note: '流量超上限，已被接班复测人领取' }),
  row({ rowId: 'R-20261207-004', readAt: '2026-12-07 01:38', meterCode: 'MTR-2103', meterName: '1#锅炉炉膛热电偶', area: '动力车间·锅炉区', value: 96.4, unit: '℃', upperLimit: 90, lowerLimit: null, reader: SCENARIO.reader }),
  row({ rowId: 'R-20261207-005', readAt: '2026-12-07 01:52', meterCode: 'MTR-1102', meterName: '2#水泵电机电流表', area: '动力车间·水泵房', value: 48.5, unit: 'A', upperLimit: 60, lowerLimit: null, reader: SCENARIO.reader }),
  row({ rowId: 'R-20261207-006', readAt: '2026-12-07 02:03', meterCode: 'MTR-1103', meterName: '3#空压机排气温度计', area: '动力车间·空压站', value: 71.2, unit: '℃', upperLimit: 85, lowerLimit: null, reader: SCENARIO.reader }),
]

/** 第二批抄表行（QF-02 打包时在场的 6 行，其中 2 行异常） */
export const BATCH2_ROWS: MeterRow[] = [
  row({ rowId: 'R-20261207-007', readAt: '2026-12-07 02:24', meterCode: 'MTR-3101', meterName: '4#空压机出口压力表', area: '动力车间·空压站', value: 0.92, unit: 'MPa', upperLimit: 0.8, lowerLimit: null, reader: SCENARIO.reader }),
  row({ rowId: 'R-20261207-008', readAt: '2026-12-07 02:47', meterCode: 'MTR-3102', meterName: '除氧器液位计', area: '动力车间·除氧站', value: 97.0, unit: '%', upperLimit: 90, lowerLimit: null, reader: SCENARIO.reader }),
  row({ rowId: 'R-20261207-009', readAt: '2026-12-07 03:02', meterCode: 'MTR-2104', meterName: '2#锅炉给水流量计', area: '动力车间·锅炉区', value: 86.5, unit: 't/h', upperLimit: 100, lowerLimit: null, reader: SCENARIO.reader }),
  row({ rowId: 'R-20261207-010', readAt: '2026-12-07 03:11', meterCode: 'MTR-3103', meterName: '5#风机振动测点', area: '动力车间·风机房', value: 4.2, unit: 'mm/s', upperLimit: 7.5, lowerLimit: null, reader: SCENARIO.reader }),
  row({ rowId: 'R-20261207-011', readAt: '2026-12-07 03:18', meterCode: 'MTR-1104', meterName: '配电室温度表', area: '配电车间', value: 28.6, unit: '℃', upperLimit: 40, lowerLimit: null, reader: SCENARIO.reader }),
  row({ rowId: 'R-20261207-012', readAt: '2026-12-07 03:22', meterCode: 'MTR-2105', meterName: '锅炉排烟温度表', area: '动力车间·锅炉区', value: 128.0, unit: '℃', upperLimit: 160, lowerLimit: null, reader: SCENARIO.reader }),
]

/** 三笔迟到的夜班离线读数（打包时未到达，接班派工时才到） */
export const LATE_ROWS: MeterRow[] = [
  row({ rowId: 'R-20261207-013', readAt: '2026-12-07 04:05', meterCode: 'MTR-4101', meterName: '化水车间电导率仪', area: '化水车间·制水站', value: 1.86, unit: 'μS/cm', upperLimit: 1.0, lowerLimit: null, reader: SCENARIO.reader, state: '迟到', note: '离线仪表缓存，迟到' }),
  row({ rowId: 'R-20261207-014', readAt: '2026-12-07 04:22', meterCode: 'MTR-4102', meterName: '污水站 pH 计', area: '环保车间·污水站', value: 9.4, unit: 'pH', upperLimit: 8.5, lowerLimit: null, reader: SCENARIO.reader, state: '迟到', note: '离线仪表缓存，迟到' }),
  row({ rowId: 'R-20261207-015', readAt: '2026-12-07 04:40', meterCode: 'MTR-4103', meterName: '危废库液位计', area: '环保车间·危废库', value: 93.5, unit: '%', upperLimit: 88, lowerLimit: null, reader: SCENARIO.reader, state: '迟到', note: '离线仪表缓存，迟到' }),
]

function buildSealedPackage(input: {
  signingNo: string
  round: number
  signedAt: string
  createdAt: string
  rows: MeterRow[]
  note: string
}): { pkg: ReconPackage; signing: Signing; signature: Signature } {
  const batchNo = input.signingNo.replace(/^QF-/, 'PC-')
  const provisional = input.rows
    .map((r) => anomalyFromRow(r, { signingNo: input.signingNo, signingKind: '原签' }))
    .filter((a): a is NonNullable<typeof a> => a !== null)
  const signing = buildSigning({
    signingNo: input.signingNo,
    round: input.round,
    kind: '原签',
    reportNo: SCENARIO.reportNo,
    reportDate: SCENARIO.reportDate,
    shift: SCENARIO.shift,
    batchNo,
    signer: SCENARIO.foreman,
    role: '领班',
    signedAt: input.signedAt,
    rows: input.rows,
    anomalies: provisional,
    note: input.note,
  })
  const signature = buildSignature(signing, SCENARIO.foreman, '领班', input.signedAt)
  const pkg = buildPackage({
    batchNo,
    version: 1,
    parentPackageId: null,
    reportNo: SCENARIO.reportNo,
    reportDate: SCENARIO.reportDate,
    shift: SCENARIO.shift,
    foreman: SCENARIO.foreman,
    createdAt: input.createdAt,
    signings: [signing],
    signatures: [signature],
    rows: input.rows,
    attributionFor: () => ({ signingNo: input.signingNo, signingKind: '原签' }),
    note: input.note,
  })
  return { pkg, signing, signature }
}

function doneJob(batchNo: string, packageId: string, signingNo: string, createdAt: string, finishedAt: string): PackJob {
  return {
    jobId: `JOB-${batchNo}`,
    batchNo,
    packageId,
    signingNo,
    stage: 'done',
    stageIndex: 4,
    totalStages: 4,
    status: 'done',
    createdAt,
    updatedAt: finishedAt,
    log: [
      `${createdAt} 开始打包批次 ${batchNo}`,
      '归集原始抄表行完成',
      '按阈值规则逐项算回异常完成',
      `签发 ${signingNo} 签字完成`,
      `封包完成：${packageId}`,
      `${finishedAt} 批次打包完成，批号 ${batchNo} 已固定`,
    ],
  }
}

/** 构造首次打开应用时的核对包状态（含已领取的那一笔） */
export function createSeedState(): ReconState {
  const first = buildSealedPackage({
    signingNo: SCENARIO.signing1,
    round: 1,
    signedAt: '2026-12-07 02:12',
    createdAt: '2026-12-07 02:15',
    rows: BATCH1_ROWS,
    note: '第一次异常签发：3 项异常，均带抄表依据',
  })
  const second = buildSealedPackage({
    signingNo: SCENARIO.signing2,
    round: 2,
    signedAt: '2026-12-07 03:26',
    createdAt: '2026-12-07 03:29',
    rows: BATCH2_ROWS,
    note: '第二次异常签发：2 项异常，均带抄表依据',
  })

  const claimedAnomaly = first.pkg.anomalies.find((a) => a.anomalyId === SCENARIO.claimedAnomalyId)
  if (!claimedAnomaly) throw new Error('播种数据缺少被领取异常')
  const seedClaim: ClaimSlip = buildClaimSlip({
    claimNo: SCENARIO.claimNo,
    pkg: first.pkg,
    anomaly: claimedAnomaly,
    claimant: SCENARIO.successor,
    claimedAt: '2026-12-08 08:12',
  })

  return {
    schemaVersion: 1,
    reportNo: SCENARIO.reportNo,
    reportDate: SCENARIO.reportDate,
    shift: SCENARIO.shift,
    foreman: SCENARIO.foreman,
    reader: SCENARIO.reader,
    rows: [...BATCH1_ROWS, ...BATCH2_ROWS, ...LATE_ROWS],
    signings: [first.signing, second.signing],
    packages: [first.pkg, second.pkg],
    packJobs: [
      doneJob(SCENARIO.batch1, first.pkg.packageId, SCENARIO.signing1, '2026-12-07 02:10', '2026-12-07 02:15'),
      doneJob(SCENARIO.batch2, second.pkg.packageId, SCENARIO.signing2, '2026-12-07 03:24', '2026-12-07 03:29'),
    ],
    corrections: [],
    claims: [seedClaim],
    inbox: [
      { package: first.pkg, sourceFileName: first.pkg.sourceFileName, importedAt: '2026-12-08 08:00' },
      { package: second.pkg, sourceFileName: second.pkg.sourceFileName, importedAt: '2026-12-08 08:00' },
    ],
    lateArrivals: [],
    verifications: [],
    slipReturns: [],
    counters: { signing: 2, correction: 0, claim: 1, verify: 0, arrival: 0, packJob: 2 },
  }
}

/**
 * 写入通用「复测清单」模块（recheck）的种子行：
 * 两次签发的 5 项异常各回写一条派工任务，其中 YC-20261207-003 已被陈立领取。
 */
export function createRecheckSeedRows(state: ReconState = createSeedState()): EntryRow[] {
  const rows: EntryRow[] = []
  let id = 1
  for (const pkg of state.packages) {
    for (const anomaly of pkg.anomalies) {
      const claim = state.claims.find((c) => c.packageId === pkg.packageId && c.anomalyId === anomaly.anomalyId)
      const claimed = Boolean(claim)
      rows.push({
        id: id++,
        status: claimed ? '已领取' : '待领取',
        pending: !claimed,
        abnormal: true,
        领单号: claim?.claimNo ?? '待领取',
        签发号: anomaly.signingNo,
        批号: pkg.batchNo,
        异常编号: anomaly.anomalyId,
        仪表编号: anomaly.meterCode,
        仪表名称: anomaly.meterName,
        异常区间: anomaly.rangeLabel,
        开单读数: String(anomaly.value),
        计量单位: anomaly.unit,
        抄表时间: anomaly.readAt,
        抄表人: anomaly.reader,
        依据文件: pkg.sourceFileName,
        复测人: claim?.claimant ?? '待接班领取',
        交回状态: claimed ? '已领取' : '待领取',
        登记编号: `RC-${SCENARIO.reportDate.replace(/-/g, '')}-${String(rows.length + 1).padStart(3, '0')}`,
        负责人: claim?.claimant ?? SCENARIO.foreman,
        生效版本: pkg.versionLabel,
        附注: claimed && claim ? `开单冻结读数 ${claim.snapshot.value}${claim.snapshot.unit}；领单 ${claim.claimNo} 带签发号 ${claim.signingNo}` : `签发 ${anomaly.signingNo} 回写；依据行 ${anomaly.rowId}`,
      })
    }
  }
  return rows
}

/** 供 data/seed.ts 直接引用的静态复测清单种子 */
export const RECON_RECHECK_SEED: EntryRow[] = createRecheckSeedRows()

export { packageIdFor }
