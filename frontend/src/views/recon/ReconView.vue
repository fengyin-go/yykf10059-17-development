<template>
  <section class="page recon-page" data-testid="recon-page" :data-mode="mode">
    <header class="page-head">
      <div>
        <h2>日报核对包</h2>
        <p class="page-desc">
          夜班日报离线核对闭环：领班打包原始抄表行并两次异常签发 → 导出核对包文件离开厂区网络仍可逐笔派工 →
          接班复测人手机开包领取、领单带签发号交回 → 更正新增/撤回/修订分行办理、补签换版不覆盖旧包；
          包内异常数始终能由附带行逐项算回，已领一笔始终指回所依据的文件。
        </p>
      </div>
      <div class="recon-tabs" role="tablist" aria-label="核对包办理角色">
        <button
          type="button"
          role="tab"
          :aria-selected="mode === 'origin'"
          class="recon-tab"
          :class="{ active: mode === 'origin' }"
          data-testid="mode-origin"
          @click="mode = 'origin'"
        >
          原班办理台
          <span class="tab-sub">打包 · 签发 · 更正 · 交回</span>
        </button>
        <button
          type="button"
          role="tab"
          :aria-selected="mode === 'check'"
          class="recon-tab"
          :class="{ active: mode === 'check' }"
          data-testid="mode-check"
          @click="mode = 'check'"
        >
          接班核对台
          <span class="tab-sub">开包 · 领取 · 核验 · 核账</span>
        </button>
      </div>
    </header>

    <OriginPanel
      v-if="mode === 'origin'"
      @open-package="openPackage"
      @switch-mode="switchMode"
    />
    <CheckPanel
      v-else
      @open-package="openPackage"
    />

    <PackageModal
      :pkg="modalPkg"
      :highlight-anomaly-id="highlight.anomalyId"
      :highlight-row-id="highlight.rowId"
      @close="closeModal"
    />

    <div
      v-if="toastState.visible"
      class="recon-toast"
      :class="{ error: toastState.error }"
      data-testid="recon-toast"
      role="status"
      aria-live="polite"
    >
      {{ toastState.message }}
    </div>
  </section>
</template>

<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue'

import OriginPanel from './OriginPanel.vue'
import CheckPanel from './CheckPanel.vue'
import PackageModal from './PackageModal.vue'
import '@/recon/recon.css'
import { installDebugHook } from '@/recon/service'
import { toastState } from '@/recon/toast'
import type { ReconPackage } from '@/recon/types'

const mode = ref<'origin' | 'check'>('origin')

const modalPkg = ref<ReconPackage | null>(null)
const highlight = reactive<{ anomalyId: string | null; rowId: string | null }>({
  anomalyId: null,
  rowId: null,
})

function openPackage(payload: { pkg: ReconPackage; anomalyId?: string | null; rowId?: string | null }) {
  modalPkg.value = payload.pkg
  highlight.anomalyId = payload.anomalyId ?? null
  highlight.rowId = payload.rowId ?? null
}

function closeModal() {
  modalPkg.value = null
  highlight.anomalyId = null
  highlight.rowId = null
}

function switchMode(next: 'check') {
  mode.value = next
}

onMounted(() => {
  installDebugHook()
})
</script>
