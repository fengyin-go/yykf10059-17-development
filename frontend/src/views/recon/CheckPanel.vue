<template>
  <div class="check-panel" data-testid="check-panel">
    <div class="recon-notice info" data-testid="check-flow-hint">
      接班复测人在手机上打开已下载的核对包文件 → 挑中异常仪表即领取对应复测（生成带签发号的领单，开单读数当场冻结）
      → 导出领单交回原班；再次进入核对页，已领取的每一笔始终指回所依据的包文件与抄表行。
    </div>

    <div class="stat-row" data-testid="check-summary">
      <article class="stat-card"><span class="stat-label">已打开包文件</span><strong class="stat-value">{{ reconState.inbox.length }}</strong></article>
      <article class="stat-card"><span class="stat-label">派工异常项</span><strong class="stat-value">{{ dispatch.length }}</strong></article>
      <article class="stat-card"><span class="stat-label">已领取</span><strong class="stat-value">{{ claimedCount }}</strong></article>
      <article class="stat-card"><span class="stat-label">已核验</span><strong class="stat-value">{{ verifiedCount }}</strong></article>
      <article class="stat-card"><span class="stat-label">迟到到达批次</span><strong class="stat-value">{{ reconState.lateArrivals.length }}</strong></article>
    </div>

    <!-- 打开下载文件 -->
    <section class="recon-card" data-testid="open-package-card">
      <div class="recon-card-head">
        <div>
          <h3>① 打开已下载的日报核对包文件</h3>
          <p class="card-hint" style="margin-bottom:0">支持选择领班导出的 JSON 核对包（可多选，含原签版与更正补签版）；单机演示也可直接打开本机包档案中的文件。</p>
        </div>
        <div class="recon-actions">
          <label class="recon-btn primary recon-file-input" data-testid="import-package-btn">
            选择核对包文件打开
            <input type="file" accept="application/json,.json" multiple data-testid="import-package" @change="onPackageFiles" />
          </label>
          <select v-model="localPackageId" class="recon-field" style="width:auto;min-width:280px" data-testid="local-package-select" aria-label="选择本机核对包">
            <option v-for="p in reconState.packages" :key="p.packageId" :value="p.packageId">{{ p.sourceFileName }}（{{ p.packageId }}）</option>
          </select>
          <button class="recon-btn" type="button" data-testid="load-local-package" @click="onLoadLocal">打开本机包</button>
        </div>
      </div>

      <div data-testid="opened-packages">
        <div v-for="entry in reconState.inbox" :key="entry.package.packageId" class="recon-item-card" :data-testid="`opened-file-${entry.package.packageId}`">
          <div class="recon-item-head">
            <div>
              <p class="recon-item-title">
                <span class="file-glyph" aria-hidden="true">JSON</span>
                {{ entry.sourceFileName }}
                <span class="badge" :class="entry.package.correction ? 'badge-supplement' : 'badge-original'">{{ entry.package.versionLabel }}{{ entry.package.correction ? ' 补签版' : ' 原签版' }}</span>
              </p>
              <div class="recon-source-ref">
                <span class="mono">{{ entry.package.packageId }}</span> · 批号 <b class="mono">{{ entry.package.batchNo }}</b>
                · 打开于 {{ entry.importedAt }} · 含 {{ entry.package.signings.length }} 次签发 / {{ entry.package.anomalies.length }} 项异常
              </div>
            </div>
            <div class="recon-actions">
              <button class="recon-btn small" type="button" :data-testid="`trace-file-${entry.package.packageId}`" @click="openPackage(entry.package)">查看所依据文件</button>
              <button class="recon-btn small primary" type="button" @click="scrollToReconcile(entry.package.packageId)">逐项算回</button>
            </div>
          </div>
        </div>
        <p v-if="!reconState.inbox.length" class="card-hint" data-testid="no-opened-package">尚未打开任何核对包文件。</p>
      </div>
    </section>

    <!-- 迟到读数到达 -->
    <section class="recon-card" data-testid="late-arrival-card">
      <div class="recon-card-head">
        <div>
          <h3>② 三笔夜班离线读数到达（派工清单随采信更新）</h3>
          <p class="card-hint" style="margin-bottom:0">逐项派工期间，迟到的离线读数可能才同步到达；到达后按同一规则采信为新增派工项。旧班已领复测始终保留开单时所见读数。</p>
        </div>
        <div class="recon-actions">
          <button class="recon-btn amber" type="button" data-testid="arrive-late-readings" @click="onArriveLate">模拟三笔迟到读数到达</button>
          <label class="recon-btn recon-file-input" data-testid="import-late-btn">
            导入迟到读数文件
            <input type="file" accept="application/json,.json" data-testid="import-late-rows" @change="onLateFile" />
          </label>
        </div>
      </div>
      <div data-testid="late-arrival-list">
        <div v-for="a in reconState.lateArrivals" :key="a.arrivalId" class="recon-notice ok" :data-testid="`late-arrival-${a.arrivalId}`">
          到达单 <b class="mono">{{ a.arrivalId }}</b> · {{ a.arrivedAt }} · 来源：{{ a.source }}
          · 行 {{ a.rowIds.join('、') }} · 本次采信异常 <b>{{ a.acceptedAnomalyIds.length }}</b> 项
          <span v-if="a.fileName">（文件 {{ a.fileName }}）</span>
        </div>
        <p v-if="!reconState.lateArrivals.length" class="card-hint" data-testid="no-late-arrival">三笔迟到读数尚未到达，派工清单仅含已打开包内的异常。</p>
      </div>
    </section>

    <!-- 派工清单 -->
    <section class="recon-card" data-testid="dispatch-card">
      <div class="recon-card-head">
        <div>
          <h3>③ 逐项派异常复测（领取 → 领单交回）</h3>
          <p class="card-hint" style="margin-bottom:0">清单随本次采信的异常实时更新；已领取项显示领单号、签发号与冻结读数，并可随时指回依据文件。</p>
        </div>
        <div class="recon-actions">
          <label class="recon-field" style="flex-direction:row;align-items:center;gap:6px;margin:0">
            <span>复测人</span>
            <input v-model="claimantName" data-testid="default-claimant" style="width:110px" />
          </label>
          <select v-model="kindFilter" data-testid="dispatch-filter" aria-label="按签别筛选" style="min-height:38px;border:1px solid #9eafa4;border-radius:7px;padding:6px 8px">
            <option value="all">全部签别</option>
            <option value="原签">仅原签</option>
            <option value="补签">仅补签</option>
            <option value="迟到补达">仅迟到补达</option>
            <option value="claimed">仅已领取</option>
            <option value="pending">仅待领取</option>
          </select>
        </div>
      </div>

      <div data-testid="dispatch-list">
        <article
          v-for="item in filteredDispatch"
          :key="item.key"
          class="recon-item-card"
          :class="{ 'is-claimed': !!item.claim, 'is-late': item.source === 'late' }"
          :data-testid="`dispatch-item-${item.key}`"
          :data-claimed="item.claim ? 'true' : 'false'"
        >
          <div class="recon-item-head">
            <div>
              <p class="recon-item-title">
                <span class="mono">{{ item.anomaly.anomalyId }}</span>
                · {{ item.anomaly.meterCode }} {{ item.anomaly.meterName }}
                <span class="badge" :class="kindBadgeClass(item.signingKind)">{{ item.signingKind }}</span>
                <span v-if="item.source === 'late'" class="badge badge-late">迟到采信</span>
                <span v-else class="badge badge-muted">签发包</span>
                <span v-if="item.claim" class="badge" :class="claimStatusBadgeClass(item.claim.status)">{{ item.claim.status }}</span>
              </p>
              <div class="recon-source-ref">
                签发号 <b class="mono">{{ item.signingNo }}</b>
                <template v-if="item.anomaly.correctionNo"> · 更正单 {{ item.anomaly.correctionNo }}</template>
                · 区域 {{ item.anomaly.area }}
              </div>
            </div>
            <div class="recon-actions">
              <button v-if="!item.claim" class="recon-btn primary" type="button" :data-testid="`claim-${item.key}`" @click="openClaim(item)">领取复测</button>
              <template v-else>
                <button class="recon-btn small" type="button" :data-testid="`export-claim-${item.claim.claimNo}`" @click="onExportClaim(item.claim!.claimNo)">导出领单（交回原班）</button>
                <button v-if="item.source === 'package'" class="recon-btn small" type="button" :data-testid="`trace-${item.key}`" @click="traceSource(item)">指回依据文件</button>
                <button v-else class="recon-btn small" type="button" :data-testid="`trace-late-${item.key}`" @click="traceLate(item)">查看到达依据</button>
              </template>
            </div>
          </div>

          <div class="recon-evidence" data-testid="evidence-${item.key}">
            <span>异常区间：<b>{{ item.anomaly.rangeLabel }}</b></span>
            <span>当前读数：<b class="num">{{ item.anomaly.value }} {{ item.anomaly.unit }}</b>（上限 {{ item.anomaly.upperLimit ?? '—' }}）</span>
            <span>判定：{{ item.anomaly.rule }}</span>
            <span>依据抄表行：<b class="mono">{{ item.anomaly.rowId }}</b></span>
            <span>抄表时间：<span class="mono">{{ item.anomaly.readAt }}</span></span>
            <span>抄表人：{{ item.anomaly.reader }}</span>
            <span>来源文件：<b style="word-break:break-all">{{ item.sourceFileName }}</b></span>
            <span v-if="item.adoptedAt">采信到达时间：<span class="mono">{{ item.adoptedAt }}</span></span>
          </div>

          <div v-if="item.claim" class="recon-claim-box" :data-testid="`claim-box-${item.key}`">
            <b>领单 {{ item.claim.claimNo }}</b>（带签发号 {{ item.claim.signingNo }}）· 复测人 {{ item.claim.claimant }} · 领取于 {{ item.claim.claimedAt }}<br />
            <span data-testid="frozen-reading">开单时所见读数已冻结：<b class="num">{{ item.claim.snapshot.value }} {{ item.claim.snapshot.unit }}</b>，
              区间 {{ item.claim.snapshot.rangeLabel }}，依据 {{ item.claim.snapshot.sourceFileName }}（{{ item.claim.snapshot.packageVersion ? `V${item.claim.snapshot.packageVersion}` : '' }}）</span>
            <template v-if="item.claim.status !== '已领取'"> · 状态：{{ item.claim.status }}<span v-if="item.claim.verifiedAt">（{{ item.claim.verifier }} {{ item.claim.verifyResult }} {{ item.claim.verifiedAt }}）</span></template>
          </div>

          <!-- 现场核验原签 / 补签区间 -->
          <div class="recon-actions" style="margin-top:10px" data-testid="verify-row">
            <span style="font-size:12px;color:#50665e">现场核验异常区间：</span>
            <select
              :value="verifyResult[item.key] ?? '区间相符'"
              :data-testid="`verify-result-${item.key}`"
              @change="setVerifyResult(item.key, ($event.target as HTMLSelectElement).value as VerifyRecord['result'])"
            >
              <option>区间相符</option>
              <option>区间不符</option>
              <option>需复查</option>
            </select>
            <input
              :value="verifyVerifier[item.key] ?? SCENARIO.verifier"
              :data-testid="`verify-verifier-${item.key}`"
              placeholder="核验人"
              style="min-height:38px;border:1px solid #9eafa4;border-radius:7px;padding:6px 9px;width:120px"
              @input="setVerifyVerifier(item.key, ($event.target as HTMLInputElement).value)"
            />
            <input
              :value="verifyNote[item.key] ?? ''"
              :data-testid="`verify-note-${item.key}`"
              placeholder="核验备注（可选）"
              style="min-height:38px;border:1px solid #9eafa4;border-radius:7px;padding:6px 9px;flex:1;min-width:160px"
              @input="setVerifyNote(item.key, ($event.target as HTMLInputElement).value)"
            />
            <button class="recon-btn" type="button" :data-testid="`submit-verify-${item.key}`" @click="onVerify(item)">提交核验</button>
            <span v-if="latestVerify(item.key)" class="badge" :class="latestVerify(item.key)?.result === '区间相符' ? 'badge-ok' : 'badge-warn'" :data-testid="`verify-record-${item.key}`">
              已核验：{{ latestVerify(item.key)?.result }}（{{ latestVerify(item.key)?.verifier }}）
            </span>
          </div>
        </article>
        <p v-if="!filteredDispatch.length" class="card-hint" data-testid="empty-dispatch">当前筛选下没有派工项；请先打开核对包或等待迟到读数到达。</p>
      </div>
    </section>

    <!-- 核账：逐项算回 -->
    <section class="recon-card" data-testid="reconcile-card">
      <div class="recon-card-head">
        <div>
          <h3>④ 核账：同包异常数由附带行逐项算回</h3>
          <p class="card-hint" style="margin-bottom:0">对每个打开的包重新执行确定性判定，声明异常数必须等于附带行算出的数量；每行都有判定留痕。</p>
        </div>
      </div>
      <div v-for="entry in reconState.inbox" :key="`recon-${entry.package.packageId}`" class="recon-item-card" :data-testid="`reconcile-${entry.package.packageId}`">
        <div class="recon-item-head">
          <p class="recon-item-title">
            <span class="mono">{{ entry.package.packageId }}</span>
            <span class="badge" :class="entry.package.countCheck.matched ? 'badge-ok' : 'badge-bad'">
              声明 {{ entry.package.anomalyCount }} · 算回 {{ entry.package.countCheck.recomputed }}
            </span>
            <span v-if="recomputeMap[entry.package.packageId]" class="badge" :class="recomputeMap[entry.package.packageId]!.matched ? 'badge-ok' : 'badge-bad'" data-testid="recompute-live">
              刚重算：{{ recomputeMap[entry.package.packageId]!.recomputed }} 项{{ recomputeMap[entry.package.packageId]!.matched ? '一致' : '不一致' }}
            </span>
          </p>
          <button class="recon-btn primary small" type="button" :data-testid="`recompute-${entry.package.packageId}`" @click="onRecompute(entry.package)">逐项算回</button>
        </div>
        <div class="recon-table-wrap" style="max-height:280px">
          <table class="recon-table" :data-testid="`count-rows-${entry.package.packageId}`">
            <thead><tr><th>抄表行</th><th>仪表</th><th>规则判定</th><th>区间 / 原因</th></tr></thead>
            <tbody>
              <tr v-for="c in entry.package.countCheck.perRow" :key="c.rowId" :data-testid="`count-row-${c.rowId}`">
                <td class="mono">{{ c.rowId }}</td>
                <td>{{ c.meterCode }}</td>
                <td><span class="badge" :class="c.derivedAbnormal ? 'badge-bad' : 'badge-muted'">{{ c.derivedAbnormal ? '异常' : '正常' }}</span></td>
                <td>{{ c.rangeLabel }} · {{ c.reason }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
      <p v-if="!reconState.inbox.length" class="card-hint">打开核对包后在此核账。</p>
    </section>

    <!-- 领取弹窗 -->
    <div v-if="claimTarget" class="modal-backdrop" data-testid="claim-modal" @click.self="claimTarget = null">
      <form class="modal" @submit.prevent="confirmClaim">
        <h3>领取复测任务</h3>
        <p class="card-hint">
          {{ claimTarget.anomaly.meterCode }} {{ claimTarget.anomaly.meterName }}
          （{{ claimTarget.anomaly.anomalyId }}，签发号 {{ claimTarget.signingNo }}）<br />
          异常区间 {{ claimTarget.anomaly.rangeLabel }}，读数 {{ claimTarget.anomaly.value }} {{ claimTarget.anomaly.unit }}。
          领取后将冻结该读数作为开单依据，并生成带签发号的领单。
        </p>
        <label class="create-field"><span>复测人（接班手机持有人）</span><input v-model="claimantName" data-testid="claimant-name" required /></label>
        <div class="page-actions">
          <button class="btn" type="button" @click="claimTarget = null">取消</button>
          <button class="btn primary" type="submit" data-testid="confirm-claim">确认领取并生成领单</button>
        </div>
      </form>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, reactive, ref } from 'vue'

