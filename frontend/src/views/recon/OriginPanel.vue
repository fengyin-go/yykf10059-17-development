<template>
  <div class="origin-panel" data-testid="origin-panel">
    <!-- 概要 -->
    <div class="stat-row" data-testid="origin-summary">
      <article class="stat-card"><span class="stat-label">夜班日报</span><strong class="stat-value" style="font-size:18px">{{ reconState.reportNo }}</strong></article>
      <article class="stat-card"><span class="stat-label">原始抄表行</span><strong class="stat-value">{{ reconState.rows.length }}</strong></article>
      <article class="stat-card"><span class="stat-label">异常签发（原签/补签）</span><strong class="stat-value">{{ reconState.signings.length }}</strong></article>
      <article class="stat-card"><span class="stat-label">封存包版本</span><strong class="stat-value">{{ reconState.packages.length }}</strong></article>
      <article class="stat-card"><span class="stat-label">已领取复测</span><strong class="stat-value">{{ reconState.claims.length }}</strong></article>
    </div>

    <!-- 原始抄表行 -->
    <section class="recon-card" data-testid="rows-card">
      <div class="recon-card-head">
        <div>
          <h3>① 领班打包原始抄表行</h3>
          <p class="card-hint" style="margin-bottom:0">每行带仪表、读数、阈值、抄表时间与抄表人；异常由阈值规则逐项算回，是每个异常的抄表依据。三笔迟到行（{{ lateRows.length }}）已在台账但未进入已送出的包。</p>
        </div>
        <div class="recon-actions">
          <button class="recon-btn" type="button" data-testid="load-reading-module" @click="loadFromModule">从读数抄表模块载入</button>
          <button class="recon-btn primary" type="button" data-testid="add-row" @click="openAddRow">登记抄表行</button>
        </div>
      </div>
      <div class="recon-table-wrap">
        <table class="recon-table">
          <thead>
            <tr><th>行号</th><th>抄表时间</th><th>仪表编号</th><th>仪表 / 区域</th><th>读数</th><th>异常上限</th><th>判定</th><th>抄表人</th><th>状态</th></tr>
          </thead>
          <tbody>
            <tr v-for="r in reconState.rows" :key="r.rowId" :data-testid="`origin-row-${r.rowId}`" :data-state="r.state">
              <td class="mono">{{ r.rowId }}</td>
              <td class="mono">{{ r.readAt }}</td>
              <td>{{ r.meterCode }}</td>
              <td>{{ r.meterName }}<br /><span style="color:#50665e;font-size:12px">{{ r.area }}</span></td>
              <td><span class="num">{{ r.value }}</span> {{ r.unit }}</td>
              <td>{{ r.upperLimit ?? '—' }}</td>
              <td><span class="badge" :class="evaluateRow(r).abnormal ? 'badge-bad' : 'badge-muted'">{{ evaluateRow(r).abnormal ? '异常' : '正常' }}</span></td>
              <td>{{ r.reader }}</td>
              <td><span class="badge" :class="rowStateBadge(r.state)">{{ r.state }}</span></td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <!-- 签发与打包 -->
    <section class="recon-card" data-testid="signing-card">
      <div class="recon-card-head">
        <div>
          <h3>② 异常签发与批次打包</h3>
          <p class="card-hint" style="margin-bottom:0">一次签发对应一个批号；重复导出同次签发只保留同一批号与同一包。打包分阶段落盘，中断后可按原批次恢复。</p>
        </div>
        <button class="recon-btn primary" type="button" data-testid="new-signing" @click="openSigning">办理新签发并打包</button>
      </div>

      <div class="recon-table-wrap" style="margin-bottom:14px">
        <table class="recon-table" data-testid="signing-list">
          <thead>
            <tr><th>签发号</th><th>签别</th><th>批号</th><th>签发人 / 时间</th><th>采信行</th><th>异常数</th><th>关联包</th></tr>
          </thead>
          <tbody>
            <tr v-for="s in reconState.signings" :key="s.signingNo" :data-testid="`signing-row-${s.signingNo}`">
              <td class="mono"><b>{{ s.signingNo }}</b></td>
              <td><span class="badge" :class="kindBadge(s.kind)">{{ s.kind }}</span><div v-if="s.correctionNo" style="font-size:11px;color:#8a4b0f">{{ s.correctionNo }}</div></td>
              <td class="mono">{{ s.batchNo }}</td>
              <td>{{ s.signer }}<br /><span class="mono" style="font-size:12px;color:#50665e">{{ s.signedAt }}</span></td>
              <td>{{ s.rowIds.length }} 行</td>
              <td><span class="num">{{ s.anomalyIds.length }}</span> 项</td>
              <td>
                <button
                  v-for="p in packagesOfSigning(s)"
                  :key="p.packageId"
                  class="recon-link-btn"
                  type="button"
                  :data-testid="`signing-package-${p.packageId}`"
                  @click="emit('open-package', { pkg: p })"
                >{{ p.packageId }}（{{ p.versionLabel }}）</button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <h4 style="margin:6px 0 8px;font-size:14px;color:#344e40">打包批次（中断恢复 / 重复导出同批号）</h4>
      <div data-testid="pack-jobs">
        <div v-for="job in reconState.packJobs" :key="job.jobId" class="recon-item-card" :data-testid="`pack-job-${job.batchNo}`">
          <div class="recon-item-head">
            <div>
              <p class="recon-item-title">批号 <span class="mono">{{ job.batchNo }}</span>
                <span class="badge" :class="jobStatusBadge(job.status)">{{ jobStatusText(job) }}</span>
              </p>
              <div class="recon-source-ref">签发号 <span class="mono">{{ job.signingNo }}</span> · 包 <span class="mono">{{ job.packageId }}</span> · 更新于 {{ job.updatedAt }}</div>
            </div>
            <div class="recon-actions">
              <button v-if="job.status === 'packing'" class="recon-btn danger small" type="button" data-testid="pack-interrupt" @click="onInterrupt(job.batchNo)">中断打包</button>
              <button v-if="job.status === 'interrupted'" class="recon-btn amber small" type="button" :data-testid="`resume-pack-${job.batchNo}`" @click="onResume(job.batchNo)">恢复原批次</button>
              <button v-if="job.status === 'interrupted'" class="recon-btn primary small" type="button" data-testid="resume-pack" @click="onResume(job.batchNo)">恢复原批次</button>
              <button v-if="job.status === 'done'" class="recon-btn small" type="button" @click="viewJobPackage(job)">查看包</button>
              <button v-if="job.status === 'done'" class="recon-btn primary small" type="button" :data-testid="`export-job-${job.batchNo}`" @click="exportJob(job)">重复导出（同批号）</button>
            </div>
          </div>
          <div class="recon-progress" :aria-valuenow="job.stageIndex" role="progressbar"><i :style="{ width: `${(job.stageIndex / job.totalStages) * 100}%` }"></i></div>
          <pre class="recon-stage-log">{{ job.log.join('\n') }}</pre>
        </div>
      </div>
    </section>

    <!-- 更正办理 -->
    <section class="recon-card" data-testid="correction-panel">
      <div class="recon-card-head">
        <div>
          <h3>③ 更正办理（新增 / 撤回 / 修订分行列示 → 补签新版本）</h3>
          <p class="card-hint" style="margin-bottom:0">选择一个已送出的包版本，登记行级更正；提交后生成更正单与补签号、新包版本，旧包原样保留，现场可同时核验原签与补签区间。</p>
        </div>
      </div>

      <div class="recon-form-grid">
        <label class="recon-field">
          <span>目标包版本</span>
          <select v-model="correctionTargetId" data-testid="correction-target" @change="onTargetChange">
            <option v-for="p in reconState.packages" :key="p.packageId" :value="p.packageId">
              {{ p.packageId }} · {{ p.versionLabel }} · 批号 {{ p.batchNo }}
            </option>
          </select>
        </label>
        <label class="recon-field">
          <span>办理人</span>
          <input v-model="correctionOperator" data-testid="correction-operator" placeholder="赵岗" />
        </label>
        <label class="recon-field" style="grid-column: 1 / -1">
          <span>更正事由（整单）</span>
          <textarea v-model="correctionReason" data-testid="correction-reason" placeholder="例如：复核发现一笔压力表读数应修订，一笔流量行撤回，另补采一笔液位行"></textarea>
        </label>
      </div>

      <div class="recon-notice info" data-testid="correction-editor">
        <div class="recon-form-grid" style="margin-top:0">
          <label class="recon-field">
            <span>变更类型</span>
            <select v-model="changeKind" data-testid="change-kind">
              <option value="新增">新增行</option>
              <option value="撤回">撤回行</option>
              <option value="修订">修订行</option>
            </select>
          </label>
          <label class="recon-field" v-if="changeKind !== '新增'">
            <span>被变更行</span>
            <select v-model="changeRowId" data-testid="change-row" @change="prefillFromRow">
              <option v-for="r in targetPackage?.rows ?? []" :key="r.rowId" :value="r.rowId">
                {{ r.rowId }} · {{ r.meterCode }} · {{ r.meterName }}（{{ r.value }}{{ r.unit }}）
              </option>
            </select>
          </label>
          <label class="recon-field" v-else>
            <span>新行号</span>
            <input v-model="newRowId" data-testid="change-new-row-id" :placeholder="suggestedNewRowId" />
          </label>
          <label class="recon-field">
            <span>仪表编号</span>
            <input v-model="changeMeterCode" data-testid="change-meter-code" />
          </label>
          <label class="recon-field">
            <span>仪表名称</span>
            <input v-model="changeMeterName" data-testid="change-meter-name" />
          </label>
          <label class="recon-field">
            <span>读数</span>
            <input v-model="changeValue" data-testid="change-value" inputmode="decimal" />
          </label>
          <label class="recon-field">
            <span>单位</span>
            <input v-model="changeUnit" data-testid="change-unit" />
          </label>
          <label class="recon-field">
            <span>异常上限（留空=无阈值）</span>
            <input v-model="changeUpper" data-testid="change-upper" inputmode="decimal" />
          </label>
          <label class="recon-field">
            <span>抄表时间</span>
            <input v-model="changeReadAt" data-testid="change-read-at" placeholder="2026-12-08 09:20" />
          </label>
          <label class="recon-field">
            <span>抄表人</span>
            <input v-model="changeReader" data-testid="change-reader" />
          </label>
          <label class="recon-field" style="grid-column: 1 / -1">
            <span>该条更正原因</span>
            <input v-model="changeReason" data-testid="change-reason" placeholder="例如：现场复抄确认读数应为 0.78" />
          </label>
        </div>
        <div class="recon-actions" style="margin-top:10px">
          <button class="recon-btn" type="button" data-testid="add-change" @click="addDraft">加入更正条目</button>
          <button class="recon-btn primary" type="button" data-testid="submit-correction" :disabled="correctionBusy" @click="submitCorrection">
            {{ correctionBusy ? '办理中…' : '提交更正并生成补签包' }}
          </button>
        </div>
      </div>

      <div v-if="draftEntries.length" class="recon-diff-cols" data-testid="correction-draft-list" style="margin:10px 0">
        <div v-for="entry in draftEntries" :key="entry.uid" class="recon-diff-col">
          <h5><span class="badge" :class="changeBadge(entry.draft.kind)">{{ entry.draft.kind }}</span> {{ entry.draft.rowId }}</h5>
          <div class="recon-diff-entry">{{ entry.draft.meterCode }} {{ entry.draft.meterName }}<br />{{ entry.draft.reason }}</div>
          <button class="recon-link-btn" type="button" data-testid="remove-draft" @click="removeDraft(entry.uid)">移除</button>
        </div>
      </div>

      <h4 style="margin:14px 0 8px;font-size:14px;color:#344e40">更正记录（新增 / 撤回 / 修订分开列示）</h4>
      <div v-for="c in [...reconState.corrections].reverse()" :key="c.correctionNo" class="recon-item-card" :data-testid="`correction-item-${c.correctionNo}`">
        <div class="recon-item-head">
          <p class="recon-item-title">{{ c.correctionNo }} → 补签 <span class="mono">{{ c.supplementarySigningNo }}</span>
            <span class="badge badge-supplement">新版本 {{ c.newPackageId }}</span>
          </p>
          <span class="recon-source-ref">{{ c.operator }} · {{ c.createdAt }} · 基于 {{ c.basePackageId }}</span>
        </div>
        <p class="card-hint">{{ c.reason }}</p>
        <div class="recon-diff-cols">
          <div class="recon-diff-col" :data-testid="`correction-added-${c.correctionNo}`">
            <h5><span class="badge badge-ok">新增 {{ c.added.length }}</span></h5>
            <div v-for="ch in c.added" :key="ch.changeId" class="recon-diff-entry"><b class="mono">{{ ch.rowId }}</b> {{ ch.meterCode }}：{{ ch.after?.value }}{{ ch.after?.unit }} — {{ ch.reason }}</div>
            <p v-if="!c.added.length" class="card-hint">无</p>
          </div>
          <div class="recon-diff-col" :data-testid="`correction-withdrawn-${c.correctionNo}`">
            <h5><span class="badge badge-bad">撤回 {{ c.withdrawn.length }}</span></h5>
            <div v-for="ch in c.withdrawn" :key="ch.changeId" class="recon-diff-entry"><b class="mono">{{ ch.rowId }}</b> {{ ch.meterCode }}：原 {{ ch.before?.value }}{{ ch.before?.unit }} — {{ ch.reason }}</div>
            <p v-if="!c.withdrawn.length" class="card-hint">无</p>
          </div>
          <div class="recon-diff-col" :data-testid="`correction-revised-${c.correctionNo}`">
            <h5><span class="badge badge-warn">修订 {{ c.revised.length }}</span></h5>
            <div v-for="ch in c.revised" :key="ch.changeId" class="recon-diff-entry"><b class="mono">{{ ch.rowId }}</b> {{ ch.meterCode }}：{{ ch.before?.value }} → <b>{{ ch.after?.value }}</b> {{ ch.after?.unit }} — {{ ch.reason }}</div>
            <p v-if="!c.revised.length" class="card-hint">无</p>
          </div>
        </div>
      </div>
      <p v-if="!reconState.corrections.length" class="card-hint" data-testid="no-corrections">暂无更正办理记录；可在上方登记第一条行级更正。</p>
    </section>

    <!-- 包档案 -->
    <section class="recon-card" data-testid="package-archive">
      <div class="recon-card-head">
        <div>
          <h3>④ 签发包档案（送出后配套查回，换版不覆盖）</h3>
          <p class="card-hint" style="margin-bottom:0">每个版本都是独立不可变记录：原签字、数值、抄表行、算回结果配套保存；可下载文件或直接载入接班核对台。</p>
        </div>
      </div>
      <div v-for="p in [...reconState.packages].reverse()" :key="p.packageId" class="recon-item-card" :data-testid="`package-card-${p.packageId}`">
        <div class="recon-item-head">
          <div>
            <p class="recon-item-title">
              <span class="mono">{{ p.packageId }}</span>
              <span class="badge" :class="p.correction ? 'badge-supplement' : 'badge-original'">{{ p.versionLabel }}{{ p.correction ? ' · 补签版' : ' · 原签版' }}</span>
              <span class="badge" :class="p.countCheck.matched ? 'badge-ok' : 'badge-bad'">异常 {{ p.anomalyCount }} = 算回 {{ p.countCheck.recomputed }}</span>
            </p>
            <div class="recon-source-ref">
              批号 <b class="mono">{{ p.batchNo }}</b> · 文件 {{ p.sourceFileName }} · 封包 {{ p.createdAt }} · 领班 {{ p.foreman }}
              <template v-if="p.parentPackageId"> · 上一版 <span class="mono">{{ p.parentPackageId }}</span>（旧包仍在档案中）</template>
            </div>
          </div>
          <div class="recon-actions">
            <button class="recon-btn small" type="button" :data-testid="`view-package-${p.packageId}`" @click="emit('open-package', { pkg: p })">查看配套明细</button>
            <button class="recon-btn primary small" type="button" :data-testid="`export-package-${p.packageId}`" @click="exportPkg(p)">导出核对包文件</button>
            <button class="recon-btn amber small" type="button" :data-testid="`send-to-check-${p.packageId}`" @click="sendToCheck(p)">载入接班核对台</button>
          </div>
        </div>
        <div class="recon-evidence">
          <span v-for="s in p.signatures" :key="s.signingNo">
            <span class="badge" :class="kindBadge(s.kind)">{{ s.kind }}</span>
            <b class="mono">{{ s.signingNo }}</b> · {{ s.signer }} 签字于 {{ s.signedAt }}
          </span>
        </div>
      </div>
    </section>

    <!-- 领单交回 + 复测清单 -->
    <section class="recon-card" data-testid="slip-panel">
      <div class="recon-card-head">
        <div>
          <h3>⑤ 领单交回与复测清单回写</h3>
          <p class="card-hint" style="margin-bottom:0">接班复测人领取后导出带签发号的领单；原班在此导入领单文件完成交回登记，复测清单（通用模块 <RouterLink to="/recheck">/recheck</RouterLink>）随签发与领取实时回写。</p>
        </div>
        <div class="recon-actions">
          <label class="recon-btn primary recon-file-input" data-testid="import-claim-slip-btn">
            导入接班领单（交回）
            <input type="file" accept="application/json,.json" data-testid="import-claim-slip" @change="onSlipFile" />
          </label>
          <button class="recon-btn" type="button" data-testid="refresh-recheck" @click="loadRecheck">刷新复测清单</button>
          <button class="recon-btn danger" type="button" data-testid="reset-recon" @click="onReset">重置演示数据</button>
        </div>
      </div>
      <div class="recon-table-wrap">
        <table class="recon-table" data-testid="recheck-table">
          <thead>
            <tr><th>领单号</th><th>签发号</th><th>批号</th><th>异常编号</th><th>仪表</th><th>异常区间</th><th>开单读数</th><th>依据文件</th><th>复测人</th><th>状态</th></tr>
          </thead>
          <tbody>
            <tr v-for="row in recheckRows" :key="String(row.id)" :data-testid="`recheck-row-${row.id}`">
              <td class="mono">{{ row['领单号'] ?? '—' }}</td>
              <td class="mono">{{ row['签发号'] ?? '—' }}</td>
              <td class="mono">{{ row['批号'] ?? '—' }}</td>
              <td class="mono">{{ row['异常编号'] ?? '—' }}</td>
              <td>{{ row['仪表编号'] }}<br /><span style="color:#50665e;font-size:12px">{{ row['仪表名称'] }}</span></td>
              <td>{{ row['异常区间'] ?? '—' }}</td>
              <td class="num">{{ row['开单读数'] }} {{ row['计量单位'] }}</td>
              <td style="max-width:220px;word-break:break-all;font-size:12px">{{ row['依据文件'] ?? '—' }}</td>
              <td>{{ row['复测人'] ?? '—' }}</td>
              <td><span class="badge" :class="recheckStatusBadge(String(row.status))">{{ row.status }}</span></td>
            </tr>
            <tr v-if="!recheckRows.length"><td colspan="10" class="empty-state">复测清单为空</td></tr>
          </tbody>
        </table>
      </div>
    </section>

    <!-- 登记抄表行弹窗 -->
    <div v-if="showAddRow" class="modal-backdrop" data-testid="add-row-modal" @click.self="showAddRow = false">
      <form class="modal" @submit.prevent="submitAddRow">
        <h3>登记原始抄表行</h3>
        <div class="recon-form-grid">
          <label class="create-field"><span>抄表时间 *</span><input v-model="rowForm.readAt" data-testid="new-row-read-at" placeholder="2026-12-08 09:30" required /></label>
          <label class="create-field"><span>仪表编号 *</span><input v-model="rowForm.meterCode" data-testid="new-row-meter-code" required /></label>
          <label class="create-field"><span>仪表名称</span><input v-model="rowForm.meterName" data-testid="new-row-meter-name" /></label>
          <label class="create-field"><span>区域 / 工位</span><input v-model="rowForm.area" data-testid="new-row-area" /></label>
          <label class="create-field"><span>当前读数 *</span><input v-model="rowForm.value" data-testid="new-row-value" inputmode="decimal" required /></label>
          <label class="create-field"><span>计量单位</span><input v-model="rowForm.unit" data-testid="new-row-unit" placeholder="MPa / ℃ / %" /></label>
          <label class="create-field"><span>异常上限</span><input v-model="rowForm.upperLimit" data-testid="new-row-upper-limit" inputmode="decimal" /></label>
          <label class="create-field"><span>抄表人</span><input v-model="rowForm.reader" data-testid="new-row-reader" /></label>
        </div>
        <div class="page-actions" style="margin-top:14px">
          <button class="btn" type="button" @click="showAddRow = false">取消</button>
          <button class="btn primary" type="submit" data-testid="submit-new-row">确认登记</button>
        </div>
      </form>
    </div>

    <!-- 新签发弹窗 -->
    <div v-if="showSigning" class="modal-backdrop" data-testid="signing-modal" @click.self="showSigning = false">
      <form class="modal" style="width:min(760px,100%)" @submit.prevent="submitSigning">
        <h3>办理新签发并打包</h3>
        <p class="card-hint">勾选本次签发采信的原始抄表行；系统按行逐项算回异常、签字封包，并生成稳定批号。</p>
        <div class="recon-form-grid">
          <label class="create-field"><span>签发人（领班签字）</span><input v-model="signer" data-testid="signer-name" /></label>
          <label class="create-field" style="grid-column:1/-1"><span>签发说明</span><input v-model="signingNote" data-testid="signing-note" placeholder="例如：白班补充签发" /></label>
        </div>
        <div class="recon-table-wrap" style="max-height:320px;margin:10px 0">
          <table class="recon-table">
            <thead><tr><th style="width:40px">选</th><th>行号</th><th>仪表</th><th>读数</th><th>判定</th><th>打包状态</th></tr></thead>
            <tbody>
              <tr v-for="r in reconState.rows" :key="r.rowId">
                <td><input type="checkbox" :value="r.rowId" v-model="pickedRows" :data-testid="`signing-row-pick-${r.rowId}`" :disabled="usedRowIds.has(r.rowId) || r.state === '已撤回'" /></td>
                <td class="mono">{{ r.rowId }}</td>
                <td>{{ r.meterCode }} {{ r.meterName }}</td>
                <td class="num">{{ r.value }} {{ r.unit }}</td>
                <td><span class="badge" :class="evaluateRow(r).abnormal ? 'badge-bad' : 'badge-muted'">{{ evaluateRow(r).abnormal ? '异常' : '正常' }}</span></td>
                <td><span class="badge" :class="usedRowIds.has(r.rowId) ? 'badge-muted' : 'badge-ok'">{{ usedRowIds.has(r.rowId) ? '已入包' : '待打包' }}</span></td>
              </tr>
            </tbody>
          </table>
        </div>
        <div class="page-actions">
          <button class="btn" type="button" @click="showSigning = false">取消</button>
          <button class="btn primary" type="submit" data-testid="submit-signing">签发并打包</button>
        </div>
      </form>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'

