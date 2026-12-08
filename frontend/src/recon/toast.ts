import { reactive } from 'vue'

/** 全局轻提示（核对包各面板共用） */
export const toastState = reactive<{ message: string; error: boolean; visible: boolean }>({
  message: '',
  error: false,
  visible: false,
})

let timer: ReturnType<typeof setTimeout> | undefined

export function showToast(message: string, error = false): void {
  toastState.message = message
  toastState.error = error
  toastState.visible = true
  if (timer) clearTimeout(timer)
  timer = setTimeout(() => {
    toastState.visible = false
  }, 5200)
}