import { SCENARIO } from '@/recon/seed'
import { claimStatusBadgeClass, kindBadgeClass, recomputePackage } from '@/recon/logic'
import type { DispatchItem } from '@/recon/logic'
import { reconState } from '@/recon/store'
import { showToast } from '@/recon/toast'
import {
  arriveLateReadings,
  claimLateRow,
  claimPackageItem,
  downloadClaimSlip,
  getDispatchItems,
  importLateReadingsFile,
  importPackageFile,
  openLocalPackage,
  submitVerification,
} from '@/recon/service'
import type { CountCheck, ReconPackage, VerifyRecord } from '@/recon/types'

const emit = defineEmits<{
  'open-package': [payload: { pkg: ReconPackage; anomalyId?: string | null; rowId?: string | null }]
}>()

const claimantName = ref<string>(SCENARIO.successor)
const kindFilter = ref<'all' | '原签' | '补签' | '迟到补达' | 'claimed' | 'pending'>('all')
const localPackageId = ref(reconState.packages[0]?.packageId ?? '')

const dispatch = computed<DispatchItem[]>(() => getDispatchItems())
const claimedCount = computed(() => dispatch.value.filter((i) => i.claim).length)
const verifiedCount = computed(() => reconState.claims.filter((c) => c.status === '已核验').length)