import type { EntryRow } from '@/data/types'
import { evaluateRow, kindBadgeClass as kindBadge, rowStateBadgeClass as rowStateBadge } from '@/recon/logic'
import { reconState } from '@/recon/store'
import { showToast } from '@/recon/toast'
import {
  downloadPackage,
  getRecheckRows,
  importClaimSlipFile,
  interruptPack,
  loadRowsFromReadingModule,
  addMeterRow,
  createSigningPack,
  openLocalPackage,
  recoverStalePackJobs,
  resetDemo,
  resumePack,
  submitCorrection as submitCorrectionService,
  mirrorRecheck,
} from '@/recon/service'
import type { CorrectionDraft } from '@/recon/logic'
import type { PackJob, ReconPackage, Signing } from '@/recon/types'

type OpenPackagePayload = { pkg: ReconPackage; anomalyId?: string | null; rowId?: string | null }

const emit = defineEmits<{
  'open-package': [payload: OpenPackagePayload]
  'switch-mode': [mode: 'check']
}>()

const lateRows = computed(() => reconState.rows.filter((r) => r.state === '迟到'))
const usedRowIds = computed(() => new Set(reconState.packages.flatMap((p) => p.rows.map((r) => r.rowId))))

function packagesOfSigning(s: Signing): ReconPackage[] {
  return reconState.packages.filter((p) => p.signings.some((ps) => ps.signingNo === s.signingNo))
}

