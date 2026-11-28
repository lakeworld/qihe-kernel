/**
 * AI 共享契约的中立替身（只保留 account.ts 真正 import 的三个类型）。
 *
 * 真实实现在闭源的 qihe-box 仓 `src/shared/ai/types.ts`：那是一整份 AI 多模态契约
 * （模型状态、索引、搜索、命名、分类），导出它等于把未公开的 AI 面一起公开。
 *
 * 公开内核里只有 `src/main/account.ts` 用到这里：
 * - `AiSubscriptionSummary`：账号登录后展示订阅状态；
 * - `AiDownloadComponent` / `AiModelDownloadTicketFile`：v3.4.1 用下载桶图形码
 *   向服务端换模型文件票据。
 * 三处都是 `import type`，运行时擦除；这里只声明形状，不补任何实现。
 */

/** 账号订阅摘要（只回展示所需，不带 token / 订单号 / 响应正文）。 */
export interface AiSubscriptionSummary {
  loggedIn: boolean
  state: 'active' | 'expired' | 'none' | 'unknown'
  /** 到期时间（ISO）；永久订阅为 null */
  expiresAt: string | null
  /** 剩余天数；永久 -1，未知 null */
  daysLeft: number | null
  tier: string | null
}

/** 模型组件：文本包 / 视觉包。 */
export type AiDownloadComponent = 'text' | 'vision'

/** 服务端在验证码通过后签发的单文件下载票据。 */
export interface AiModelDownloadTicketFile {
  component: AiDownloadComponent
  path: string
  size: number
  url: string
}
