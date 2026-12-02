// 交易寫入前的帳本把關：新增／修改／刪除／匯入前，以「帳戶 × 代號」重算受影響的帳本，
// 若任何時點出現超賣（賣出股數大於當下庫存）就整批拒絕，不寫入。
// 成本計算一律走 costBasis.ts，這裡只負責讀取交易與判斷能否寫入。
import { findOversell, positionKey, type CostTrade } from './costBasis'
import { ownedAccounts } from './accountGuard'

export interface StoredTrade extends CostTrade {
  id: number
  buy_date: string
  [key: string]: any
}

/** 讀取使用者全部交易（分頁，依 交易日 → id 排序） */
export async function userTrades(client: any, userId: string): Promise<StoredTrade[]> {
  const rows: StoredTrade[] = []
  for (;;) {
    const { data, error } = await client.from('stock_holdings').select('*').eq('user_id', userId)
      .order('buy_date').order('id').range(rows.length, rows.length + 999)
    if (error) throw createError({ statusCode: 500, message: error.message })
    if (!data?.length) return rows
    rows.push(...data)
    if (data.length < 1000) return rows
  }
}

/**
 * 寫入前檢查：
 * - changes：要新增的交易（id 未給時視為新增，排在既有交易之後）或修改後的內容（搭配 id）
 * - id：修改或刪除的交易 id；刪除時 changes 傳 []
 */
export async function validateTrades(client: any, userId: string, changes: Omit<CostTrade, 'id'>[], id?: number) {
  const rows = await userTrades(client, userId)
  const old = id === undefined ? undefined : rows.find(h => Number(h.id) === id)
  if (id !== undefined && !old) throw createError({ statusCode: 404, message: '找不到交易' })

  const named = [...new Set(changes.map(h => h.account?.trim()).filter(Boolean) as string[])]
  if (named.length) {
    const list = await ownedAccounts(client, userId)
    for (const name of named) {
      if (list.filter(a => a.name.trim() === name).length !== 1) {
        throw createError({ statusCode: 409, message: `帳戶不存在或同名：${name}` })
      }
    }
  }

  const max = rows.reduce((n, h) => Math.max(n, Number(h.id)), 0)
  const proposed = changes.map((h, i) => ({ ...h, id: id ?? max + i + 1 }))
  // 只重算受影響的帳本（新內容與舊內容所屬的 帳戶 × 代號）
  const keys = new Set(proposed.map(h => positionKey(h.account, h.stock_code)))
  if (old) keys.add(positionKey(old.account, old.stock_code))
  const affected = rows.filter(h => Number(h.id) !== id && keys.has(positionKey(h.account, h.stock_code)))

  const bad = findOversell([...affected, ...proposed])
  if (bad) {
    throw createError({
      statusCode: 409,
      message: `${bad.trade.buy_date} ${bad.account || '未分配'}／${bad.code} 超賣：可用 ${bad.available} 股，賣出 ${bad.selling} 股`,
    })
  }
}
