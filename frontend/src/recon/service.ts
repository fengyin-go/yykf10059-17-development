/**
 * 日报核对包应用服务：签发打包、中断恢复、导出/导入、领取交回、
 * 更正补签、迟到读数到达、现场核验、复测清单回写。
 * 所有状态变更都落在 reactive reconState 并持久化到 localStorage。
 */
import { listRows, saveRows } from '@/data/local-store'
import type { EntryRow } from '@/data/types'
import { RECON_RECHECK_SEED, SCENARIO, createRecheckSeedRows, createSeedState } from './seed'
import { persistRecon, reconState, resetReconState } from './store'
import {
  applyCorrectionToRows,
  batchNoForSigning,
  buildClaimSlip,
  buildDispatch,
  buildPackage,
  buildSignature,
  buildSigning,
  compactDate,
  createCorrectionPackage,
  deriveAnomalies,
  parseClaimSlipFile,
  parseLateReadingsFile,
  packageFileName,
  packageIdFor,
  recomputePackage,
  stableStringify,
  validatePackage,
} from './logic'
import type { CorrectionDraft, DispatchItem } from './logic'
import type {
  ClaimSlip,
  InboxEntry,
  MeterRow,
  PackJob,
  ReconPackage,
  ReconResult,
  VerifyRecord,
} from './types'

// ── 时间与下载工具 ─────────────────────────────────────────────────

