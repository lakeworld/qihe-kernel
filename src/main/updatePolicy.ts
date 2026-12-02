/**
 * 应用内更新的**纯策略层**（U1）：固定状态机 / 自动安装忙碌闸 / 失败退避。
 *
 * 为什么单独成文件：`updater.ts` 负责账目与 electron-updater 编排，`updaterMain.ts` 负责
 * electron 薄壳；这里只接纯数据（现在到哪一步、能不能静默装、下一次何时重试），
 * 因而能在 node 直测状态迁移与所有闸门，不靠真机碰运气。
 *
 * 纪律：
 * - 状态集合固定为 `UPDATE_PHASES`，不允许调用方自造阶段；
 * - 非法迁移**不抛错也不静默跳步**——原样返回，让调用方的 bug 在单测里显形；
 * - `auto` 模式只是「允许自动」，不是「绕过闸门」：电池/导入/导出/AI/worker/脏弹窗/磁盘
 *   任一未过都只继续等待，绝不强退应用；
 * - 退避只做确定性指数（1m → 2m → 4m … 封顶 30m），不引入随机数，单测可断言。
 */
import type {
  AutoInstallBlocker,
  AutoInstallConditions,
  UpdateMode,
  UpdatePhase,
  UpdateStatus,
} from '../shared/types'

export const UPDATE_PHASES = [
  'idle',
  'checking',
  'available',
  'downloading',
  'verifying',
  'ready',
  'waitingIdle',
  'installing',
  'restarting',
  'succeeded',
  'failed',
] as const satisfies readonly UpdatePhase[]

/** 允许的迁移（`failed` 是恢复态，可重新回到检查/下载/安装；同阶段更新元数据永远允许） */
const ALLOWED: Record<UpdatePhase, readonly UpdatePhase[]> = {
  // `downloading`：公开的 downloadUpdate 可被直接调用（测试/旧调用方），不必先伪造一个 available。
  idle: ['checking', 'available', 'downloading', 'failed', 'succeeded'],
  checking: ['idle', 'available', 'failed'],
  // `ready`：重启后从已校验的持久账目恢复（不再重下）
  available: ['downloading', 'checking', 'idle', 'ready', 'failed', 'succeeded'],
  downloading: ['verifying', 'failed', 'available'],
  verifying: ['ready', 'failed', 'available'],
  ready: ['waitingIdle', 'installing', 'checking', 'available', 'failed'],
  waitingIdle: ['installing', 'ready', 'checking', 'available', 'failed'],
  installing: ['restarting', 'failed'],
  restarting: ['succeeded', 'failed'],
  succeeded: ['checking', 'available', 'failed'],
  failed: ['checking', 'available', 'downloading', 'ready', 'waitingIdle', 'installing'],
}

export function canTransition(from: UpdatePhase, to: UpdatePhase): boolean {
  return from === to || ALLOWED[from].includes(to)
}

export interface CreateUpdateStatusOptions {
  mode: UpdateMode
  currentVersion: string
  now: number
}

export function createUpdateStatus(opts: CreateUpdateStatusOptions): UpdateStatus {
  return {
    phase: 'idle',
    mode: opts.mode,
    currentVersion: opts.currentVersion,
    targetVersion: null,
    attempt: 0,
    errorCode: null,
    errorMessage: null,
    nextRetryAt: null,
    blockers: [],
    rollbackAvailable: false,
    rollbackPath: null,
    updatedAt: opts.now,
  }
}

export type UpdateEvent =
  | { type: 'checking' }
  | { type: 'no-update' }
  | { type: 'available'; version: string }
  | { type: 'downloading' }
  | { type: 'verifying' }
  | { type: 'ready' }
  | { type: 'waiting-idle'; blockers: readonly AutoInstallBlocker[] }
  | { type: 'installing' }
  | { type: 'restarting' }
  | { type: 'succeeded'; version: string }
  | {
      type: 'failed'
      code: string
      message: string
      /** 仅自动模式的重试有值；手动失败传 null */
      nextRetryAt?: number | null
      attempt?: number
    }
  | { type: 'blockers'; blockers: readonly AutoInstallBlocker[] }
  | { type: 'mode'; mode: UpdateMode }
  | { type: 'rollback'; available: boolean }

/**
 * 状态迁移。非法迁移原样返回（`updatedAt` 也不动），便于把「谁跳了步」暴露在单测里。
 * 同阶段事件用于补充元数据（blockers / mode / rollback），一律允许。
 */
