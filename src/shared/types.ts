/**
 * 双端共享纯类型（P2 类型共享批）：
 * 消除 src/renderer/src/types.ts 与 src/main/core/*、src/main/ipc.ts 中重复的类型定义。
 * 本文件为纯类型模块（无任何运行时导出），main 与 renderer 均以 `import type` / `export type` 引用，
 * 编译后不产生任何运行时依赖；字段取值按「两端的并集」取宽松版本（如可选字段）。
 * 注意：本文件不 import 任何模块，也不使用 electron / node 类型。
 */

// —— 通用响应包装 ——
export interface ApiResult<T> {
  success: boolean
  data: T | null
  error: string | null
}

// —— 工作区 / 产品集 / 配置 ——
export interface WorkspaceInfo {
  path: string
  name: string
  created_at: string
}

/** v2.4.9 S5：命名模板槽位（product_set/sub_folder/original_name/sequence；sequence 缺省/空 → 槽位跳过） */
export type NamingField = 'product_set' | 'sub_folder' | 'original_name' | 'sequence'

export interface NamingTemplate {
  product_set_prefix: string
  product_set_suffix: string
  sku_separator: string
  sku_fields: NamingField[]
  conflict_suffix: string
}

/**
 * v2.6.1：行业文件夹模板（只含五张子文件夹清单，不动一级域名）。
 * 内置词表与判定住 `src/shared/industryTemplates.ts`（放 shared 以便单测直接引用）。
 */
export interface IndustryTemplate {
  /** 内置：'general' | 'ecommerce' | ...；自定义：'custom:<名字>'（落 config 时由渲染层生成） */
  id: string
  /** 展示名：通用 / 电商 / 销售 / ...（自定义模板名可编辑） */
  name: string
  image_subfolders: string[]
  cert_subfolders: string[]
  doc_subfolders: string[]
  customer_subfolders: string[]
  supplier_subfolders: string[]
  /** 新建弹窗 placeholder 例：电商='如：夏季T恤系列'、医药='如：阿莫西林胶囊'；缺省回通用例 */
  example?: string
}

export interface WorkspaceConfig {
  name: string
  naming_template: NamingTemplate
  image_subfolders: string[]
  cert_subfolders: string[]
  /** v2.4.7：客户子文件夹默认集（旧 config 缺省时由 loadConfig 合并默认值，向后兼容零迁移） */
  customer_subfolders?: string[]
  /** v2.5.1（F1）：文档子文件夹默认集（同 customer_subfolders 缺省合并机制） */
  doc_subfolders?: string[]
  /** v2.5.5（对齐客户）：供应商子文件夹（旧 config 缺省时由 loadConfig 合并默认值；原决策 1 固定集已废止） */
  supplier_subfolders?: string[]
  /** v2.6.1：用户自定义模板（缺省 = []，不做合并兜底——空数组就是"没有自定义模板"） */
  custom_templates?: IndustryTemplate[]
}

export interface ProductSetInfo {
  name: string
  image_count: number
  cert_count: number
  /** v2.5.1（F1）：文档文件数（文档/ 递归统计，与 image_count/cert_count 同法） */
  doc_count: number
  created_at: string
  tags: string[]
  notes: string
  /**
   * v2.5.9（A9 刀1c）：该集图包/证书/文档域下**实际存在**的子文件夹（卡片显示与"点进去落哪儿"用）。
   * 可选：`search.ts` 那份 `ProductSetInfo` 构造点不填（它只做命中列表，不渲染文件夹行），
   * 渲染层对 `undefined` 保留旧的"读全局表"占位 ⇒ 不因这一笔让搜索结果缺字段变空行。
   */
  image_folders?: SubfolderEntry[]
  cert_folders?: SubfolderEntry[]
  doc_folders?: SubfolderEntry[]
}

export interface ProductSetStats {
  image_count: number
  cert_count: number
  /** v2.5.1（F1）：文档文件数 */
  doc_count: number
  created_at: string
}

export interface ProductSetCreateRequest {
  name: string
  tags?: string[]
  notes?: string
}

export interface ProductSetUpdateRequest {
  name: string
  tags?: string[]
  notes?: string
}

// —— 文件 / 元数据 ——
export interface FileEntry {
  name: string
  path: string
  size: number
  modified: string
  file_type: string
  /** 缩略图路径；无缩略图时可能为 null（渲染端以此判断占位） */
  thumbnail_path: string | null
  /** v2.4.4：文件标签（fileList 从 metadata 缓存 join；无元数据或缺省为空数组） */
  tags?: string[]
}

export interface FileMetadata {
  cert_type: string
  expiry_date: string
  tags: string[]
  notes: string
  added_at: string
}

export interface FileListRequest {
  product_set: string
  file_type: string
  sub_folder: string
  /**
   * v2.4.7：实体区域作用域，缺省 'productSet'（旧调用方零改动，PLAN §4.6）。
   * - 'productSet'：product_set 槽位 = 产品集名（现行为）
   * - 'customer'：product_set 槽位 = 客户名，file_type 忽略，sub_folder 为客户子文件夹
   * - 'supplier'（v2.4.9 S2）：product_set 槽位 = 供应商名，file_type 忽略，sub_folder 为供应商固定子文件夹
   */
  scope?: 'productSet' | 'customer' | 'supplier'
  /**
   * v2.4.4：媒体类型过滤（图包库「图片/视频」筛选用）。
   * 仅在图包目录（file_type='image'/'video'）语义下生效：传入后按条目实际类型过滤；
   * 不传则列出目录内全部文件（FileBrowser 文件管理视图依赖此行为）。
   */
  media_type?: 'image' | 'video'
}

/**
 * v2.5.9（A9 刀1）：列某实体某域下**实际存在**的子文件夹（tab 名单以盘为准）。
 * 请求形状与 `FileListRequest` 同口径：`product_set` 槽位承载实体名，`scope` 决定域根目录。
 */
export interface ListSubfoldersRequest {
  product_set: string
  /** 'image' | 'cert' | 'doc'；scope 为 customer/supplier 时忽略（实体根下一层即子文件夹） */
  file_type?: string
  scope?: 'productSet' | 'customer' | 'supplier'
}

/** 一个实际存在的子文件夹；`has_files` 供渲染层把空目录**淡一档显示**（A9 §三.2 用户拍板） */
/** v2.5.9（A9 刀4）：体检发现的一条"盘上有、模板表里没有" */
export interface UnregisteredFolder {
  scope: 'productSet' | 'customer' | 'supplier'
  entity: string
  /** image / cert / doc / customer / supplier——与哪一张模板表对不上 */
  kind: string
  name: string
}

/** v2.5.9（A9 刀4）：体检发现的一条"盘上真实为空"的目录 */
export interface EmptyFolderEntry {
  scope: 'productSet' | 'customer' | 'supplier'
  entity: string
  kind: string
  name: string
}

/** v2.5.9（A9 刀4）：老工作区体检报告（只读，不改任何东西） */
export interface SubfolderDriftReport {
  /** 扫了几个实体（产品集 + 客户 + 供应商） */
  scannedEntities: number
  /** 盘上有、模板表里没有 ⇒ A9 之后会**新出现**在界面/聚合页里的那批 */
  unregistered: UnregisteredFolder[]
  /** 模板表里登记了、但任何实体盘上都没有 ⇒ 死条目（只在新建实体时才生效） */
  templateOnly: string[]
  /** 盘上真实为空的目录 ⇒ A9 之后会淡显 */
  emptyFolders: EmptyFolderEntry[]
}