export function nowText(date: Date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())} ${p(date.getHours())}:${p(date.getMinutes())}`
}

export function todayCompact(): string {
  return compactDate(nowText())
}

export function downloadJson(filename: string, data: unknown): void {
  // JSON 文件不带 BOM，保证导出的核对包/领单能被 JSON.parse 原样读回
  const content = typeof data === 'string' ? data : JSON.stringify(data, null, 2)
  const blob = new Blob([content], { type: 'application/json;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  document.body.appendChild(anchor)
  anchor.click()
  document.body.removeChild(anchor)
  setTimeout(() => URL.revokeObjectURL(url), 4000)
}

export function readFileText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result ?? ''))
    reader.onerror = () => reject(reader.error ?? new Error('文件读取失败'))
    reader.readAsText(file, 'utf-8')
  })
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/** 打包中断请求标记（jobId），流水线在阶段边界检查 */
const interruptFlags = new Set<string>()

// ── 复测清单（通用 recheck 模块）回写 ───────────────────────────────

/**
 * 把核对包内的签发异常与本机领单镜像到通用「复测清单」模块。
 * 以 异常编号 为幂等键；已领取行的领单/读数以领单冻结快照为准，不被包版本覆盖。
 */
export async function mirrorRecheck(): Promise<void> {
  try {
    const rows = await listRows('recheck')
    const byAnomaly = new Map<string, EntryRow>()
    for (const row of rows) {
      const key = String(row['异常编号'] ?? '')
      if (key) byAnomaly.set(key, row)
    }
    let nextId = Math.max(0, ...rows.map((r) => Number(r.id) || 0)) + 1

    const ensureTask = (params: {
      anomalyId: string
      signingNo: string
      batchNo: string
      packageId: string
      packageVersion: number
      meterCode: string
      meterName: string
      rangeLabel: string
      value: number | string
      unit: string
      readAt: string
      reader: string
      sourceFileName: string
      claim?: ClaimSlip | null
    }): void => {
      const existing = byAnomaly.get(params.anomalyId)
      if (existing) {
        if (params.claim) {
          existing['领单号'] = params.claim.claimNo
          existing['复测人'] = params.claim.claimant
          existing['开单读数'] = String(params.claim.snapshot.value)
          existing['异常区间'] = params.claim.snapshot.rangeLabel
          existing['依据文件'] = params.claim.snapshot.sourceFileName
          existing['交回状态'] = params.claim.status === '已领取' ? '已领取' : params.claim.status
          existing.status = params.claim.status
        }
        return
      }
      const claim = params.claim ?? null
      const entry: EntryRow = {
        id: nextId++,
        status: claim ? claim.status : '待领取',
        pending: !claim,
        abnormal: true,
        领单号: claim?.claimNo ?? '待领取',
        签发号: params.signingNo,
        批号: params.batchNo,
        异常编号: params.anomalyId,
        仪表编号: params.meterCode,
        仪表名称: params.meterName,
        异常区间: params.rangeLabel,
        开单读数: String(params.value),
        计量单位: params.unit,
        抄表时间: params.readAt,
        抄表人: params.reader,
        依据文件: params.sourceFileName,
        复测人: claim?.claimant ?? '待接班领取',
        交回状态: claim ? claim.status : '待领取',
        登记编号: `RC-${todayCompact()}-${String(nextId).padStart(3, '0')}`,
        负责人: claim?.claimant ?? reconState.foreman,
        生效版本: `V${params.packageVersion}`,
        附注: claim
          ? `领单 ${claim.claimNo} 带签发号 ${claim.signingNo}；开单冻结读数 ${claim.snapshot.value}${params.unit}`
          : `签发 ${params.signingNo} 结果回写复测清单`,
      }
      rows.push(entry)
      byAnomaly.set(params.anomalyId, entry)
    }

    const claimByKey = new Map(reconState.claims.map((c) => [`${c.packageId}::${c.anomalyId}`, c]))

    for (const pkg of reconState.packages) {
      for (const anomaly of pkg.anomalies) {
        const claim = claimByKey.get(`${pkg.packageId}::${anomaly.anomalyId}`) ?? null
        ensureTask({
          anomalyId: anomaly.anomalyId,
          signingNo: anomaly.signingNo,
          batchNo: pkg.batchNo,
          packageId: pkg.packageId,
          packageVersion: pkg.version,
          meterCode: anomaly.meterCode,
          meterName: anomaly.meterName,
          rangeLabel: anomaly.rangeLabel,
          value: anomaly.value,
          unit: anomaly.unit,
          readAt: anomaly.readAt,
          reader: anomaly.reader,
          sourceFileName: pkg.sourceFileName,
          claim,
        })
      }
    }
    // 迟到补达且已采信的异常
    for (const arrival of reconState.lateArrivals) {
      for (const rowId of arrival.rowIds) {
        const row = reconState.rows.find((r) => r.rowId === rowId)
        if (!row) continue
        const anomalyId = rowId.replace(/^R-/, 'YC-')
        const claim = reconState.claims.find((c) => c.packageId === 'LATE-ARRIVAL' && c.anomalyId === anomalyId) ?? null
        ensureTask({
          anomalyId,
          signingNo: 'LATE-ARRIVAL',
          batchNo: 'LATE',
          packageId: 'LATE-ARRIVAL',
          packageVersion: 1,
          meterCode: row.meterCode,
          meterName: row.meterName,
          rangeLabel: ((): string => {
            const v = Number(row.value)
            if (row.upperLimit !== null && v > row.upperLimit) return `[${row.upperLimit}, +∞) ${row.unit}`
            return '正常区间'
          })(),
          value: row.value,
          unit: row.unit,
          readAt: row.readAt,
          reader: row.reader,
          sourceFileName: `迟到读数到达单-${arrival.arrivalId}.json`,
          claim,
        })
      }
    }

    await saveRows('recheck', rows)
  } catch (error) {
    console.warn('复测清单回写失败', error)
  }
}

// ── 抄表行台账 ─────────────────────────────────────────────────────

export type AddMeterRowInput = {
  readAt: string
  meterCode: string
  meterName?: string
  area?: string
  value: string | number
  unit?: string
  upperLimit?: string | number | null
  lowerLimit?: string | number | null
  reader?: string
  note?: string
  source?: MeterRow['source']
}

function toNullableNumber(value: string | number | null | undefined): number | null {
  if (value === null || value === undefined || value === '') return null
  const n = Number(value)
  return Number.isNaN(n) ? null : n
}

export function addMeterRow(input: AddMeterRowInput): ReconResult<MeterRow> {
  if (!input.meterCode?.trim() || !input.readAt?.trim()) {
    return { ok: false, message: '仪表编号和抄表时间为必填' }
  }
  const value = Number(input.value)
  if (Number.isNaN(value)) return { ok: false, message: '当前读数必须是数值' }
  const datePart = compactDate(input.readAt) || todayCompact()
  const seq = reconState.rows.filter((r) => r.rowId.startsWith(`R-${datePart}-`)).length + 1
  const row: MeterRow = {
    readAt: input.readAt,
    meterCode: input.meterCode.trim(),
    meterName: input.meterName ?? '',
    area: input.area ?? '',
    value,
    unit: input.unit ?? '',
    upperLimit: toNullableNumber(input.upperLimit),
    lowerLimit: toNullableNumber(input.lowerLimit),
    reader: input.reader ?? '',
    note: input.note,
    rowId: `R-${datePart}-${String(seq).padStart(3, '0')}`,
    rowVersion: 1,
    state: '已采',
    source: input.source ?? 'manual',
  }
  reconState.rows.push(row)
  persistRecon()
  return { ok: true, message: `抄表行 ${row.rowId}（${row.meterCode}）已登记`, data: row }
}

/** 从通用「读数抄表」模块载入数值行（无阈值的行按正常行参与算回，可在核对包中人工判断） */
export async function loadRowsFromReadingModule(): Promise<ReconResult<number>> {
  const readingRows = await listRows('reading')
  let added = 0
  for (const r of readingRows) {
    const value = Number(String(r['当前读数'] ?? '').replace(/[^0-9.\-]/g, ''))
    if (Number.isNaN(value)) continue
    const meterCode = String(r['仪表编号'] ?? '').trim()
    if (!meterCode) continue
    if (reconState.rows.some((row) => row.meterCode === meterCode && row.readAt === String(r['抄表时间'] ?? ''))) continue
    const result = addMeterRow({
      readAt: String(r['抄表时间'] ?? nowText()),
      meterCode,
      meterName: String(r['登记编号'] ?? meterCode),
      area: '读数抄表模块',
      value,
      unit: String(r['计量单位'] ?? ''),
      upperLimit: null,
      lowerLimit: null,
      reader: String(r['负责人'] ?? '模块同步'),
      note: `从读数抄表模块 #${r.id} 载入`,
      source: 'module',
    })
    if (result.ok) added += 1
  }
  return { ok: true, message: added ? `已从读数抄表模块载入 ${added} 条数值抄表行` : '读数抄表模块中没有可载入的数值行（示例数据多为占位文本）', data: added }
}

