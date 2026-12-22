import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Edit3,
  ExternalLink,
  Film,
  Globe,
  Layers,
  Link2,
  Loader2,
  Music,
  Play,
  Plus,
  RefreshCw,
  Save,
  Send,
  ShoppingCart,
  Smartphone,
  Sparkles,
  Square,
  Trash2,
  Wand2,
  X,
} from 'lucide-react';
import type { LinkRefreshState, PostItem, PostPlatform, PostQueueState, ShopeePublishMode } from '@shared/types';
import { isElectronEnv, resolveMediaUrl, rpc, subscribeEvents } from '@renderer/lib/api';
import { useStudio } from '@renderer/lib/store';
import {
  Badge,
  Button,
  Card,
  FieldLabel,
  Input,
  PageHeader,
  Select,
  Textarea,
} from '@renderer/components/ui';

const META: Record<PostPlatform, { titleTh: string; titleEn: string; icon: string }> = {
  tiktok: { titleTh: 'โพสต์ TikTok', titleEn: 'Post to TikTok', icon: '🎵' },
  facebook: { titleTh: 'โพสต์ Facebook', titleEn: 'Post to Facebook', icon: '📢' },
  shopee: { titleTh: 'โพสต์ Shopee', titleEn: 'Post to Shopee', icon: '🛍️' },
};

interface BatchItemOverride {
  productId?: string;
  affiliateLink?: string;
  caption?: string;
  hashtagsText?: string;
}