export interface SubfolderEntry {
  name: string
  has_files: boolean
}

/**
 * 2026-10-16（按页归位导入 · 批1）：单据资料区的三个域。
 *
 * 为什么单开一个类型而不是往 `ImportFileRequest.scope` 里加三个值：`scope` 的语义是
 * 「哪个**实体**域」，它的三值在 `files.ts` 里有六处消费者（listSubfolders / fileList /
 * builtinNotesDir / moveFiles / targetDir …），每处都写 `scope === 'customer' ? 客户名称 : … : '产品集'`
 * 这样的三元回落。加值 = 这六处同时获得"落进产品集分支"的新错法（不报错、静默拼错路径），
 * 而单据区根本没有实体名可承载。⇒ 新维度另开字段，`scope` 一字不动。
 *
 * 落点口径 = `core/subfolders.ts` 的 `docAreaDir`（唯一寻址口），与交换区归档同一条拼法
 * （`exchange.ts:426-427` 取日期前 4 位年段）。
 */
export type DocArchiveArea = 'quote' | 'invoice' | 'inbound' | 'contract'

export interface ImportFileRequest {
  source_paths: string[]
  target_product_set: string
  target_folder: string
  target_type: string
  sub_folder: string
  /** v2.4.7：scope 语义同 FileListRequest；'customer' 时 target_product_set 槽位承载客户名、file_type 忽略；'supplier'（v2.4.9 S2）同构（供应商名） */
  scope?: 'productSet' | 'customer' | 'supplier'
  /**
   * 2026-10-16（批1）：单据区导入（报价/发票/入库）。**给了 area 就当 area 优先**——
   * 此时 `scope` / `target_product_set` / `target_type` / `sub_folder` 四个槽位全部不参与寻址，
   * 渲染层一律传空串（空值在 `composeTargetName` 里天然跳过 ⇒ 文件名回落成 `原名_编号`，
   * 不会把年份硬塞进文件名）。
   */
  area?: DocArchiveArea
  /**
   * 2026-10-16（批1）：area 专用的年份段（4 位数字，落 `区/<YYYY>/`）。
   * 缺省 = 主进程按当前年补（拖进来的文件没有单据日期可依）；给了非 4 位数字一律报错，
   * 不做"猜一个"——静默纠段正是本批要防的那种漂移。后续 AI 认单据那一批会把单据日期填进来。
   */
  year?: string
  /** v2.3.0：批量导入取消标记（GlobalDropOverlay 生成，主进程轮询检测） */
  cancelToken?: string
  /** 原样导入压缩包：`.zip` 跳过命名模板，保留原文件名（同名冲突仍走 `_1`/`_2`） */
  preserve_archive_names?: boolean
}

/**
 * 3.3.1（D2，2026-11-27）：拖入文件夹/压缩包的**落点计划**。
 *
 * 只描述「里面有什么」，不含任何去处判断——用户 m02039 拍板不用算法猜产品集/子夹，
 * 所以这里的字段全是事实（名字、路径、文件数），去向由界面上一行一选。
 */
export interface DropMapRow {
  /** 这一行代表的来源：子目录本身；「散文件」行 = 它们所在的父目录 */
  path: string
  /** 这一行要导入的全部源路径（子目录 = 一个；散文件行 = 那些文件） */
  paths: string[]
  /** 显示名（只给人看，不做判据） */
  name: string
  /** 递归文件数（撞上限时是下限） */
  fileCount: number
  /** 里面还有子目录 ⇒ 界面标「深层嵌套」，默认落「未归类」 */
  nested: boolean
  /** 撞到计数上限（5000）⇒ fileCount 只是下限，界面显示「≥N」 */
  capped?: boolean
}

export interface DropMapItem {
  path: string
  name: string
  /** dir = 拖进来的文件夹；zip = 已解到临时夹；file = 单文件（含解不开的包） */
  kind: 'dir' | 'zip' | 'file'
  fileCount: number
  rows: DropMapRow[]
  /** zip 解出来的临时目录（取消/导入完成后由 dropmap:discard 清掉） */
  tempDir?: string
  /** 解压时被安全拦截的越界条目名（zip-slip），界面要如实说少了什么 */
  blockedEntries?: string[]
  /** 给人看的说明（解压退化、空包、读不到…）；没有就是 undefined */
  note?: string
}

export interface DropMapPlan {
  /** 本次计划的会话号（= 临时根最后一段，界面取消时用它收尾） */
  sessionId: string
  /** 临时根绝对路径（须在系统临时目录的 qihe-dropped 下） */
  tmpRoot: string
  items: DropMapItem[]
  /** keep 模式：顶层 `.zip` 按文件行处理，导入时保留原名 */
  preserveArchiveNames?: boolean
}

/**
 * 3.3.1（D3）：映射框确认后的一行 → 一个去处。字段与 ImportFileRequest 一一对应，
 * 但**不含** target_folder 的自由发挥：子夹只允许来自该集盘上实际存在的名字或「未归类」
 * （空串 = 域根），这个约束在界面攒 items 时就已经落好，主进程不再二次猜。
 */
export interface ImportMappedItem {
  /** 界面上的行号（回执对得上；纯展示，不参与寻址） */
  row_id?: string
  source_paths: string[]
  /** 产品集名（必填；空名行在界面就被拦下，不进这里） */
  product_set: string
  /** 图包/证书/文档三域之一（复用 target_type 既有语义） */
  target_type: string
  /** 子夹名；「未归类」= 域根 ⇒ 界面传空串 */
  sub_folder: string
}

export interface ImportMappedRequest {
  items: ImportMappedItem[]
  cancelToken?: string
  /** 界面按各行文件数算好的预期总数（进度分母；0/缺省 = 逐行累加） */
  expectedTotal?: number
  /** 原样导入压缩包：`.zip` 跳过命名模板（与 ImportFileRequest 同名同义） */
  preserve_archive_names?: boolean
}

export interface FileRenameRequest {
  path: string
  newName: string
}

export interface MoveFilesRequest {
  paths: string[]
  /** 目标绝对目录（与结构化目标二选一；保留兼容旧调用方/测试） */
  targetDir?: string
  /** 结构化目标：产品集名（后端拼路径，产品集名含特殊字符也安全） */
  target_product_set?: string
  /** 结构化目标：image → 图包，cert → 证书 */
  target_type?: string
  /** 结构化目标：子文件夹 */
  sub_folder?: string
  /** v2.4.7：scope 语义同 FileListRequest；'customer'/'supplier'（v2.4.9 S2）时结构化目标路径 = <区根>/<名>/<sub_folder> */
  scope?: 'productSet' | 'customer' | 'supplier'
}

export interface SubfolderCreateRequest {
  product_set: string
  file_type: string
  name: string
  /** v2.4.7：scope 语义同 FileListRequest；'customer' 时 config 写入 customer_subfolders；'supplier'（v2.4.9 S2）固定子文件夹集不写 config */
  scope?: 'productSet' | 'customer' | 'supplier'
}

export interface DeleteSubfolderRequest {
  product_set: string
  file_type: string
  name: string
  /** v2.4.7：scope 语义同 FileListRequest；'customer' 时 config 从 customer_subfolders 移除；'supplier'（v2.4.9 S2）无 config 键（固定集） */
  scope?: 'productSet' | 'customer' | 'supplier'
}

