export type PlatformId = 'google_flow' | 'meta_ai' | 'tiktok' | 'facebook' | 'shopee' | 'lazada';

export type ProductSourcePlatform = 'tiktok' | 'shopee' | 'lazada' | 'facebook' | 'manual';

export type LlmProviderId = 'openai' | 'gemini' | 'anthropic' | 'openrouter' | 'custom';

export type WatermarkAnimationMode =
  | 'static'
  | 'blink'
  | 'fade'
  | 'move'
  | 'bounce'
  | 'random';

export type WatermarkDirection = 'ltr' | 'rtl' | 'ttb' | 'btt';

export type VideoStatus = 'draft' | 'ready' | 'edited' | 'posted' | 'rejected';

export type GenerationEngine = 'local_motion' | 'google_flow' | 'meta_ai';

export type GenerationStatus = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';

export type PostPlatform = 'tiktok' | 'facebook' | 'shopee';

export type PostStatus = 'draft' | 'scheduled' | 'publishing' | 'published' | 'failed';

export type SfxType = 'click' | 'pop' | 'ding' | 'whoosh' | 'riser';

export interface StudioAccount {
  id: string;
  platform: PlatformId;
  label: string;
  handle: string;
  status: 'connected' | 'disconnected' | 'needs_login';
  lastCheckedAt: string | null;
  notes: string;
  accessToken?: string;
  adbDeviceSerial?: string | null;
  createdAt: string;
}