function jobStatusBadge(status: PackJob['status']): string {
  if (status === 'done') return 'badge-ok'
  if (status === 'interrupted') return 'badge-warn'
  return 'badge-original'
}
function jobStatusText(job: PackJob): string {
  if (job.status === 'done') return '已完成'
  if (job.status === 'interrupted') return '已中断（可恢复）'
  return `打包中 ${job.stageIndex}/${job.totalStages}`
}
function recheckStatusBadge(status: string): string {
  if (status === '已核验') return 'badge-ok'
  if (status === '已交回') return 'badge-original'
  if (status === '已领取') return 'badge-warn'
  if (status === '已撤回') return 'badge-bad'
  return 'badge-muted'
}

function exportPkg(p: ReconPackage) {
  downloadPackage(p)
  showToast(`已导出 ${p.sourceFileName}；同次签发重复导出批号仍为 ${p.batchNo}`)
}
function exportJob(job: PackJob) {
  const pkg = reconState.packages.find((p) => p.packageId === job.packageId)
  if (pkg) exportPkg(pkg)
}
function viewJobPackage(job: PackJob) {
  const pkg = reconState.packages.find((p) => p.packageId === job.packageId)
  if (pkg) emit('open-package', { pkg })
}
function sendToCheck(p: ReconPackage) {
  const res = openLocalPackage(p.packageId)
  showToast(res.message, !res.ok)
  if (res.ok) emit('switch-mode', 'check')
}