/**
 * 元数据保存请求。**全量覆盖语义**，不是补丁：`metadata.update()` 会用本请求里的四个字段
 * 整体替换该文件现有元数据，未携带（undefined）一律落到空值——只传 `tags` 就会清掉
 * `expiry_date`，反之亦然（v2.5.8 写截图样本时实测踩到：证书打完标签到期徽标就没了）。
 * 因此调用方必须先读后写：预览面板 `saveCurrentMetadata` 与 `shareView` 都是四字段齐传。
 */
export interface MetadataUpdateRequest {
  /** v2.4.2：改为绝对文件路径（主进程按路径推导 产品集/图包|证书/子文件夹，元数据 key 含子文件夹、跨平台分隔符统一） */
  file_path: string
  cert_type?: string
  expiry_date?: string
  tags?: string[]
  notes?: string
}

// —— v2.4.2：批量操作的聚合结果（部分失败不回滚，明细可见）——

export interface FailedItem {
  /** 失败的文件绝对路径或导入源路径 */
  path: string
  error: string
}

export interface ImportResult {
  imported: FileEntry[]
  failed: FailedItem[]
  /** v2.5.8（D3）：同位置同内容重复 → 直接跳过（不复制不建链不写元数据） */
  skipped: DedupItem[]
  /** v2.5.8（D3）：跨位置同内容 → 硬链接复用（磁盘只存一份；link 失败回退复制则不在此列） */
  linked: DedupItem[]
  /**
   * v2.6.7（车 3·F4）：随导入带来的**元数据**（标签/备注/cert_type/expiry_date）批量写失败的条数。
   * 原先这条只 `console.warn`：文件进来了、提示是"导入成功"，但标签筛选与到期提醒全对不上，
   * 用户没有任何信号。计数不进 `failed`（那个数组的语义是"文件没进来"，混进去等于报假数）。
   */
  metaFailed?: number
}

/** v2.5.8（D3）：去重明细——path=导入源，existing=工作区已有文件 */
export interface DedupItem {
  path: string
  existing: string
}

/**
 * 2.6.5（P1）：XLSX 批量建产品集的**部分成功**回传。
 * 旧实现逐行调 productSetCreate，撞到已存在直接 throw 整批中止——20 行里第 15 行撞名，
 * 前 14 个已建到盘上，界面却只弹「导入失败」且不刷新，用户以为什么都没发生。
 */
export interface ImportProductSetsResult {
  created: ProductSetInfo[]
  /** 盘上已有同名产品集，或文件内重名行 → 跳过（重跑导入的正常场景，不算失败） */
  skipped: string[]
  /** 空名（name 记「第 N 行」）或名称非法等 → 逐行失败，批不中止 */
  failed: { name: string; error: string }[]
}

/** v2.5.8（D3.5）：去重巡检结果——证书/文档域同内容文件重建硬链接 */
export interface SweepResult {
  groups: number
  relinked: number
  bytesSaved: number
  failed: FailedItem[]
  /** v2.6.7（车 4）：用户中途取消。计数是**真实的部分成果**（已重建的链接确实在盘上），
   *  取消不按失败报——"我按了取消"显示成红色错误是另一种误导。 */
  cancelled?: boolean
}

export interface BatchMoveResult {
  moved: FileEntry[]
  failed: FailedItem[]
}

export interface DeleteResult {
  deleted: number
  failed: FailedItem[]
}

// —— 仪表盘 / 搜索 ——
/**
 * 仪表盘「最近产品集」条目（v2.8.0 D0）。
 * updated_at 取该集下所有文件 modified 的最大值；空集回退目录 mtime。
 * 口径与 ProductSetInfo.created_at（目录 mtime）不同：这里回答「最近动过」，不是「何时创建」。
 */
export interface RecentProductSet {
  name: string
  image_count: number
  cert_count: number
  doc_count: number
  updated_at: string
  tags: string[]
}

export interface DashboardStats {
  total_product_sets: number
  total_images: number
  total_certs: number
  expiring_certs: number
  recent_files: FileEntry[]
  /** v2.4.7：客户数（客户/ 一级目录数） */
  total_customers?: number
  /** v2.4.9 打磨 M5：供应商数（供应商/ 一级目录数，同 total_customers 目录扫描口径；渲染端 ?? 0 兜底） */
  total_suppliers?: number
  /** v2.5.8（用户拍板 2026-09-07）：笔记数（三域「笔记」子文件夹 .md 聚合计数，同 /notes 工作台口径；目录缺失按 0） */
  total_notes?: number
  /** v2.8.0：文档数（产品集/文档/ 下全部文件；含 .md 笔记，故不再单列 total_notes） */
  total_docs?: number
  /** v2.8.0：最近更新的 4 个产品集（按 updated_at 降序） */
  recent_product_sets?: RecentProductSet[]
}

/** 3.9.3：仪表盘合同概览的一条（独立合同 + 旧实体合同都算） */
export interface DashboardContractItem {
  path: string
  name: string
  /** 工作区相对路径，统一 / 分隔 */
  relative_path: string
  modified: string
  direction: '应收' | '应付' | '双方' | '无方向'
  expiry_date: string
  tags: string[]
}

/** 3.9.3：仪表盘合同概览（独立 IPC，不挤进 DashboardStats 的六卡契约） */
export interface DashboardContractOverview {
  total: number
  due_soon: number
  expired: number
  truncated: boolean
  recent: DashboardContractItem[]
}

/** v3.4.0（S0，2026-11-28）：搜索可识别的文件类型；多类型之间是 OR */
export type SearchFileType = 'image' | 'pdf' | 'video' | 'other'

/** v3.4.0（S0）：日期条件的来源写法；UI 只用于回显与调试 */
export type SearchDatePreset =
  | 'today'
  | 'yesterday'
  | 'this_week'
  | 'last_week'
  | 'this_month'
  | 'last_month'
  | 'this_year'
  | 'last_year'
  | 'relative_days'
  | 'relative_weeks'
  | 'relative_months'
  | 'month'
  | 'day'

/** v3.4.0（S0）：本地日期范围，含首尾（YYYY-MM-DD 字符串比较） */
export interface SearchDateRange {
  from: string
  to: string
  /** 给人看的短标签：今天 / 上周 / 2026年10月 / 近7天 */
  label: string
  preset: SearchDatePreset
}

export type SearchConditionKind = 'token' | 'type' | 'date'

/** v3.4.0（S0）：给搜索页工具条显示的已识别条件 */
export interface SearchCondition {
  kind: SearchConditionKind
  /** 条件短标签：合同 / 图片 / 上周 */
  label: string
  /** 原始值：合同 / image / 2026-11-16~2026-11-22 */
  value: string
}

/** v3.4.0（S0）：parseSearchQuery 的纯数据产物 */
export interface SearchQueryPlan {
  raw: string
  tokens: string[]
  types: SearchFileType[]
  date?: SearchDateRange
  conditions: SearchCondition[]
}

export type SearchSourceKind =
  | 'product_set'
  | 'customer'
  | 'supplier'
  | 'invoice'
  | 'quote'
  | 'inbound'
  | 'contract'
  | 'workspace'

/** v3.4.0（S0）：命中文件的来源区域；工作区散文件 name 为空串 */
export interface SearchSource {
  kind: SearchSourceKind
  name: string
}

