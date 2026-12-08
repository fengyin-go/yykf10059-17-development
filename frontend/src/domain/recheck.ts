import type { EntryRow } from '@/data/types'

export const MODULE = 'recheck'
export const ENTITY = '复测派工'
export const NAME = '复测清单'
export const OPERATION_TERM = '领取复测'
export const FIELDS = ["领单号", "签发号", "批号", "异常编号", "仪表编号", "仪表名称", "异常区间", "开单读数", "计量单位", "抄表时间", "抄表人", "依据文件", "复测人", "交回状态", "登记编号", "负责人", "生效版本", "附注"]
export const REQUIRED_FIELDS = ["领单号", "签发号", "仪表编号"]
export const STATUS_ORDER = ["待领取", "已领取", "已交回", "已核验", "已撤回"]
export const ACTION_RULES: Record<string, string> = {
  领取复测: "已领取",
  交回领单: "已交回",
  核验复测: "已核验",
  撤回派工: "已撤回",
}

export function validate(values: Record<string, string>): string[] {
  return REQUIRED_FIELDS.filter((field) => !values[field]?.trim())
}

export function actionTarget(action: string): string | undefined {
  return ACTION_RULES[action]
}

export function domainSnapshot(rows: EntryRow[]) {
  return {
    module: MODULE,
    entity: ENTITY,
    artifact: `${ENTITY}状态记录`,
    count: rows.length,
    abnormal: rows.filter((row) => row.abnormal).length,
    byStatus: Object.fromEntries(
      STATUS_ORDER.map((status) => [status, rows.filter((row) => String(row.status) === status).length]),
    ),
  }
}