// ── 签发打包（含中断 / 恢复 / 幂等批号） ───────────────────────────

const STAGE_LABELS: Array<{ key: PackJob['stage']; label: string }> = [
  { key: 'collect', label: '归集原始抄表行' },
  { key: 'derive', label: '逐项算回异常' },
  { key: 'sign', label: '签发签字' },
  { key: 'seal', label: '封包生成摘要' },
]

function findJob(batchNo: string): PackJob | undefined {
  return reconState.packJobs.find((j) => j.batchNo === batchNo)
}

/**
 * 办理新签发并打包。同一签发的批号由签发号确定性派生；
 * 流水线分阶段落盘，中断后可凭原 batchNo 恢复，不会产生第二个批号。
 */
export async function createSigningPack(draft: { signer: string; note?: string; rowIds: string[] }): Promise<ReconResult<ReconPackage>> {
  const signer = draft.signer.trim() || reconState.foreman
  const selected = reconState.rows.filter((r) => draft.rowIds.includes(r.rowId))
  if (selected.length === 0) return { ok: false, message: '请勾选至少一条原始抄表行' }
  const usedRowIds = new Set(reconState.packages.flatMap((p) => p.rows.map((r) => r.rowId)))
  const fresh = selected.filter((r) => !usedRowIds.has(r.rowId))
  if (fresh.length === 0) {
    return { ok: false, message: '所选抄表行都已进入过签发包；同次签发请直接重复导出，批号不变' }
  }

  reconState.counters.signing += 1
  const signingNo = `QF-${todayCompact()}-${String(reconState.counters.signing).padStart(2, '0')}`
  const batchNo = batchNoForSigning(signingNo)
  const packageId = packageIdFor(batchNo, 1)
  const now = nowText()
  const job: PackJob = {
    jobId: `JOB-${batchNo}`,
    batchNo,
    packageId,
    signingNo,
    stage: 'collect',
    stageIndex: 0,
    totalStages: STAGE_LABELS.length,
    status: 'packing',
    createdAt: now,
    updatedAt: now,
    log: [`${now} 创建打包批次 ${batchNo}（签发 ${signingNo}），共 ${fresh.length} 行`],
    draft: { signer, note: draft.note, rowIds: fresh.map((r) => r.rowId) },
  }
  reconState.packJobs.unshift(job)
  persistRecon()

  // 取回 reactive 代理对象传给流水线，阶段进度才能驱动界面更新
  const liveJob = reconState.packJobs.find((j) => j.jobId === job.jobId) ?? job
  return runPackPipeline(liveJob, fresh, signer, draft.note ?? '')
}

