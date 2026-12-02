// 帳戶名稱防呆：同名、保留名稱拒絕；已關聯交易（含已清倉）的帳戶不可改名、刪除或合併。
import { userTrades } from './holdingLedger'

export function tradeAccount(value: unknown) {
  if (value == null || value === '') return null
  if (typeof value !== 'string' || value.trim().length > 40) throw createError({ statusCode: 400, message: '帳戶名稱格式不正確' })
  return value.trim() || null
}
export async function ownedAccounts(client: any, userId: string) {
  const rows: { id: number; name: string }[] = []
  for (;;) {
    const { data, error } = await client.from('portfolio_accounts').select('id,name').eq('user_id', userId).order('id').range(rows.length, rows.length + 499)
    if (error) throw createError({ statusCode: 500, message: error.message })
    if (!data.length) return rows
    rows.push(...data)
  }
}
export async function guardAccountEdit(client: any, userId: string, id?: number, next?: string) {
  const list = await ownedAccounts(client, userId)
  const old = list.find(a => a.id === id)
  if (id !== undefined && !old) throw createError({ statusCode: 404, message: '帳戶不存在' })
  if (next && (['未指定', '不指定', '未分配', '全部帳戶'].includes(next) || list.some(a => a.id !== id && a.name.trim() === next))) {
    throw createError({ statusCode: 409, message: '帳戶名稱重複或為保留名稱' })
  }
  if (old && next === old.name) return
  const history = await userTrades(client, userId)
  if (history.some(h => h.account?.trim() && (h.account.trim() === old?.name.trim() || h.account.trim() === next))) {
    throw createError({ statusCode: 409, message: '名稱已關聯交易（含已清倉），不可改名、刪除或合併' })
  }
}
