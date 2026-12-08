import { createRouter, createWebHistory } from 'vue-router'

import Overview from '@/views/Overview.vue'
import WorkbenchView from '@/views/WorkbenchView.vue'
import PatrolDashboard from '@/views/PatrolDashboard.vue'
import OfflineSyncView from '@/views/OfflineSyncView.vue'
import ReconView from '@/views/recon/ReconView.vue'

const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', name: 'overview', component: Overview },
    { path: '/dashboard', name: 'dashboard', component: PatrolDashboard },
    { path: '/sync', name: 'sync', component: OfflineSyncView },
    { path: '/recon', name: 'recon', component: ReconView },
    { path: '/:moduleKey', name: 'module', component: WorkbenchView, props: true },
  ],
})

export default router