async function runPackPipeline(job: PackJob, rows: MeterRow[], signer: string, note: string): Promise<ReconResult<ReconPackage>> {
  const appendLog = (message: string) => {
    job.log.push(`${nowText()} ${message}`)
    job.updatedAt = nowText()
    persistRecon()
  }
  try {
    for (let i = 0; i < STAGE_LABELS.length; i += 1) {
      const stage = STAGE_LABELS[i]
      job.stage = stage.key
      job.stageIndex = i + 1
      job.status = 'packing'
      appendLog(`阶段 ${i + 1}/${STAGE_LABELS.length}：${stage.label}`)
      await delay(420)
      if (interruptFlags.has(job.jobId) || (job.status as PackJob['status']) === 'interrupted') {
        interruptFlags.delete(job.jobId)
        job.status = 'interrupted'
        job.stage = 'interrupted'
        appendLog('打包中断：批次与已选行已保留，可按原批号恢复')
        return { ok: false, message: `打包已中断，原批次 ${job.batchNo} 已保留，点击「恢复原批次」继续` }
      }
    }

    const sealedAt = nowText()
    const anomalies = deriveAnomalies(rows, { signingNo: job.signingNo, signingKind: '原签' })
    const signing = buildSigning({
      signingNo: job.signingNo,
      round: reconState.signings.length + 1,
      kind: '原签',
      reportNo: reconState.reportNo,
      reportDate: reconState.reportDate,
      shift: reconState.shift,
      batchNo: job.batchNo,
      signer,
      role: '领班',
      signedAt: sealedAt,
      rows,
      anomalies,
      note,
    })
    const signature = buildSignature(signing, signer, '领班', sealedAt)
    const pkg = buildPackage({
      batchNo: job.batchNo,
      version: 1,
      parentPackageId: null,
      reportNo: reconState.reportNo,
      reportDate: reconState.reportDate,
      shift: reconState.shift,
      foreman: reconState.foreman,
      createdAt: sealedAt,
      signings: [signing],
      signatures: [signature],
      rows,
      note,
    })

    // 幂等：同一 packageId 只保留一个包 / 一个批号
    const existing = reconState.packages.find((p) => p.packageId === pkg.packageId)
    if (existing) {
      job.status = 'done'
      job.stage = 'done'
      job.stageIndex = STAGE_LABELS.length
      job.packageId = existing.packageId
      appendLog(`检测到同次签发已封包 ${existing.packageId}，复用原批号 ${job.batchNo}`)
      persistRecon()
      return { ok: true, message: `同次签发已存在，复用批号 ${job.batchNo}`, data: existing }
    }

    reconState.signings.push(signing)
    reconState.packages.push(pkg)
    job.status = 'done'
    job.stage = 'done'
    job.stageIndex = STAGE_LABELS.length
    job.packageId = pkg.packageId
    appendLog(`封包完成 ${pkg.packageId}：异常 ${pkg.anomalyCount} 项，逐项算回${pkg.countCheck.matched ? '一致' : '不一致'}`)
    persistRecon()
    await mirrorRecheck()
    return { ok: true, message: `签发 ${job.signingNo} 完成，批号 ${job.batchNo}，包内 ${pkg.anomalyCount} 项异常全部可由 ${pkg.rows.length} 行算回`, data: pkg }
  } catch (error) {
    job.status = 'interrupted'
    job.stage = 'interrupted'
    appendLog(`打包异常中断：${error instanceof Error ? error.message : String(error)}`)
    return { ok: false, message: '打包过程异常，可按原批次恢复' }
  }
}

/** 中断指定批次（界面按钮 / 测试钩子） */
export function interruptPack(batchNo: string): ReconResult {
  const job = findJob(batchNo)
  if (!job) return { ok: false, message: `没有找到批号 ${batchNo} 的打包任务` }
  if (job.status === 'done') return { ok: false, message: `批次 ${batchNo} 已封包完成，无需中断` }
  interruptFlags.add(job.jobId)
  job.status = 'interrupted'
  job.stage = 'interrupted'
  job.updatedAt = nowText()
  job.log.push(`${nowText()} 收到中断指令，等待当前阶段边界后停在原批次`)
  persistRecon()
  return { ok: true, message: `已请求中断批次 ${batchNo}，批号保持不变` }
}

