/**
 * 自动更新（对照原 Go internal/updater）
 * - checkUpdate：拉取发布源对比版本，有新版返回 UpdateInfo，无更新返回 null
 * - downloadUpdate / applyUpdate：v2.6 批 4 起**应用内落地**（判据在 core/updatePlan.ts，
 *   electron-updater 只在 src/main/updaterMain.ts 薄壳里）：
 *   下载 → 更新面申报的 sha512 逐字节复算 → 交安装器（NSIS / AppImage）/ deb 抛不支持走直链。
 *   三平台口径与决策见内部设计文档（不进公开仓）。
 *
 * U1（2026-12）：账目从「进程内 pending」升级为**可恢复账本**：
 * - 状态机 / 忙碌闸 / 退避是纯函数（`updatePolicy.ts`），本文件只负责把它们接到真实 IO；
 * - 下载成功先落 `update-pending.json`，再交安装器时转 `installing`；**不在 install() 返回后清账**
 *   （进程可能还没退出），下一次启动按 app.getVersion() 核验，没装成就是 failed；
 * - auto 模式只在 `canAutoInstallNow` 全绿时静默安装，否则停在 waitingIdle 继续等；
 * - 失败留 errorCode/nextRetryAt，退避重试，不循环弹窗。
 */
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { execFile } from 'node:child_process'
import {
  UpdateUnsupportedError,
  canInstallInApp,
  verifyDownloadedFile,
  type UpdateChannel,
  type UpdateEngine,
  type UpdateProgress,
} from './core/updatePlan'
import {
  applyUpdateEvent,
  autoInstallBlockers,
  createUpdateStatus,
  nextRetryAt,
  requiredInstallDiskBytes,
  type UpdateEvent,
} from './updatePolicy'
import type {
  AutoInstallBlocker,
  AutoInstallConditions,
  UpdateMode,
  UpdateStatus,
} from '../shared/types'

export interface UpdateInfo {
  version: string
  download_url: string
  checksum: string
  release_notes: string
}

// v2.4.7（评审 P1）：更新可用状态缓存——runUpdateCheck 发现新版时写入；
// Profile 页懒加载可能错过启动时的 update:available 事件，渲染层通过 updater:state 主动查询兜底
let cachedUpdate: UpdateInfo | null = null

export function setCachedUpdate(info: UpdateInfo | null): void {
  cachedUpdate = info
}

export function getCachedUpdate(): UpdateInfo | null {
  return cachedUpdate
}

const VERSION_URL = 'https://www.qihebook.cloud/version.json'
const REQUEST_TIMEOUT_MS = 10_000

/** 版本号规范化：去首尾空白与可选 v 前缀（version.json / app.getVersion 可能带 v） */
function normalizeVersion(s: string): string {
  return s.trim().replace(/^v/i, '')
}

/**
 * 手写语义化版本比较（按 . 分段数值比较，支持 2.3.1 形式；不引入新依赖）。
 * 返回 >0 表示 a 比 b 新，<0 表示 a 比 b 旧，0 相等。
 */
export function compareVersions(a: string, b: string): number {
  const parse = (v: string): number[] =>
    normalizeVersion(v)
      .split('.')
      .map((s) => {
        const n = Number.parseInt(s, 10)
        return Number.isNaN(n) ? 0 : n
      })
  const pa = parse(a)
  const pb = parse(b)
  const len = Math.max(pa.length, pb.length)
  for (let i = 0; i < len; i++) {
    const x = pa[i] ?? 0
    const y = pb[i] ?? 0
    if (x !== y) return x - y
  }
  return 0
}

/**
 * 检查更新：从发布源 /version.json 拉取最新版本信息。
 * - 远端版本 > 当前 → 返回 UpdateInfo
 * - 相等 / 更低 / 无新版本 → 返回 null
 * - 网络 / 超时 / 解析失败 → 抛出 Error('检查更新失败：...')
 * @param fetchImpl 网络实现（默认全局 fetch，测试注入）
 */