/** v3.4.0（S0）：搜索命中的文件 —— FileEntry 的加法扩展，旧字段一个不少 */
export interface SearchFileHit extends FileEntry {
  /** 相对工作区根的路径，统一 / 分隔；只用于展示 */
  relative_path?: string
  source?: SearchSource
}

export interface SearchResult {
  files: SearchFileHit[]
  product_sets: ProductSetInfo[]
  /** v2.4.7：客户实体命中（客户名/别名/标签命中，对齐产品集结果形态） */
  customers?: CustomerInfo[]
  /** v3.4.0（S0）：只装「名称/标签直接命中」的产品集；因文件命中带出的不进这里 */
  direct_product_sets?: ProductSetInfo[]
  /** v3.4.0（S0）：只装「名称/别名/标签直接命中」的客户；因文件命中带出的不进这里 */
  direct_customers?: CustomerInfo[]
  /**
   * v2.6.7（车 4.2）：扫描期间**读不动**的目录（ENOENT 之外的错误，如 EACCES/IO）。
   * 此前这些目录被 `.catch(() => [])` 静默吞掉 ⇒ 结果悄悄少一块，用户却以为搜全了。
   * 只列目录本身，不带文件名（隐私与文案长度都可控）。
   */
  incomplete?: string[]
  /** v2.6.7（车 4.2）：被新查询顶掉而中途中止 ⇒ 本份结果是**部分**的，调用方按作废处理 */
  cancelled?: boolean
}

// —— 标签 / 回收站 ——
/** v2.5.7（A3）：标签业务域。undefined = general（全域可见——tags.json 零迁移）；
 *  笔记 = 文件 → file 域（枚举不含 note）。
 *  2026-08-30 用户拍板：ledger 彻底拆分 → invoice（发票）/ quote（报价）；旧 ledger 值读时映射 general。 */
export type TagScope = 'general' | 'file' | 'product_set' | 'client' | 'supplier' | 'invoice' | 'quote'

export interface TagInfo {
  name: string
  color: string
  count: number
  /** 父标签名（子标签）或 null（顶层标签） */
  parent: string | null
  /** 子标签名列表（仅顶层标签有） */
  children: string[]
  /** 固定色预设标签（颜色不可改） */
  builtin: boolean
  /** v2.3.0：是否已定义；false = 被引用但 tags.json 无定义的「孤儿标签」 */
  defined?: boolean
  /** v2.5.7（A3）：业务域；undefined/缺省 = general（全域） */
  scope?: TagScope
  /** v3.4.0（X4）：域来源——own=自己写了域（独立）；parent=未写域、随父；usage=孤儿按唯一使用源推断 */
  scopeSource?: 'own' | 'parent' | 'usage'
}

export type TrashKind = 'file' | 'subfolder' | 'productSet' | 'customer' | 'supplier'

export interface TrashEntry {
  id: string
  /** 删除前的原始绝对路径 */
  originalPath: string
  deletedAt: string
  kind: TrashKind
  name: string
  size: number
}

// —— v2.4.4：压缩分享 / 解压 ——
/** X5：产品集文件级打包选择；relativePaths 统一 POSIX `/`，相对 root。 */
export interface ArchiveSelection {
  root: string
  relativePaths: string[]
}
export interface ArchiveListEntry {
  /** 相对产品集根的 POSIX 路径，如 `图包/主图/a.jpg` */
  relativePath: string
  name: string
  size: number
  mtimeMs: number
  fileType: 'image' | 'pdf' | 'video' | 'other'
}
export interface ArchiveListResult {
  /** 产品集根的 realpath；打包时原样作为 selection.root 回传 */
  root: string
  entries: ArchiveListEntry[]
  total: number
}
export interface ArchiveCompressRequest {
  /** 待压缩的文件/目录绝对路径（须在工作区内） */
  paths: string[]
  /** 压缩包文件名（不含 .zip）；缺省按「<产品集名>_分享 或 分享_时间戳」自动生成 */
  name?: string
  /** 取消令牌（与导入取消同机制） */
  cancelToken?: string
  /** v2.5.7（A2 笔记）：整包压缩时跳过内建「笔记」子文件夹（精确相对路径 <产品集>/文档/笔记/；
   *  仅整包入口为 true 时传递；文件级压缩不传——保持默认不排除，向后兼容） */
  excludeNotes?: boolean
  /** X5：按文件选择打包；存在时 paths 必须只有 root 一项，且 zip 条目与 relativePaths 一致 */
  selection?: ArchiveSelection
}
export interface ArchiveExtractRequest {
  /** .zip 文件绝对路径（须在工作区内） */
  zipPath: string
  /** 'here' = 解压到当前文件夹；'folder' = 解压到 <zip 名>/ 子文件夹 */
  mode: 'here' | 'folder'
  /** 取消令牌 */
  cancelToken?: string
}
export interface ArchiveProgress {
  phase: 'compress' | 'extract'
  done: number
  total: number
  /** 当前处理条目名 */
  current: string
}
export interface ArchiveResult {
  /** 产物绝对路径（压缩包 / 解压目标目录） */
  path: string
  /** 处理的条目数 */
  count: number
  /** 总字节数 */
  size: number
  /**
   * v2.6.7（车 3·F6）：解压时被**安全拦截**（zip-slip：条目名带 `../` 或绝对路径）而未落盘的条目名。
   * 原先这些条目 `continue` 静默丢弃，`count` 只报实到数 —— 从外部工具做的分享包里解出
   * "N 个文件成功"、实际少了几张，用户无从知道被谁拦了。拦仍然要拦，只是不许不说。
   */
  blockedEntries?: string[]
}

/** v2.5.7（A2 笔记）：最近笔记条目（"文档即笔记"——文件区内建「笔记」子文件夹的 .md） */
export interface NoteEntryInfo {
  /** 工作区相对路径（/ 分隔） */
  relPath: string
  /** 绝对路径（v2.5.8 笔记库对标：渲染层预览/重命名/删除/打标吃绝对路径，同 FileEntry.path 口径） */
  path: string
  /** 归属实体名（产品集/客户/供应商名） */
  entity: string
  /** 实体类型 */
  kind: 'product_set' | 'customer' | 'supplier'
  /** 标题 = .md 文件名去扩展名 */
  title: string
  /** 文件修改时间（ISO） */
  mtime: string
  /** 文件大小（字节） */
  size: number
}
// —— v2.4.8：导出区条目（工作区/导出/ 下的压缩分享产物）——
export interface ExportEntry {
  /** 文件名（如 xx.zip） */
  name: string
  /** 绝对路径 */
  path: string
  /** 文件大小（字节） */
  size: number
  /** 修改时间（ISO 字符串） */
  mtime: string
}
export interface ArchiveEventPayload {
  success: boolean
  cancelled?: boolean
  error?: string | null
  result?: ArchiveResult | null
}

// —— v2.4.4：批量打标 ——
export interface BatchTagRequest {
  paths: string[]
  /** 添加的标签（已有则跳过） */
  add?: string[]
  /** 移除的标签（没有则跳过） */
  remove?: string[]
}
export interface BatchTagResult {
  updated: number
  failed: FailedItem[]
}

// —— v2.4.7：客户 / 发票 / 入库 / 交换区 ——