/** 恢复中断（或刷新后遗留 packing）的原批次 */
export async function resumePack(batchNo: string): Promise<ReconResult<ReconPackage>> {
  const job = findJob(batchNo)
  if (!job) return { ok: false, message: `没有找到批号 ${batchNo} 的打包任务` }
  if (job.status === 'done') {
    const pkg = reconState.packages.find((p) => p.packageId === job.packageId)
    return pkg ? { ok: true, message: `批次 ${batchNo} 已完成，直接复用原包`, data: pkg } : { ok: false, message: '任务标记完成但包缺失' }
  }
  const draft = job.draft
  if (!draft) return { ok: false, message: '该批次缺少打包草稿，无法恢复' }
  const rows = reconState.rows.filter((r) => draft.rowIds.includes(r.rowId))
  if (rows.length === 0) return { ok: false, message: '原批次所选抄表行已不存在' }
  interruptFlags.delete(job.jobId)
  job.status = 'packing'
  job.log.push(`${nowText()} 按原批号 ${job.batchNo} 恢复打包`)
  persistRecon()
  return runPackPipeline(job, rows, draft.signer, draft.note ?? '')
}

/** 页面重开后，上一会话遗留的 packing 任务流水线已不存在，统一标记为可恢复 */
export function recoverStalePackJobs(): number {
  let count = 0
  for (const job of reconState.packJobs) {
    if (job.status === 'packing') {
      job.status = 'interrupted'
      job.stage = 'interrupted'
      job.updatedAt = nowText()
      job.log.push(`${nowText()} 检测到页面重新打开，未完成批次保留原批号，可恢复`)
      count += 1
    }
  }
  if (count > 0) persistRecon()
  return count
}

/** 导出某包版本的文件内容（重复导出同次签发得到完全相同的内容与批号） */
export function packageFileContent(pkg: ReconPackage): { filename: string; content: string } {
  return { filename: pkg.sourceFileName || packageFileName(pkg.batchNo, pkg.version), content: JSON.stringify(pkg, null, 2) }
}

export function downloadPackage(pkg: ReconPackage): void {
  const { filename, content } = packageFileContent(pkg)
  downloadJson(filename, content)
}

// ── 接班端：打开下载文件 / 本机包 ─────────────────────────────────

export async function importPackageFile(file: File): Promise<ReconResult<ReconPackage>> {
  const text = await readFileText(file)
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return { ok: false, message: '文件不是合法 JSON，无法打开核对包' }
  }
  const checked = validatePackage(parsed)
  if (!checked.ok) return { ok: false, message: checked.error }
  const pkg = checked.package
  upsertInbox(pkg, file.name || pkg.sourceFileName)
  persistRecon()
  return { ok: true, message: `已打开核对包 ${pkg.packageId}（批号 ${pkg.batchNo}，${pkg.versionLabel}）：${pkg.anomalyCount} 项异常，算回${pkg.countCheck.matched ? '一致' : '不一致'}`, data: pkg }
}

function upsertInbox(pkg: ReconPackage, sourceFileName: string): InboxEntry {
  const entry: InboxEntry = { package: pkg, sourceFileName, importedAt: nowText() }
  const idx = reconState.inbox.findIndex((e) => e.package.packageId === pkg.packageId)
  if (idx >= 0) reconState.inbox[idx] = entry
  else reconState.inbox.push(entry)
  return entry
}

/** 模拟接班手机上打开「已下载的本机包」（测试与单机演示用，等价于导入同名文件） */
export function openLocalPackage(packageId: string): ReconResult<ReconPackage> {
  const pkg = reconState.packages.find((p) => p.packageId === packageId)
  if (!pkg) return { ok: false, message: `包 ${packageId} 不在原班包档案中` }
  upsertInbox(pkg, pkg.sourceFileName)
  persistRecon()
  return { ok: true, message: `已在接班核对台打开下载文件 ${pkg.sourceFileName}`, data: pkg }
}

// ── 领取复测（冻结开单读数 + 带签发号领单） ───────────────────────

function nextClaimNo(): string {
  reconState.counters.claim += 1
  return `LD-${todayCompact()}-${String(reconState.counters.claim).padStart(3, '0')}`
}

export function claimPackageItem(params: { packageId: string; anomalyId: string; claimant: string }): ReconResult<ClaimSlip> {
  const claimant = params.claimant.trim() || SCENARIO.successor
  const entry = reconState.inbox.find((e) => e.package.packageId === params.packageId)
  const pkg = entry?.package ?? reconState.packages.find((p) => p.packageId === params.packageId)
  if (!pkg) return { ok: false, message: '请先打开对应的核对包文件' }
  const anomaly = pkg.anomalies.find((a) => a.anomalyId === params.anomalyId)
  if (!anomaly) return { ok: false, message: '核对包中没有该异常项' }
  const existed = reconState.claims.find((c) => c.packageId === pkg.packageId && c.anomalyId === anomaly.anomalyId)
  if (existed) return { ok: false, message: `该异常已由 ${existed.claimant} 领取，领单号 ${existed.claimNo}` }

  const slip = buildClaimSlip({ claimNo: nextClaimNo(), pkg, anomaly, claimant, claimedAt: nowText() })
  reconState.claims.push(slip)
  persistRecon()
  void mirrorRecheck()
  return { ok: true, message: `已领取 ${anomaly.meterCode} 的复测，领单 ${slip.claimNo} 带签发号 ${slip.signingNo}，开单读数已冻结`, data: slip }
}