export const PostPlatformPage: React.FC<{ platform: PostPlatform }> = ({ platform }) => {
  const { db, lang, refresh, notify } = useStudio();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const isTh = lang === 'th';

  const [statusTab, setStatusTab] = useState<'drafts' | 'published' | 'failed'>('drafts');
  const [showComposer, setShowComposer] = useState(() => Boolean(params.get('videoId')));
  const [composerMode, setComposerMode] = useState<'batch' | 'single'>(() =>
    params.get('videoId') ? 'single' : 'batch',
  );

  // Single post form state
  const [videoId, setVideoId] = useState(params.get('videoId') || '');
  const [productId, setProductId] = useState('');
  const [accountId, setAccountId] = useState('');
  const [caption, setCaption] = useState('');
  const [hashtagsText, setHashtagsText] = useState('');
  const [affiliateLink, setAffiliateLink] = useState('');
  const [firstComment, setFirstComment] = useState('');

  // Multi-clip batch queue state
  const [selectedBatchIds, setSelectedBatchIds] = useState<string[]>([]);
  const [batchOverrides, setBatchOverrides] = useState<Record<string, BatchItemOverride>>({});
  const [batchAutoCopy, setBatchAutoCopy] = useState(true);
  const [creatingBatch, setCreatingBatch] = useState(false);

  // Platform & Queue pacing options
  const [pinBasket, setPinBasket] = useState(true);
  const [autoSound, setAutoSound] = useState(true);
  const [aiLabel, setAiLabel] = useState(true);
  const [disableWhatsappShare, setDisableWhatsappShare] = useState(true);
  const [shopeePublishMode, setShopeePublishMode] = useState<ShopeePublishMode>('adb');
  const [autoSubmitAdb, setAutoSubmitAdb] = useState(true);
  const [delayBetweenSec, setDelayBetweenSec] = useState(30);
  const [linkPlacement, setLinkPlacement] = useState<'caption' | 'comment'>('comment');
  const [scheduledAt, setScheduledAt] = useState('');

  // Live queue runner & Affiliate link auto-refresh state from main backend
  const [queueState, setQueueState] = useState<PostQueueState | null>(null);
  const [linkRefresh, setLinkRefresh] = useState<LinkRefreshState | null>(null);
  const [writing, setWriting] = useState(false);
  const [publishingId, setPublishingId] = useState<string | null>(null);

  // Inline post editor state
  const [editingPostId, setEditingPostId] = useState<string | null>(null);
  const [editProductId, setEditProductId] = useState('');
  const [editCaption, setEditCaption] = useState('');
  const [editHashtags, setEditHashtags] = useState('');
  const [editLink, setEditLink] = useState('');
  const [editAiLabel, setEditAiLabel] = useState(true);
  const [savingEdit, setSavingEdit] = useState(false);
  const [rewritingEdit, setRewritingEdit] = useState(false);

  const [adbInfo, setAdbInfo] = useState<{
    available: boolean;
    devices: Array<{ serial: string; state: string; model: string }>;
    message: string;
  } | null>(null);
  const [overrideSerial, setOverrideSerial] = useState('');

  useEffect(() => {
    if (!db) return;
    if (!videoId && db.videos[0]) {
      setVideoId(db.videos[0].id);
      if (db.videos[0].productId) {
        setProductId(db.videos[0].productId);
        const p = db.products.find((x) => x.id === db.videos[0].productId);
        if (p) setAffiliateLink(p.affiliateUrl || '');
      }
    }
    if (!productId && db.products[0]) {
      setProductId(db.products[0].id);
      setAffiliateLink(db.products[0].affiliateUrl || '');
    }
    const matchingAcct = db.accounts.find((a) => a.platform === platform);
    if (matchingAcct && !accountId) setAccountId(matchingAcct.id);
    if (db.settings.disableShopeeWhatsappShare !== undefined) {
      setDisableWhatsappShare(db.settings.disableShopeeWhatsappShare !== false);
    }
    if (db.settings.shopeePublishMode === 'browser' || db.settings.shopeePublishMode === 'adb') {
      setShopeePublishMode(db.settings.shopeePublishMode);
    }
  }, [db, platform, videoId, productId, accountId]);

  useEffect(() => {
    if (platform === 'shopee' && isElectronEnv()) {
      void rpc<NonNullable<typeof adbInfo>>('phone.devices')
        .then((res) => setAdbInfo(res))
        .catch(() => {});
    }
  }, [platform]);

  // Load initial queue & link auto-refresh status + listen to live events from main backend
  useEffect(() => {
    void rpc<PostQueueState>('posts.queueStatus')
      .then((q) => setQueueState(q))
      .catch(() => {});
    void rpc<LinkRefreshState>('links.refreshStatus')
      .then((ls) => setLinkRefresh(ls))
      .catch(() => {});
    const unsub = subscribeEvents((evt) => {
      if (evt.type === 'queue-changed' && evt.payload) {
        setQueueState(evt.payload as PostQueueState);
      } else if (evt.type === 'links-refreshed' && evt.payload) {
        setLinkRefresh(evt.payload as LinkRefreshState);
      }
    });
    return unsub;
  }, []);

  const isQueueRunningHere = Boolean(queueState?.running && queueState.platform === platform);
  const isAnyQueueRunning = Boolean(queueState?.running);

  const hasPublishing = useMemo(
    () =>
      Boolean(
        publishingId ||
          isQueueRunningHere ||
          (db?.posts ?? []).some((p) => p.platform === platform && p.status === 'publishing'),
      ),
    [publishingId, isQueueRunningHere, db, platform],
  );

  useEffect(() => {
    if (!hasPublishing) return;
    const timer = window.setInterval(() => {
      void refresh();
      void rpc<PostQueueState>('posts.queueStatus')
        .then((q) => setQueueState(q))
        .catch(() => {});
    }, 2000);
    return () => window.clearInterval(timer);
  }, [hasPublishing, refresh]);

  const platformAccounts = useMemo(
    () => (db?.accounts ?? []).filter((a) => a.platform === platform),
    [db, platform],
  );
  const platformPosts = useMemo(
    () => (db?.posts ?? []).filter((p) => p.platform === platform),
    [db, platform],
  );

  const draftPosts = useMemo(
    () =>
      platformPosts.filter(
        (p) => p.status === 'draft' || p.status === 'scheduled' || p.status === 'publishing',
      ),
    [platformPosts],
  );
  const publishedPosts = useMemo(
    () => platformPosts.filter((p) => p.status === 'published'),
    [platformPosts],
  );
  const failedPosts = useMemo(
    () => platformPosts.filter((p) => p.status === 'failed'),
    [platformPosts],
  );

  const shownPosts =
    statusTab === 'drafts' ? draftPosts : statusTab === 'published' ? publishedPosts : failedPosts;

  const selectedAccount = platformAccounts.find((a) => a.id === accountId) || platformAccounts[0] || null;

  const toggleBatchVideo = (vidId: string) => {
    setSelectedBatchIds((prev) =>
      prev.includes(vidId) ? prev.filter((id) => id !== vidId) : [...prev, vidId],
    );
  };

  const selectAllUnpostedVideos = () => {
    if (!db) return;
    const unposted = db.videos.filter((v) => v.status !== 'posted' && v.status !== 'rejected').map((v) => v.id);
    setSelectedBatchIds(unposted.length ? unposted : db.videos.map((v) => v.id));
  };

  const updateBatchOverride = (vidId: string, patch: BatchItemOverride) => {
    setBatchOverrides((prev) => ({
      ...prev,
      [vidId]: { ...prev[vidId], ...patch },
    }));
  };

  const handleGenerateCaption = async () => {
    setWriting(true);
    try {
      const res = await rpc<{
        caption: string;
        hashtags: string[];
        firstComment: string;
        usedLlm: boolean;
      }>('posts.generateCaption', { platform, productId, videoId });
      setCaption(res.caption);
      setHashtagsText(res.hashtags.join(' '));
      setFirstComment(res.firstComment);
      notify(res.usedLlm ? 'AI เขียนแคปชันและแฮชแท็กให้แล้ว!' : 'สร้างแคปชัน+แฮชแท็กตรงตามสินค้าแล้ว!');
    } finally {
      setWriting(false);
    }
  };

  const handleQueueSinglePost = async (e: React.FormEvent) => {
    e.preventDefault();
    const selectedProduct = db?.products.find((p) => p.id === productId);
    const selectedVideo = db?.videos.find((v) => v.id === videoId);
    await rpc('posts.create', {
      platform,
      accountId: selectedAccount?.id || null,
      videoId: videoId || null,
      productId: productId || selectedVideo?.productId || null,
      title: selectedProduct?.name || selectedVideo?.title || `${platform} post`,
      caption: caption.trim(),
      hashtags: hashtagsText
        .split(/\s+/)
        .map((s) => s.trim())
        .filter(Boolean),
      affiliateLink: affiliateLink.trim() || selectedProduct?.affiliateUrl || '',
      firstComment,
      pinBasket,
      autoSound,
      aiLabel,
      linkPlacement,
      adbDeviceSerial: overrideSerial || selectedAccount?.adbDeviceSerial || null,
      shopeePublishMode: platform === 'shopee' ? shopeePublishMode : undefined,
      scheduledAt: scheduledAt || null,
    });
    await refresh();
    setShowComposer(false);
    setStatusTab('drafts');
    notify(isTh ? 'สร้างร่างโพสต์พร้อมแคปชัน แฮชแท็ก และลิงก์เรียบร้อย!' : 'Draft post created!');
  };

  const handleCreateBatchQueue = async (startImmediately: boolean) => {
    if (!db || selectedBatchIds.length === 0) {
      notify('กรุณาติ๊กเลือกคลิปอย่างน้อย 1 คลิปก่อนครับ', 'error');
      return;
    }
    setCreatingBatch(true);
    try {
      const items = selectedBatchIds.map((vidId) => {
        const vid = db.videos.find((v) => v.id === vidId);
        const ov = batchOverrides[vidId] || {};
        const resolvedProductId = ov.productId || vid?.productId || null;
        const prod = resolvedProductId ? db.products.find((p) => p.id === resolvedProductId) : null;
        const resolvedLink =
          (ov.affiliateLink !== undefined ? ov.affiliateLink : prod?.affiliateUrl || '').trim();
        return {
          videoId: vidId,
          productId: resolvedProductId,
          title: prod?.name || vid?.title || 'Affiliate Clip',
          caption: ov.caption?.trim() || '',
          hashtagsText: ov.hashtagsText?.trim() || '',
          affiliateLink: resolvedLink,
          pinBasket,
          autoSound,
          aiLabel,
          linkPlacement,
          adbDeviceSerial: overrideSerial || selectedAccount?.adbDeviceSerial || null,
          shopeePublishMode: platform === 'shopee' ? shopeePublishMode : undefined,
        };
      });

      const created = await rpc<{ ok: boolean; count: number; posts: PostItem[] }>('posts.createBatch', {
        platform,
        accountId: selectedAccount?.id || null,
        adbDeviceSerial: overrideSerial || selectedAccount?.adbDeviceSerial || null,
        shopeePublishMode: platform === 'shopee' ? shopeePublishMode : undefined,
        autoGenerateCopy: batchAutoCopy,
        items,
      });

      await refresh();
      setSelectedBatchIds([]);
      setBatchOverrides({});
      setShowComposer(false);
      setStatusTab('drafts');

      if (startImmediately && created.posts?.length) {
        const q = await rpc<PostQueueState>('posts.startQueue', {
          platform,
          postIds: created.posts.map((p) => p.id),
          delayBetweenSec,
          autoSubmit: autoSubmitAdb,
          disableWhatsappShare,
          adbDeviceSerial: overrideSerial || undefined,
          shopeePublishMode: platform === 'shopee' ? shopeePublishMode : undefined,
        });
        setQueueState(q);
        notify(`เพิ่ม ${created.count} คลิปและเริ่มทยอยโพสต์ทีละคลิปตามคิวแล้ว!`, 'ok');
      } else {
        notify(`เพิ่ม ${created.count} คลิปเข้าคิวร่างพร้อมลิงก์+แคปชั่น+แฮชแท็กครบแล้ว!`, 'ok');
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setCreatingBatch(false);
    }
  };

  const handleStartQueue = async (targetPostIds: string[]) => {
    if (targetPostIds.length === 0) return;
    try {
      const q = await rpc<PostQueueState>('posts.startQueue', {
        platform,
        postIds: targetPostIds,
        delayBetweenSec,
        autoSubmit: autoSubmitAdb,
        disableWhatsappShare,
        adbDeviceSerial: overrideSerial || undefined,
        shopeePublishMode: platform === 'shopee' ? shopeePublishMode : undefined,
      });
      setQueueState(q);
      setStatusTab('drafts');
      notify(
        isQueueRunningHere
          ? `เพิ่ม ${targetPostIds.length} คลิปต่อท้ายคิวทยอยโพสต์แล้ว`
          : `เริ่มทยอยโพสต์ ${targetPostIds.length} คลิปตามคิว (ทีละคลิป เว้น ${delayBetweenSec} วิ)`,
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  const handleStopQueue = async () => {
    try {
      const q = await rpc<PostQueueState>('posts.stopQueue');
      setQueueState(q);
      notify('ส่งคำสั่งหยุดคิวแล้ว (จะหยุดทันทีหลังจบคลิปปัจจุบัน)', 'info');
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  const handlePublishOne = async (id: string, fullCaption: string) => {
    if (isAnyQueueRunning) {
      notify('กำลังรันคิวทยอยโพสต์อยู่ — ระบบป้องกันไม่ให้โพสต์แย่งกัน รอคิวจบหรือกดหยุดคิวก่อนครับ', 'error');
      return;
    }
    setPublishingId(id);
    try {
      try {
        await navigator.clipboard.writeText(fullCaption);
      } catch {
        // ignore
      }
      const res = await rpc<{ status?: string; resultNote?: string }>('posts.publish', {
        id,
        autoSubmit: autoSubmitAdb,
        disableWhatsappShare,
        adbDeviceSerial: overrideSerial || undefined,
        shopeePublishMode: platform === 'shopee' ? shopeePublishMode : undefined,
      });
      await refresh();
      if (res?.status === 'failed') {
        notify(res.resultNote || 'โพสต์ไม่สำเร็จ', 'error');
      } else {
        notify(res?.resultNote || (isTh ? 'ดำเนินการโพสต์เรียบร้อย!' : 'Published!'));
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setPublishingId(null);
    }
  };

  const handleCancelAllDrafts = async () => {
    if (draftPosts.length === 0) return;
    await rpc('posts.deleteMany', { ids: draftPosts.map((d) => d.id) });
    await refresh();
    notify(isTh ? `ยกเลิกร่างทั้งหมด ${draftPosts.length} รายการแล้ว` : 'Cleared all drafts', 'info');
  };

  const openInlineEdit = (post: PostItem) => {
    setEditingPostId(post.id);
    setEditProductId(post.productId || '');
    setEditCaption(post.caption);
    setEditHashtags((post.hashtags || []).join(' '));
    setEditLink(post.affiliateLink || '');
    setEditAiLabel(post.aiLabel !== false);
  };

  const saveInlineEdit = async (postId: string) => {
    setSavingEdit(true);
    try {
      await rpc('posts.update', {
        id: postId,
        productId: editProductId || null,
        caption: editCaption.trim(),
        hashtags: editHashtags
          .split(/\s+/)
          .map((s) => s.trim())
          .filter(Boolean),
        affiliateLink: editLink.trim(),
        aiLabel: editAiLabel,
      });
      await refresh();
      setEditingPostId(null);
      notify('บันทึกสินค้า แคปชั่น แฮชแท็ก และลิงก์ของคลิปนี้แล้ว');
    } finally {
      setSavingEdit(false);
    }
  };

  const regenerateInlineEdit = async (post: PostItem) => {
    setRewritingEdit(true);
    try {
      const res = await rpc<{ caption: string; hashtags: string[] }>('posts.generateCaption', {
        platform: post.platform,
        productId: editProductId || post.productId,
        videoId: post.videoId,
      });
      setEditCaption(res.caption);
      setEditHashtags(res.hashtags.join(' '));
      notify('สร้างแคปชั่นและแฮชแท็กใหม่ตรงตามสินค้านี้แล้ว!');
    } finally {
      setRewritingEdit(false);
    }
  };

  if (!db) return null;
  const meta = META[platform];
  const readyClipsCount = db.videos.filter((v) => v.status !== 'posted' && v.status !== 'rejected').length;

  return (
    <div className="space-y-5">
      <PageHeader
        title={`${meta.icon} ${isTh ? meta.titleTh : meta.titleEn}`}
        subtitle={
          platform === 'shopee'
            ? isTh
              ? shopeePublishMode === 'browser'
                ? 'เปิดหน้า Shopee Seller Centre (Live & Video → Video → อัปโหลดวิดีโอ) แนบไฟล์ + กรอกแคปชั่นและแฮชแท็กให้อัตโนมัติ ไม่ต้องต่อมือถือ'
                : 'ทยอยโพสต์หลายคลิปตามคิวลง Shopee Video ผ่านมือถือ (ADB) — แยกไฟล์ทีละคลิป แคปชั่น + แฮชแท็ก + ลิงก์ Affiliate ตรงตามสินค้าทุกคลิปไม่มั่ว'
              : shopeePublishMode === 'browser'
                ? 'Upload Shopee Videos through Shopee Seller Centre in the browser with auto file attach and caption fill.'
                : 'Sequential multi-clip Shopee Video queue via Android ADB with exact per-clip caption, hashtags & affiliate link.'
            : platform === 'tiktok'
              ? isTh
                ? 'ทยอยโพสต์หลายคลิปตามคิวเข้า TikTok Studio พร้อมปักตะกร้าและแคปชั่น+แฮชแท็กตรงตามสินค้า'
                : 'Sequential queue for TikTok Studio with Shop basket pinning.'
              : isTh
                ? 'ทยอยโพสต์ Facebook Reels ตามคิวพร้อมลิงก์ Affiliate และแคปชั่น+แฮชแท็กครบ'
                : 'Sequential queue for Facebook Reels with affiliate links.'
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface)] px-3 py-1.5 text-xs font-semibold text-[var(--studio-muted)]">
              🎬 คลิปพร้อมโพสต์ {readyClipsCount} / {db.videos.length}
            </span>
            {draftPosts.length > 0 && (
              <>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={isQueueRunningHere}
                  onClick={() => void handleCancelAllDrafts()}
                >
                  <Trash2 className="h-3.5 w-3.5 text-rose-500" />
                  {isTh ? `ล้างร่าง (${draftPosts.length})` : `Clear Drafts (${draftPosts.length})`}
                </Button>
                <Button
                  size="sm"
                  className="bg-sky-600 text-white hover:bg-sky-700"
                  disabled={isQueueRunningHere}
                  onClick={() => void handleStartQueue(draftPosts.map((d) => d.id))}
                >
                  {isQueueRunningHere ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Play className="h-3.5 w-3.5" />
                  )}
                  {isTh ? `ทยอยโพสต์ตามคิว (${draftPosts.length})` : `Run Queue (${draftPosts.length})`}
                </Button>
              </>
            )}
            <Button
              size="sm"
              variant="primary"
              onClick={() => {
                setComposerMode('batch');
                setShowComposer((v) => (composerMode === 'batch' ? !v : true));
              }}
            >
              <Layers className="h-3.5 w-3.5" />
              {isTh ? 'เลือกหลายคลิปเข้าคิว' : 'Batch Queue'}
            </Button>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                setComposerMode('single');
                setShowComposer((v) => (composerMode === 'single' ? !v : true));
              }}
            >
              <Plus className="h-3.5 w-3.5" />
              {isTh ? 'สร้างโพสต์เดี่ยว' : 'Single Post'}
            </Button>
          </div>
        }
      />

      {/* Live Sequential Queue Progress Bar */}
      {queueState && (queueState.running || queueState.statusMessage) && (!queueState.platform || queueState.platform === platform) && (
        <Card
          className={`p-4 ${
            queueState.running
              ? 'border-sky-500/40 bg-sky-500/5'
              : 'border-emerald-500/30 bg-emerald-500/5'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex flex-wrap items-center gap-2 text-xs font-bold">
                {queueState.running ? (
                  <Loader2 className="h-4 w-4 animate-spin text-sky-500" />
                ) : (
                  <CheckCircle2 className="h-4 w-4 text-emerald-500" />
                )}
                <span>{queueState.statusMessage}</span>
                {queueState.cooldownRemainingSec > 0 && (
                  <Badge tone="amber">
                    <Clock className="mr-1 inline h-3 w-3" />
                    พักรอ {queueState.cooldownRemainingSec} วิ
                  </Badge>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-3 text-[11px] text-[var(--studio-muted)]">
                <span>ทั้งหมด {queueState.total} คลิป</span>
                <span className="text-emerald-600 dark:text-emerald-400">✓ สำเร็จ {queueState.completed}</span>
                {queueState.failed > 0 && (
                  <span className="text-rose-500">✕ ล้มเหลว {queueState.failed}</span>
                )}
                <span>รอคิวอีก {queueState.pendingPostIds.length} คลิป</span>
                <span>· ระบบรันทีละ 1 คลิปแบบต่อคิว (ไม่มีทางโพสต์แย่งกัน)</span>
              </div>
              {queueState.total > 0 && (
                <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-[var(--studio-surface-2)]">
                  <div
                    className={`h-full transition-all duration-500 ${
                      queueState.running ? 'bg-sky-500' : 'bg-emerald-500'
                    }`}
                    style={{
                      width: `${Math.min(
                        100,
                        Math.round(((queueState.completed + queueState.failed) / Math.max(1, queueState.total)) * 100),
                      )}%`,
                    }}
                  />
                </div>
              )}
            </div>
            {queueState.running && (
              <Button
                size="sm"
                variant="secondary"
                className="border-rose-500/40 text-rose-600 hover:bg-rose-500/10"
                disabled={queueState.cancelRequested}
                onClick={() => void handleStopQueue()}
              >
                <Square className="h-3.5 w-3.5 fill-current" />
                {queueState.cancelRequested ? 'กำลังหยุด...' : 'หยุดคิวหลังจบคลิปนี้'}
              </Button>
            )}
          </div>
        </Card>
      )}

      {/* Shopee Android ADB / Browser Seller Centre & Queue Pacing Banner */}
      <Card className="flex flex-wrap items-center justify-between gap-3 p-4">
        <div className="flex items-start gap-3 text-xs leading-relaxed text-[var(--studio-muted)]">
          {platform === 'shopee' && shopeePublishMode === 'browser' ? (
            <Globe className="mt-0.5 h-5 w-5 shrink-0 text-sky-500" />
          ) : (
            <Smartphone className="mt-0.5 h-5 w-5 shrink-0 text-teal-500" />
          )}
          <div className="space-y-2">
            {platform === 'shopee' && (
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold text-[var(--studio-ink)]">วิธีโพสต์ Shopee Video:</span>
                <button
                  type="button"
                  onClick={() => {
                    setShopeePublishMode('adb');
                    void rpc('settings.update', { shopeePublishMode: 'adb' }).catch(() => {});
                  }}
                  className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-bold transition ${
                    shopeePublishMode === 'adb'
                      ? 'border-teal-500 bg-teal-600 text-white'
                      : 'border-[var(--studio-border)] bg-[var(--studio-surface-2)] text-[var(--studio-muted)] hover:text-[var(--studio-ink)]'
                  }`}
                >
                  <Smartphone className="h-3.5 w-3.5" /> มือถือ (ADB)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShopeePublishMode('browser');
                    void rpc('settings.update', { shopeePublishMode: 'browser' }).catch(() => {});
                  }}
                  className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-bold transition ${
                    shopeePublishMode === 'browser'
                      ? 'border-sky-500 bg-sky-600 text-white'
                      : 'border-[var(--studio-border)] bg-[var(--studio-surface-2)] text-[var(--studio-muted)] hover:text-[var(--studio-ink)]'
                  }`}
                >
                  <Globe className="h-3.5 w-3.5" /> เบราว์เซอร์ (Seller Centre)
                </button>
              </div>
            )}
            <div>
              {platform === 'shopee'
                ? shopeePublishMode === 'browser'
                  ? 'โหมดเบราว์เซอร์จะเปิด Shopee Seller Centre (seller.shopee.co.th) → ศูนย์การตลาด → Live & Video → Video → อัปโหลดวิดีโอ แล้วแนบไฟล์ MP4 + กรอกแคปชั่น/แฮชแท็ก + เปิดป้าย AI + ช่วยค้นหาสินค้าให้ (ต้องเป็นบัญชีร้านค้าที่เห็นเมนู Live & Video; หากเป็น Affiliate อย่างเดียวแนะนำใช้โหมดมือถือ ADB) และจะไม่กดโพสต์จนกว่าคุณจะยืนยันตะกร้าสินค้า'
                  : 'ระบบทยอยโพสต์จะล้างอัลบั้ม SellClip บนมือถือก่อนส่งแต่ละคลิป เพื่อรับประกันว่า 1 คลิป = 1 วิดีโอ + แคปชั่น + แฮชแท็ก + ลิงก์ Affiliate ของสินค้านั้นเป๊ะ ๆ ไม่มีสลับกัน และพักรอระหว่างคลิปให้คลิปก่อนหน้าอัปโหลดเสร็จก่อน'
                : 'ระบบทยอยโพสต์จะเปิดหน้าอัปโหลดทีละ 1 คลิปตามคิว พร้อมแคปชั่น + แฮชแท็ก + ลิงก์ Affiliate ตรงตามสินค้าของแต่ละคลิป'}
            </div>
            <div className="flex flex-wrap items-center gap-2.5">
              {platform === 'shopee' &&
                shopeePublishMode === 'adb' &&
                (adbInfo && adbInfo.devices.length > 0 ? (
                  <>
                    <Badge tone="emerald">📱 ต่อมือถือแล้ว {adbInfo.devices.length} เครื่อง</Badge>
                    <Select
                      className="w-52 py-1 text-xs"
                      value={overrideSerial}
                      onChange={(e) => setOverrideSerial(e.target.value)}
                    >
                      <option value="">ใช้เครื่องที่ผูกกับบัญชีอัตโนมัติ</option>
                      {adbInfo.devices.map((d) => (
                        <option key={d.serial} value={d.serial}>
                          {d.model} ({d.serial})
                        </option>
                      ))}
                    </Select>
                  </>
                ) : (
                  <Badge tone="amber">ยังไม่พบมือถือ USB ต่ออยู่</Badge>
                ))}
              {platform === 'shopee' && shopeePublishMode === 'browser' && (
                <Badge tone="sky">🌐 ไม่ต้องต่อสาย USB · ใช้หน้าต่าง Seller Centre ในแอป</Badge>
              )}

              <div className="inline-flex items-center gap-1.5">
                <Clock className="h-3.5 w-3.5 text-teal-500" />
                <span className="font-semibold text-[var(--studio-ink)]">เว้นระยะระหว่างคลิป:</span>
                <Select
                  className="w-40 py-1 text-xs"
                  value={String(delayBetweenSec)}
                  onChange={(e) => setDelayBetweenSec(Number(e.target.value))}
                >
                  <option value="15">15 วินาที (เร็ว)</option>
                  <option value="30">30 วินาที (แนะนำ)</option>
                  <option value="60">60 วินาที (ปลอดภัย)</option>
                  <option value="120">2 นาที (เป็นธรรมชาติ)</option>
                  <option value="180">3 นาที (ชิลล์มาก)</option>
                </Select>
              </div>

              {platform === 'shopee' && shopeePublishMode === 'adb' && (
                <>
                  <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] font-semibold text-[var(--studio-ink)]">
                    <input
                      type="checkbox"
                      checked={disableWhatsappShare}
                      onChange={(e) => {
                        const next = e.target.checked;
                        setDisableWhatsappShare(next);
                        void rpc('settings.update', { disableShopeeWhatsappShare: next }).catch(() => {});
                      }}
                      className="accent-teal-600"
                    />
                    <span>🔕 ปิดปุ่มแชร์อัตโนมัติไปยัง WhatsApp ตอนโพสต์</span>
                  </label>
                  <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px]">
                    <input
                      type="checkbox"
                      checked={autoSubmitAdb}
                      onChange={(e) => setAutoSubmitAdb(e.target.checked)}
                      className="accent-teal-600"
                    />
                    <span>กดปุ่ม "โพสต์" อัตโนมัติ (เอาออกเพื่อหยุดตรวจบนจอมือถือก่อน)</span>
                  </label>
                </>
              )}
            </div>

            {/* Auto-Refresh Affiliate Basket Links Live Bar */}
            <div className="flex flex-wrap items-center gap-2.5 border-t border-[var(--studio-border)] pt-2">
              <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] font-semibold text-[var(--studio-ink)]">
                <input
                  type="checkbox"
                  checked={linkRefresh?.enabled !== false}
                  onChange={async (e) => {
                    const res = await rpc<LinkRefreshState>('links.updateConfig', {
                      enabled: e.target.checked,
                      intervalMin: linkRefresh?.intervalMin ?? 20,
                    });
                    setLinkRefresh(res);
                    notify(res.message, 'info');
                  }}
                  className="accent-teal-600"
                />
                <span>🔄 อัปเดตลิงก์ปักตะกร้าอัตโนมัติขณะเปิดโปรแกรม</span>
              </label>
              <Select
                className="w-36 py-0.5 text-[11px]"
                value={String(linkRefresh?.intervalMin ?? 20)}
                onChange={async (e) => {
                  const res = await rpc<LinkRefreshState>('links.updateConfig', {
                    enabled: linkRefresh?.enabled !== false,
                    intervalMin: Number(e.target.value),
                  });
                  setLinkRefresh(res);
                  notify(`ตั้งรอบอัปเดตลิงก์ปักตะกร้าทุก ${res.intervalMin} นาทีแล้ว`, 'info');
                }}
              >
                <option value="10">ทุก 10 นาที</option>
                <option value="15">ทุก 15 นาที</option>
                <option value="20">ทุก 20 นาที (แนะนำ)</option>
                <option value="30">ทุก 30 นาที</option>
                <option value="60">ทุก 60 นาที</option>
              </Select>
              <Button
                size="sm"
                variant="secondary"
                disabled={Boolean(linkRefresh?.running)}
                onClick={async () => {
                  try {
                    const res = await rpc<LinkRefreshState>('links.refreshNow');
                    setLinkRefresh(res);
                    await refresh();
                    notify(res.message, res.expiredLinks > 0 ? 'error' : 'ok');
                  } catch (err) {
                    notify(err instanceof Error ? err.message : String(err), 'error');
                  }
                }}
              >
                <RefreshCw className={`h-3 w-3 ${linkRefresh?.running ? 'animate-spin text-teal-500' : ''}`} />
                {linkRefresh?.running ? 'กำลังอัปเดตลิงก์...' : 'อัปเดตลิงก์ตอนนี้'}
              </Button>
              {linkRefresh?.message && (
                <span className="text-[11px] text-[var(--studio-muted)]">{linkRefresh.message}</span>
              )}
            </div>
          </div>
        </div>

        {platform === 'shopee' && shopeePublishMode === 'adb' && (
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="secondary"
              onClick={async () => {
                const res = await rpc<NonNullable<typeof adbInfo>>('phone.devices');
                setAdbInfo(res);
                notify(
                  res.devices.length ? `พบมือถือ ${res.devices.length} เครื่อง` : res.message,
                  res.devices.length ? 'ok' : 'info',
                );
              }}
            >
              <RefreshCw className="h-3.5 w-3.5" /> สแกนมือถือ
            </Button>
            <Button size="sm" variant="secondary" onClick={() => navigate('/accounts')}>
              <Smartphone className="h-3.5 w-3.5" /> ผูกมือถือ
            </Button>
          </div>
        )}
      </Card>

      {/* Collapsible Composer: Multi-Clip Batch Queue OR Single Post */}
      {showComposer && (
        <Card className="p-5">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setComposerMode('batch')}
                className={`rounded-xl border px-3 py-1.5 text-xs font-bold transition cursor-pointer ${
                  composerMode === 'batch'
                    ? 'border-teal-500 bg-teal-600 text-white'
                    : 'border-[var(--studio-border)] bg-[var(--studio-surface-2)] text-[var(--studio-muted)]'
                }`}
              >
                📚 เลือกหลายคลิปเข้าคิว (Auto-Batch)
              </button>
              <button
                type="button"
                onClick={() => setComposerMode('single')}
                className={`rounded-xl border px-3 py-1.5 text-xs font-bold transition cursor-pointer ${
                  composerMode === 'single'
                    ? 'border-teal-500 bg-teal-600 text-white'
                    : 'border-[var(--studio-border)] bg-[var(--studio-surface-2)] text-[var(--studio-muted)]'
                }`}
              >
                🎬 สร้างโพสต์เดี่ยว
              </button>
            </div>
            <button
              type="button"
              onClick={() => setShowComposer(false)}
              className="rounded-lg p-1 hover:bg-[var(--studio-surface-2)] cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {composerMode === 'batch' ? (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[var(--studio-surface-2)] p-3 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <Button size="sm" variant="secondary" onClick={selectAllUnpostedVideos}>
                    <Check className="h-3.5 w-3.5 text-teal-500" />
                    เลือกคลิปที่ยังไม่โพสต์ทั้งหมด ({readyClipsCount})
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setSelectedBatchIds(db.videos.map((v) => v.id))}
                  >
                    เลือกทั้งหมด ({db.videos.length})
                  </Button>
                  {selectedBatchIds.length > 0 && (
                    <Button size="sm" variant="ghost" onClick={() => setSelectedBatchIds([])}>
                      ล้างที่เลือก
                    </Button>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <Select
                    className="w-48 py-1 text-xs"
                    value={accountId}
                    onChange={(e) => setAccountId(e.target.value)}
                  >
                    <option value="">
                      {platformAccounts.length ? '-- บัญชีเริ่มต้น --' : 'ยังไม่มีบัญชี'}
                    </option>
                    {platformAccounts.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.label} {a.adbDeviceSerial ? `📱(${a.adbDeviceSerial})` : ''}
                      </option>
                    ))}
                  </Select>
                  {platform === 'shopee' && (
                    <label className="inline-flex cursor-pointer items-center gap-1.5 font-semibold">
                      <input
                        type="checkbox"
                        checked={aiLabel}
                        onChange={(e) => setAiLabel(e.target.checked)}
                        className="accent-teal-600"
                      />
                      <span>🤖 เปิดป้าย AI ทุกคลิป</span>
                    </label>
                  )}
                  <label className="inline-flex cursor-pointer items-center gap-1.5 font-semibold">
                    <input
                      type="checkbox"
                      checked={batchAutoCopy}
                      onChange={(e) => setBatchAutoCopy(e.target.checked)}
                      className="accent-teal-600"
                    />
                    <span>✨ สร้างแคปชั่น+แฮชแท็กตรงตามสินค้าแต่ละคลิปอัตโนมัติ</span>
                  </label>
                </div>
              </div>

              {db.videos.length === 0 ? (
                <div className="rounded-xl border border-dashed border-[var(--studio-border)] p-8 text-center text-xs text-[var(--studio-muted)]">
                  ยังไม่มีวิดีโอในคลัง — ไปสร้างคลิปที่หน้า "สร้างวิดีโอ" หรือนำเข้าคลิปใน "คลังวิดีโอ" ก่อนครับ
                </div>
              ) : (
                <div className="max-h-[420px] space-y-2.5 overflow-y-auto pr-1">
                  {db.videos.map((vid) => {
                    const checked = selectedBatchIds.includes(vid.id);
                    const queueOrder = selectedBatchIds.indexOf(vid.id) + 1;
                    const ov = batchOverrides[vid.id] || {};
                    const matchedProdId = ov.productId || vid.productId || '';
                    const matchedProd = db.products.find((p) => p.id === matchedProdId) || null;
                    const resolvedLink =
                      ov.affiliateLink !== undefined
                        ? ov.affiliateLink
                        : matchedProd?.affiliateUrl || '';
                    const thumb =
                      vid.posterPath ||
                      matchedProd?.images?.[matchedProd.mainImageIndex] ||
                      matchedProd?.images?.[0] ||
                      '';

                    return (
                      <div
                        key={vid.id}
                        className={`rounded-xl border p-3 transition ${
                          checked
                            ? 'border-teal-500 bg-teal-500/5'
                            : 'border-[var(--studio-border)] bg-[var(--studio-surface)]'
                        }`}
                      >
                        <div className="flex flex-wrap items-center gap-3">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleBatchVideo(vid.id)}
                            className="h-4 w-4 cursor-pointer accent-teal-600"
                          />
                          {checked && (
                            <Badge tone="emerald">คิว #{queueOrder}</Badge>
                          )}
                          <div className="h-12 w-9 shrink-0 overflow-hidden rounded-lg border border-[var(--studio-border)] bg-black">
                            {thumb ? (
                              <img
                                src={resolveMediaUrl(thumb)}
                                alt={vid.title}
                                referrerPolicy="no-referrer"
                                className="h-full w-full object-cover"
                              />
                            ) : (
                              <div className="flex h-full w-full items-center justify-center text-[var(--studio-muted)]">
                                <Film className="h-4 w-4" />
                              </div>
                            )}
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="truncate text-xs font-bold">{vid.title}</span>
                              <span className="text-[11px] text-[var(--studio-muted)]">
                                ({Math.round(vid.durationSec)}s)
                              </span>
                              {vid.status === 'posted' && <Badge tone="slate">เคยโพสต์แล้ว</Badge>}
                            </div>
                            <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px]">
                              {matchedProd ? (
                                <span className="text-[var(--studio-muted)]">
                                  📦 {matchedProd.shortName} (฿{matchedProd.price})
                                </span>
                              ) : (
                                <span className="text-amber-500">⚠️ คลิปนี้ยังไม่ผูกสินค้า — เลือกด้านล่างได้เลย</span>
                              )}
                              {resolvedLink ? (
                                <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
                                  <Link2 className="h-3 w-3" /> {resolvedLink.slice(0, 42)}
                                </span>
                              ) : (
                                <span className="text-rose-500">⚠️ ยังไม่มีลิงก์ Affiliate</span>
                              )}
                            </div>
                          </div>
                        </div>

                        {/* Inline per-clip product/link/caption verification when checked */}
                        {checked && (
                          <div className="mt-3 grid grid-cols-1 gap-2 border-t border-[var(--studio-border)] pt-3 sm:grid-cols-3">
                            <div>
                              <FieldLabel>สินค้าที่ผูกกับคลิป #{queueOrder}</FieldLabel>
                              <Select
                                className="py-1 text-xs"
                                value={matchedProdId}
                                onChange={(e) => {
                                  const np = db.products.find((p) => p.id === e.target.value);
                                  updateBatchOverride(vid.id, {
                                    productId: e.target.value,
                                    affiliateLink: np?.affiliateUrl || '',
                                  });
                                }}
                              >
                                <option value="">-- เลือกสินค้า --</option>
                                {db.products.map((p) => (
                                  <option key={p.id} value={p.id}>
                                    {p.shortName} (฿{p.price})
                                  </option>
                                ))}
                              </Select>
                            </div>
                            <div>
                              <FieldLabel>ลิงก์ Affiliate คลิป #{queueOrder}</FieldLabel>
                              <Input
                                className="py-1 text-xs"
                                placeholder="https://s.shopee.co.th/..."
                                value={resolvedLink}
                                onChange={(e) =>
                                  updateBatchOverride(vid.id, { affiliateLink: e.target.value })
                                }
                              />
                            </div>
                            <div>
                              <FieldLabel>แคปชั่นเฉพาะคลิปนี้ (เว้นว่าง = AI เขียนให้ครบ)</FieldLabel>
                              <Input
                                className="py-1 text-xs"
                                placeholder="เว้นว่างเพื่อให้สร้างตรงตามสินค้า + แฮชแท็กอัตโนมัติ"
                                value={ov.caption || ''}
                                onChange={(e) =>
                                  updateBatchOverride(vid.id, { caption: e.target.value })
                                }
                              />
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--studio-border)] pt-3">
                <div className="text-xs text-[var(--studio-muted)]">
                  เลือกแล้ว <strong className="text-[var(--studio-ink)]">{selectedBatchIds.length}</strong> คลิป
                  · จะสร้างแคปชั่น + แฮชแท็ก + ลิงก์ Affiliate แยกตามสินค้าของแต่ละคลิปแบบ 1:1
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={creatingBatch || selectedBatchIds.length === 0}
                    onClick={() => void handleCreateBatchQueue(false)}
                  >
                    {creatingBatch ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
                    เพิ่มเข้าคิวร่าง ({selectedBatchIds.length} คลิป)
                  </Button>
                  <Button
                    type="button"
                    variant="primary"
                    disabled={creatingBatch || selectedBatchIds.length === 0}
                    onClick={() => void handleCreateBatchQueue(true)}
                  >
                    {creatingBatch ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
                    เพิ่มเข้าคิว + เริ่มทยอยโพสต์ทันที ({selectedBatchIds.length} คลิป)
                  </Button>
                </div>
              </div>
            </div>
          ) : (
            <form onSubmit={handleQueueSinglePost} className="space-y-3.5">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <FieldLabel>{isTh ? 'วิดีโอจากคลัง' : 'Video Clip'}</FieldLabel>
                  <Select
                    value={videoId}
                    onChange={(e) => {
                      setVideoId(e.target.value);
                      const v = db.videos.find((x) => x.id === e.target.value);
                      if (v?.productId) {
                        setProductId(v.productId);
                        const p = db.products.find((x) => x.id === v.productId);
                        setAffiliateLink(p?.affiliateUrl || '');
                        setCaption('');
                        setHashtagsText('');
                      }
                    }}
                  >
                    <option value="">-- เลือกวิดีโอ --</option>
                    {db.videos.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.title} ({Math.round(v.durationSec)}s)
                      </option>
                    ))}
                  </Select>
                </div>
                <div>
                  <FieldLabel>{isTh ? 'สินค้าที่ผูก' : 'Product'}</FieldLabel>
                  <Select
                    value={productId}
                    onChange={(e) => {
                      setProductId(e.target.value);
                      const found = db.products.find((x) => x.id === e.target.value);
                      setAffiliateLink(found?.affiliateUrl || '');
                      setCaption('');
                      setHashtagsText('');
                    }}
                  >
                    <option value="">-- เลือกสินค้า --</option>
                    {db.products.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.shortName} (฿{p.price})
                      </option>
                    ))}
                  </Select>
                </div>
                <div>
                  <FieldLabel>{isTh ? 'บัญชีที่ใช้โพสต์' : 'Account'}</FieldLabel>
                  <Select value={accountId} onChange={(e) => setAccountId(e.target.value)}>
                    <option value="">
                      {platformAccounts.length ? '-- บัญชีเริ่มต้น --' : 'ยังไม่มีบัญชี (เพิ่มที่ บัญชีของฉัน)'}
                    </option>
                    {platformAccounts.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.label} {a.adbDeviceSerial ? `📱(${a.adbDeviceSerial})` : ''}
                      </option>
                    ))}
                  </Select>
                </div>
              </div>

              {platform === 'tiktok' && (
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <div className="flex gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant={pinBasket ? 'primary' : 'secondary'}
                      onClick={() => setPinBasket(true)}
                    >
                      <ShoppingCart className="h-3.5 w-3.5" /> ปักตะกร้า
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant={!pinBasket ? 'primary' : 'secondary'}
                      onClick={() => setPinBasket(false)}
                    >
                      ไม่ปักตะกร้า
                    </Button>
                  </div>
                  <label className="flex cursor-pointer items-center gap-2 text-xs font-semibold">
                    <input
                      type="checkbox"
                      checked={autoSound}
                      onChange={(e) => setAutoSound(e.target.checked)}
                      className="accent-teal-600"
                    />
                    <Music className="h-3.5 w-3.5 text-teal-500" /> เลือกเสียง For You อัตโนมัติ
                  </label>
                </div>
              )}

              {platform === 'facebook' && (
                <div className="flex gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant={linkPlacement === 'caption' ? 'primary' : 'secondary'}
                    onClick={() => setLinkPlacement('caption')}
                  >
                    📝 วางลิงก์ในแคปชัน
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant={linkPlacement === 'comment' ? 'primary' : 'secondary'}
                    onClick={() => setLinkPlacement('comment')}
                  >
                    💬 คอมเมนต์แรกใต้ Reel
                  </Button>
                </div>
              )}

              {platform === 'shopee' && (
                <label className="flex cursor-pointer items-center gap-2 text-xs font-semibold">
                  <input
                    type="checkbox"
                    checked={aiLabel}
                    onChange={(e) => setAiLabel(e.target.checked)}
                    className="h-4 w-4 accent-teal-600"
                  />
                  <span>🤖 เปิดป้ายกำกับเนื้อหาที่สร้างโดย AI (AI Label) อัตโนมัติตอนโพสต์</span>
                </label>
              )}

              <div className="flex items-center justify-between">
                <FieldLabel>
                  {isTh ? 'แคปชัน & แฮชแท็ก (เว้นว่าง = สร้างให้อัตโนมัติครบไม่เกิน 150 ตัวอักษร)' : 'Caption & Hashtags'}
                </FieldLabel>
                <Button
                  type="button"
                  size="sm"
                  variant="amber"
                  disabled={writing}
                  onClick={() => void handleGenerateCaption()}
                >
                  <Wand2 className="h-3.5 w-3.5" />
                  {writing ? '...' : isTh ? 'AI เขียนแคปชัน+แฮชแท็ก' : 'AI Caption'}
                </Button>
              </div>

              <Textarea
                rows={2}
                placeholder="เขียนแคปชันป้ายยา (หรือปล่อยว่างให้ระบบเขียนตรงตามสินค้าให้อัตโนมัติ)..."
                value={caption}
                onChange={(e) => setCaption(e.target.value)}
              />

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <FieldLabel>Hashtags (ใส่ # อัตโนมัติ)</FieldLabel>
                  <Input
                    placeholder="#ShopeeVideo #ป้ายยาShopee #ของดีบอกต่อ"
                    value={hashtagsText}
                    onChange={(e) => setHashtagsText(e.target.value)}
                  />
                </div>
                <div>
                  <FieldLabel>Affiliate Link</FieldLabel>
                  <Input
                    placeholder="https://s.shopee.co.th/..."
                    value={affiliateLink}
                    onChange={(e) => setAffiliateLink(e.target.value)}
                  />
                </div>
                <div>
                  <FieldLabel>{isTh ? 'ตั้งเวลา (เว้นว่าง = โพสต์ตามคิว)' : 'Schedule (optional)'}</FieldLabel>
                  <Input
                    type="datetime-local"
                    value={scheduledAt}
                    onChange={(e) => setScheduledAt(e.target.value)}
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2">
                <Button type="button" variant="secondary" onClick={() => setShowComposer(false)}>
                  {isTh ? 'ยกเลิก' : 'Cancel'}
                </Button>
                <Button type="submit" variant="primary">
                  <Plus className="h-4 w-4" />
                  {isTh ? 'บันทึกเข้าคิวรอโพสต์' : 'Save Draft'}
                </Button>
              </div>
            </form>
          )}
        </Card>
      )}

      {/* Status Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setStatusTab('drafts')}
            className={`rounded-xl border px-3.5 py-2 text-xs font-bold transition cursor-pointer ${
              statusTab === 'drafts'
                ? 'border-teal-500 bg-teal-600 text-white'
                : 'border-[var(--studio-border)] bg-[var(--studio-surface)] text-[var(--studio-muted)]'
            }`}
          >
            📝 คิวรอโพสต์ ({draftPosts.length})
          </button>
          <button
            type="button"
            onClick={() => setStatusTab('published')}
            className={`rounded-xl border px-3.5 py-2 text-xs font-bold transition cursor-pointer ${
              statusTab === 'published'
                ? 'border-emerald-500 bg-emerald-600 text-white'
                : 'border-[var(--studio-border)] bg-[var(--studio-surface)] text-[var(--studio-muted)]'
            }`}
          >
            ✅ โพสต์แล้ว ({publishedPosts.length})
          </button>
          <button
            type="button"
            onClick={() => setStatusTab('failed')}
            className={`rounded-xl border px-3.5 py-2 text-xs font-bold transition cursor-pointer ${
              statusTab === 'failed'
                ? 'border-rose-500 bg-rose-600 text-white'
                : 'border-[var(--studio-border)] bg-[var(--studio-surface)] text-[var(--studio-muted)]'
            }`}
          >
            ⚠️ ล้มเหลว ({failedPosts.length})
          </button>
        </div>

        {statusTab === 'failed' && failedPosts.length > 0 && (
          <Button
            size="sm"
            className="bg-orange-600 text-white hover:bg-orange-700"
            disabled={isQueueRunningHere}
            onClick={() => void handleStartQueue(failedPosts.map((f) => f.id))}
          >
            <RefreshCw className="h-3.5 w-3.5" />
            ทยอยโพสต์ซ้ำตามคิว ({failedPosts.length} คลิป)
          </Button>
        )}
      </div>

      {/* Post Queue Rows */}
      {shownPosts.length === 0 ? (
        <Card className="p-10 text-center text-xs text-[var(--studio-muted)]">
          <div className="mb-3 text-sm font-bold text-[var(--studio-ink)]">
            {statusTab === 'drafts'
              ? isTh
                ? 'ยังไม่มีคลิปในคิวรอโพสต์'
                : 'No Draft Posts'
              : statusTab === 'published'
                ? isTh
                  ? 'ยังไม่มีรายการที่โพสต์แล้ว'
                  : 'No Published Posts'
                : isTh
                  ? 'ไม่มีรายการที่ล้มเหลว'
                  : 'No Failed Posts'}
          </div>
          <div className="flex flex-wrap justify-center gap-2">
            <Button
              size="sm"
              variant="primary"
              onClick={() => {
                setComposerMode('batch');
                setShowComposer(true);
              }}
            >
              <Layers className="h-3.5 w-3.5" /> เลือกหลายคลิปเข้าคิว
            </Button>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                setComposerMode('single');
                setShowComposer(true);
              }}
            >
              <Plus className="h-3.5 w-3.5" /> สร้างโพสต์เดี่ยว
            </Button>
          </div>
        </Card>
      ) : (
        <div className="space-y-3">
          {shownPosts.map((post, idxInTab) => {
            const vid = db.videos.find((v) => v.id === post.videoId);
            const prod = db.products.find((p) => p.id === (post.productId || vid?.productId));
            const acct = db.accounts.find((a) => a.id === post.accountId);
            const thumb = vid?.posterPath || prod?.images?.[prod.mainImageIndex] || prod?.images?.[0] || '';
            const fullCaption = [post.caption, (post.hashtags || []).join(' ')].filter(Boolean).join(' ');
            const isCurrentInQueue = queueState?.running && queueState.currentPostId === post.id;
            const pendingIdx = queueState?.running ? queueState.pendingPostIds.indexOf(post.id) : -1;
            const isBusy =
              publishingId === post.id || isAnyQueueRunning || post.status === 'publishing';
            const isEditing = editingPostId === post.id;

            return (
              <Card
                key={post.id}
                className={`p-4 transition ${
                  isCurrentInQueue ? 'border-sky-500 ring-1 ring-sky-500/30' : ''
                }`}
              >
                <div className="flex flex-wrap items-start gap-4">
                  {/* Thumbnail */}
                  <div className="relative h-16 w-12 shrink-0 overflow-hidden rounded-lg border border-[var(--studio-border)] bg-black">
                    {thumb ? (
                      <img
                        src={resolveMediaUrl(thumb)}
                        alt={post.title}
                        referrerPolicy="no-referrer"
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center text-[var(--studio-muted)]">
                        <Film className="h-5 w-5" />
                      </div>
                    )}
                    {statusTab === 'drafts' && (
                      <span className="absolute top-0.5 left-0.5 rounded bg-black/75 px-1 text-[10px] font-bold text-white">
                        #{idxInTab + 1}
                      </span>
                    )}
                  </div>

                  {/* Metadata + Caption + Hashtags + Affiliate Link */}
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="truncate text-sm font-bold">{post.title}</span>
                      {isCurrentInQueue && <Badge tone="sky">🚀 กำลังโพสต์ในคิว</Badge>}
                      {pendingIdx >= 0 && <Badge tone="slate">⏳ รอคิวลำดับที่ {pendingIdx + 1}</Badge>}
                    </div>

                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-[var(--studio-muted)]">
                      <span>{post.scheduledAt ? `ตั้งเวลา ${post.scheduledAt}` : 'โพสต์ตามคิว'}</span>
                      {acct && <span>· บัญชี {acct.label}</span>}
                      {prod?.externalProductId && <span>· ID {prod.externalProductId}</span>}
                      {vid?.provider && (
                        <Badge tone="slate">
                          {vid.provider === 'meta_ai'
                            ? '∞ Meta.ai'
                            : vid.provider === 'google_flow'
                              ? 'G Flow'
                              : 'FFmpeg'}
                        </Badge>
                      )}
                      {platform === 'shopee' && post.aiLabel !== false && (
                        <Badge tone="slate">🤖 AI Label</Badge>
                      )}
                      {platform === 'shopee' && post.shopeePublishMode === 'browser' ? (
                        <Badge tone="sky">🌐 Seller Centre</Badge>
                      ) : (
                        (acct?.adbDeviceSerial || post.adbDeviceSerial) &&
                        platform === 'shopee' && (
                          <Badge tone="emerald">📱 {acct?.adbDeviceSerial || post.adbDeviceSerial}</Badge>
                        )
                      )}
                    </div>

                    {/* Verified Per-Clip Caption, Hashtags & Affiliate Link Preview */}
                    {!isEditing && (
                      <div className="space-y-1 rounded-xl bg-[var(--studio-surface-2)]/70 px-3 py-2 text-[11px]">
                        <div className="text-[var(--studio-ink)]">
                          <span className="font-semibold text-[var(--studio-muted)]">แคปชั่น: </span>
                          {post.caption || <span className="text-amber-500">(จะสร้างอัตโนมัติตอนโพสต์)</span>}
                        </div>
                        <div className="flex flex-wrap items-center gap-1">
                          <span className="font-semibold text-[var(--studio-muted)]">แฮชแท็ก:</span>
                          {post.hashtags && post.hashtags.length > 0 ? (
                            post.hashtags.map((tag, i) => (
                              <span
                                key={i}
                                className="rounded-md bg-teal-500/10 px-1.5 py-0.5 font-medium text-teal-600 dark:text-teal-400"
                              >
                                {tag}
                              </span>
                            ))
                          ) : (
                            <span className="text-amber-500">(จะเติมให้อัตโนมัติตอนโพสต์)</span>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-semibold text-[var(--studio-muted)]">ลิงก์ Affiliate:</span>
                          {post.affiliateLink ? (
                            <a
                              href={post.affiliateLink}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 text-emerald-600 hover:underline dark:text-emerald-400"
                            >
                              <ExternalLink className="h-3 w-3" /> {post.affiliateLink}
                            </a>
                          ) : (
                            <span className="text-rose-500">⚠️ ยังไม่มีลิงก์ — กด ✏️ เพื่อเพิ่มลิงก์สินค้า</span>
                          )}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Actions */}
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge
                      tone={
                        post.status === 'published'
                          ? 'emerald'
                          : post.status === 'failed'
                            ? 'rose'
                            : post.status === 'publishing'
                              ? 'sky'
                              : 'slate'
                      }
                    >
                      {post.status === 'published'
                        ? 'โพสต์แล้ว'
                        : post.status === 'failed'
                          ? 'ล้มเหลว'
                          : post.status === 'publishing'
                            ? 'กำลังโพสต์...'
                            : 'รอคิว'}
                    </Badge>

                    {post.status !== 'published' && (
                      <>
                        <Button
                          size="sm"
                          variant="secondary"
                          title="แก้ไขแคปชั่น แฮชแท็ก ลิงก์"
                          disabled={isCurrentInQueue || post.status === 'publishing'}
                          onClick={() => (isEditing ? setEditingPostId(null) : openInlineEdit(post))}
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          size="sm"
                          className={
                            platform === 'shopee'
                              ? 'bg-orange-600 text-white hover:bg-orange-700'
                              : 'bg-teal-600 text-white hover:bg-teal-700'
                          }
                          disabled={isBusy}
                          onClick={() => void handlePublishOne(post.id, fullCaption)}
                        >
                          {publishingId === post.id || isCurrentInQueue ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Send className="h-3.5 w-3.5" />
                          )}
                          {isAnyQueueRunning
                            ? isCurrentInQueue
                              ? 'กำลังโพสต์...'
                              : 'รอตามคิว'
                            : isTh
                              ? 'โพสต์เลย'
                              : 'Post Now'}
                        </Button>
                      </>
                    )}

                    <Button
                      size="sm"
                      variant="ghost"
                      title="คัดลอกแคปชั่น+แฮชแท็ก"
                      onClick={() => {
                        void navigator.clipboard.writeText(fullCaption);
                        notify('คัดลอกแคปชั่น+แฮชแท็กแล้ว');
                      }}
                    >
                      <Copy className="h-3.5 w-3.5" />
                    </Button>

                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={isCurrentInQueue || post.status === 'publishing'}
                      onClick={async () => {
                        await rpc('posts.delete', { id: post.id });
                        await refresh();
                      }}
                    >
                      <Trash2 className="h-3.5 w-3.5 text-rose-500" />
                    </Button>
                  </div>
                </div>

                {/* Inline Quick Edit Drawer */}
                {isEditing && (
                  <div className="mt-3 space-y-2.5 rounded-xl border border-teal-500/40 bg-[var(--studio-surface-2)] p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-bold">✏️ แก้ไขข้อมูลเฉพาะคลิปนี้ (ให้ตรงกับสินค้าในวิดีโอเพื่อกัน Shopee ตัดตะกร้า)</span>
                      <Button
                        size="sm"
                        variant="amber"
                        disabled={rewritingEdit}
                        onClick={() => void regenerateInlineEdit(post)}
                      >
                        <Sparkles className="h-3.5 w-3.5" />
                        {rewritingEdit ? 'กำลังเขียน...' : 'สร้างแคปชั่น+แฮชแท็กใหม่จากสินค้าที่เลือก'}
                      </Button>
                    </div>
                    <div>
                      <FieldLabel>สินค้าในวิดีโอ (ต้องตรงกับของจริงในคลิป!)</FieldLabel>
                      <Select
                        value={editProductId}
                        onChange={(e) => {
                          const pid = e.target.value;
                          setEditProductId(pid);
                          const np = db.products.find((x) => x.id === pid);
                          setEditLink(np?.affiliateUrl || '');
                        }}
                      >
                        <option value="">-- เลือกสินค้าให้ตรงกับวิดีโอ --</option>
                        {db.products.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name.slice(0, 68)} (฿{p.price})
                          </option>
                        ))}
                      </Select>
                    </div>
                    <Textarea
                      rows={2}
                      value={editCaption}
                      onChange={(e) => setEditCaption(e.target.value)}
                      placeholder="แคปชั่น..."
                    />
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      <div>
                        <FieldLabel>แฮชแท็ก</FieldLabel>
                        <Input
                          value={editHashtags}
                          onChange={(e) => setEditHashtags(e.target.value)}
                          placeholder="#ShopeeVideo #ป้ายยาShopee #ของดีบอกต่อ"
                        />
                      </div>
                      <div>
                        <FieldLabel>ลิงก์ Affiliate</FieldLabel>
                        <Input
                          value={editLink}
                          onChange={(e) => setEditLink(e.target.value)}
                          placeholder="https://s.shopee.co.th/..."
                        />
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      {platform === 'shopee' ? (
                        <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs">
                          <input
                            type="checkbox"
                            checked={editAiLabel}
                            onChange={(e) => setEditAiLabel(e.target.checked)}
                            className="accent-teal-600"
                          />
                          <span>🤖 เปิดป้ายกำกับ AI</span>
                        </label>
                      ) : (
                        <span />
                      )}
                      <div className="flex gap-2">
                        <Button size="sm" variant="secondary" onClick={() => setEditingPostId(null)}>
                          ยกเลิก
                        </Button>
                        <Button
                          size="sm"
                          variant="primary"
                          disabled={savingEdit}
                          onClick={() => void saveInlineEdit(post.id)}
                        >
                          <Save className="h-3.5 w-3.5" /> บันทึก
                        </Button>
                      </div>
                    </div>
                  </div>
                )}

                {/* Result / ADB Step Log */}
                {(post.resultNote || (post.adbSteps && post.adbSteps.length > 0)) && (
                  <div className="mt-3 rounded-xl bg-[var(--studio-surface-2)] px-3 py-2 text-[11px] text-[var(--studio-muted)]">
                    {post.resultNote && (
                      <div className="flex items-center gap-1.5 font-semibold text-[var(--studio-ink)]">
                        <CheckCircle2
                          className={`h-3.5 w-3.5 ${
                            post.status === 'failed' ? 'text-rose-500' : 'text-teal-500'
                          }`}
                        />
                        {post.resultNote}
                      </div>
                    )}
                    {post.adbSteps && post.adbSteps.length > 0 && (
                      <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 opacity-85">
                        {post.adbSteps.map((s, idx) => (
                          <span key={idx}>{s}</span>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
};