const filteredDispatch = computed<DispatchItem[]>(() => {
  switch (kindFilter.value) {
    case '原签':
    case '补签':
    case '迟到补达':
      return dispatch.value.filter((i) => i.signingKind === kindFilter.value)
    case 'claimed':
      return dispatch.value.filter((i) => i.claim)
    case 'pending':
      return dispatch.value.filter((i) => !i.claim)
    default:
      return dispatch.value
  }
})

// ── 打开文件 ──
async function onPackageFiles(event: Event) {
  const input = event.target as HTMLInputElement
  const files = Array.from(input.files ?? [])
  for (const file of files) {
    const res = await importPackageFile(file)
    showToast(res.message, !res.ok)
  }
  input.value = ''
}
function onLoadLocal() {
  const res = openLocalPackage(localPackageId.value)
  showToast(res.message, !res.ok)
}
function openPackage(pkg: ReconPackage) {
  emit('open-package', { pkg })
}
function scrollToReconcile(packageId: string) {
  document.getElementById(`reconcile-${packageId}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
}

// ── 迟到读数 ──
function onArriveLate() {
  const res = arriveLateReadings()
  showToast(res.message, !res.ok)
}
async function onLateFile(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return
  const res = await importLateReadingsFile(file)
  showToast(res.message, !res.ok)
  input.value = ''
}

// ── 领取 ──
const claimTarget = ref<DispatchItem | null>(null)
function openClaim(item: DispatchItem) {
  claimTarget.value = item
  claimantName.value = item.claim?.claimant ?? (claimantName.value || SCENARIO.successor)
}
function confirmClaim() {
  const item = claimTarget.value
  if (!item) return
  if (!claimantName.value.trim()) {
    showToast('请填写复测人姓名', true)
    return
  }
  const res = item.source === 'package' && item.packageId
    ? claimPackageItem({ packageId: item.packageId, anomalyId: item.anomaly.anomalyId, claimant: claimantName.value })
    : claimLateRow(item.anomaly.rowId, claimantName.value)
  showToast(res.message, !res.ok)
  if (res.ok) claimTarget.value = null
}
function onExportClaim(claimNo: string) {
  const res = downloadClaimSlip(claimNo)
  showToast(res.message, !res.ok)
}

/** 已领项始终指回所依据的文件（精确定位到异常与抄表行） */
function traceSource(item: DispatchItem) {
  const pkg = reconState.inbox.find((e) => e.package.packageId === item.packageId)?.package
    ?? reconState.packages.find((p) => p.packageId === item.packageId)
  if (!pkg) {
    showToast('未找到该笔所依据的核对包文件', true)
    return
  }
  emit('open-package', { pkg, anomalyId: item.anomaly.anomalyId, rowId: item.anomaly.rowId })
}
function traceLate(item: DispatchItem) {
  const arrival = reconState.lateArrivals.find((a) => a.arrivalId === item.arrivalId)
  showToast(`该笔依据迟到读数到达单 ${arrival?.arrivalId ?? item.arrivalId}：行 ${item.anomaly.rowId}，${item.anomaly.readAt} 由 ${item.anomaly.reader} 抄入`)
}

// ── 核验表单（非 v-model 映射，避免可选链类型问题） ──
const verifyResult = reactive<Record<string, string>>({})
const verifyVerifier = reactive<Record<string, string>>({})
const verifyNote = reactive<Record<string, string>>({})
function setVerifyResult(key: string, value: VerifyRecord['result']) {
  verifyResult[key] = value
}
function setVerifyVerifier(key: string, value: string) {
  verifyVerifier[key] = value
}
function setVerifyNote(key: string, value: string) {
  verifyNote[key] = value
}
function latestVerify(key: string): VerifyRecord | undefined {
  return reconState.verifications.find((v) => v.targetKey === key)
}
function onVerify(item: DispatchItem) {
  const res = submitVerification({
    targetKey: item.key,
    packageId: item.source === 'package' ? item.packageId : null,
    anomalyId: item.anomaly.anomalyId,
    signingNo: item.signingNo,
    signingKind: item.signingKind,
    meterCode: item.anomaly.meterCode,
    rangeLabel: item.anomaly.rangeLabel,
    result: (verifyResult[item.key] ?? '区间相符') as VerifyRecord['result'],
    verifier: verifyVerifier[item.key] ?? SCENARIO.verifier,
    note: verifyNote[item.key] ?? '',
  })
  showToast(res.message, !res.ok)
}

// ── 逐项算回 ──
const recomputeMap = ref<Record<string, CountCheck>>({})
function onRecompute(pkg: ReconPackage) {
  const check = recomputePackage(pkg)
  recomputeMap.value[pkg.packageId] = check
  showToast(
    check.matched
      ? `核账通过：包内声明 ${check.declared} 项异常，附带 ${pkg.rows.length} 行逐项算回 ${check.recomputed} 项，完全一致`
      : `核账不一致：声明 ${check.declared}，算回 ${check.recomputed}`,
    !check.matched,
  )
}
</script>