/** 领取迟到补达异常（依据为到达单而非签发包） */
export function claimLateRow(rowId: string, claimant: string): ReconResult<ClaimSlip> {
  const row = reconState.rows.find((r) => r.rowId === rowId)
  if (!row) return { ok: false, message: '迟到读数行不存在' }
  const anomalyId = rowId.replace(/^R-/, 'YC-')
  const existed = reconState.claims.find((c) => c.packageId === 'LATE-ARRIVAL' && c.anomalyId === anomalyId)
  if (existed) return { ok: false, message: `该迟到异常已领取：${existed.claimNo}` }
  const arrival = reconState.lateArrivals.find((a) => a.rowIds.includes(rowId))
  const pseudoPkg = {
    packageId: 'LATE-ARRIVAL',
    batchNo: 'LATE',
    version: 1,
    sourceFileName: `迟到读数到达单-${arrival?.arrivalId ?? 'LOCAL'}.json`,
    contentDigest: `LATE-${arrival?.arrivalId ?? rowId}`,
  } as ReconPackage
  const anomaly = {
    anomalyId,
    rowId: row.rowId,
    meterCode: row.meterCode,
    meterName: row.meterName,
    area: row.area,
    value: Number(row.value),
    unit: row.unit,
    rangeLabel: row.upperLimit !== null && Number(row.value) > row.upperLimit ? `[${row.upperLimit}, +∞) ${row.unit}` : '正常区间',
    rule: `迟到读数 ${row.value}${row.unit} 越过阈值`,
    reason: '三笔离线读数迟到后采信',
    upperLimit: row.upperLimit,
    lowerLimit: row.lowerLimit,
    readAt: row.readAt,
    reader: row.reader,
    signingNo: 'LATE-ARRIVAL',
    signingKind: '迟到补达' as const,
    itemStatus: '有效' as const,
  }
  const slip = buildClaimSlip({ claimNo: nextClaimNo(), pkg: pseudoPkg, anomaly, claimant: claimant.trim() || SCENARIO.successor, claimedAt: nowText() })
  reconState.claims.push(slip)
  persistRecon()
  void mirrorRecheck()
  return { ok: true, message: `已领取迟到仪表 ${row.meterCode} 的复测，领单 ${slip.claimNo}`, data: slip }
}

export function downloadClaimSlip(claimNo: string): ReconResult {
  const slip = reconState.claims.find((c) => c.claimNo === claimNo)
  if (!slip) return { ok: false, message: `领单 ${claimNo} 不存在` }
  const file = {
    format: 'PATROL-RECON-CLAIM-SLIP',
    formatVersion: '1.0',
    issuedAt: new Date().toISOString(),
    packageRef: {
      packageId: slip.packageId,
      batchNo: slip.batchNo,
      signingNo: slip.signingNo,
      anomalyId: slip.anomalyId,
      sourceFileName: slip.snapshot.sourceFileName,
      packageDigest: slip.snapshot.packageDigest,
    },
    claim: slip,
  }
  downloadJson(`复测领单-${claimNo}.json`, file)
  return { ok: true, message: `领单 ${claimNo} 已导出，可交回原班` }
}

/** 原班导入接班手机交回的领单 */
export async function importClaimSlipFile(file: File): Promise<ReconResult<ClaimSlip>> {
  const text = await readFileText(file)
  const parsed = parseClaimSlipFile(text)
  if (!parsed.ok) return { ok: false, message: parsed.error }
  const incoming = parsed.slip
  const existing = reconState.claims.find((c) => c.claimNo === incoming.claimNo)
  const slip: ClaimSlip = existing
    ? { ...existing, ...incoming, status: incoming.status === '已核验' ? '已核验' : '已交回', returnedAt: existing.returnedAt ?? nowText() }
    : { ...incoming, status: '已交回', returnedAt: nowText() }
  if (!existing) reconState.claims.push(slip)
  else Object.assign(existing, slip)
  reconState.slipReturns.push({ claimNo: slip.claimNo, fileName: file.name, importedAt: nowText(), claimant: slip.claimant })
  persistRecon()
  await mirrorRecheck()
  return { ok: true, message: `已登记交回领单 ${slip.claimNo}（签发号 ${slip.signingNo}，复测人 ${slip.claimant}），复测清单已回写`, data: slip }
}

