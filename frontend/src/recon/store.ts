/**
 * 核对包子系统的本地持久化：独立 localStorage 键 + Vue reactive 单例。
 * 界面直接使用 reactive 状态，动作统一走 service 并落盘。
 */
import { reactive } from 'vue'

import { createSeedState } from './seed'
import type { ReconState } from './types'

export const RECON_STORAGE_KEY = 'patrol-notes:recon:v1'

function loadState(): ReconState {
  if (typeof window === 'undefined' || !window.localStorage) {
    return createSeedState()
  }
  try {
    const raw = window.localStorage.getItem(RECON_STORAGE_KEY)
    if (raw) {
      const parsed = JSON.parse(raw) as ReconState
      if (parsed?.schemaVersion === 1 && Array.isArray(parsed.packages) && Array.isArray(parsed.rows)) {
        return parsed
      }
    }
  } catch (error) {
    console.warn('核对包状态读取失败，重新播种', error)
  }
  const seed = createSeedState()
  try {
    window.localStorage.setItem(RECON_STORAGE_KEY, JSON.stringify(seed))
  } catch (error) {
    console.warn('核对包状态写入失败', error)
  }
  return seed
}

/** 全局响应式核对包状态（动作通过 service 修改并 persist） */
export const reconState: ReconState = reactive(loadState()) as ReconState

export function persistRecon(): void {
  if (typeof window === 'undefined' || !window.localStorage) return
  try {
    window.localStorage.setItem(RECON_STORAGE_KEY, JSON.stringify(reconState))
  } catch (error) {
    console.warn('核对包状态持久化失败', error)
  }
}

/** 恢复到内置演示剧情（固定种子） */
export function resetReconState(): ReconState {
  const seed = createSeedState()
  Object.assign(reconState, seed)
  persistRecon()
  return reconState
}

/** 取一份可安全序列化的快照 */
export function snapshotState(): ReconState {
  return JSON.parse(JSON.stringify(reconState)) as ReconState
}