/** 客户（对外展示，对齐 ProductSetInfo 形态：name/file_count/tags/notes/created_at/updated_at 必填，其余可选） */
export interface CustomerInfo {
  name: string
  /** 文件数统计（客户目录递归计数） */
  file_count: number
  alias?: string
  country?: string
  contact?: string
  source?: string
  /** 客户类型（ERP 系统 company/individual 中文枚举；缺省=未分类，v2.4.9 S1） */
  type?: '企业' | '个人'
  phone?: string
  email?: string
  address?: string
  tags: string[]
  notes: string
  /** 关联产品集名数组（唯一写点在客户侧，产品集侧只读反查） */
  related_product_sets?: string[]
  /** 预留命名空间（v2.7 erp-bridge 写回；本体只读不校验、API 面不含入参） */
  erp_ext?: Record<string, unknown>
  created_at: string
  updated_at: string
}

/** customers.json 单条档案（客户名 = 目录名 = JSON key，不重复存于档案内；读取侧宽松容错） */
export interface CustomerExtraInfo {
  alias?: string
  country?: string
  contact?: string
  source?: string
  /** 客户类型（ERP 系统 company/individual 中文枚举；缺省=未分类，旧档案宽松读取，v2.4.9 S1） */
  type?: '企业' | '个人'
  phone?: string
  email?: string
  address?: string
  tags?: string[]
  notes?: string
  related_product_sets?: string[]
  /** 预留命名空间（本体不校验其结构） */
  erp_ext?: Record<string, unknown>
  created_at?: string
  updated_at?: string
}

export interface CustomerCreateRequest {
  name: string
  alias?: string
  country?: string
  contact?: string
  source?: string
  type?: '企业' | '个人'
  phone?: string
  email?: string
  address?: string
  tags?: string[]
  notes?: string
  related_product_sets?: string[]
}

/** 客户档案更新：不含 erp_ext 字段（本体物理不可写，v2.7 erp-bridge 才写回） */
export interface CustomerUpdateRequest {
  name: string
  alias?: string
  country?: string
  contact?: string
  source?: string
  /** v2.6.5 §八-6（跨仓已拍）：空串 = 未分类（显式清空，落盘 delete）；undefined = 未携带（保留原值） */
  type?: '企业' | '个人' | ''
  phone?: string
  email?: string
  address?: string
  tags?: string[]
  notes?: string
  related_product_sets?: string[]
}

// —— v2.4.9 S2：供应商（对齐客户范式：name = 目录名 = JSON key；目录扫描为实，suppliers.json 为档案）——

/** 供应商（对外展示，对齐 CustomerInfo 形态；name = 目录名 = suppliers.json key） */
export interface SupplierInfo {
  /** 主键 = 目录名 */
  name: string
  /** 联系人 */
  contact?: string
  phone?: string
  email?: string
  address?: string
  notes?: string
  /** 标签（沿用标签体系） */
  tags?: string[]
  /** 关联产品集名数组（唯一写点在供应商侧，产品集侧只读反查留 v2.7，v2.4.9 打磨 M8） */
  related_product_sets?: string[]
  /** 文件数统计（供应商目录递归计数，同客户） */
  file_count: number
  /** 预留命名空间（v2.7 ERP 系统 同步，本体只读不校验、API 面不含入参） */
  erp_ext?: Record<string, unknown>
  created_at: string
  updated_at: string
}

/** suppliers.json 单条档案（同上但全可选；读取侧宽松容错同 customers.json） */
export interface SupplierExtraInfo {
  contact?: string
  phone?: string
  email?: string
  address?: string
  notes?: string
  tags?: string[]
  related_product_sets?: string[]
  /** 预留命名空间（本体不校验其结构） */
  erp_ext?: Record<string, unknown>
  created_at?: string
  updated_at?: string
}

export interface SupplierCreateRequest {
  name: string
  contact?: string
  phone?: string
  email?: string
  address?: string
  notes?: string
  tags?: string[]
  /** 关联产品集名数组（透传 create；校验产品集存在，拒绝孤儿关联，v2.4.9 打磨 M8） */
  related_product_sets?: string[]
}

/** 供应商档案更新：不含 erp_ext 字段（本体物理不可写，同 CustomerUpdateRequest 口径） */
export interface SupplierUpdateRequest {
  name: string
  contact?: string
  phone?: string
  email?: string
  address?: string
  notes?: string
  tags?: string[]
  /** 关联产品集名数组（未传保留原值；校验产品集存在 + 去重，v2.4.9 打磨 M8） */
  related_product_sets?: string[]
}

/** 发票台账记录（invoices.json: { invoices: Record<发票号码, InvoiceRecord> }；号码 = 查重主键 = key） */
export interface InvoiceRecord {
  /** 发票号码 */
  number: string
  /** 发票代码（数电票可空） */
  code?: string
  /** 开票日期（写入归一化 YYYY-MM-DD） */
  date: string
  /** 金额（价税合计，元）；仅展示与页内合计，不进任何计算 */
  amount: number
  /** 开票方名称 */
  seller: string
  /** 购买方抬头 */
  buyer: string
  /** 状态枚举，自由流转（允许纠正误操作） */
  status: '待报销' | '已报销' | '已入账'
  /** 关联客户名（客户被删时保留字面值，UI 灰显） */
  customer?: string
  /** 关联供应商名（v2.5.7 补丁线，进项票归属；名字引用语义同 customer——供应商被删时保留字面值，改名级联） */
  supplier?: string
  /** 待办日期（30 天内且状态 ≠ 已入账 → 待办提醒，语义用户自定） */
  due_date?: string
  /** 归档主体：工作区相对路径（/ 分隔），指向 发票/<YYYY>/ 下原件 */
  file_path: string
  /** 标签名数组，走 `invoice` 域。**发票与入库单共域**（2026-10-10 拍板：同属票据台账、常同批归档） */
  tags?: string[]
  notes?: string
  /** 预留命名空间（v2.7 OCR 插件写回），本体不校验 */
  ocr_ext?: Record<string, unknown>
  created_at: string
  updated_at: string
}

/** 入库单记录（inbound.json: { records: Record<单据编号, InboundRecord> }；编号 = 查重主键 = key） */
export interface InboundRecord {
  /** 单据编号 */
  id: string
  /** 入库日期（归一化 YYYY-MM-DD） */
  date: string
  /** 供应商（自由文本，不建供应商表；旧数据兼容不迁移） */
  supplier: string
  /** 关联供应商名（名字引用；供应商删除/重命名时保留字面值或由 BoxService.renameSupplier 级联，不校验存在性） */
  supplier_id?: string
  /** 关联产品集名（chip 跳转，打通「产品 → 入库凭证」下钻） */
  product_set?: string
  /** 归档主体：入库/<YYYY>/ 下文件相对路径 */
  file_path: string
  /** 金额合计（仅展示） */
  amount?: number
  /** 2026-10（标签接通批）：标签名数组（同 InvoiceRecord.tags 语义，走 `invoice` 域——
   *  入库单与发票同属票据台账、常同批归档，2026-10-10 拍板共域）。老档无此字段 ⇒ 读侧 `r.tags ?? []` 兜底，零迁移。 */
  tags?: string[]
  notes?: string
  created_at: string
  updated_at: string
}

