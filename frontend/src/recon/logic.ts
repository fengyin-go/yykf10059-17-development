/**
 * 日报核对包纯领域逻辑：不依赖 Vue / DOM / 存储，可被界面与脚本共用。
 * 所有编号、摘要、算回规则都是确定性的，保证「异常数能由附带行逐项算回」。
 */
import {
  CLAIM_SLIP_FORMAT,
  CLAIM_SLIP_FORMAT_VERSION,
  LATE_READINGS_FORMAT,
  PACKAGE_FORMAT,
  PACKAGE_FORMAT_VERSION,
} from './types'
import type {
  AnomalyItem,
  ClaimSlip,
  ClaimSnapshot,
  Correction,
  CorrectionChange,
  CountCheck,
  MeterRow,
  ReconPackage,
  RowCountCheck,
  Signing,
  Signature,
  ChangeKind,
} from './types'

// ── 确定性序列化与摘要 ─────────────────────────────────────────────

/** 键排序的稳定 JSON（对象键按字典序，数组保序） */
export function stableStringify(value: unknown): string {
  const seen = new WeakSet<object>()
  const normalize = (input: unknown): unknown => {
    if (input === null || typeof input !== 'object') return input
    if (Array.isArray(input)) return input.map(normalize)
    if (seen.has(input as object)) return '[Circular]'
    seen.add(input as object)
    const record = input as Record<string, unknown>
    const out: Record<string, unknown> = {}
    for (const key of Object.keys(record).sort()) {
      if (key === 'contentDigest') continue
      out[key] = normalize(record[key])
    }
    return out
  }
  return JSON.stringify(normalize(value))
}

