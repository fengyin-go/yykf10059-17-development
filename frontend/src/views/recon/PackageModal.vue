<template>
  <div v-if="pkg" class="modal-backdrop recon-modal" data-testid="package-modal" @click.self="emit('close')">
    <div ref="modalEl" class="modal" role="dialog" aria-modal="true" :aria-label="`核对包明细 ${pkg.packageId}`">
      <div class="recon-card-head">
        <div>
          <h3 class="modal-title" :data-testid="`modal-title-${pkg.packageId}`">
            日报核对包 · {{ pkg.versionLabel }}
            <span class="badge" :class="pkg.correction ? 'badge-supplement' : 'badge-original'">
              {{ pkg.correction ? `更正补签版 ${pkg.correction.supplementarySigningNo}` : '原签版' }}
            </span>
          </h3>
          <p class="card-hint" style="margin: 4px 0 0">
            <span class="mono">{{ pkg.packageId }}</span> · 批号 <b data-testid="modal-batch-no">{{ pkg.batchNo }}</b>
            · 文件 {{ pkg.sourceFileName }}
          </p>
        </div>
        <div class="recon-actions">
          <button class="recon-btn primary" type="button" data-testid="download-modal-package" @click="download">
            下载此版本 JSON
          </button>
          <button class="recon-btn" type="button" data-testid="close-package-modal" @click="emit('close')">关闭</button>
        </div>
      </div>

      <div class="recon-notice info" data-testid="immutable-notice">
        封存原则：包送出后原签字、数值与抄表行配套可查；更正只追加新版本（{{ pkg.versionLabel }}），
        旧包 <span class="mono">{{ pkg.parentPackageId ?? '（首版）' }}</span> 不会被覆盖。
      </div>

      <div class="recon-grid">
        <div class="recon-kv"><span class="k">日报</span><span class="v">{{ pkg.reportNo }}</span></div>
        <div class="recon-kv"><span class="k">日期 / 班次</span><span class="v">{{ pkg.reportDate }} {{ pkg.shift }}</span></div>
        <div class="recon-kv"><span class="k">领班打包</span><span class="v">{{ pkg.foreman }}</span></div>
        <div class="recon-kv"><span class="k">封包时间</span><span class="v">{{ pkg.createdAt }}</span></div>
        <div class="recon-kv">
          <span class="k">异常数（声明 / 算回）</span>
          <span class="v" :data-testid="`modal-count-${pkg.packageId}`">
            {{ pkg.anomalyCount }} / {{ pkg.countCheck.recomputed }}
            <span class="badge" :class="pkg.countCheck.matched ? 'badge-ok' : 'badge-bad'">
              {{ pkg.countCheck.matched ? '逐项算回一致' : '不一致' }}
            </span>
          </span>
        </div>
        <div class="recon-kv"><span class="k">内容摘要</span><span class="v mono" style="font-size:12px">{{ pkg.contentDigest.slice(0, 16) }}</span></div>
      </div>

      <!-- 签字凭证 -->
      <section class="modal-section" data-testid="pkg-signatures">
        <h4>原签字 / 补签凭证（签字与内容摘要配套）</h4>
        <div class="recon-table-wrap">
          <table class="recon-table">
            <thead>
              <tr><th>签发号</th><th>签别</th><th>签字人 / 角色</th><th>签字时间</th><th>签字</th><th>签发摘要</th></tr>
            </thead>
            <tbody>
              <tr v-for="sig in pkg.signatures" :key="sig.signingNo" :data-testid="`signature-${sig.signingNo}`">
                <td class="mono">{{ sig.signingNo }}</td>
                <td><span class="badge" :class="kindBadge(sig.kind)">{{ sig.kind }}</span></td>
                <td>{{ sig.signer }} · {{ sig.role }}</td>
                <td class="mono">{{ sig.signedAt }}</td>
                <td style="font-family: cursive; font-size: 16px; font-weight: 700">{{ sig.signatureText }}</td>
                <td class="mono">{{ sig.digest.slice(0, 12) }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <!-- 更正 diff -->
      <section v-if="pkg.correction" class="modal-section" data-testid="pkg-correction">
        <h4>更正单 {{ pkg.correction.correctionNo }}：行变化单独列示（办理人 {{ pkg.correction.operator }}）</h4>
        <p class="card-hint">更正原因：{{ pkg.correction.reason }}</p>
        <div class="recon-diff-cols">
          <div class="recon-diff-col" data-testid="modal-correction-added">
            <h5><span class="badge badge-ok">新增 {{ pkg.correction.added.length }}</span></h5>
            <div v-for="c in pkg.correction.added" :key="c.changeId" class="recon-diff-entry">
              <b class="mono">{{ c.rowId }}</b> {{ c.meterCode }} {{ c.meterName }}<br />
              新值：{{ c.after?.value }} {{ c.after?.unit }}（上限 {{ c.after?.upperLimit ?? '—' }}）<br />
              原因：{{ c.reason }}
            </div>
            <p v-if="!pkg.correction.added.length" class="card-hint">无新增行</p>
          </div>
          <div class="recon-diff-col" data-testid="modal-correction-withdrawn">
            <h5><span class="badge badge-bad">撤回 {{ pkg.correction.withdrawn.length }}</span></h5>
            <div v-for="c in pkg.correction.withdrawn" :key="c.changeId" class="recon-diff-entry">
              <b class="mono">{{ c.rowId }}</b> {{ c.meterCode }} {{ c.meterName }}<br />
              原读数：{{ c.before?.value }} {{ c.before?.unit }} → 行状态「已撤回」<br />
              原因：{{ c.reason }}
            </div>
            <p v-if="!pkg.correction.withdrawn.length" class="card-hint">无撤回行</p>
          </div>
          <div class="recon-diff-col" data-testid="modal-correction-revised">
            <h5><span class="badge badge-warn">修订 {{ pkg.correction.revised.length }}</span></h5>
            <div v-for="c in pkg.correction.revised" :key="c.changeId" class="recon-diff-entry">
              <b class="mono">{{ c.rowId }}</b> {{ c.meterCode }} {{ c.meterName }}<br />
              {{ c.before?.value }} {{ c.before?.unit }} → <b>{{ c.after?.value }} {{ c.after?.unit }}</b>
              （上限 {{ c.before?.upperLimit }} → {{ c.after?.upperLimit }}）<br />
              原因：{{ c.reason }}
            </div>
            <p v-if="!pkg.correction.revised.length" class="card-hint">无修订行</p>
          </div>
        </div>
      </section>

      <!-- 异常与抄表依据 -->
      <section class="modal-section" data-testid="pkg-anomalies">
        <h4>异常项与抄表依据（{{ pkg.anomalies.length }} 项，每项指回原始行）</h4>
        <div class="recon-table-wrap">
          <table class="recon-table">
            <thead>
              <tr><th>异常号</th><th>签别 / 签发号</th><th>仪表</th><th>异常区间</th><th>读数 / 阈值</th><th>依据抄表行</th><th>抄表时间 / 抄表人</th></tr>
            </thead>
            <tbody>
              <tr
                v-for="a in pkg.anomalies"
                :key="a.anomalyId"
                :id="`pkg-anomaly-${a.anomalyId}`"
                :class="{ 'highlight-row': highlightAnomalyId === a.anomalyId }"
                :data-testid="`modal-anomaly-${a.anomalyId}`"
              >
                <td class="mono">{{ a.anomalyId }}</td>
                <td>
                  <span class="badge" :class="kindBadge(a.signingKind)">{{ a.signingKind }}</span>
                  <div class="mono" style="margin-top:2px">{{ a.signingNo }}</div>
                </td>
                <td>{{ a.meterCode }}<br /><span style="color:#50665e;font-size:12px">{{ a.meterName }} · {{ a.area }}</span></td>
                <td>{{ a.rangeLabel }}<br /><span style="color:#50665e;font-size:12px">{{ a.reason }}</span></td>
                <td><span class="num">{{ a.value }}</span> {{ a.unit }}<br /><span style="color:#50665e;font-size:12px">上限 {{ a.upperLimit ?? '—' }}</span></td>
                <td><button class="recon-link-btn mono" type="button" @click="scrollToRow(a.rowId)">{{ a.rowId }}</button></td>
                <td class="mono" style="font-size:12px">{{ a.readAt }}<br />{{ a.reader }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <!-- 逐项算回 -->
      <section class="modal-section" data-testid="pkg-countcheck">
        <h4>同包异常数逐项算回（附带行 → 规则判定 → 异常数）</h4>
        <div class="recon-table-wrap" style="max-height: 260px">
          <table class="recon-table">
            <thead>
              <tr><th>抄表行</th><th>仪表</th><th>判定结果</th><th>区间 / 说明</th></tr>
            </thead>
            <tbody>
              <tr v-for="c in pkg.countCheck.perRow" :key="c.rowId" :data-testid="`count-row-${c.rowId}`">
                <td class="mono">{{ c.rowId }}</td>
                <td>{{ c.meterCode }}</td>
                <td>
                  <span class="badge" :class="c.derivedAbnormal ? 'badge-bad' : 'badge-muted'">
                    {{ c.derivedAbnormal ? '算为异常' : '正常' }}
                  </span>
                </td>
                <td>{{ c.rangeLabel }} — {{ c.reason }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <!-- 原始抄表行 -->
      <section class="modal-section" data-testid="pkg-rows">
        <h4>附带原始抄表行（{{ pkg.rows.length }} 行，签字 / 数值 / 行配套查回）</h4>
        <div class="recon-table-wrap" style="max-height: 300px">
          <table class="recon-table">
            <thead>
              <tr><th>行号</th><th>抄表时间</th><th>仪表编号</th><th>仪表名称</th><th>读数</th><th>上限</th><th>抄表人</th><th>状态</th></tr>
            </thead>
            <tbody>
              <tr
                v-for="r in pkg.rows"
                :key="r.rowId"
                :id="`pkg-row-${r.rowId}`"
                :class="{ 'highlight-row': highlightRowId === r.rowId }"
                :data-testid="`modal-row-${r.rowId}`"
              >
                <td class="mono">{{ r.rowId }}<div v-if="r.rowVersion > 1" style="font-size:11px;color:#ab6e29">v{{ r.rowVersion }}</div></td>
                <td class="mono">{{ r.readAt }}</td>
                <td>{{ r.meterCode }}</td>
                <td>{{ r.meterName }}<br /><span style="color:#50665e;font-size:12px">{{ r.area }}</span></td>
                <td class="num">{{ r.value }} {{ r.unit }}</td>
                <td>{{ r.upperLimit ?? '—' }}</td>
                <td>{{ r.reader }}</td>
                <td><span class="badge" :class="rowStateBadge(r.state)">{{ r.state }}</span></td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
    </div>
  </div>
</template>

<script setup lang="ts">
import { nextTick, onMounted, ref, watch } from 'vue'

import { downloadPackage } from '@/recon/service'
import type { AnomalyItem, MeterRow, ReconPackage, SigningKind } from '@/recon/types'

const props = defineProps<{
  pkg: ReconPackage | null
  highlightAnomalyId?: string | null
  highlightRowId?: string | null
}>()
const emit = defineEmits<{ close: [] }>()

const modalEl = ref<HTMLElement | null>(null)

function kindBadge(kind: SigningKind | AnomalyItem['signingKind']): string {
  if (kind === '原签') return 'badge-original'
  if (kind === '补签') return 'badge-supplement'
  return 'badge-late'
}

function rowStateBadge(state: MeterRow['state']): string {
  if (state === '已撤回') return 'badge-bad'
  if (state === '迟到') return 'badge-warn'
  return 'badge-ok'
}

function download() {
  if (props.pkg) downloadPackage(props.pkg)
}

function scrollToRow(rowId: string) {
  const el = document.getElementById(`pkg-row-${rowId}`)
  el?.scrollIntoView({ behavior: 'smooth', block: 'center' })
}

function scrollToHighlight() {
  if (!props.pkg) return
  void nextTick(() => {
    const id = props.highlightRowId ?? (props.highlightAnomalyId ? `pkg-anomaly-${props.highlightAnomalyId}` : null)
    if (!id) return
    const el = document.getElementById(id)
    el?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  })
}

onMounted(scrollToHighlight)
watch(() => [props.pkg?.packageId, props.highlightAnomalyId, props.highlightRowId], scrollToHighlight)
</script>