/** 交换区投递回执（交换区/已处理/<id>.receipt.json） */
export interface ExchangeReceipt {
  id: string
  status: 'ok' | 'error' | 'duplicate'
  /** 归集后的目标相对路径（ok 时非空） */
  target_paths: string[]
  error?: string
  processed_at: string
}

// —— v2.4.9 S3：报价单（对齐ERP 系统 报价单 Quotation；明细行 + 三态状态机；台账 报价.json: { quotes: Record<报价单号, QuoteRecord> }）——

/** 报价明细行（金额写入时计算：amount = round2(qty × unit_price)，外部注入不一致拒绝） */
export interface QuoteLine {
  /** 品名 */
  product: string
  /** 货号 */
  sku?: string
  /** 数量（≥1） */
  qty: number
  /** 单价（元，两位小数） */
  unit_price: number
  /** 小计 = round2(qty × unit_price)（写入时计算） */
  amount: number
}

/** 报价单记录（报价单号 = 查重主键 = key） */
export interface QuoteRecord {
  /** 报价单号（查重主键，自动生成或手输覆盖） */
  quotation_no: string
  /** 报价日期 YYYY-MM-DD（归档年份基准） */
  date: string
  /** 关联客户名（改名级联更新；删除保留字面值 UI 灰显） */
  customer?: string
  /** 明细行（≥1 行） */
  lines: QuoteLine[]
  /** 汇总 = round2(Σ lines.amount)（写入时计算） */
  total_amount: number
  /** 状态枚举（对齐 keji draft/confirmed/revising） */
  status: '草稿' | '已确认' | '修订中'
  /** 确认时间 ISO（状态→已确认时写入；修订中→已确认 刷新） */
  confirmed_at?: string
  notes?: string
  /** 归档主体：报价/<YYYY>/ 下原件（PDF/图片），可空 */
  file_path: string
  /** 2026-10（标签接通批）：标签名数组，走 `quote` 域（同 InvoiceRecord.tags 语义）。
   *  老档无此字段 ⇒ 读侧 `?? []` 兜底，零迁移。 */
  tags?: string[]
  /** 预留命名空间（v2.7 keji 同步写回：confirmed_by/expand/keji_lines），本体只读不校验、API 面不含入参 */
  quote_ext?: Record<string, unknown>
  created_at: string
  updated_at: string
}

/** 新建请求：quotation_no 可选（不传自动生成 QT-YYYYMMDD-序号；传了查重覆盖）；total_amount/quote_ext 不在 API 面（内部计算/只读保留） */
export interface QuoteCreateRequest {
  quotation_no?: string
  /** 报价日期（严格 YYYY-MM-DD） */
  date: string
  /** 关联客户名（名字引用，不校验存在性） */
  customer?: string
  /** 明细行（≥1 行） */
  lines: QuoteLine[]
  notes?: string
  /** 2026-10（标签接通批）：新建即带标签（去重后写入；空数组/未传 = 不落字段） */
  tags?: string[]
  /** 归档主体：工作区绝对路径或 报价/<YYYY>/ 相对路径（/ 分隔），须位于 报价/ 区且真实存在；可空 */
  file_path?: string
}

/** 编辑请求：quotation_no = 记录单号（查重主键，必填）；total_amount/quote_ext 不在 API 面 */
export interface QuoteUpdateRequest {
  quotation_no: string
  /** 未传保留原值 */
  date?: string
  customer?: string
  /** 明细行变更（status='已确认' 时拒绝——明细锁定，须先转修订中） */
  lines?: QuoteLine[]
  notes?: string
  /** 2026-10（标签接通批）：未传 = 保留原值；空数组 = 清空并删字段（同 InvoiceUpdateRequest.tags 口径）。
   *  标签**不受明细锁定约束**——已确认单只锁 lines，改标签是档案批注不是改价。 */
  tags?: string[]
  file_path?: string
}

// —— v2.5：插件宿主（宿主 → 渲染层共享类型；协议契约见 src/plugins/types.ts，此处为可序列化镜像）——

/**
 * 加密插件取钥/解密失败的**结构化分类码**（v2.6 缺陷修复：宿主插件页兜底）。
 *
 * 分类在主进程算（那里同时握着云端 code 与 HTTP 状态），渲染层**只按这五个值分流出路**，
 * 绝不去 `includes('需要订阅')` 猜中文文案——措辞改字就会让引导走偏。
 * 每个值恰好对应一条用户能走的路：
 * - `SUBSCRIPTION_REQUIRED` 权益未生效 → 去订阅
 * - `NOT_LOGGED_IN` 未登录 / 登录态失效（含云端 401）→ 去登录
 * - `NETWORK` 网络不可达 / 云端临时故障 / 回包异常 → 就地重试
 * - `TAMPERED` 包内容与云端登记不符 / 解密失败 → 去重装
 * - `NOT_REGISTERED` 该版本未在云端登记密钥（含未识别的云端码，兜底归此）→ 联系插件发布方
 */
export type PluginLoadErrorCode =
  | 'SUBSCRIPTION_REQUIRED'
  | 'NOT_LOGGED_IN'
  | 'NETWORK'
  | 'TAMPERED'
  | 'NOT_REGISTERED'

/**
 * 已安装插件运行时状态（宿主 → 渲染层 list() 输出）。
 * 纯 JSON 可序列化；name/description 为宿主解析后的展示字符串（manifest.name 可为 PluginText map，
 * 宿主按当前 locale 解析后输出）；permissions 与 manifest.permissions 同构。
 */
