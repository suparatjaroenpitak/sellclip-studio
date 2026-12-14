import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  CheckCircle2,
  Copy,
  ExternalLink,
  Film,
  Loader2,
  Music,
  Plus,
  RefreshCw,
  Send,
  ShoppingCart,
  Smartphone,
  Sparkles,
  Trash2,
  Wand2,
  X,
} from 'lucide-react';
import type { PostPlatform } from '@shared/types';
import { isElectronEnv, resolveMediaUrl, rpc } from '@renderer/lib/api';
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

export const PostPlatformPage: React.FC<{ platform: PostPlatform }> = ({ platform }) => {
  const { db, lang, refresh, notify } = useStudio();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const isTh = lang === 'th';

  const [statusTab, setStatusTab] = useState<'drafts' | 'published' | 'failed'>('drafts');
  const [showComposer, setShowComposer] = useState(() => Boolean(params.get('videoId')));

  const [videoId, setVideoId] = useState(params.get('videoId') || '');
  const [productId, setProductId] = useState('');
  const [accountId, setAccountId] = useState('');
  const [caption, setCaption] = useState('');
  const [hashtagsText, setHashtagsText] = useState('');
  const [affiliateLink, setAffiliateLink] = useState('');
  const [firstComment, setFirstComment] = useState('');

  // Platform-specific options
  const [pinBasket, setPinBasket] = useState(true);
  const [autoSound, setAutoSound] = useState(true);
  const [aiLabel, setAiLabel] = useState(true);
  const [autoSubmitAdb, setAutoSubmitAdb] = useState(true);
  const [linkPlacement, setLinkPlacement] = useState<'caption' | 'comment'>('comment');
  const [scheduledAt, setScheduledAt] = useState('');

  const [writing, setWriting] = useState(false);
  const [publishingId, setPublishingId] = useState<string | null>(null);
  const [publishingAll, setPublishingAll] = useState(false);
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
        if (p?.affiliateUrl) setAffiliateLink(p.affiliateUrl);
      }
    }
    if (!productId && db.products[0]) {
      setProductId(db.products[0].id);
      setAffiliateLink(db.products[0].affiliateUrl || '');
    }
    const matchingAcct = db.accounts.find((a) => a.platform === platform);
    if (matchingAcct && !accountId) setAccountId(matchingAcct.id);
  }, [db, platform, videoId, productId, accountId]);

  useEffect(() => {
    if (platform === 'shopee' && isElectronEnv()) {
      void rpc<NonNullable<typeof adbInfo>>('phone.devices')
        .then((res) => setAdbInfo(res))
        .catch(() => {});
    }
  }, [platform]);

  const hasPublishing = useMemo(
    () => Boolean(publishingId || publishingAll || (db?.posts ?? []).some((p) => p.platform === platform && p.status === 'publishing')),
    [publishingId, publishingAll, db, platform],
  );

  useEffect(() => {
    if (!hasPublishing) return;
    const timer = window.setInterval(() => {
      void refresh();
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
    () => platformPosts.filter((p) => p.status === 'draft' || p.status === 'scheduled' || p.status === 'publishing'),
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
      notify(res.usedLlm ? 'AI เขียนแคปชันและแฮชแท็กให้แล้ว!' : 'สร้างแคปชันจากเทมเพลตป้ายยาแล้ว!');
    } finally {
      setWriting(false);
    }
  };

  const handleQueuePost = async (e: React.FormEvent) => {
    e.preventDefault();
    const selectedProduct = db?.products.find((p) => p.id === productId);
    const selectedVideo = db?.videos.find((v) => v.id === videoId);
    await rpc('posts.create', {
      platform,
      accountId: accountId || selectedAccount?.id || null,
      videoId: videoId || null,
      productId: productId || null,
      title: selectedProduct?.name || selectedVideo?.title || `${platform} post`,
      caption: caption.trim() || selectedProduct?.shortName || 'ของดีบอกต่อ พิกัดในตะกร้าเลย!',
      hashtags: hashtagsText.split(/\s+/).map((s) => s.trim()).filter(Boolean),
      affiliateLink,
      firstComment,
      pinBasket,
      autoSound,
      aiLabel,
      linkPlacement,
      adbDeviceSerial: overrideSerial || selectedAccount?.adbDeviceSerial || null,
      scheduledAt: scheduledAt || null,
    });
    await refresh();
    setShowComposer(false);
    setStatusTab('drafts');
    notify(isTh ? 'สร้างร่างโพสต์เรียบร้อย!' : 'Draft post created!');
  };

  const handlePublishOne = async (id: string, fullCaption: string) => {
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
        adbDeviceSerial: overrideSerial || undefined,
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

  const handlePublishAllDrafts = async () => {
    if (draftPosts.length === 0) return;
    setPublishingAll(true);
    try {
      let okCount = 0;
      for (const d of draftPosts) {
        const res = await rpc<{ status?: string }>('posts.publish', {
          id: d.id,
          revealFile: false,
          autoSubmit: autoSubmitAdb,
          adbDeviceSerial: overrideSerial || undefined,
        });
        if (res?.status === 'published') okCount++;
        await refresh();
      }
      notify(
        isTh
          ? `ดำเนินการโพสต์แล้ว ${okCount}/${draftPosts.length} รายการ!`
          : `Published ${okCount}/${draftPosts.length} post(s)!`,
      );
    } finally {
      setPublishingAll(false);
    }
  };

  const handleCancelAllDrafts = async () => {
    if (draftPosts.length === 0) return;
    await rpc('posts.deleteMany', { ids: draftPosts.map((d) => d.id) });
    await refresh();
    notify(isTh ? `ยกเลิกร่างทั้งหมด ${draftPosts.length} รายการแล้ว` : 'Cleared all drafts', 'info');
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
              ? 'เตรียมวิดีโอ แคปชัน และแฮชแท็กสำหรับโพสต์ลง Shopee Video ผ่านมือถือ Android ที่เชื่อมต่อ (ADB)'
              : 'Prepare clips, captions, and affiliate links to publish directly to Shopee Video via Android ADB.'
            : platform === 'tiktok'
              ? isTh
                ? 'โพสต์วิดีโอพร้อมปักตะกร้า TikTok Shop และอัปโหลดอัตโนมัติเข้า TikTok Studio'
                : 'Queue and upload clips to TikTok Studio with Shop basket pinning.'
              : isTh
                ? 'โพสต์ Facebook Reels พร้อมวางลิงก์ Affiliate ในแคปชันหรือคอมเมนต์แรก'
                : 'Publish Facebook Reels with affiliate links.'
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface)] px-3 py-1.5 text-xs font-semibold text-[var(--studio-muted)]">
              🎬 พร้อมสร้างโพสต์ {readyClipsCount} / {db.videos.length} คลิป
            </span>
            {draftPosts.length > 0 && (
              <>
                <Button size="sm" variant="secondary" onClick={() => void handleCancelAllDrafts()}>
                  <Trash2 className="h-3.5 w-3.5 text-rose-500" />
                  {isTh ? `ยกเลิกร่างทั้งหมด (${draftPosts.length})` : `Clear Drafts (${draftPosts.length})`}
                </Button>
                <Button
                  size="sm"
                  className="bg-sky-600 text-white hover:bg-sky-700"
                  disabled={publishingAll}
                  onClick={() => void handlePublishAllDrafts()}
                >
                  {publishingAll ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Send className="h-3.5 w-3.5" />
                  )}
                  {isTh ? `โพสต์ทั้งหมด (${draftPosts.length})` : `Post All (${draftPosts.length})`}
                </Button>
              </>
            )}
            <Button
              size="sm"
              variant="primary"
              onClick={() => setShowComposer((v) => !v)}
            >
              <Plus className="h-3.5 w-3.5" />
              {isTh ? 'สร้างโพสต์' : 'New Post'}
            </Button>
            <Button size="sm" variant="secondary" onClick={() => navigate('/mcp')}>
              <Sparkles className="h-3.5 w-3.5 text-teal-500" />
              MCP
            </Button>
          </div>
        }
      />

      {/* Shopee Android ADB Info Banner (Image 13) */}
      {platform === 'shopee' && (
        <Card className="flex flex-wrap items-center justify-between gap-3 p-4">
          <div className="flex items-start gap-3 text-xs leading-relaxed text-[var(--studio-muted)]">
            <Smartphone className="mt-0.5 h-5 w-5 shrink-0 text-teal-500" />
            <div>
              <div>
                {isTh
                  ? 'กด "โพสต์เลย" แล้วแอปจะส่งวิดีโอเข้ามือถือที่ผูกกับบัญชีนั้น เปิดแอป Shopee ไปที่ Live & Video ใส่แคปชัน แนบสินค้าจากลิงก์ Affiliate เปิดป้ายกำกับ AI แล้วโพสต์ให้ ต้องเสียบมือถือและผูกกับบัญชีที่หน้า บัญชีของฉัน → แท็บมือถือ ก่อน'
                  : 'Clicking "Post Now" pushes the video to your bound Android phone via ADB, opens Shopee Live & Video, fills caption, attaches your Affiliate link, enables AI label, and publishes.'}
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                {adbInfo && adbInfo.devices.length > 0 ? (
                  <>
                    <Badge tone="emerald">
                      📱 พบมือถือต่ออยู่ {adbInfo.devices.length} เครื่อง
                    </Badge>
                    <Select
                      className="w-56 py-1 text-xs"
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
                )}
                <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px]">
                  <input
                    type="checkbox"
                    checked={autoSubmitAdb}
                    onChange={(e) => setAutoSubmitAdb(e.target.checked)}
                    className="accent-teal-600"
                  />
                  <span>กดปุ่มโพสต์ให้อัตโนมัติ (เอาออกเพื่อหยุดตรวจบนจอมือถือก่อน)</span>
                </label>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="secondary"
              onClick={async () => {
                const res = await rpc<NonNullable<typeof adbInfo>>('phone.devices');
                setAdbInfo(res);
                notify(res.devices.length ? `พบมือถือ ${res.devices.length} เครื่อง` : res.message, res.devices.length ? 'ok' : 'info');
              }}
            >
              <RefreshCw className="h-3.5 w-3.5" /> สแกนมือถือ
            </Button>
            <Button size="sm" variant="secondary" onClick={() => navigate('/accounts')}>
              <Smartphone className="h-3.5 w-3.5" /> ผูกมือถือ
            </Button>
          </div>
        </Card>
      )}

      {/* Collapsible Create Post Composer */}
      {showComposer && (
        <Card className="p-5">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-bold">
              {isTh ? `สร้างร่างโพสต์ ${platform.toUpperCase()}` : `Create ${platform.toUpperCase()} Draft`}
            </h2>
            <button
              type="button"
              onClick={() => setShowComposer(false)}
              className="rounded-lg p-1 hover:bg-[var(--studio-surface-2)] cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <form onSubmit={handleQueuePost} className="space-y-3.5">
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
                      if (p?.affiliateUrl) setAffiliateLink(p.affiliateUrl);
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
                    if (found?.affiliateUrl) setAffiliateLink(found.affiliateUrl);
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
                  <Button type="button" size="sm" variant={pinBasket ? 'primary' : 'secondary'} onClick={() => setPinBasket(true)}>
                    <ShoppingCart className="h-3.5 w-3.5" /> ปักตะกร้า
                  </Button>
                  <Button type="button" size="sm" variant={!pinBasket ? 'primary' : 'secondary'} onClick={() => setPinBasket(false)}>
                    ไม่ปักตะกร้า
                  </Button>
                </div>
                <label className="flex cursor-pointer items-center gap-2 text-xs font-semibold">
                  <input type="checkbox" checked={autoSound} onChange={(e) => setAutoSound(e.target.checked)} className="accent-teal-600" />
                  <Music className="h-3.5 w-3.5 text-teal-500" /> เลือกเสียง For You อัตโนมัติ
                </label>
              </div>
            )}

            {platform === 'facebook' && (
              <div className="flex gap-2">
                <Button type="button" size="sm" variant={linkPlacement === 'caption' ? 'primary' : 'secondary'} onClick={() => setLinkPlacement('caption')}>
                  📝 วางลิงก์ในแคปชัน
                </Button>
                <Button type="button" size="sm" variant={linkPlacement === 'comment' ? 'primary' : 'secondary'} onClick={() => setLinkPlacement('comment')}>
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
              <FieldLabel>{isTh ? 'แคปชัน & แฮชแท็ก' : 'Caption & Hashtags'}</FieldLabel>
              <Button type="button" size="sm" variant="amber" disabled={writing} onClick={() => void handleGenerateCaption()}>
                <Wand2 className="h-3.5 w-3.5" />
                {writing ? '...' : isTh ? 'AI เขียนแคปชันป้ายยา' : 'AI Caption'}
              </Button>
            </div>

            <Textarea
              rows={2}
              placeholder="เขียนแคปชันป้ายยา..."
              value={caption}
              onChange={(e) => setCaption(e.target.value)}
            />

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <FieldLabel>Hashtags</FieldLabel>
                <Input placeholder="#ของดีบอกต่อ #ป้ายยา" value={hashtagsText} onChange={(e) => setHashtagsText(e.target.value)} />
              </div>
              <div>
                <FieldLabel>Affiliate Link</FieldLabel>
                <Input placeholder="https://s.shopee.co.th/..." value={affiliateLink} onChange={(e) => setAffiliateLink(e.target.value)} />
              </div>
              <div>
                <FieldLabel>{isTh ? 'ตั้งเวลา (เว้นว่าง = โพสต์ทันที)' : 'Schedule (optional)'}</FieldLabel>
                <Input type="datetime-local" value={scheduledAt} onChange={(e) => setScheduledAt(e.target.value)} />
              </div>
            </div>

            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setShowComposer(false)}>
                {isTh ? 'ยกเลิก' : 'Cancel'}
              </Button>
              <Button type="submit" variant="primary">
                <Plus className="h-4 w-4" />
                {isTh ? 'บันทึกเป็นร่างรอโพสต์' : 'Save Draft'}
              </Button>
            </div>
          </form>
        </Card>
      )}

      {/* Status Tabs matching Image 13 */}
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
          📝 ร่างรอโพสต์ ({draftPosts.length})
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

      {/* Post Queue Rows (Image 13) */}
      {shownPosts.length === 0 ? (
        <Card className="p-10 text-center text-xs text-[var(--studio-muted)]">
          <div className="mb-2 text-sm font-bold text-[var(--studio-ink)]">
            {statusTab === 'drafts'
              ? isTh
                ? 'ยังไม่มีร่างรอโพสต์'
                : 'No Draft Posts'
              : statusTab === 'published'
                ? isTh
                  ? 'ยังไม่มีรายการที่โพสต์แล้ว'
                  : 'No Published Posts'
                : isTh
                  ? 'ไม่มีรายการที่ล้มเหลว'
                  : 'No Failed Posts'}
          </div>
          <Button size="sm" variant="primary" onClick={() => setShowComposer(true)}>
            <Plus className="h-3.5 w-3.5" /> สร้างโพสต์ใหม่
          </Button>
        </Card>
      ) : (
        <div className="space-y-3">
          {shownPosts.map((post) => {
            const vid = db.videos.find((v) => v.id === post.videoId);
            const prod = db.products.find((p) => p.id === post.productId);
            const acct = db.accounts.find((a) => a.id === post.accountId);
            const thumb = vid?.posterPath || prod?.images?.[prod.mainImageIndex] || prod?.images?.[0] || '';
            const fullCaption = [post.caption, post.hashtags.join(' ')].filter(Boolean).join('\n');
            const isBusy = publishingId === post.id || publishingAll || post.status === 'publishing';

            return (
              <Card key={post.id} className="p-4">
                <div className="flex flex-wrap items-center gap-4">
                  {/* Thumbnail */}
                  <div className="h-14 w-11 shrink-0 overflow-hidden rounded-lg border border-[var(--studio-border)] bg-black">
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
                  </div>

                  {/* Metadata */}
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-bold">{post.title}</div>
                    <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-[var(--studio-muted)]">
                      <span>{post.scheduledAt ? `ตั้งเวลา ${post.scheduledAt}` : 'โพสต์ทันที'}</span>
                      {acct && <span>· บัญชี {acct.label}</span>}
                      {prod?.externalProductId && <span>· ID สินค้า {prod.externalProductId}</span>}
                      {post.affiliateLink && (
                        <a
                          href={post.affiliateLink}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-0.5 text-teal-500 hover:underline"
                        >
                          · <ExternalLink className="h-3 w-3" /> ลิงก์ Aff
                        </a>
                      )}
                      {vid?.provider && (
                        <Badge tone="slate">
                          {vid.provider === 'meta_ai'
                            ? '∞ Meta.ai'
                            : vid.provider === 'google_flow'
                              ? 'G Flow'
                              : 'FFmpeg'}
                        </Badge>
                      )}
                      {(acct?.adbDeviceSerial || post.adbDeviceSerial) && platform === 'shopee' && (
                        <Badge tone="emerald">📱 {acct?.adbDeviceSerial || post.adbDeviceSerial}</Badge>
                      )}
                    </div>
                  </div>

                  {/* Actions */}
                  <div className="flex items-center gap-2">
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
                            : 'ร่าง'}
                    </Badge>

                    {post.status !== 'published' && (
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
                        {isBusy ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Send className="h-3.5 w-3.5" />
                        )}
                        {isTh ? 'โพสต์เลย' : 'Post Now'}
                      </Button>
                    )}

                    <Button
                      size="sm"
                      variant="ghost"
                      title="คัดลอกแคปชัน"
                      onClick={() => {
                        void navigator.clipboard.writeText(fullCaption);
                        notify('คัดลอกแคปชันแล้ว');
                      }}
                    >
                      <Copy className="h-3.5 w-3.5" />
                    </Button>

                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={async () => {
                        await rpc('posts.delete', { id: post.id });
                        await refresh();
                      }}
                    >
                      <Trash2 className="h-3.5 w-3.5 text-rose-500" />
                    </Button>
                  </div>
                </div>

                {/* Result / ADB Step Log */}
                {(post.resultNote || (post.adbSteps && post.adbSteps.length > 0)) && (
                  <div className="mt-3 rounded-xl bg-[var(--studio-surface-2)] px-3 py-2 text-[11px] text-[var(--studio-muted)]">
                    {post.resultNote && (
                      <div className="flex items-center gap-1.5 font-semibold text-[var(--studio-ink)]">
                        <CheckCircle2 className="h-3.5 w-3.5 text-teal-500" />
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