export async function checkUpdate(
  currentVersion: string,
  fetchImpl: typeof fetch = fetch,
): Promise<UpdateInfo | null> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
  try {
    const resp = await fetchImpl(VERSION_URL, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    })
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`)
    const data = (await resp.json()) as Partial<UpdateInfo>
    if (!data || typeof data.version !== 'string' || typeof data.download_url !== 'string') {
      throw new Error('返回格式非法（缺少 version 或 download_url）')
    }
    if (compareVersions(data.version, currentVersion) <= 0) return null
    return {
      version: normalizeVersion(data.version),
      download_url: data.download_url,
      checksum: data.checksum ?? '',
      release_notes: data.release_notes ?? '',
    }
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error('检查更新失败：请求超时')
    }
    throw new Error(`检查更新失败：${err instanceof Error ? err.message : String(err)}`)
  } finally {
    clearTimeout(timer)
  }
}

/**
 * 下载与安装的账目（v2.6 批 4）：**只有校验过的包才能进这一格**——applyUpdate 只认它，
 * 不认渲染层递上来的路径（渲染层手上的 `checksum` 是 /version.json 的 deb 口径，
 * 与 win/AppImage 包不是同一条哈希，拿它当安装前校验必然假红）。
 *
 * U1：这一格不再在 `engine.install()` 返回后清空。安装器是否真的接管，只有下一次启动
 * （app.getVersion()）知道；清早了就会出现「账上成功、实际还在旧版」。
 */
let pendingUpdate: { file: string; version: string } | null = null

export interface UpdateRunOptions {
  /** 注入引擎（单测替身）；缺省 = 真实薄壳 updaterMain.ts（动态 import，单测不碰 electron） */
  engine?: UpdateEngine
  /** 下载/校验进度回流（IPC 层转成事件推给渲染层） */
  onProgress?: (progress: UpdateProgress) => void
  /** true = 无人值守安装（NSIS 走 /S 与 --force-run）；缺省 = 用户手动安装 */
  auto?: boolean
  /** 单测注入：auto 安装时的静默交接动作（不给则动态取 updaterMain） */
  installSilent?: (file: string) => void
}

async function engineOf(opts: UpdateRunOptions): Promise<UpdateEngine> {
  if (opts.engine) return opts.engine
  if (runtime?.engine) return runtime.engine
  const shell = await import('./updaterMain')
  return shell.createUpdateEngine()
}

/** 本机更新形态（供「检查更新」页决定分支：能装 → 「退出并安装」；不能装 → 提示 + 一键直链） */
export interface UpdateCapability {
  channel: UpdateChannel
  canInstallInApp: boolean
}

export async function updateCapability(opts: UpdateRunOptions = {}): Promise<UpdateCapability> {
  const engine = await engineOf(opts)
  return { channel: engine.channel, canInstallInApp: canInstallInApp(engine.channel) }
}

// —————————————————— U1 状态机 / 持久账本 ——————————————————

export interface UpdateRuntimeConfig {
  /** `<userData>/update-pending.json`——跨重启核对安装结果 */
  stateFile: string
  currentVersion: string
  /** 每次决策时重新读设置（用户在「我的」里切 auto 后无需重启） */
  getMode: () => UpdateMode
  /** 自动安装忙碌闸：电源、单据/后台、worker、脏弹窗与磁盘余量 */
  canAutoInstall: () => Promise<AutoInstallConditions>
  /** 单测注入引擎；生产留空 = 动态取 updaterMain 的真实引擎 */
  engine?: UpdateEngine
  /** 单测注入静默安装交接；生产留空 = updaterMain.installUpdateSilently */
  installSilent?: (file: string) => void
  /** 每次状态变化回调（index.ts 转成 IPC 事件广播给所有窗口） */
  onStatus?: (status: UpdateStatus) => void
  /** 诊断日志出口（测试可注入收集器） */
  onLog?: (level: 'info' | 'warn' | 'error', message: string) => void
  /** 自动检查间隔（默认 30s；单测可缩短） */
  autoTickMs?: number
  now?: () => number
  /**
   * 安装前同盘备份口径（Windows NSIS）。不给 = 不做备份（单测/非 NSIS 形态）。
   * sourceDir 是当前 $INSTDIR（exe 所在目录），targetDir 必须是同盘兄弟目录。
   */
  rollback?: { sourceDir: string; targetDir: string }
}

/** 持久账本：不含 sha512（校验值只用于下载当场复算），只留恢复所需的最小事实 */
interface UpdateLedger {
  schema: 1
  phase: 'ready' | 'installing' | 'succeeded' | 'failed'
  targetVersion: string
  previousVersion: string
  file?: string
  attempt: number
  errorCode?: string
  errorMessage?: string
  updatedAt: number
}

let runtime: UpdateRuntimeConfig | null = null
let status: UpdateStatus = createUpdateStatus({
  mode: 'notify',
  currentVersion: '0.0.0',
  now: Date.now(),
})
let latestInfo: UpdateInfo | null = null
let ledgerPath: string | null = null
let autoTimer: NodeJS.Timeout | null = null
let autoTickRunning = false
let downloadInFlight: { version: string; promise: Promise<string> } | null = null
let now = (): number => Date.now()

function currentNow(): number {
  return runtime?.now?.() ?? now()
}

function rollbackDir(): string {
  return runtime?.rollback?.targetDir ?? `${path.dirname(process.execPath)}.qihe-rollback`
}

function existingRollbackPath(): string | null {
  try {
    return fs.statSync(rollbackDir()).isDirectory() ? rollbackDir() : null
  } catch {
    return null
  }
}

function rollbackSnapshot(): Pick<UpdateStatus, 'rollbackAvailable' | 'rollbackPath'> {
  const p = existingRollbackPath()
  return { rollbackAvailable: p !== null, rollbackPath: p }
}

function log(level: 'info' | 'warn' | 'error', message: string): void {
  try {
    runtime?.onLog?.(level, message)
  } catch {
    /* 日志出口不许反过来打断更新链 */
  }
}

function emit(next: UpdateStatus): void {
  status = next
  try {
    runtime?.onStatus?.(status)
  } catch (err) {
    log('warn', `更新状态广播失败：${String(err)}`)
  }
}

function transition(event: UpdateEvent): UpdateStatus {
  const next = applyUpdateEvent(status, event, currentNow())
  if (next !== status) emit(next)
  return status
}

/** 最近一次状态（IPC 查询 / 单测断言） */
export function getUpdateStatus(): UpdateStatus {
  syncMode()
  return status
}

/** 设置里的档位是唯一真相；状态里的 mode 只是镜像，查询/决策前对齐一次 */
function syncMode(): void {
  const mode = runtime?.getMode()
  if (mode && status.mode !== mode) transition({ type: 'mode', mode })
}

/** 启动时把持久账本接回内存（必须在自动 tick 之前调用） */
export async function configureUpdateRuntime(config: UpdateRuntimeConfig): Promise<void> {
  runtime = config
  now = config.now ?? (() => Date.now())
  ledgerPath = config.stateFile
  latestInfo = cachedUpdate
  // 进程重启后账目只能从持久账本恢复；上一进程内存里的 pending 不再作数
  pendingUpdate = null
  downloadInFlight = null
  const mode = config.getMode()
  status = {
    ...createUpdateStatus({ mode, currentVersion: config.currentVersion, now: currentNow() }),
    ...rollbackSnapshot(),
  }
  emit(status)
  await reconcileLedger()
  if (autoTimer) clearInterval(autoTimer)
  autoTimer = setInterval(() => {
    void autoTick()
  }, config.autoTickMs ?? 30_000)
  autoTimer.unref?.()
  void autoTick()
}

/** 单测/热重载用：摘掉定时器与运行时引用，不清持久账本 */
export function disposeUpdateRuntime(): void {
  if (autoTimer) clearInterval(autoTimer)
  autoTimer = null
  runtime = null
  autoTickRunning = false
}

/**
 * 单测专用：把进程内状态清回一次全新启动。
 * 真机不会需要它——安装交接后进程就退出；测试在同一个模块实例里连跑多条用例才需要。
 */
export function resetUpdateStateForTests(currentVersion = '2.6.0'): void {
  disposeUpdateRuntime()
  pendingUpdate = null
  latestInfo = null
  cachedUpdate = null
  downloadInFlight = null
  ledgerPath = null
  status = createUpdateStatus({ mode: 'notify', currentVersion, now: Date.now() })
}

async function readLedger(): Promise<UpdateLedger | null> {
  if (!ledgerPath) return null
  try {
    const raw = JSON.parse(await fsp.readFile(ledgerPath, 'utf8')) as Partial<UpdateLedger>
    if (raw?.schema !== 1) return null
    if (
      raw.phase !== 'ready' &&
      raw.phase !== 'installing' &&
      raw.phase !== 'succeeded' &&
      raw.phase !== 'failed'
    ) {
      return null
    }
    if (typeof raw.targetVersion !== 'string' || !raw.targetVersion) return null
    return {
      schema: 1,
      phase: raw.phase,
      targetVersion: raw.targetVersion,
      previousVersion: typeof raw.previousVersion === 'string' ? raw.previousVersion : '',
      file: typeof raw.file === 'string' ? raw.file : undefined,
      attempt: Number.isFinite(raw.attempt) ? Math.max(0, Math.floor(raw.attempt as number)) : 0,
      errorCode: typeof raw.errorCode === 'string' ? raw.errorCode : undefined,
      errorMessage: typeof raw.errorMessage === 'string' ? raw.errorMessage : undefined,
      updatedAt: Number.isFinite(raw.updatedAt) ? (raw.updatedAt as number) : currentNow(),
    }
  } catch {
    return null
  }
}

async function writeLedger(ledger: Omit<UpdateLedger, 'schema' | 'updatedAt'>): Promise<void> {
  // 必须在第一个 await 前钉住目标路径：调用方可能是 `void writeLedger(...)`，
  // 测试/退出清理会在这段异步窗口里把模块级 ledgerPath 清成 null，继续读它会写出 `null.tmp`。
  const target = ledgerPath
  if (!target) return
  const payload: UpdateLedger = { schema: 1, ...ledger, updatedAt: currentNow() }
  try {
    await fsp.mkdir(path.dirname(target), { recursive: true })
    const tmp = `${target}.tmp`
    await fsp.writeFile(tmp, JSON.stringify(payload, null, 2), 'utf8')
    await fsp.rename(tmp, target)
  } catch (err) {
    log('warn', `更新账本写入失败（不影响本次操作，但重启后无法核对）：${String(err)}`)
  }
}

async function reconcileLedger(): Promise<void> {
  const ledger = await readLedger()
  if (!ledger) return
  const current = runtime?.currentVersion ?? status.currentVersion
  const cmp = compareVersions(current, ledger.targetVersion)
  latestInfo = cachedUpdate
  log('info', `更新账本恢复：phase=${ledger.phase} 目标 v${ledger.targetVersion} 当前 v${current}`)

  if (ledger.phase === 'installing' || ledger.phase === 'succeeded') {
    if (cmp >= 0) {
      // 新版本真的在跑：这是唯一能宣布成功的时刻（不是 install() 返回那一下）
      transition({ type: 'available', version: ledger.targetVersion })
      transition({ type: 'succeeded', version: ledger.targetVersion })
      emit({ ...status, ...rollbackSnapshot() })
      if (ledger.phase !== 'succeeded') {
        await writeLedger({
          phase: 'succeeded',
          targetVersion: ledger.targetVersion,
          previousVersion: ledger.previousVersion || current,
          file: ledger.file,
          attempt: ledger.attempt,
        })
      }
      log('info', `更新核验通过：已在 v${current}（目标 v${ledger.targetVersion}）`)
      return
    }
    // 账上写着「已交安装器」但版本没变：安装失败/被取消。保留目标与回滚副本，不谎报成功。
    const attempt = Math.max(1, ledger.attempt || 1)
    const retryAt = nextRetryAt(attempt, currentNow())
    transition({ type: 'available', version: ledger.targetVersion })
    transition({
      type: 'failed',
      code: 'UPDATE_INSTALL_NOT_APPLIED',
      message: `更新已交安装器但当前仍是 v${current}（目标 v${ledger.targetVersion}），可重试或从回滚副本恢复`,
      attempt,
      nextRetryAt: runtime?.getMode() === 'auto' ? retryAt : null,
    })
    emit({ ...status, ...rollbackSnapshot() })
    await writeLedger({
      phase: 'failed',
      targetVersion: ledger.targetVersion,
      previousVersion: ledger.previousVersion || current,
      file: ledger.file,
      attempt,
      errorCode: 'UPDATE_INSTALL_NOT_APPLIED',
      errorMessage: status.errorMessage ?? undefined,
    })
    return
  }

  if (ledger.phase === 'ready') {
    if (
      cmp < 0 &&
      ledger.file &&
      fs.existsSync(ledger.file) &&
      canInstallInApp((await updateCapability({ engine: runtime?.engine })).channel)
    ) {
      pendingUpdate = { file: ledger.file, version: ledger.targetVersion }
      transition({ type: 'available', version: ledger.targetVersion })
      transition({ type: 'ready' })
      emit({ ...status, ...rollbackSnapshot() })
      log('info', `发现已下载并校验的更新包 v${ledger.targetVersion}，无需重下`)
      return
    }
    // 目标已不再更新 / 包被清理：账本留在原地供排查，不伪装成成功
    transition({ type: 'available', version: ledger.targetVersion })
    transition({ type: 'no-update' })
    return
  }

  if (ledger.phase === 'failed') {
    transition({ type: 'available', version: ledger.targetVersion })
    transition({
      type: 'failed',
      code: ledger.errorCode ?? 'UPDATE_FAILED',
      message: ledger.errorMessage ?? '上次更新失败，可重试',
      attempt: ledger.attempt,
      nextRetryAt:
        runtime?.getMode() === 'auto' && ledger.attempt > 0
          ? nextRetryAt(ledger.attempt, currentNow())
          : null,
    })
    emit({ ...status, ...rollbackSnapshot() })
  }
}

/** 检查开始（手动/后台共用；Profile 据此显示「检查中」） */
export function noteUpdateChecking(): void {
  transition({ type: 'checking' })
}

/** 检查完成：有新版写入缓存并触发 auto 流程 */
export function noteUpdateAvailable(info: UpdateInfo): void {
  latestInfo = info
  setCachedUpdate(info)
  transition({ type: 'available', version: info.version })
  void autoTick()
}

/** 检查完成：已是最新（失败不走这里） */
export function noteNoUpdate(): void {
  transition({ type: 'no-update' })
}

/** 检查失败：保留错误让 Profile 能重试；auto 模式按退避再试 */
export function noteUpdateCheckFailed(err: unknown): void {
  const attempt = status.attempt + 1
  const mode = runtime?.getMode() ?? status.mode
  transition({
    type: 'failed',
    code: 'UPDATE_CHECK_FAILED',
    message: err instanceof Error ? err.message : String(err),
    attempt,
    nextRetryAt: mode === 'auto' ? nextRetryAt(attempt, currentNow()) : null,
  })
}

function failureCode(err: unknown): string {
  if (err instanceof UpdateUnsupportedError) return 'UPDATE_UNSUPPORTED'
  const code = (err as { code?: unknown } | null)?.code
  if (code === 'update-checksum-mismatch') return 'UPDATE_CHECKSUM_MISMATCH'
  return 'UPDATE_DOWNLOAD_FAILED'
}

function failureMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

/**
 * 下载更新包（更新面全量包），完成后**逐字节复算哈希**再记账。
 * - deb / unsupported：抛可判别的 UpdateUnsupportedError（零下载；UI 落直链分支）
 * - 校验不通过：删残包 + 抛（不留半截包等着被装）
 * - U1：同一版本只允许一个下载任务；成功后写持久账本 ready
 * @returns 已落盘并通过校验的更新包路径
 */
export async function downloadUpdate(
  info: UpdateInfo,
  opts: UpdateRunOptions = {},
): Promise<string> {
  latestInfo = info
  if (downloadInFlight) {
    if (downloadInFlight.version === info.version) return downloadInFlight.promise
    throw new Error('已有另一个版本的更新包正在下载，请稍候')
  }
  const run = (async (): Promise<string> => {
    const engine = await engineOf(opts)
    if (!canInstallInApp(engine.channel)) {
      const err = new UpdateUnsupportedError(engine.channel)
      await noteDownloadFailure(err, info, opts)
      throw err
    }
    transition({ type: 'downloading' })
    try {
      const done = await engine.download((progress) => {
        if (progress.phase === 'verifying') transition({ type: 'verifying' })
        opts.onProgress?.(progress)
      })
      // 哈希那一段也要给渲染层回声（115MB 的包复算不是瞬时的，别让界面看着像卡住）
      transition({ type: 'verifying' })
      opts.onProgress?.({ phase: 'verifying', percent: 100, transferred: 0, total: 0 })
      await verifyDownloadedFile(done.file, done.sha512)
      pendingUpdate = { file: done.file, version: done.version || info.version }
      latestInfo = info
      transition({ type: 'ready' })
      await writeLedger({
        phase: 'ready',
        targetVersion: pendingUpdate.version,
        previousVersion: status.currentVersion,
        file: pendingUpdate.file,
        attempt: status.attempt,
      })
      log('info', `更新包已下载并校验：v${pendingUpdate.version}（${done.file}）`)
      return done.file
    } catch (err) {
      await noteDownloadFailure(err, info, opts)
      throw err
    }
  })()
  downloadInFlight = { version: info.version, promise: run }
  try {
    return await run
  } finally {
    if (downloadInFlight?.promise === run) downloadInFlight = null
  }
}

async function noteDownloadFailure(err: unknown, info: UpdateInfo, opts: UpdateRunOptions): Promise<void> {
  const mode = runtime?.getMode() ?? status.mode
  const attempt = status.attempt + 1
  const retryAt = (mode === 'auto' || opts.auto) ? nextRetryAt(attempt, currentNow()) : null
  transition({
    type: 'failed',
    code: failureCode(err),
    message: failureMessage(err),
    attempt,
    nextRetryAt: retryAt,
  })
  await writeLedger({
    phase: 'failed',
    targetVersion: info.version,
    previousVersion: status.currentVersion,
    attempt,
    errorCode: failureCode(err),
    errorMessage: failureMessage(err),
  })
  log('warn', `更新包下载/校验失败：${failureCode(err)} ${failureMessage(err)}`)
}

/**
 * 退出并安装（进程会退出）：nsis 交 NSIS 安装器、appimage 替换本体后走既有重启通道。
 * U1：先把账本转 `installing` 再交安装器；**不在 install() 返回后清账**。
 * 安装失败（如 AppImage 本体所在目录不可写）时账仍在，用户可原地重试。
 */
export async function applyUpdate(opts: UpdateRunOptions = {}): Promise<void> {
  const engine = await engineOf(opts)
  if (!canInstallInApp(engine.channel)) throw new UpdateUnsupportedError(engine.channel)
  if (status.phase === 'installing' || status.phase === 'restarting') {
    throw new Error('更新已交给安装器，进程即将退出，请不要重复安装')
  }
  const pending = pendingUpdate
  if (!pending) throw new Error('没有已下载的更新包，请先下载更新')
  if (!fs.existsSync(pending.file)) {
    pendingUpdate = null
    transition({
      type: 'failed',
      code: 'UPDATE_PACKAGE_MISSING',
      message: '更新包已不存在（可能被清理），请重新下载',
    })
    throw new Error('更新包已不存在（可能被清理），请重新下载')
  }

  // 备份先行：失败则保持旧版本与账目 ready，绝不把应用交出去
  let ledgerAtInstalling = false
  try {
    if (engine.channel === 'nsis') await prepareRollbackCopy(pending.version)
    await writeLedger({
      phase: 'installing',
      targetVersion: pending.version,
      previousVersion: status.currentVersion,
      file: pending.file,
      attempt: status.attempt,
    })
    ledgerAtInstalling = true
    transition({ type: 'installing' })
    if (opts.auto) {
      if (opts.installSilent) {
        opts.installSilent(pending.file)
      } else if (runtime?.installSilent) {
        runtime.installSilent(pending.file)
      } else {
        // 保留 UpdateEngine.install(file): void 签名：静默口径走薄壳的单独出口。
        const shell = await import('./updaterMain')
        shell.installUpdateSilently(pending.file)
      }
    } else {
      engine.install(pending.file)
    }
    transition({ type: 'restarting' })
    emit({ ...status, ...rollbackSnapshot() })
    log('info', `更新安装已交接：v${pending.version}（${opts.auto ? '静默' : '手动'}）`)
  } catch (err) {
    const attempt = status.attempt + 1
    transition({
      type: 'failed',
      code: 'UPDATE_INSTALL_FAILED',
      message: failureMessage(err),
      attempt,
      nextRetryAt: null,
    })
    // 备份阶段失败时账本仍是 ready（包已校验、可重试）；只有已经转 installing 才覆盖成 failed。
    if (ledgerAtInstalling) {
      await writeLedger({
        phase: 'failed',
        targetVersion: pending.version,
        previousVersion: status.currentVersion,
        file: pending.file,
        attempt,
        errorCode: 'UPDATE_INSTALL_FAILED',
        errorMessage: failureMessage(err),
      })
    }
    throw err
  }
}

/** 最近一次发现的版本（自动重试用；重启后为 null，需重新检查） */
export function getLatestUpdateInfo(): UpdateInfo | null {
  return latestInfo
}

// —————————————————— 自动下载 / 空闲安装 ——————————————————

/**
 * 备份整棵安装目录时不能走 Electron 的 asar 补丁：`fs.cp` 会把 `resources/app.asar`
 * 当目录递归，真机报 `Invalid package`，备份因此必然失败。Windows 安装版改用
 * robocopy 按字节复制；其它平台/单测仍走 fsp.cp。
 */
async function copyInstallDir(source: string, dest: string): Promise<void> {
  if (process.platform !== 'win32') {
    await fsp.cp(source, dest, { recursive: true, force: true, errorOnExist: false })
    return
  }
  await new Promise<void>((resolve, reject) => {
    execFile(
      'robocopy',
      [source, dest, '/E', '/R:1', '/W:1', '/NFL', '/NDL', '/NJH', '/NJS', '/NP', '/COPY:DAT', '/DCOPY:DAT'],
      { windowsHide: true },
      (err, stdout, stderr) => {
        const code = (err as (NodeJS.ErrnoException & { code?: number | string }) | null)?.code
        // robocopy 的 0–7 都是成功（1 = 复制了文件，2 = 有额外项，3 = 1+2……）
        if (!err || (typeof code === 'number' && code < 8)) {
          resolve()
          return
        }
        reject(new Error(`robocopy 失败（exit ${String(code ?? '?')}）：${(stderr || stdout || err.message).trim()}`))
      },
    )
  })
}

/**
 * 删除安装目录/旧回滚副本。
 *
 * 不能直接 `fsp.rm(..., { recursive: true })`：Electron 的 fs 补丁会把
 * `resources/app.asar` 当成目录递归，Windows 真机报
 * `EBUSY: resource busy or locked, rmdir ...\\app.asar`，安装前备份因此取消。
 * Windows 改走 robocopy 空目录镜像（原生文件语义），再删空壳；其它平台保持 fsp.rm。
 */
export async function removeInstallDir(dir: string): Promise<void> {
  if (!fs.existsSync(dir)) return
  if (process.platform !== 'win32') {
    await fsp.rm(dir, { recursive: true, force: true })
    return
  }
  const empty = await fsp.mkdtemp(path.join(os.tmpdir(), 'qihe-remove-'))
  try {
    await new Promise<void>((resolve, reject) => {
      execFile(
        'robocopy',
        [empty, dir, '/MIR', '/R:1', '/W:1', '/NFL', '/NDL', '/NJH', '/NJS', '/NP'],
        { windowsHide: true },
        (err, stdout, stderr) => {
          const code = (err as (NodeJS.ErrnoException & { code?: number | string }) | null)?.code
          if (!err || (typeof code === 'number' && code < 8)) {
            resolve()
            return
          }
          reject(new Error(`清理安装目录失败（robocopy exit ${String(code ?? '?')}）：${(stderr || stdout || err.message).trim()}`))
        },
      )
    })
    await fsp.rmdir(dir)
  } finally {
    await fsp.rm(empty, { recursive: true, force: true }).catch(() => undefined)
  }
}

/**
 * 安装前同盘备份（U1 §7）：先复制到 `.new`，写 marker，再替换旧备份。
 * 失败即抛——调用方在 `applyUpdate` 里先备份后交安装器，备份不成功绝不让应用退出。
 */
async function prepareRollbackCopy(targetVersion: string): Promise<void> {
  const spec = runtime?.rollback
  if (!spec) return
  const marker = path.join(spec.targetDir, 'rollback.marker')
  const staging = `${spec.targetDir}.new`
  const previous = `${spec.targetDir}.prev`
  try {
    await removeInstallDir(staging)
    await copyInstallDir(spec.sourceDir, staging)
    await fsp.writeFile(
      path.join(staging, 'rollback.marker'),
      JSON.stringify(
        {
          schema: 1,
          source: spec.sourceDir,
          targetVersion,
          previousVersion: status.currentVersion,
          createdAt: new Date(currentNow()).toISOString(),
        },
        null,
        2,
      ),
      'utf8',
    )
    // 新备份完整后才替换旧备份；旧备份在替换窗口内仍可用，替换失败也不动旧备份。
    await removeInstallDir(previous)
    try {
      await fsp.rename(spec.targetDir, previous)
    } catch {
      /* 首次安装/旧备份不存在 */
    }
    await fsp.rename(staging, spec.targetDir)
    if (!fs.existsSync(marker)) throw new Error('备份 marker 写入后不可见（磁盘异常），拒绝静默安装')
    await removeInstallDir(previous)
    log('info', `安装前备份完成：${spec.sourceDir} → ${spec.targetDir}`)
  } catch (err) {
    await removeInstallDir(staging).catch(() => undefined)
    // 替换窗口内失败：旧备份已被改名就走回滚式改回，别留下「备份没了」。
    if (!fs.existsSync(spec.targetDir) && fs.existsSync(previous)) {
      await fsp.rename(previous, spec.targetDir).catch(() => undefined)
    }
    throw new Error(
      `安装前备份失败，已取消安装（当前版本保持可用）：${err instanceof Error ? err.message : String(err)}`,
    )
  }
}

/** 自动安装闸：把运行环境事实 + 在途登记合成纯判据输入，并补齐磁盘需求 */
async function evaluateGate(): Promise<AutoInstallBlocker[]> {
  if (!runtime) return ['system-unavailable']
  let conditions: AutoInstallConditions
  try {
    conditions = await runtime.canAutoInstall()
  } catch (err) {
    log('warn', `自动安装闸读取失败，继续等待：${String(err)}`)
    return ['system-unavailable']
  }
  let installerBytes = 0
  if (pendingUpdate) {
    try {
      installerBytes = (await fsp.stat(pendingUpdate.file)).size
    } catch {
      installerBytes = 0
    }
  }
  return autoInstallBlockers({
    ...conditions,
    requiredDiskBytes: Math.max(
      conditions.requiredDiskBytes,
      requiredInstallDiskBytes(installerBytes),
    ),
  })
}

async function maybeAutoInstall(): Promise<void> {
  if (!runtime || runtime.getMode() !== 'auto') return
  if (!pendingUpdate) return
  if (status.phase !== 'ready' && status.phase !== 'waitingIdle' && status.phase !== 'failed') return
  const blockers = await evaluateGate()
  if (blockers.length > 0) {
    transition({ type: 'waiting-idle', blockers })
    return
  }
  try {
    await applyUpdate({ auto: true })
  } catch {
    // applyUpdate 已把 failed/错误码落好；这里不再弹窗，定时器按退避再试
  }
}

async function autoTick(): Promise<void> {
  if (!runtime || autoTickRunning) return
  syncMode()
  if (runtime.getMode() !== 'auto') return
  autoTickRunning = true
  try {
    if (status.phase === 'available' && latestInfo) {
      try {
        await downloadUpdate(latestInfo, { auto: true })
      } catch {
        /* 已落 failed + 退避 */
      }
      return
    }
    if (status.phase === 'ready' || status.phase === 'waitingIdle') {
      await maybeAutoInstall()
      return
    }
    if (status.phase === 'failed') {
      if (status.nextRetryAt && currentNow() < status.nextRetryAt) return
      if (pendingUpdate) {
        await maybeAutoInstall()
        return
      }
      // 重启后没有内存里的版本信息：重新检查一次，失败即按退避等待
      transition({ type: 'checking' })
      try {
        const info = await checkUpdate(runtime.currentVersion)
        if (info) {
          latestInfo = info
          setCachedUpdate(info)
          transition({ type: 'available', version: info.version })
        } else {
          transition({ type: 'no-update' })
        }
      } catch (err) {
        noteUpdateCheckFailed(err)
      }
    }
  } finally {
    autoTickRunning = false
  }
}

/** 单测入口：跑一轮自动决策（生产路径由 configureUpdateRuntime 的定时器驱动） */
export async function runAutoUpdateTick(): Promise<void> {
  await autoTick()
}