export interface ProductItem {
  id: string;
  externalProductId?: string;
  name: string;
  shortName: string;
  category: string;
  price: number;
  commissionRate: number;
  monthlySales?: number;
  soldLabel?: string;
  affiliateUrl: string;
  linkUpdatedAt?: string | null;
  linkStatus?: 'ok' | 'expired' | 'unknown';
  sourcePlatform: ProductSourcePlatform;
  accountId?: string | null;
  description: string;
  sellingPoints: string[];
  images: string[];
  mainImageIndex: number;
  favorite: boolean;
  aiCategorized?: boolean;
  aiRenamed?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface MarketProduct {
  id: string;
  externalProductId: string;
  rank: number;
  title: string;
  description: string;
  category: string;
  price: number;
  commissionRate: number;
  monthlySales: number;
  soldLabel: string;
  rating: number;
  source: ProductSourcePlatform;
  productUrl: string;
  imageUrl?: string;
  badgeColor: string;
  highlights: string[];
  favorite: boolean;
  addedProductId: string | null;
}

export interface PresenterProfile {
  id: string;
  name: string;
  role: string;
  gender: 'female' | 'male' | 'neutral';
  ageRange: string;
  tone: string;
  wardrobe: string;
  promptDescriptor: string;
  avatarUrl: string | null;
  accentColor: string;
  favorite: boolean;
  createdAt: string;
}

export interface StylePreset {
  id: string;
  emoji?: string;
  name: string;
  nameTh: string;
  category: 'ugc' | 'product' | 'fashion' | 'promo' | 'silent';
  audioMode: 'talking' | 'voiceover' | 'silent';
  aspectRatio: '9:16' | '16:9' | '1:1';
  durationSec?: number;
  description: string;
  imagePromptTemplate?: string;
  promptTemplate: string;
  displayTextTemplate?: string;
  showDisplayText?: boolean;
  gradient: [string, string];
  badge: string;
  favorite: boolean;
  builtIn: boolean;
}

export interface WatermarkPreset {
  id: string;
  accountId?: string | null;
  name: string;
  kind: 'text' | 'image';
  text: string;
  imagePath: string | null;
  fontFamily: string;
  fontSize: number;
  fontWeight: number;
  shadowEnabled?: boolean;
  color: string;
  strokeColor: string;
  strokeWidth: number;
  boxEnabled: boolean;
  boxColor: string;
  boxOpacity: number;
  padding?: number;
  opacity: number;
  positionX: number; // 0-100 percentage
  positionY: number; // 0-100 percentage
  animation: WatermarkAnimationMode;
  direction: WatermarkDirection;
  speed: number; // 1-10
  scale: number; // 0.3-2.5
  showSec?: number;
  hideSec?: number;
  delaySec?: number;
  fadeInSec?: number;
  fadeOutSec?: number;
  randomIntervalSec?: number;
  randomTransition?: 'cut' | 'slide';
  randomSeed?: number;
  loop?: boolean;
  createdAt: string;
}

export type ImageGenerationEngine = 'meta_ai' | 'google_flow' | 'none';

export interface GenerationJob {
  id: string;
  productId: string | null;
  presenterId: string | null;
  styleId: string | null;
  watermarkId: string | null;
  accountId: string | null;
  imageEngine?: ImageGenerationEngine;
  imageAccountId?: string | null;
  videoAccountId?: string | null;
  timeoutMinutes?: number;
  currentStep?: 1 | 2 | 3 | 4;
  generatedImagePath?: string | null;
  engine: GenerationEngine;
  aspectRatio: '9:16' | '16:9' | '1:1';
  durationSec: number;
  sceneDurationSec?: number;
  sceneCount?: number;
  noLaugh?: boolean;
  autoEdit?: boolean;
  count: number;
  imagePrompt?: string;
  prompt: string;
  script: string;
  hookText: string;
  status: GenerationStatus;
  progress: number;
  stageMessage: string;
  outputVideoIds: string[];
  errorMessage: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SubtitleCue {
  id: string;
  startSec: number;
  endSec: number;
  text: string;
  highlightWord?: string;
}

export interface SfxCue {
  id: string;
  timeSec: number;
  type: SfxType;
  volume: number; // 0.1 - 1.0
}

export interface EditSpec {
  hookBanner: string;
  hookDurationSec: number;
  subtitleFont: string;
  subtitleSize: number;
  subtitleColor: string;
  subtitleAccentColor: string;
  subtitlePosition: 'bottom' | 'center' | 'top';
  subtitles: SubtitleCue[];
  sfxCues: SfxCue[];
  trimStartSec: number;
  trimEndSec: number;
  playbackSpeed: number;
  watermarkId: string | null;
}

export interface VideoItem {
  id: string;
  title: string;
  productId: string | null;
  generationId: string | null;
  accountId?: string | null;
  provider?: GenerationEngine;
  filePath: string;
  originalFilePath: string | null;
  posterPath: string | null;
  durationSec: number;
  width: number;
  height: number;
  fileSizeBytes: number;
  status: VideoStatus;
  watermarkAppliedId: string | null;
  editSpec: EditSpec | null;
  createdAt: string;
  updatedAt: string;
}

export type ShopeePublishMode = 'adb' | 'browser';

export interface PostItem {
  id: string;
  platform: PostPlatform;
  accountId: string | null;
  videoId: string | null;
  productId: string | null;
  title: string;
  caption: string;
  hashtags: string[];
  affiliateLink: string;
  firstComment: string;
  pinBasket?: boolean;
  autoSound?: boolean;
  aiLabel?: boolean;
  linkPlacement?: 'caption' | 'comment';
  adbDeviceSerial?: string | null;
  shopeePublishMode?: ShopeePublishMode;
  adbSteps?: string[];
  scheduledAt: string | null;
  status: PostStatus;
  resultNote: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface LlmConfig {
  activeProvider: LlmProviderId;
  enabledForCreate?: boolean;
  providers: Record<
    LlmProviderId,
    {
      apiKey: string;
      baseUrl: string;
      model: string;
    }
  >;
}

export type AutomationScheduleMode = 'fixed_times' | 'interval';

export interface AutomationConfig {
  scheduleEnabled: boolean;
  scheduleMode: AutomationScheduleMode;
  dailyTimes: string[];
  intervalMinutes: number;
  platforms: PostPlatform[];
  clipsPerRun: number;
  productSource: 'match_platform' | 'all' | 'shopee' | 'tiktok' | 'lazada';
  categoryFilter: string;
  avoidRecentlyPosted: boolean;
  imageEngine: ImageGenerationEngine;
  videoEngine: GenerationEngine;
  imageAccountId: string | null;
  videoAccountId: string | null;
  presenterMode: 'random' | 'pick' | 'none';
  presenterId: string | null;
  styleMode: 'random' | 'pick';
  styleId: string | null;
  watermarkId: string | null;
  aspectRatio: '9:16' | '16:9' | '1:1';
  durationSec: number;
  sceneCount?: number;
  sceneDurationSec?: number;
  noLaugh: boolean;
  timeoutMinutes: number;
  delayBetweenPostsSec: number;
  aiLabel: boolean;
  disableWhatsappShare: boolean;
  autoSubmit: boolean;
  adbDeviceSerial: string | null;
  shopeePublishMode?: ShopeePublishMode;
  platformAccountIds: Partial<Record<PostPlatform, string>>;
}

export interface AutomationRunSummary {
  id: string;
  trigger: 'manual' | 'scheduled';
  startedAt: string;
  finishedAt: string;
  platforms: PostPlatform[];
  clipsAttempted: number;
  clipsPosted: number;
  clipsFailed: number;
  summary: string;
}

export interface AutomationState {
  running: boolean;
  stopRequested: boolean;
  trigger: 'manual' | 'scheduled' | null;
  phase: 'idle' | 'picking' | 'generating' | 'queuing' | 'posting' | 'cooldown';
  currentClipIndex: number;
  totalClips: number;
  currentProductName: string | null;
  currentPlatform: PostPlatform | null;
  statusMessage: string;
  logs: string[];
  lastRunAt: string | null;
  nextRunAt: string | null;
  lastTriggeredSlotKey: string | null;
  recentRuns: AutomationRunSummary[];
}

export interface StudioSettings {
  language: 'th' | 'en';
  theme: 'light' | 'dark';
  ffmpegPath: string;
  ffprobePath: string;
  adbPath: string;
  defaultAspectRatio: '9:16' | '16:9' | '1:1';
  defaultDurationSec: number;
  mcpEnabled: boolean;
  mcpPort: number;
  mcpToken: string;
  disableShopeeWhatsappShare?: boolean;
  shopeePublishMode?: ShopeePublishMode;
  autoRefreshLinksEnabled?: boolean;
  autoRefreshLinksIntervalMin?: number;
  automation?: AutomationConfig;
  llm: LlmConfig;
}

export interface HistoryEntry {
  id: string;
  kind: 'generation' | 'edit' | 'watermark' | 'post' | 'system';
  title: string;
  detail: string;
  status: 'ok' | 'running' | 'error';
  createdAt: string;
}

export interface StudioDatabase {
  version: number;
  accounts: StudioAccount[];
  products: ProductItem[];
  market: MarketProduct[];
  presenters: PresenterProfile[];
  styles: StylePreset[];
  watermarks: WatermarkPreset[];
  generations: GenerationJob[];
  videos: VideoItem[];
  posts: PostItem[];
  history: HistoryEntry[];
  automationRuns?: AutomationRunSummary[];
  blockedProductIds?: string[];
  settings: StudioSettings;
}

export interface McpStatus {
  enabled: boolean;
  running: boolean;
  port: number;
  endpoint: string;
  token: string;
  requestCount: number;
  toolCount: number;
}

export interface SystemToolsStatus {
  ffmpegAvailable: boolean;
  ffmpegPath: string | null;
  ffmpegVersion: string | null;
  ffprobeAvailable: boolean;
  ffprobePath: string | null;
  adbAvailable: boolean;
  adbPath: string | null;
  dataDir: string;
}

export interface PostQueueState {
  running: boolean;
  cancelRequested: boolean;
  platform: PostPlatform | null;
  adbDeviceSerial: string | null;
  total: number;
  completed: number;
  failed: number;
  currentPostId: string | null;
  currentPostTitle: string | null;
  pendingPostIds: string[];
  delayBetweenSec: number;
  cooldownRemainingSec: number;
  statusMessage: string;
}

export interface LinkRefreshState {
  enabled: boolean;
  intervalMin: number;
  running: boolean;
  lastRunAt: string | null;
  nextRunAt: string | null;
  updatedProducts: number;
  syncedPosts: number;
  checkedLinks: number;
  expiredLinks: number;
  removedOutOfStock?: number;
  removedProductNames?: string[];
  message: string;
}

export interface StudioEvent {
  type:
    | 'db-changed'
    | 'job-progress'
    | 'mcp-changed'
    | 'queue-changed'
    | 'links-refreshed'
    | 'automation-changed'
    | 'toast';
  payload: unknown;
}