export function applyUpdateEvent(
  prev: UpdateStatus,
  event: UpdateEvent,
  now: number,
): UpdateStatus {
  const next = (patch: Partial<UpdateStatus>): UpdateStatus => {
    const phase = patch.phase ?? prev.phase
    if (!canTransition(prev.phase, phase)) return prev
    return { ...prev, ...patch, phase, updatedAt: now }
  }

  switch (event.type) {
    case 'checking':
      return next({
        phase: 'checking',
        blockers: [],
        errorCode: null,
        errorMessage: null,
        nextRetryAt: null,
      })
    case 'no-update':
      return next({
        phase: 'idle',
        targetVersion: null,
        blockers: [],
        errorCode: null,
        errorMessage: null,
        nextRetryAt: null,
      })
    case 'available':
      return next({
        phase: 'available',
        targetVersion: event.version,
        attempt: 0,
        blockers: [],
        errorCode: null,
        errorMessage: null,
        nextRetryAt: null,
      })
    case 'downloading':
      return next({
        phase: 'downloading',
        blockers: [],
        errorCode: null,
        errorMessage: null,
        nextRetryAt: null,
      })
    case 'verifying':
      return next({ phase: 'verifying', blockers: [] })
    case 'ready':
      return next({
        phase: 'ready',
        blockers: [],
        errorCode: null,
        errorMessage: null,
        nextRetryAt: null,
      })
    case 'waiting-idle':
      return next({ phase: 'waitingIdle', blockers: [...event.blockers] })
    case 'installing':
      return next({ phase: 'installing', blockers: [] })
    case 'restarting':
      return next({ phase: 'restarting', blockers: [] })
    case 'succeeded':
      return next({
        phase: 'succeeded',
        targetVersion: event.version,
        blockers: [],
        errorCode: null,
        errorMessage: null,
        nextRetryAt: null,
      })
    case 'failed':
      return next({
        phase: 'failed',
        errorCode: event.code,
        errorMessage: event.message,
        attempt: event.attempt ?? prev.attempt,
        nextRetryAt: event.nextRetryAt ?? null,
        blockers: [],
      })
    case 'blockers':
      return next({ blockers: [...event.blockers] })
    case 'mode':
      return next({
        mode: event.mode,
        blockers: event.mode === 'notify' ? [] : prev.blockers,
      })
    case 'rollback':
      return next({ rollbackAvailable: event.available })
    default:
      return prev
  }
}

/** 测量顺序 = UI 展示顺序（先电源，再单据/后台，最后磁盘） */
export function autoInstallBlockers(conditions: AutoInstallConditions): AutoInstallBlocker[] {
  const blockers: AutoInstallBlocker[] = []
  if (!conditions.onAcPower) blockers.push('on-battery')
  if (conditions.importing) blockers.push('importing')
  if (conditions.exporting) blockers.push('exporting')
  if (conditions.mappingImport) blockers.push('mapping-import')
  if (conditions.aiGenerating) blockers.push('ai-generating')
  if (conditions.aiIndexing) blockers.push('ai-indexing')
  if (conditions.imageWorkerBusy) blockers.push('image-worker')
  if (conditions.xlsxWorkerBusy) blockers.push('xlsx-worker')
  if (conditions.unsavedDialogOpen) blockers.push('unsaved-dialog')
  if (conditions.freeDiskBytes < conditions.requiredDiskBytes) blockers.push('disk-space')
  return blockers
}

export function canAutoInstallNow(conditions: AutoInstallConditions): boolean {
  return autoInstallBlockers(conditions).length === 0
}

/** 退避：1m、2m、4m、8m、16m、30m、30m…（attempt 从 1 起；脏 attempt 按 1 处理） */
export function retryDelayMs(attempt: number): number {
  const n = Number.isFinite(attempt) ? Math.max(1, Math.floor(attempt)) : 1
  return Math.min(30 * 60_000, 60_000 * 2 ** Math.min(n - 1, 5))
}

export function nextRetryAt(attempt: number, now: number): number {
  return now + retryDelayMs(attempt)
}

/** 自动安装所需磁盘（安装包 + 同盘备份 + 解包余量；偏保守，宁可多等一轮） */
export function requiredInstallDiskBytes(installerBytes: number): number {
  const size = Number.isFinite(installerBytes) ? Math.max(0, installerBytes) : 0
  return Math.ceil(size * 2.5) + 64 * 1024 * 1024
}

export type UpdateActivityKind =
  | 'importing'
  | 'exporting'
  | 'mappingImport'
  | 'aiGenerating'
  | 'aiIndexing'

/**
 * 在途重活登记（U1）：IPC 入口把「开始/结束」登记进来，自动安装闸只读快照。
 * 用计数而不是布尔：同一类活可能并发（两窗口同时导文件），先结束的那条不许把闸提前放掉。
 * 不引第三方状态库、不做持久化——进程退出即清零，正合「退出后不再有活」的语义。
 */
export class UpdateActivityRegistry {
  private readonly counts = new Map<UpdateActivityKind, number>()

  begin(kind: UpdateActivityKind): () => void {
    this.counts.set(kind, (this.counts.get(kind) ?? 0) + 1)
    let ended = false
    return () => {
      if (ended) return
      ended = true
      const next = Math.max(0, (this.counts.get(kind) ?? 0) - 1)
      if (next === 0) this.counts.delete(kind)
      else this.counts.set(kind, next)
    }
  }

  active(kind: UpdateActivityKind): boolean {
    return (this.counts.get(kind) ?? 0) > 0
  }

  snapshot(): Pick<
    AutoInstallConditions,
    'importing' | 'exporting' | 'mappingImport' | 'aiGenerating' | 'aiIndexing'
  > {
    return {
      importing: this.active('importing'),
      exporting: this.active('exporting'),
      mappingImport: this.active('mappingImport'),
      aiGenerating: this.active('aiGenerating'),
      aiIndexing: this.active('aiIndexing'),
    }
  }

  reset(): void {
    this.counts.clear()
  }
}

/** 主进程唯一在途登记表（ipc.ts 写入，index.ts 的自动安装闸读取） */
export const updateActivity = new UpdateActivityRegistry()