// ── 迟到读数到达 → 派工清单更新 ───────────────────────────────────

export function arriveLateReadings(): ReconResult<{ arrivalId: string; accepted: number }> {
  const pending = reconState.rows.filter((r) => r.state === '迟到')
  if (pending.length === 0) return { ok: false, message: '没有尚未到达的迟到读数' }
  reconState.counters.arrival += 1
  const arrivalId = `ARV-${todayCompact()}-${String(reconState.counters.arrival).padStart(2, '0')}`
  const arrivedAt = nowText()
  for (const r of pending) r.arrivedAt = arrivedAt
  const acceptedAnomalyIds = pending
    .filter((r) => {
      const v = Number(r.value)
      return (r.upperLimit !== null && v > r.upperLimit) || (r.lowerLimit !== null && v < r.lowerLimit)
    })
    .map((r) => r.rowId.replace(/^R-/, 'YC-'))
  reconState.lateArrivals.push({
    arrivalId,
    rowIds: pending.map((r) => r.rowId),
    arrivedAt,
    source: '接班手机离线同步',
    acceptedAnomalyIds,
  })
  persistRecon()
  void mirrorRecheck()
  return { ok: true, message: `三笔夜班离线读数已到达，本次采信 ${acceptedAnomalyIds.length} 项异常并更新派工清单；已领复测的开单读数不受影响`, data: { arrivalId, accepted: acceptedAnomalyIds.length } }
}

export async function importLateReadingsFile(file: File): Promise<ReconResult<number>> {
  const text = await readFileText(file)
  const parsed = parseLateReadingsFile(text)
  if (!parsed.ok) return { ok: false, message: parsed.error }
  const rowIds: string[] = []
  for (const r of parsed.rows) {
    if (reconState.rows.some((x) => x.rowId === r.rowId)) {
      rowIds.push(r.rowId)
      continue
    }
    reconState.rows.push({ ...r, arrivedAt: nowText() })
    rowIds.push(r.rowId)
  }
  reconState.counters.arrival += 1
  const arrivalId = `ARV-${todayCompact()}-${String(reconState.counters.arrival).padStart(2, '0')}`
  const accepted = rowIds
    .map((id) => reconState.rows.find((r) => r.rowId === id))
    .filter((r): r is MeterRow => Boolean(r))
    .filter((r) => (r.upperLimit !== null && Number(r.value) > r.upperLimit) || (r.lowerLimit !== null && Number(r.value) < r.lowerLimit))
    .map((r) => r.rowId.replace(/^R-/, 'YC-'))
  reconState.lateArrivals.push({ arrivalId, rowIds, arrivedAt: nowText(), source: `文件 ${file.name}`, acceptedAnomalyIds: accepted })
  persistRecon()
  await mirrorRecheck()
  return { ok: true, message: `迟到读数文件已接入，采信异常 ${accepted.length} 项`, data: accepted.length }
}

// ── 现场核验（原签 / 补签区间） ───────────────────────────────────

export function submitVerification(input: {
  targetKey: string
  packageId: string | null
  anomalyId: string
  signingNo: string
  signingKind: VerifyRecord['signingKind']
  meterCode: string
  rangeLabel: string
  result: VerifyRecord['result']
  verifier: string
  note: string
}): ReconResult<VerifyRecord> {
  reconState.counters.verify += 1
  const record: VerifyRecord = {
    verifyId: `VR-${todayCompact()}-${String(reconState.counters.verify).padStart(3, '0')}`,
    at: nowText(),
    ...input,
    verifier: input.verifier.trim() || SCENARIO.verifier,
  }
  reconState.verifications.unshift(record)

  if (input.packageId) {
    const claim = reconState.claims.find((c) => c.packageId === input.packageId && c.anomalyId === input.anomalyId)
    if (claim && input.result !== '需复查') {
      claim.status = '已核验'
      claim.verifier = record.verifier
      claim.verifiedAt = record.at
      claim.verifyResult = input.result
      claim.verifyNote = input.note
    }
  } else {
    const claim = reconState.claims.find((c) => c.packageId === 'LATE-ARRIVAL' && c.anomalyId === input.anomalyId)
    if (claim && input.result !== '需复查') {
      claim.status = '已核验'
      claim.verifier = record.verifier
      claim.verifiedAt = record.at
      claim.verifyResult = input.result
      claim.verifyNote = input.note
    }
  }
  persistRecon()
  void mirrorRecheck()
  return { ok: true, message: `已记录现场核验：${input.meterCode} 异常区间「${input.rangeLabel}」结论为 ${input.result}`, data: record }
}