export interface PluginInfo {
  /** 全局唯一插件 id（域名倒序，如 com.qihe.hello） */
  id: string
  /** 展示名（manifest.name 解析后的字符串） */
  name: string
  /** 插件版本（语义化版本） */
  version: string
  /** 插件所针对的宿主 API 版本 */
  apiVersion: number
  /** 能力类型（ipc / pages / commands） */
  kind: string[]
  /** 启停状态（可被 userData/plugins/config.json 覆盖） */
  enabled: boolean
  /** 运行状态：enabled 启用 / disabled 禁用 / broken 校验失败或熔断 */
  state: 'enabled' | 'disabled' | 'broken'
  /** broken 原因（管理页展示，如 apiCompat 不兼容 / id 冲突 / 缺入口 / 熔断失败计数） */
  brokenReason?: string
  /** 最近一次激活/加载失败原因（管理页展示；激活成功清零。如加密插件取钥失败：需要订阅 / 版本未登记 /
   *  密文不符被拒 / 云端故障可重试——原因与出路在同一句里，v2.6 批 7） */
  lastError?: string
  /** 最近一次加载失败的结构化分类码（`lastError` 的「同类码」，取钥/解密失败才有；激活成功一并清零）。
   *  分类在主进程算（那里同时握着 code 与 HTTP 状态），渲染层**只按此码分流出路**——
   *  禁止靠 `lastError` 的中文文案猜（措辞改字就会让引导走偏，反例见渲染层 `catalogErrorGuidance` 注释）。
   *  v2.6 缺陷修复：加密插件取钥被拒时，插件页据此画「原因 + 能点的出路按钮」，不再抛裸 TypeError。 */
  lastErrorCode?: PluginLoadErrorCode
  /** 描述（manifest.description 解析后的字符串） */
  description?: string
  /** 作者 */
  author?: string
  /** 插件图标（管理页展示） */
  icon?: string
  /** 状态同步范围镜像（v2.5 增量，PLAN §3.1：global = 状态将随设备同步；缺省 'local'） */
  syncScope?: 'global' | 'local'
  /** 页面入口（manifest.pages 解析后的镜像，label 已解析为字符串）。
   *  渲染层宿主经 list() 派生 Sidebar 插件分组与动态路由表（PLAN §5.1），缺失时该插件页面能力不可注入 */
  pages?: Array<{
    /** 路由路径（带插件前缀，如 /plugin/ai） */
    path: string
    label: string
    icon: string
    group: string
    /** 包内相对路径（宿主经 qihebox://plugin/<id>/ 协议 URL 动态 import，组件 = 模块默认导出）。
     *  与 screen 二选一：声明式页面（v3.1）只有 screen */
    component?: string
    /** 声明式页面定义（v3.1 期 5）：包内 .json 相对路径，由宿主内置组件表渲染 */
    screen?: string
  }>
  /** 右键命令（manifest.commands 解析后的镜像；渲染层派生右键菜单注入槽，PLAN §5.3） */
  commands?: Array<{
    /** 插件内唯一命令 id */
    id: string
    label: string
    scope: 'file' | 'global'
    /** 可见性过滤：仅匹配的文件类型出现该命令 */
    when?: { exts?: string[] }
    /** 「打开本插件页面」命令（manifest commands[].openPage 镜像；宿主改走交接+导航，不执行回调） */
    openPage?: string
  }>
  /** 声明式权限（仅展示，v1 不强制拦截，见 PLUGIN.md §2.6；account 为 v2.5 增量，customers/share 为 v2.5.1 A 流增量，
   *  suppliers 为 v2.5.4 增量，workspace 为 2026-10-12 B18 增量——后两位此前漏镜像，渲染层展示汇总看不见） */
  permissions?: {
    network?: string[]
    clipboard?: boolean
    notification?: boolean
    account?: boolean
    customers?: boolean
    suppliers?: boolean
    share?: boolean
    workspace?: boolean
  }
  /** 最近一次激活耗时（毫秒，管理页可观测） */
  activationMs?: number
  /** IPC 调用累计次数 */
  callCount: number
  /** 失败累计次数（熔断计数依据） */
  failCount: number
  /** 安装时间（ISO 字符串） */
  installedAt: string
}

// —— v2.6 批 2：官方索引目录（catalog）与下载安装形态（公开契约见 docs/PLUGIN.md §5.3）——

/**
 * 官方目录里的**单个插件版本**（`versions.json` 的一行）。
 * 兼容映射判据见 `src/main/plugins/catalog.ts`：宿主按 `apiCompat` 与 `minHostVersion` 过滤后取最高版本。
 */
export interface PluginCatalogVersion {
  /** 插件版本（语义化版本） */
  version: string
  /** 所需宿主 API 版本范围 [min, max]（缺省 [1,1]，与 manifest.apiCompat 同口径） */
  apiCompat?: [number, number]
  /** 宿主产品版本下限（如 '2.6.0'；缺省不限） */
  minHostVersion?: string
  /** 包体字节数（管理页展示「体积」；服务端不给时缺省） */
  size?: number
  /**
   * 本版本的更新说明（2.6.2 增量，只增不改）。
   * 服务端磁盘 manifest 早已带此字段（发布脚本 `--release-notes` 写入），本批起宿主接上并在
   * 插件详情里按版本时间线展示。**缺省 = 该版没写说明**：界面如实说"这一版官方没写更新说明"，
   * 不编内容、也不静默藏掉整块（用户会以为"没有变化"，而事实是"官方没说")。
   */
  releaseNotes?: string
  /** .qbox 包整体 SHA-256（64 位十六进制；安装前逐字节校验） */
  sha256: string
  /** 包体下载地址（绝对 https；同源 http 仅用于自建/内网部署）。下载需登录态 */
  downloadUrl: string
}

/**
 * 官方目录条目（宿主 → 渲染层 `catalog()` 输出）。
 * 纯 JSON 可序列化；`compatible` / `selected` / `reason` 为**宿主按自身 API/产品版本派生**的字段
 * （服务端只给 id/name/... /versions，不判断宿主兼容性）。
 */
export interface PluginCatalogEntry {
  /** 插件 id（域名倒序，与 manifest.id 一致） */
  id: string
  /** 展示名 */
  name: string
  /** 一句话描述 */
  description?: string
  /** 作者 / 组织名 */
  author?: string
  /** 图标 URL（https；插件未下载，包内路径不可用） */
  icon?: string
  /**
   * 截图 URL（https，2.6.2 增量）。服务端最多给 3 张，宿主读侧同样**截到 3 张并丢弃非 https 条目**
   * （公网图片面由发布链的体积闸把关，宿主只兜形状）；一张都不合法时本字段缺省。
   * 缺图 = 界面整块不显示图位（不留空框、不显示破图）。
   */
  images?: string[]
  /** 功能详情长文（纯文本，可含换行；2.6.2 增量。上限由服务端写入侧把关，宿主不截断以免显示假内容） */
  detail?: string
  /** 来源描述（缺省「官方」，管理页逐项展示） */
  source?: string
  /** permissions 摘要（仅展示；与 manifest.permissions 同构，'*' 需服务端审查） */
  permissions?: PluginInfo['permissions']
  /** 版本列表（服务端全量；宿主不裁剪，供管理页展示「为什么不可用」） */
  versions: PluginCatalogVersion[]
  /** 宿主派生：存在与当前宿主兼容的版本 */
  compatible: boolean
  /** 宿主派生：选中可安装版本（最新兼容版本；不兼容时缺省） */
  selected?: PluginCatalogVersion
  /** 宿主派生：不兼容原因（中文；`compatible=false` 时给出） */
  reason?: string
}

/**
 * 匿名骨架目录条目（2.6.8 S4）。服务端 `/api/box/plugin-catalog/skeleton` 的**全部**可见字段：
 * id / name / icon / description 四个，没有 versions、没有 downloadUrl、没有 sha256、没有 entitlement。
 *
 * 为什么单列一个类型而不是复用 `PluginCatalogEntry`：这条链是给**未登录**用户看的"有什么、干什么"，
 * 而 `versions/downloadUrl` 合起来就是"能不能拿到包"——那属于付费闭源包的下发面，恒需登录。
 * 类型里不存在这些字段，渲染层就写不出"顺手显示版本号"的代码；服务端侧同理由白名单结构体把关。
 */
export interface PluginCatalogSkeletonEntry {
  /** 插件 id（域名倒序，与 `PluginCatalogEntry.id` 同值同形状） */
  id: string
  /** 展示名 */
  name: string
  /** 图标 URL（缺省 = 界面不显示图位，不留空框） */
  icon?: string
  /** 一句话描述 */
  description?: string
}

/**
 * 一条"登录后可以做什么"（2.6.8 S6）。**文本全部来自服务端 manifest**，
 * 宿主侧零字硬编码：好处口径要改不必出包，也保证公开仓里不落一句转化文案。
 * 服务端没给（键缺省）⇒ 整块不渲染，不回落写死清单。
 */
export interface PluginLoginBenefit {
  title: string
  detail?: string
}

/** 匿名骨架目录响应（宿主解析后的形状） */
export interface PluginCatalogSkeleton {
  /** 服务端清单生成时间（RFC3339；仅作"目录是否新鲜"的展示判据，宿主不据此判可用） */
  generatedAt: string
  plugins: PluginCatalogSkeletonEntry[]
  /** 缺省 ⇒ 好处区整块不显示（见 `PluginLoginBenefit` 的口径说明） */
  loginBenefits?: PluginLoginBenefit[]
}