async function onInterrupt(batchNo: string) {
  const res = interruptPack(batchNo)
  showToast(res.message, !res.ok)
}
const resuming = ref<string | null>(null)
async function onResume(batchNo: string) {
  resuming.value = batchNo
  try {
    const res = await resumePack(batchNo)
    showToast(res.message, !res.ok)
    if (res.ok) await loadRecheck()
  } finally {
    resuming.value = null
  }
}

// ── 登记抄表行 ──
const showAddRow = ref(false)
const emptyRowForm = () => ({ readAt: '', meterCode: '', meterName: '', area: '', value: '', unit: '', upperLimit: '', reader: reconState.reader })
const rowForm = reactive(emptyRowForm())
function openAddRow() {
  Object.assign(rowForm, emptyRowForm(), { readAt: new Date().toLocaleString('zh-CN', { hour12: false }).replace(/\//g, '-') })
  showAddRow.value = true
}
function submitAddRow() {
  const res = addMeterRow({
    readAt: rowForm.readAt,
    meterCode: rowForm.meterCode,
    meterName: rowForm.meterName,
    area: rowForm.area,
    value: rowForm.value,
    unit: rowForm.unit,
    upperLimit: rowForm.upperLimit === '' ? null : Number(rowForm.upperLimit),
    lowerLimit: null,
    reader: rowForm.reader,
  })
  if (!res.ok) {
    showToast(res.message, true)
    return
  }
  showToast(res.message)
  showAddRow.value = false
}
async function loadFromModule() {
  const res = await loadRowsFromReadingModule()
  showToast(res.message, !res.ok)
}

// ── 新签发 ──
const showSigning = ref(false)
const signer = ref(reconState.foreman)
const signingNote = ref('')
const pickedRows = ref<string[]>([])
function openSigning() {
  signer.value = reconState.foreman
  signingNote.value = ''
  pickedRows.value = reconState.rows.filter((r) => !usedRowIds.value.has(r.rowId) && r.state !== '已撤回').map((r) => r.rowId)
  showSigning.value = true
}
function submitSigning() {
  if (pickedRows.value.length === 0) {
    showToast('请至少勾选一条抄表行', true)
    return
  }
  const draft = { signer: signer.value, note: signingNote.value, rowIds: pickedRows.value }
  // 立即关闭弹窗，让打包批次卡片可见：流水线分阶段运行，可随时中断 / 恢复
  showSigning.value = false
  setTimeout(() => {
    document.querySelector('[data-testid="pack-jobs"]')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }, 120)
  void createSigningPack(draft).then(async (res) => {
    showToast(res.message, !res.ok)
    if (res.ok) await loadRecheck()
  })
}

// ── 更正 ──
const correctionTargetId = ref(reconState.packages[0]?.packageId ?? '')
const correctionOperator = ref(reconState.foreman)
const correctionReason = ref('')
const changeKind = ref<'新增' | '撤回' | '修订'>('修订')
const changeRowId = ref('')
const newRowId = ref('')
const changeMeterCode = ref('')
const changeMeterName = ref('')
const changeValue = ref('')
const changeUnit = ref('')
const changeUpper = ref('')
const changeReadAt = ref('')
const changeReader = ref(reconState.reader)
const changeReason = ref('')
const correctionBusy = ref(false)

const targetPackage = computed<ReconPackage | null>(() => reconState.packages.find((p) => p.packageId === correctionTargetId.value) ?? null)
const suggestedNewRowId = computed(() => {
  const datePart = reconState.reportDate.replace(/-/g, '')
  return `R-${datePart}-${String(reconState.rows.length + 1).padStart(3, '0')}`
})

function onTargetChange() {
  changeRowId.value = targetPackage.value?.rows[0]?.rowId ?? ''
  prefillFromRow()
}
function prefillFromRow() {
  const r = targetPackage.value?.rows.find((x) => x.rowId === changeRowId.value)
  if (!r) return
  changeMeterCode.value = r.meterCode
  changeMeterName.value = r.meterName
  changeValue.value = String(r.value)
  changeUnit.value = r.unit
  changeUpper.value = r.upperLimit === null ? '' : String(r.upperLimit)
  changeReadAt.value = r.readAt
  changeReader.value = r.reader
}
function changeBadge(kind: CorrectionDraft['kind']): string {
  if (kind === '新增') return 'badge-ok'
  if (kind === '撤回') return 'badge-bad'
  return 'badge-warn'
}

type DraftEntry = { uid: number; draft: CorrectionDraft }
const draftEntries = ref<DraftEntry[]>([])
let draftUid = 0

function addDraft() {
  if (!changeReason.value.trim()) {
    showToast('请填写该条更正原因', true)
    return
  }
  if (changeKind.value === '新增') {
    if (!newRowId.value.trim()) {
      showToast('新增行必须填写行号', true)
      return
    }
    const value = Number(changeValue.value)
    if (Number.isNaN(value)) {
      showToast('新增行读数必须是数值', true)
      return
    }
    draftEntries.value.push({
      uid: ++draftUid,
      draft: {
        kind: '新增',
        rowId: newRowId.value.trim(),
        meterCode: changeMeterCode.value.trim(),
        meterName: changeMeterName.value.trim(),
        reason: changeReason.value.trim(),
        next: {
          readAt: changeReadAt.value.trim() || new Date().toLocaleString('zh-CN', { hour12: false }),
          meterCode: changeMeterCode.value.trim(),
          meterName: changeMeterName.value.trim(),
          area: '',
          value,
          unit: changeUnit.value.trim(),
          upperLimit: changeUpper.value === '' ? null : Number(changeUpper.value),
          reader: changeReader.value.trim(),
        },
      },
    })
  } else {
    if (!changeRowId.value) {
      showToast('请选择被变更行', true)
      return
    }
    const draft: CorrectionDraft = {
      kind: changeKind.value,
      rowId: changeRowId.value,
      meterCode: changeMeterCode.value,
      meterName: changeMeterName.value,
      reason: changeReason.value.trim(),
    }
    if (changeKind.value === '修订') {
      const value = Number(changeValue.value)
      if (Number.isNaN(value)) {
        showToast('修订后读数必须是数值', true)
        return
      }
      draft.next = {
        value,
        unit: changeUnit.value,
        upperLimit: changeUpper.value === '' ? null : Number(changeUpper.value),
        readAt: changeReadAt.value,
        reader: changeReader.value,
        meterCode: changeMeterCode.value,
        meterName: changeMeterName.value,
      }
    }
    draftEntries.value.push({ uid: ++draftUid, draft })
  }
  changeReason.value = ''
}
function removeDraft(uid: number) {
  draftEntries.value = draftEntries.value.filter((e) => e.uid !== uid)
}
async function submitCorrection() {
  if (!correctionReason.value.trim()) {
    showToast('请填写整单更正事由', true)
    return
  }
  if (!draftEntries.value.length) {
    showToast('请先加入至少一条更正条目', true)
    return
  }
  correctionBusy.value = true
  try {
    const res = submitCorrectionService({
      basePackageId: correctionTargetId.value,
      operator: correctionOperator.value,
      reason: correctionReason.value,
      drafts: draftEntries.value.map((e) => e.draft),
    })
    showToast(res.message, !res.ok)
    if (res.ok) {
      draftEntries.value = []
      correctionReason.value = ''
      await mirrorRecheck()
      await loadRecheck()
    }
  } finally {
    correctionBusy.value = false
  }
}

// ── 领单导入 / 复测清单 ──
const recheckRows = ref<EntryRow[]>([])
async function loadRecheck() {
  recheckRows.value = await getRecheckRows()
}
async function onSlipFile(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return
  const res = await importClaimSlipFile(file)
  showToast(res.message, !res.ok)
  input.value = ''
  if (res.ok) await loadRecheck()
}
async function onReset() {
  if (!window.confirm('确定重置日报核对包与复测清单为内置演示数据？当前浏览器内的领取/更正将被清除。')) return
  await resetDemo()
  await loadRecheck()
  correctionTargetId.value = reconState.packages[0]?.packageId ?? ''
  showToast('演示数据已重置')
}

onMounted(() => {
  recoverStalePackJobs()
  if (!changeRowId.value && targetPackage.value?.rows[0]) {
    changeRowId.value = targetPackage.value.rows[0].rowId
    prefillFromRow()
  }
  void loadRecheck()
})
</script>