// ── 更正办理（新增 / 撤回 / 修订 → 补签 + 新版本包） ──────────────

export function submitCorrection(input: {
  basePackageId: string
  operator: string
  reason: string
  drafts: CorrectionDraft[]
}): ReconResult<{ correctionNo: string; newPackageId: string }> {
  const base = reconState.packages.find((p) => p.packageId === input.basePackageId)
  if (!base) return { ok: false, message: '请选择要更正的包版本' }
  if (input.drafts.length === 0) return { ok: false, message: '请至少添加一条更正条目（新增 / 撤回 / 修订）' }
  for (const draft of input.drafts) {
    if (draft.kind !== '新增' && !base.rows.some((r) => r.rowId === draft.rowId)) {
      return { ok: false, message: `更正行 ${draft.rowId} 不在包 ${base.packageId} 中` }
    }
    if (draft.kind === '新增' && !draft.rowId.trim()) return { ok: false, message: '新增行必须填写行号' }
    if (!draft.reason.trim()) return { ok: false, message: '每条更正都要填写更正原因' }
  }

  reconState.counters.correction += 1
  const correctionNo = `GZ-${todayCompact()}-${String(reconState.counters.correction).padStart(2, '0')}`
  const supplementarySigningNo = `QF-${compactDate(reconState.reportDate)}-B${reconState.counters.correction}`
  const now = nowText()
  const result = createCorrectionPackage({
    basePackage: base,
    drafts: clone(input.drafts),
    correctionNo,
    supplementarySigningNo,
    operator: input.operator.trim() || reconState.foreman,
    reason: input.reason.trim(),
    now,
    reportNo: reconState.reportNo,
    reportDate: reconState.reportDate,
    shift: reconState.shift,
    foreman: reconState.foreman,
  })

  // 台账同步同一组变更（新增行号一致）
  reconState.rows = applyCorrectionToRows(reconState.rows, clone(input.drafts), now)

  reconState.corrections.push(result.correction)
  reconState.signings.push(result.supplementarySigning)
  // 只追加新版本包，旧包记录原封不动
  reconState.packages.push(result.newPackage)
  persistRecon()
  void mirrorRecheck()

  const c = result.correction
  return {
    ok: true,
    message: `更正 ${correctionNo} 已办理：新增 ${c.added.length} 行、撤回 ${c.withdrawn.length} 行、修订 ${c.revised.length} 行；补签 ${supplementarySigningNo} 生成新版本 ${result.newPackage.packageId}，旧包 ${base.packageId} 已封存未覆盖`,
    data: { correctionNo, newPackageId: result.newPackage.packageId },
  }
}

// ── 算回与派工视图 ───────────────────────────────────────────────

export function getDispatchItems(): DispatchItem[] {
  const arrivedRows: MeterRow[] = []
  for (const arrival of reconState.lateArrivals) {
    for (const rowId of arrival.rowIds) {
      const row = reconState.rows.find((r) => r.rowId === rowId)
      if (row) arrivedRows.push(row)
    }
  }
  return buildDispatch(reconState.inbox, arrivedRows, reconState.lateArrivals, reconState.claims)
}

export function getRecheckRows(): Promise<EntryRow[]> {
  return listRows('recheck')
}

/** 重置核对包演示数据与复测清单种子 */
export async function resetDemo(): Promise<void> {
  resetReconState()
  await saveRows('recheck', clone(RECON_RECHECK_SEED))
}

/** 调试 / 自动化钩子：把服务挂到 window，便于脚本化核验关键不变量 */
export function installDebugHook(): void {
  if (typeof window === 'undefined') return
  ;(window as unknown as { __RECON__?: unknown }).__RECON__ = {
    state: reconState,
    stableStringify,
    createSeedState,
    createRecheckSeedRows,
    async reset() {
      await resetDemo()
    },
    async pack(signer: string, rowIds: string[]) {
      return createSigningPack({ signer, rowIds })
    },
    interrupt: interruptPack,
    resume: resumePack,
    claim: claimPackageItem,
    correction: submitCorrection,
    arrive: arriveLateReadings,
    dispatch: getDispatchItems,
    recompute: recomputePackage,
  }
}