/**
 * `install()` 双形态入参（docs/PLUGIN.md §5.3）：
 * - `{ filePath }` 侧载：需开发者模式（DEV_MODE_REQUIRED），行为零变更；
 * - `{ downloadUrl, sha256 }` 官方索引：需登录态，SHA-256 逐字节校验，不要求开发者模式。
 */
export type PluginInstallSource = { filePath: string } | { downloadUrl: string; sha256: string }

// —— v2.5.3 常驻轻壳：窗口生命周期消息契约（设计 §五；shared/preload/ipc 三件套）——
// main → renderer 事件（preload windowLifecycle.on* 白名单订阅，通道 qihebox:event:window:*)：
//   prepare-hide / restored（generation 标记会话）
// renderer → main ACK（preload 两个固定方法，禁止暴露任意 channel send）：
//   qihebox:window:parked / qihebox:window:first-frame
// 2026-08-19 热修：prepare-show / FrameWitness 网格契约删除（托盘长时隐藏冻结事故根治，
// 改「先显示、后验证」——内部托盘冻结根治设计文档）。

// v2.6.3（M7）：`'minimize'` 死值撤销——最小化改真最小化，不再经 hide 状态机发 prepare-hide
export type WindowHideSource = 'close' | 'system-pause'
export type WindowShowSource = 'startup' | 'tray' | 'activate' | 'second-instance' | 'wake'

/** main → renderer：prepare-hide（隐藏前通知渲染层卸载重资源） */
export interface WindowPrepareHideMessage {
  generation: number
  source: WindowHideSource
  sentAt: number
}

/** renderer → main：parked-ack（重资源卸载完成） */
export interface WindowParkedAckMessage {
  generation: number
}

/** renderer → main：first-frame-ack（冷启动首帧已提交；starting 双闸门用） */
export interface WindowFirstFrameAckMessage {
  generation: number
}

/** main → renderer：window:restored（恢复完成；generation 标记本次会话） */
export interface WindowRestoredMessage {
  generation: number
}

// —— v2.5.9（A7 计算）——
// 一条计算记录（calcs.json 的 Record key = id）；权威 = 内部计算设计文档（不进公开仓）§三。
// expression/result 都是**展示态**（× ÷ 已渲染、数字已千分位两位）；resultKind 区分日期结果。
// saved=false（暂存）也持久化——"临时"指身份还不是资料，不是"还没落盘"。

export interface CalcRecord {
  id: string
  /** 展示态算式（× ÷ 渲染 + 规整空格） */
  expression: string
  /** 展示态结果（千分位文本或 YYYY-MM-DD） */
  result: string
  resultKind: 'number' | 'date'
  /**
   * 所属容器 id（v2.6.1 容器化新增，additive 字段）。
   * 老工作区无此字段的记录，首次打开时统一迁移到自动创建的「默认」容器（幂等、只写一次）。
   */
  container_id: string
  /** 标题（可选；update 传 '' 清空） */
  title?: string
  /** 备注（可选，如「XX客户的报价，含15个点毛利」；update 传 '' 清空） */
  note?: string
  /** false=暂存，true=已标记（两态唯一视觉差异 = 历史行上的「已标记」小标签） */
  saved: boolean
  created: string
  updated: string
}

/** 记一条（解析与格式化在渲染层用 shared/calc 完成后传入展示态） */
export interface CalcCreateRequest {
  expression: string
  result: string
  resultKind: 'number' | 'date'
  /** 归属容器（必填：服务端校验容器存在，缺省/不存在都拒绝） */
  container_id: string
  title?: string
  note?: string
}

/**
 * 计算容器（v2.6.1 B15）：左栏「对话/笔记本」一层，落 `<ws>/.qihefilemanager/calc-containers.json`
 * （`Record<id, CalcContainer>`，沿用「新文件无迁移问题」优点，不动 calcs.json 的 Record 形状）。
 * 删除容器 = 连其中记录一起删（确认文案由 UI 层点明条数）。
 */
export interface CalcContainer {
  id: string
  /** 容器名（写入侧 trim；空名拒绝） */
  name: string
  created: string
}

/** 新建容器 */
export interface CalcContainerCreateRequest {
  name: string
}

/** 容器重命名（改名只动 name；记录归属按 id，不受影响） */
export interface CalcContainerRenameRequest {
  id: string
  name: string
}

/** 补丁式更新：只有出现的字段被改动；title/note 传 ''（或纯空格）表示清空；saved 双向可切 */
export interface CalcUpdateRequest {
  id: string
  title?: string
  note?: string
  saved?: boolean
}

// —— 应用内更新策略（U1）——
// 形状只描述「现在到哪一步了」，不承载下载包路径/校验值；账目仍住 main/updater.ts。
// 状态变化经 `qihebox:event:update:state` 推给 Profile，查询走既有 `updater:state` 附加字段。

/** 更新模式：notify = 只检查提示（默认）；auto = 自动下载 + 空闲静默安装 */
export type UpdateMode = 'notify' | 'auto'

/** 固定状态机（顺序即主链；failed 可回 retry，succeeded 为重启后的核验结果） */
export type UpdatePhase =
  | 'idle'
  | 'checking'
  | 'available'
  | 'downloading'
  | 'verifying'
  | 'ready'
  | 'waitingIdle'
  | 'installing'
  | 'restarting'
  | 'succeeded'
  | 'failed'

/** 自动安装的硬闸（任一命中就继续等，不强退应用） */
export type AutoInstallBlocker =
  | 'on-battery'
  | 'importing'
  | 'exporting'
  | 'mapping-import'
  | 'ai-generating'
  | 'ai-indexing'
  | 'image-worker'
  | 'xlsx-worker'
  | 'unsaved-dialog'
  | 'disk-space'
  /** 闸门本身读不到（电源/磁盘探测异常）：保守等待，不当成通过 */
  | 'system-unavailable'

export interface AutoInstallConditions {
  /** 交流供电（电池供电时绝不静默安装） */
  onAcPower: boolean
  importing: boolean
  exporting: boolean
  mappingImport: boolean
  aiGenerating: boolean
  aiIndexing: boolean
  imageWorkerBusy: boolean
  xlsxWorkerBusy: boolean
  unsavedDialogOpen: boolean
  /** 目标盘的可用字节数 */
  freeDiskBytes: number
  /** 安装包 + 备份副本需要的字节数（留余量由调用方加） */
  requiredDiskBytes: number
}

/** Profile 可见的更新状态（纯数据，不含绝对路径） */
export interface UpdateStatus {
  phase: UpdatePhase
  mode: UpdateMode
  currentVersion: string
  targetVersion: string | null
  attempt: number
  errorCode: string | null
  errorMessage: string | null
  /** unix ms；仅 failed 且有自动退避时非空 */
  nextRetryAt: number | null
  blockers: AutoInstallBlocker[]
  /** 安装交接后保留的回滚副本可读时为 true */
  rollbackAvailable: boolean
  /** 回滚副本目录（不存在 = null）；只给 Profile 显示/复制路径，不用于自动替换运行中的程序 */
  rollbackPath: string | null
  /** 最后一次状态变化的 unix ms */
  updatedAt: number
}