/** cyrb53 64 位确定性哈希，输出 16 位十六进制 */
export function digestOf(value: unknown): string {
  const str = typeof value === 'string' ? value : stableStringify(value)
  let h1 = 0xdeadbeef
  let h2 = 0x41c6ce57
  for (let i = 0; i < str.length; i += 1) {
    const ch = str.charCodeAt(i)
    h1 = Math.imul(h1 ^ ch, 2654435761)
    h2 = Math.imul(h2 ^ ch, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  const low = (h2 >>> 0).toString(16).padStart(8, '0')
  const high = (h1 >>> 0).toString(16).padStart(8, '0')
  return `${high}${low}`
}

export function shortDigest(value: unknown): string {
  return digestOf(value).slice(0, 12).toUpperCase()
}

// ── 异常判定（逐项算回的唯一规则） ────────────────────────────────

export type RowEvaluation = {
  abnormal: boolean
  rangeLabel: string
  rule: string
  reason: string
}

/**
 * 判定一条抄表行是否异常。
 * 规则：行未撤回，且读数越过明示阈值（上超 / 下低）即异常。
 * 阈值随行走，不依赖全局配置，保证包内自洽、可逐项算回。
 */
export function evaluateRow(row: MeterRow): RowEvaluation {
  const num = Number(row.value)
  const unit = row.unit || ''
  if (row.state === '已撤回') {
    return {
      abnormal: false,
      rangeLabel: '已撤回区间（不参与算回）',
      rule: '更正撤回的抄表行不再计入异常',
      reason: '该行已被更正撤回',
    }
  }
  const overUpper = row.upperLimit !== null && row.upperLimit !== undefined && !Number.isNaN(num) && num > Number(row.upperLimit)
  const underLower = row.lowerLimit !== null && row.lowerLimit !== undefined && !Number.isNaN(num) && num < Number(row.lowerLimit)

  if (overUpper) {
    const upper = Number(row.upperLimit)
    return {
      abnormal: true,
      rangeLabel: `[${formatNum(upper)}, +∞) ${unit}`,
      rule: `当前读数 ${formatNum(num)} ${unit} ＞ 异常上限 ${formatNum(upper)} ${unit}`,
      reason: `读数超上限 ${formatNum(num - upper)} ${unit}`,
    }
  }
  if (underLower) {
    const lower = Number(row.lowerLimit)
    return {
      abnormal: true,
      rangeLabel: `(-∞, ${formatNum(lower)}] ${unit}`,
      rule: `当前读数 ${formatNum(num)} ${unit} ＜ 异常下限 ${formatNum(lower)} ${unit}`,
      reason: `读数低于下限 ${formatNum(lower - num)} ${unit}`,
    }
  }
  const bound = row.upperLimit !== null ? `上限 ${formatNum(Number(row.upperLimit))}` : row.lowerLimit !== null ? `下限 ${formatNum(Number(row.lowerLimit))}` : '未设阈值'
  return {
    abnormal: false,
    rangeLabel: `正常区间（${bound} ${unit} 内）`,
    rule: `当前读数 ${formatNum(num)} ${unit} 在阈值范围内`,
    reason: '读数正常',
  }
}

export function formatNum(value: number): string {
  if (Number.isInteger(value)) return String(value)
  return String(Math.round(value * 1000) / 1000)
}

/** 行号 → 异常号：R-20261207-002 → YC-20261207-002 */
export function anomalyIdForRow(rowId: string): string {
  return rowId.replace(/^R-/, 'YC-')
}

/** 由一行构造异常条目（携带完整抄表依据快照） */
export function anomalyFromRow(
  row: MeterRow,
  attribution: { signingNo: string; signingKind: AnomalyItem['signingKind']; correctionNo?: string; itemStatus?: AnomalyItem['itemStatus'] },
): AnomalyItem | null {
  const evalResult = evaluateRow(row)
  if (!evalResult.abnormal) return null
  return {
    anomalyId: anomalyIdForRow(row.rowId),
    rowId: row.rowId,
    meterCode: row.meterCode,
    meterName: row.meterName,
    area: row.area,
    value: Number(row.value),
    unit: row.unit,
    rangeLabel: evalResult.rangeLabel,
    rule: evalResult.rule,
    reason: evalResult.reason,
    upperLimit: row.upperLimit,
    lowerLimit: row.lowerLimit,
    readAt: row.readAt,
    reader: row.reader,
    signingNo: attribution.signingNo,
    signingKind: attribution.signingKind,
    correctionNo: attribution.correctionNo,
    itemStatus: attribution.itemStatus ?? '有效',
  }
}

/** 对包内全部行做逐项算回 */
export function buildCountCheck(rows: MeterRow[], declared?: number): CountCheck {
  const perRow: RowCountCheck[] = rows.map((row) => {
    const ev = evaluateRow(row)
    return {
      rowId: row.rowId,
      meterCode: row.meterCode,
      derivedAbnormal: ev.abnormal,
      rangeLabel: ev.rangeLabel,
      reason: ev.reason,
    }
  })
  const recomputed = perRow.filter((item) => item.derivedAbnormal).length
  const declaredCount = declared ?? recomputed
  return { declared: declaredCount, recomputed, matched: declaredCount === recomputed, perRow }
}

/** 从行集合派生异常（默认归属同一签发） */
export function deriveAnomalies(
  rows: MeterRow[],
  attribution: { signingNo: string; signingKind: AnomalyItem['signingKind']; correctionNo?: string },
): AnomalyItem[] {
  return rows
    .map((row) => anomalyFromRow(row, attribution))
    .filter((item): item is AnomalyItem => item !== null)
    .sort((a, b) => a.anomalyId.localeCompare(b.anomalyId))
}

// ── 编号生成 ───────────────────────────────────────────────────────

export function compactDate(isoLike: string): string {
  return isoLike.replace(/[^0-9]/g, '').slice(0, 8)
}

export function nextSeqCode(prefix: string, dateCompact: string, seq: number, width = 2): string {
  return `${prefix}-${dateCompact}-${String(seq).padStart(width, '0')}`
}

/** 批号与签发号 1:1 稳定对应：QF-20261207-01 → PC-20261207-01 */
export function batchNoForSigning(signingNo: string): string {
  return signingNo.replace(/^QF-/, 'PC-')
}

export function packageIdFor(batchNo: string, version: number): string {
  return `PKG-${batchNo}-V${version}`
}

export function packageFileName(batchNo: string, version: number): string {
  return `日报核对包-${batchNo}-V${version}.json`
}

export function claimFileName(claimNo: string): string {
  return `复测领单-${claimNo}.json`
}

// ── 签发 / 签字 / 封包 ────────────────────────────────────────────

export function buildSigning(input: {
  signingNo: string
  round: number
  kind: Signing['kind']
  reportNo: string
  reportDate: string
  shift: string
  batchNo: string
  signer: string
  role: string
  signedAt: string
  rows: MeterRow[]
  anomalies: AnomalyItem[]
  note?: string
  correctionNo?: string
  basedOnSigningNo?: string
}): Signing {
  const payload = {
    signingNo: input.signingNo,
    kind: input.kind,
    reportNo: input.reportNo,
    batchNo: input.batchNo,
    signer: input.signer,
    signedAt: input.signedAt,
    rowIds: input.rows.map((r) => r.rowId).sort(),
    anomalyIds: input.anomalies.map((a) => a.anomalyId).sort(),
  }
  return {
    ...payload,
    round: input.round,
    reportDate: input.reportDate,
    shift: input.shift,
    role: input.role,
    note: input.note,
    correctionNo: input.correctionNo,
    basedOnSigningNo: input.basedOnSigningNo,
    digest: digestOf(payload),
  }
}

export function buildSignature(signing: Signing, signer: string, role: string, signedAt: string): Signature {
  return {
    signingNo: signing.signingNo,
    kind: signing.kind,
    signer,
    role,
    signedAt,
    signatureText: `${signer}（签）`,
    digest: signing.digest,
  }
}

/**
 * 组装一个不可变核对包。
 * 异常数直接由 rows 逐项算出并写入 countCheck，杜绝声明与行脱节。
 */
export function buildPackage(input: {
  batchNo: string
  version: number
  parentPackageId: string | null
  reportNo: string
  reportDate: string
  shift: string
  foreman: string
  createdAt: string
  signings: Signing[]
  signatures: Signature[]
  rows: MeterRow[]
  /** 异常归属映射：rowId → 归属（用于多签发包保留原签/补签标签） */
  attributionFor?: (row: MeterRow) => { signingNo: string; signingKind: AnomalyItem['signingKind']; correctionNo?: string }
  correction?: Correction | null
  note?: string
}): ReconPackage {
  const attributionFor = input.attributionFor
    ?? (() => ({ signingNo: input.signings[input.signings.length - 1]?.signingNo ?? 'UNKNOWN', signingKind: input.signings[input.signings.length - 1]?.kind ?? '原签' }))
  const anomalies = input.rows
    .map((row) => anomalyFromRow(row, attributionFor(row)))
    .filter((item): item is AnomalyItem => item !== null)
    .sort((a, b) => a.anomalyId.localeCompare(b.anomalyId))
  const countCheck = buildCountCheck(input.rows, anomalies.length)
  const packageId = packageIdFor(input.batchNo, input.version)
  const pkg: ReconPackage = {
    format: PACKAGE_FORMAT,
    formatVersion: PACKAGE_FORMAT_VERSION,
    packageId,
    batchNo: input.batchNo,
    version: input.version,
    versionLabel: `V${input.version}`,
    parentPackageId: input.parentPackageId,
    reportNo: input.reportNo,
    reportDate: input.reportDate,
    shift: input.shift,
    foreman: input.foreman,
    createdAt: input.createdAt,
    sourceFileName: packageFileName(input.batchNo, input.version),
    signings: input.signings,
    signatures: input.signatures,
    rows: input.rows,
    anomalies,
    anomalyCount: anomalies.length,
    countCheck,
    correction: input.correction ?? null,
    note: input.note,
    contentDigest: '',
  }
  pkg.contentDigest = digestOf({
    packageId: pkg.packageId,
    batchNo: pkg.batchNo,
    version: pkg.version,
    reportNo: pkg.reportNo,
    signings: pkg.signings,
    signatures: pkg.signatures,
    rows: pkg.rows,
    anomalies: pkg.anomalies,
    anomalyCount: pkg.anomalyCount,
    countCheck: pkg.countCheck,
    correction: pkg.correction,
  })
  return pkg
}

/** 重新算回任意包的异常数（界面「逐项算回」按钮调用） */
export function recomputePackage(pkg: ReconPackage): CountCheck {
  return buildCountCheck(pkg.rows, pkg.anomalyCount)
}

/** 校验包文件：格式、计数自洽、摘要完整 */
export function validatePackage(pkg: unknown): { ok: true; package: ReconPackage } | { ok: false; error: string } {
  if (!pkg || typeof pkg !== 'object') return { ok: false, error: '文件内容不是有效的核对包 JSON' }
  const p = pkg as Partial<ReconPackage>
  if (p.format !== PACKAGE_FORMAT) return { ok: false, error: `缺少核对包格式标识（应为 ${PACKAGE_FORMAT}）` }
  if (!Array.isArray(p.rows) || !Array.isArray(p.anomalies) || !p.packageId || !p.batchNo) {
    return { ok: false, error: '核对包缺少 packageId / batchNo / rows / anomalies 等必需字段' }
  }
  const check = buildCountCheck(p.rows, p.anomalyCount)
  if (!check.matched) {
    return { ok: false, error: `异常数算回不一致：声明 ${check.declared} 项，附带行逐项算出 ${check.recomputed} 项` }
  }
  const derivedAbnormalIds = new Set(check.perRow.filter((c) => c.derivedAbnormal).map((c) => anomalyIdForRow(c.rowId)))
  const declaredIds = new Set(p.anomalies.map((a) => a.anomalyId))
  if (derivedAbnormalIds.size !== declaredIds.size || [...derivedAbnormalIds].some((id) => !declaredIds.has(id))) {
    return { ok: false, error: '包内异常条目与抄表行算回结果不一一对应' }
  }
  return { ok: true, package: p as ReconPackage }
}

// ── 更正：行 diff 与新版本包 ───────────────────────────────────────

export type CorrectionDraft = {
  kind: ChangeKind
  rowId: string
  meterCode: string
  meterName: string
  reason: string
  /** 新增/修订后的字段 */
  next?: Partial<MeterRow>
}

/** 把更正草稿应用到行集合，返回新行数组（不修改原数组/原包） */
export function applyCorrectionToRows(rows: MeterRow[], drafts: CorrectionDraft[], now: string): MeterRow[] {
  let next = rows.map((r) => ({ ...r }))
  for (const draft of drafts) {
    const idx = next.findIndex((r) => r.rowId === draft.rowId)
    if (draft.kind === '新增') {
      if (idx >= 0) continue
      const base: MeterRow = {
        rowId: draft.rowId,
        readAt: draft.next?.readAt ?? now,
        meterCode: draft.meterCode,
        meterName: draft.meterName,
        area: draft.next?.area ?? '',
        value: Number(draft.next?.value ?? 0),
        unit: draft.next?.unit ?? '',
        upperLimit: draft.next?.upperLimit ?? null,
        lowerLimit: draft.next?.lowerLimit ?? null,
        reader: draft.next?.reader ?? '',
        source: 'manual',
        state: '已采',
        rowVersion: 1,
        note: draft.reason,
      }
      next = [...next, base]
    } else if (idx >= 0) {
      if (draft.kind === '撤回') {
        next[idx] = { ...next[idx], state: '已撤回', note: [next[idx].note, `更正撤回：${draft.reason}`].filter(Boolean).join('；') }
      } else {
        const old = next[idx]
        next[idx] = {
          ...old,
          ...draft.next,
          rowId: old.rowId,
          meterCode: old.meterCode,
          meterName: old.meterName,
          state: '已采',
          rowVersion: old.rowVersion + 1,
          revisedAt: now,
          note: [old.note, `更正修订：${draft.reason}`].filter(Boolean).join('；'),
        }
      }
    }
  }
  return next
}

/** 由草稿构造分类变更单（含 before/after 快照） */
export function buildCorrectionChanges(
  baseRows: MeterRow[],
  nextRows: MeterRow[],
  drafts: CorrectionDraft[],
  correctionNo: string,
  now: string,
): CorrectionChange[] {
  return drafts.map((draft, i) => {
    const changeId = `${correctionNo}-C${String(i + 1).padStart(2, '0')}`
    const before = baseRows.find((r) => r.rowId === draft.rowId) ?? null
    const after = nextRows.find((r) => r.rowId === draft.rowId) ?? null
    return {
      changeId,
      kind: draft.kind,
      rowId: draft.rowId,
      meterCode: draft.meterCode || before?.meterCode || after?.meterCode || '',
      meterName: draft.meterName || before?.meterName || after?.meterName || '',
      before: before ? { ...before } : null,
      after: after ? { ...after } : null,
      reason: draft.reason,
      at: now,
    }
  })
}

export function groupChanges(changes: CorrectionChange[]): {
  added: CorrectionChange[]
  withdrawn: CorrectionChange[]
  revised: CorrectionChange[]
} {
  return {
    added: changes.filter((c) => c.kind === '新增'),
    withdrawn: changes.filter((c) => c.kind === '撤回'),
    revised: changes.filter((c) => c.kind === '修订'),
  }
}

/**
 * 基于旧包办理更正：生成更正单 + 补签 + 新版本包。
 * 旧包对象保持不动（调用方只追加新包记录）。
 */
export function createCorrectionPackage(input: {
  basePackage: ReconPackage
  drafts: CorrectionDraft[]
  correctionNo: string
  supplementarySigningNo: string
  operator: string
  reason: string
  now: string
  reportNo: string
  reportDate: string
  shift: string
  foreman: string
}): { correction: Correction; newPackage: ReconPackage; supplementarySigning: Signing; supplementarySignature: Signature; nextRows: MeterRow[] } {
  const base = input.basePackage
  const nextRows = applyCorrectionToRows(base.rows, input.drafts, input.now)
  const changes = buildCorrectionChanges(base.rows, nextRows, input.drafts, input.correctionNo, input.now)
  const grouped = groupChanges(changes)

  // 补签只覆盖本次变更涉及的行；未变更的原签异常保留原签发归属
  const changedRowIds = new Set(changes.map((c) => c.rowId))
  const supplementaryAnomalies: AnomalyItem[] = []
  for (const row of nextRows) {
    if (!changedRowIds.has(row.rowId)) continue
    const item = anomalyFromRow(row, {
      signingNo: input.supplementarySigningNo,
      signingKind: '补签',
      correctionNo: input.correctionNo,
    })
    if (item) supplementaryAnomalies.push(item)
  }

  const supplementarySigning = buildSigning({
    signingNo: input.supplementarySigningNo,
    round: base.signings.length + 1,
    kind: '补签',
    reportNo: input.reportNo,
    reportDate: input.reportDate,
    shift: input.shift,
    batchNo: base.batchNo,
    signer: input.operator,
    role: '领班（更正办理）',
    signedAt: input.now,
    rows: nextRows.filter((r) => changedRowIds.has(r.rowId)),
    anomalies: supplementaryAnomalies,
    note: input.reason,
    correctionNo: input.correctionNo,
    basedOnSigningNo: base.signings[0]?.signingNo,
  })
  const supplementarySignature = buildSignature(supplementarySigning, input.operator, '领班（更正办理）', input.now)

  const correction: Correction = {
    correctionNo: input.correctionNo,
    basePackageId: base.packageId,
    batchNo: base.batchNo,
    reportNo: input.reportNo,
    operator: input.operator,
    createdAt: input.now,
    reason: input.reason,
    ...grouped,
    supplementarySigningNo: input.supplementarySigningNo,
    newPackageId: packageIdFor(base.batchNo, base.version + 1),
  }

  // v2 包内异常归属：未变更行沿用原签标签；变更行按新结果归属补签
  const baseAnomalyByRow = new Map(base.anomalies.map((a) => [a.rowId, a]))
  const newPackage = buildPackage({
    batchNo: base.batchNo,
    version: base.version + 1,
    parentPackageId: base.packageId,
    reportNo: input.reportNo,
    reportDate: input.reportDate,
    shift: input.shift,
    foreman: input.foreman,
    createdAt: input.now,
    signings: [...base.signings, supplementarySigning],
    signatures: [...base.signatures, supplementarySignature],
    rows: nextRows,
    correction,
    note: `更正版本：新增 ${grouped.added.length} 行、撤回 ${grouped.withdrawn.length} 行、修订 ${grouped.revised.length} 行`,
    attributionFor: (row) => {
      if (changedRowIds.has(row.rowId)) {
        return { signingNo: input.supplementarySigningNo, signingKind: '补签', correctionNo: input.correctionNo }
      }
      const old = baseAnomalyByRow.get(row.rowId)
      if (old) return { signingNo: old.signingNo, signingKind: old.signingKind === '迟到补达' ? '原签' : old.signingKind }
      const original = base.signings[0]
      return { signingNo: original?.signingNo ?? base.batchNo, signingKind: '原签' }
    },
  })
  correction.newPackageId = newPackage.packageId
  return { correction, newPackage, supplementarySigning, supplementarySignature, nextRows }
}

// ── 领取与领单（冻结开单读数） ─────────────────────────────────────

export function buildClaimSnapshot(pkg: ReconPackage, anomaly: AnomalyItem): ClaimSnapshot {
  return {
    anomalyId: anomaly.anomalyId,
    rowId: anomaly.rowId,
    value: anomaly.value,
    unit: anomaly.unit,
    upperLimit: anomaly.upperLimit,
    lowerLimit: anomaly.lowerLimit,
    rangeLabel: anomaly.rangeLabel,
    rule: anomaly.rule,
    reason: anomaly.reason,
    readAt: anomaly.readAt,
    reader: anomaly.reader,
    meterCode: anomaly.meterCode,
    meterName: anomaly.meterName,
    area: anomaly.area,
    packageId: pkg.packageId,
    batchNo: pkg.batchNo,
    signingNo: anomaly.signingNo,
    packageVersion: pkg.version,
    sourceFileName: pkg.sourceFileName,
    packageDigest: pkg.contentDigest,
  }
}

export function buildClaimSlip(input: {
  claimNo: string
  pkg: ReconPackage
  anomaly: AnomalyItem
  claimant: string
  claimedAt: string
}): ClaimSlip {
  const snapshot = buildClaimSnapshot(input.pkg, input.anomaly)
  const slip: ClaimSlip = {
    claimNo: input.claimNo,
    packageId: input.pkg.packageId,
    batchNo: input.pkg.batchNo,
    signingNo: snapshot.signingNo,
    anomalyId: input.anomaly.anomalyId,
    rowId: input.anomaly.rowId,
    meterCode: input.anomaly.meterCode,
    meterName: input.anomaly.meterName,
    claimant: input.claimant,
    claimedAt: input.claimedAt,
    snapshot,
    status: '已领取',
    digest: '',
  }
  slip.digest = digestOf({
    claimNo: slip.claimNo,
    packageId: slip.packageId,
    signingNo: slip.signingNo,
    anomalyId: slip.anomalyId,
    claimant: slip.claimant,
    claimedAt: slip.claimedAt,
    snapshot: slip.snapshot,
  })
  return slip
}

export function buildClaimSlipFile(slip: ClaimSlip): unknown {
  return {
    format: CLAIM_SLIP_FORMAT,
    formatVersion: CLAIM_SLIP_FORMAT_VERSION,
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
}

export function parseClaimSlipFile(text: string): { ok: true; slip: ClaimSlip } | { ok: false; error: string } {
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    return { ok: false, error: '领单文件不是合法 JSON' }
  }
  const obj = data as { format?: string; claim?: ClaimSlip }
  if (obj.format !== CLAIM_SLIP_FORMAT || !obj.claim?.claimNo) {
    // 兼容直接导出的领单对象
    if ((data as ClaimSlip)?.claimNo && (data as ClaimSlip)?.snapshot) {
      return { ok: true, slip: data as ClaimSlip }
    }
    return { ok: false, error: '不是有效的复测领单文件' }
  }
  return { ok: true, slip: obj.claim }
}

/** 迟到读数文件解析（可选：外部离线读数到达包） */
export function parseLateReadingsFile(text: string): { ok: true; rows: MeterRow[]; fileName?: string } | { ok: false; error: string } {
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    return { ok: false, error: '迟到读数文件不是合法 JSON' }
  }
  const obj = data as { format?: string; rows?: MeterRow[] } | MeterRow[]
  const rows = Array.isArray(obj) ? obj : obj.rows
  if (obj && typeof obj === 'object' && 'format' in obj && obj.format !== LATE_READINGS_FORMAT) {
    return { ok: false, error: `迟到读数文件格式标识不符（应为 ${LATE_READINGS_FORMAT}）` }
  }
  if (!Array.isArray(rows) || rows.length === 0) return { ok: false, error: '迟到读数文件中没有抄表行' }
  return { ok: true, rows: rows.map((r) => ({ ...r, state: '已采' as const, source: 'late' as const, rowVersion: r.rowVersion ?? 1 })) }
}

// ── 派工清单视图模型 ───────────────────────────────────────────────

export type DispatchItem = {
  key: string
  source: 'package' | 'late'
  packageId: string | null
  packageVersion: number | null
  sourceFileName: string
  batchNo: string
  signingNo: string
  signingKind: AnomalyItem['signingKind']
  anomaly: AnomalyItem
  row: MeterRow | null
  claim: ClaimSlip | null
  arrivalId?: string
  adoptedAt?: string
}

/**
 * 把接班端打开的包 + 已到达的迟到行 + 本机领单合并成派工清单。
 * 清单随本次采信的异常更新；已领项始终带冻结快照并指回原文件。
 */
export function buildDispatch(
  inbox: { package: ReconPackage; sourceFileName: string }[],
  lateRows: MeterRow[],
  lateArrivals: { arrivalId: string; rowIds: string[]; arrivedAt: string }[],
  claims: ClaimSlip[],
): DispatchItem[] {
  const claimIndex = new Map<string, ClaimSlip>()
  for (const c of claims) claimIndex.set(`${c.packageId}::${c.anomalyId}`, c)

  const items: DispatchItem[] = []
  for (const entry of inbox) {
    const pkg = entry.package
    for (const anomaly of pkg.anomalies) {
      const row = pkg.rows.find((r) => r.rowId === anomaly.rowId) ?? null
      const claim = claimIndex.get(`${pkg.packageId}::${anomaly.anomalyId}`) ?? null
      items.push({
        key: `${pkg.packageId}__${anomaly.anomalyId}`,
        source: 'package',
        packageId: pkg.packageId,
        packageVersion: pkg.version,
        sourceFileName: entry.sourceFileName || pkg.sourceFileName,
        batchNo: pkg.batchNo,
        signingNo: anomaly.signingNo,
        signingKind: anomaly.signingKind,
        anomaly,
        row,
        claim,
      })
    }
  }

  const arrivalByRow = new Map<string, { arrivalId: string; arrivedAt: string }>()
  for (const arr of lateArrivals) {
    for (const rowId of arr.rowIds) arrivalByRow.set(rowId, { arrivalId: arr.arrivalId, arrivedAt: arr.arrivedAt })
  }
  for (const row of lateRows) {
    const anomaly = anomalyFromRow(row, { signingNo: 'LATE-ARRIVAL', signingKind: '迟到补达' })
    if (!anomaly) continue
    const arrival = arrivalByRow.get(row.rowId)
    const key = `LATE__${anomaly.anomalyId}`
    const claim = claims.find((c) => c.packageId === 'LATE-ARRIVAL' && c.anomalyId === anomaly.anomalyId) ?? null
    items.push({
      key,
      source: 'late',
      packageId: null,
      packageVersion: null,
      sourceFileName: arrival ? `迟到读数到达单-${arrival.arrivalId}.json` : '迟到读数',
      batchNo: 'LATE',
      signingNo: 'LATE-ARRIVAL',
      signingKind: '迟到补达',
      anomaly,
      row,
      claim,
      arrivalId: arrival?.arrivalId,
      adoptedAt: arrival?.arrivedAt,
    })
  }
  return items
}

/** 统计一份包的核验/领取进度 */
export function packageProgress(pkg: ReconPackage, claims: ClaimSlip[]): { total: number; claimed: number; returned: number; verified: number } {
  const mine = claims.filter((c) => c.packageId === pkg.packageId)
  return {
    total: pkg.anomalies.length,
    claimed: mine.length,
    returned: mine.filter((c) => c.status !== '已领取').length,
    verified: mine.filter((c) => c.status === '已核验').length,
  }
}

// ── 界面徽标配色（集中一处，供各面板复用） ─────────────────────────

export function kindBadgeClass(kind: string): string {
  if (kind === '原签') return 'badge-original'
  if (kind === '补签') return 'badge-supplement'
  return 'badge-late'
}

export function rowStateBadgeClass(state: MeterRow['state']): string {
  if (state === '已撤回') return 'badge-bad'
  if (state === '迟到') return 'badge-warn'
  return 'badge-ok'
}

export function claimStatusBadgeClass(status: ClaimSlip['status']): string {
  if (status === '已核验') return 'badge-ok'
  if (status === '已交回') return 'badge-original'
  return 'badge-warn'
}
