import React, { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  CheckCircle2,
  Copy,
  ExternalLink,
  Music,
  RefreshCw,
  Send,
  ShoppingCart,
  Smartphone,
  Trash2,
  Wand2,
} from 'lucide-react';
import type { PostPlatform, PostStatus } from '@shared/types';
import { rpc } from '@renderer/lib/api';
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

const META: Record<PostPlatform, { titleTh: string; titleEn: string }> = {
  tiktok: { titleTh: 'โพสต์ TikTok', titleEn: 'Post to TikTok' },
  facebook: { titleTh: 'โพสต์ Facebook', titleEn: 'Post to Facebook' },
  shopee: { titleTh: 'โพสต์ Shopee', titleEn: 'Post to Shopee' },
};

export const PostPlatformPage: React.FC<{ platform: PostPlatform }> = ({ platform }) => {
  const { db, lang, refresh, notify } = useStudio();
  const [params] = useSearchParams();
  const isTh = lang === 'th';

  const [statusTab, setStatusTab] = useState<'all' | PostStatus>('all');
  const [videoId, setVideoId] = useState(params.get('videoId') || '');
  const [productId, setProductId] = useState('');
  const [accountId, setAccountId] = useState('');
  const [caption, setCaption] = useState('');
  const [hashtagsText, setHashtagsText] = useState('');
  const [affiliateLink, setAffiliateLink] = useState('');
  const [firstComment, setFirstComment] = useState('');

  // Platform-specific platform-specific toggles
  const [pinBasket, setPinBasket] = useState(true);
  const [autoSound, setAutoSound] = useState(true);
  const [linkPlacement, setLinkPlacement] = useState<'caption' | 'comment'>('comment');
  const [intervalValue, setIntervalValue] = useState(30);
  const [intervalUnit, setIntervalUnit] = useState<'min' | 'hour' | 'day'>('min');
  const [scheduledAt, setScheduledAt] = useState('');

  const [writing, setWriting] = useState(false);
  const [adbInfo, setAdbInfo] = useState<{
    available: boolean;
    devices: Array<{ serial: string; state: string; model: string }>;
    message: string;
  } | null>(null);

  useEffect(() => {
    if (!db) return;
    if (!videoId && db.videos[0]) setVideoId(db.videos[0].id);
    if (!productId && db.products[0]) {
      setProductId(db.products[0].id);
      setAffiliateLink(db.products[0].affiliateUrl || '');
    }
    const matchingAcct = db.accounts.find((a) => a.platform === platform);
    if (matchingAcct) setAccountId(matchingAcct.id);
  }, [db, platform, videoId, productId]);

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
      accountId: accountId || null,
      videoId: videoId || null,
      productId: productId || null,
      title: selectedVideo?.title || selectedProduct?.shortName || `${platform} post`,
      caption,
      hashtags: hashtagsText.split(/\s+/).map((s) => s.trim()).filter(Boolean),
      affiliateLink,
      firstComment,
      pinBasket,
      autoSound,
      linkPlacement,
      scheduledAt: scheduledAt || null,
    });
    await refresh();
    notify(isTh ? 'เพิ่มโพสต์เข้าคิวเรียบร้อย!' : 'Post queued!');
  };

  const handlePublish = async (id: string, fullCaption: string) => {
    try {
      await navigator.clipboard.writeText(fullCaption);
    } catch {
      // ignore
    }
    await rpc('posts.publish', { id });
    await refresh();
    notify(isTh ? 'คัดลอกแคปชัน + เปิดหน้าต่างโพสต์แล้ว!' : 'Copied caption & opened studio!');
  };

  const handlePublishAllDrafts = async () => {
    const drafts = platformPosts.filter((p) => p.status === 'draft' || p.status === 'scheduled');
    for (const d of drafts) {
      await rpc('posts.publish', { id: d.id, revealFile: false });
    }
    await refresh();
    notify(isTh ? `ส่งโพสต์ทั้งหมด ${drafts.length} รายการแล้ว!` : `Published ${drafts.length} post(s)!`);
  };

  if (!db) return null;
  const meta = META[platform];
  const platformAccounts = db.accounts.filter((a) => a.platform === platform);
  const platformPosts = db.posts.filter((p) => p.platform === platform);
  const shownPosts = platformPosts.filter((p) => statusTab === 'all' || p.status === statusTab);

  return (
    <div className="space-y-5">
      <PageHeader
        title={isTh ? meta.titleTh : meta.titleEn}
        subtitle={
          platform === 'tiktok'
            ? isTh
              ? 'โพสต์วิดีโอพร้อมปักตะกร้า TikTok Shop, เลือกเสียง For You อัตโนมัติ และตั้งระยะห่างระหว่างโพสต์'
              : 'Schedule TikTok clips with Shop basket pinning and auto-trending sounds.'
            : platform === 'facebook'
              ? isTh
                ? 'โพสต์ Facebook Reels เลือกว่าจะวางลิงก์ Affiliate ในแคปชั่นหรือคอมเมนต์แรกใต้ Reel'
                : 'Publish Facebook Reels with link placement in caption or first pinned comment.'
              : isTh
                ? 'โพสต์ Shopee Video พร้อมลิงก์ Affiliate และเชื่อมต่อมือถือ Android (ADB)'
                : 'Publish Shopee Video clips with affiliate links and Android ADB companion.'
        }
        actions={
          platformPosts.some((p) => p.status === 'draft' || p.status === 'scheduled') && (
            <Button variant="primary" size="sm" onClick={() => void handlePublishAllDrafts()}>
              <Send className="h-3.5 w-3.5" />
              {isTh ? 'โพสต์ทั้งหมด' : 'Publish All'}
            </Button>
          )
        }
      />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Composer */}
        <Card className="p-5 lg:col-span-6">
          <form onSubmit={handleQueuePost} className="space-y-3.5">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <FieldLabel>{isTh ? 'วิดีโอจากคลัง' : 'Video'}</FieldLabel>
                <Select value={videoId} onChange={(e) => setVideoId(e.target.value)}>
                  <option value="">-- เลือกวิดีโอ --</option>
                  {db.videos.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.title} ({v.durationSec}s)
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
                    {platformAccounts.length ? '-- บัญชีเริ่มต้น --' : 'ยังไม่มีบัญชี (เพิ่มที่หน้า บัญชีของฉัน)'}
                  </option>
                  {platformAccounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.label} {a.handle}
                    </option>
                  ))}
                </Select>
              </div>
              <div>
                <FieldLabel>{isTh ? 'ระยะห่างระหว่างโพสต์' : 'Post Interval'}</FieldLabel>
                <div className="flex gap-1.5">
                  <Input
                    type="number"
                    min={1}
                    value={intervalValue}
                    onChange={(e) => setIntervalValue(Number(e.target.value))}
                  />
                  <Select
                    value={intervalUnit}
                    onChange={(e) => setIntervalUnit(e.target.value as typeof intervalUnit)}
                  >
                    <option value="min">นาที</option>
                    <option value="hour">ชั่วโมง</option>
                    <option value="day">วัน</option>
                  </Select>
                </div>
              </div>
            </div>

            {/* Platform-Specific platform options */}
            {platform === 'tiktok' && (
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <div className="rounded-xl border border-[var(--studio-border)] bg-[var(--studio-bg)]/50 p-3">
                  <FieldLabel>{isTh ? 'โหมดตะกร้า' : 'Basket Mode'}</FieldLabel>
                  <div className="flex gap-1.5">
                    <Button
                      type="button"
                      size="sm"
                      variant={pinBasket ? 'primary' : 'secondary'}
                      onClick={() => setPinBasket(true)}
                      className="flex-1"
                    >
                      <ShoppingCart className="h-3.5 w-3.5" /> ปักตะกร้า
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant={!pinBasket ? 'primary' : 'secondary'}
                      onClick={() => setPinBasket(false)}
                      className="flex-1"
                    >
                      ไม่ปักตะกร้า
                    </Button>
                  </div>
                </div>
                <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-bg)]/50 p-3">
                  <input
                    type="checkbox"
                    checked={autoSound}
                    onChange={(e) => setAutoSound(e.target.checked)}
                    className="mt-1 accent-teal-600"
                  />
                  <div>
                    <div className="flex items-center gap-1 text-xs font-bold">
                      <Music className="h-3.5 w-3.5 text-teal-500" /> เลือกเสียงอัตโนมัติ
                    </div>
                    <p className="text-[11px] text-[var(--studio-muted)]">
                      ใส่เพลงแรกจาก Sounds › For You ให้ตอนโพสต์ ใช้ร่วมกับปักตะกร้าได้
                    </p>
                  </div>
                </label>
              </div>
            )}

            {platform === 'facebook' && (
              <div className="rounded-xl border border-[var(--studio-border)] bg-[var(--studio-bg)]/50 p-3">
                <FieldLabel>{isTh ? 'ลิงก์ Affiliate อยู่ที่' : 'Affiliate Link Placement'}</FieldLabel>
                <div className="flex gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant={linkPlacement === 'caption' ? 'primary' : 'secondary'}
                    onClick={() => setLinkPlacement('caption')}
                  >
                    📝 ในแคปชั่น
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
              </div>
            )}

            <div className="flex items-center justify-between pt-1">
              <span className="text-xs font-bold uppercase text-[var(--studio-muted)]">
                {isTh ? 'แคปชั่น & แฮชแท็ก' : 'Caption & Hashtags'}
              </span>
              <Button type="button" size="sm" variant="amber" disabled={writing} onClick={() => void handleGenerateCaption()}>
                <Wand2 className="h-3.5 w-3.5" />
                {writing ? '...' : isTh ? 'AI เขียนแคปชั่นป้ายยา' : 'AI Caption'}
              </Button>
            </div>

            <Textarea
              rows={3}
              placeholder={isTh ? 'เขียนแคปชั่นดึงดูดใจ...' : 'Caption...'}
              value={caption}
              onChange={(e) => setCaption(e.target.value)}
              required
            />

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <FieldLabel>{isTh ? 'แฮชแท็ก' : 'Hashtags'}</FieldLabel>
                <Input value={hashtagsText} onChange={(e) => setHashtagsText(e.target.value)} placeholder="#ป้ายยา #ของมันต้องมี" />
              </div>
              <div>
                <FieldLabel>{isTh ? 'ตั้งเวลาโพสต์ (ไม่บังคับ)' : 'Schedule'}</FieldLabel>
                <Input type="datetime-local" value={scheduledAt} onChange={(e) => setScheduledAt(e.target.value)} />
              </div>
            </div>

            <div>
              <FieldLabel>{isTh ? 'ลิงก์ Affiliate ของสินค้า' : 'Affiliate Link'}</FieldLabel>
              <Input value={affiliateLink} onChange={(e) => setAffiliateLink(e.target.value)} placeholder="https://" />
            </div>

            {platform === 'facebook' && linkPlacement === 'comment' && (
              <div>
                <FieldLabel>{isTh ? 'ข้อความคอมเมนต์แรกใต้ Reel' : 'First Comment'}</FieldLabel>
                <Input value={firstComment} onChange={(e) => setFirstComment(e.target.value)} placeholder="พิกัดสินค้า 👉 https://..." />
              </div>
            )}

            <Button type="submit" variant="primary" className="w-full">
              <Send className="h-4 w-4" />
              {isTh ? 'เพิ่มลงคิวโพสต์' : 'Add to Queue'}
            </Button>
          </form>
        </Card>

        {/* Queue Column */}
        <div className="space-y-4 lg:col-span-6">
          {(platform === 'shopee' || platform === 'tiktok') && (
            <Card className="p-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Smartphone className="h-5 w-5 text-teal-500" />
                  <div>
                    <div className="text-sm font-bold">
                      {isTh ? 'มือถือ Android (ADB Companion)' : 'Android Phone (ADB)'}
                    </div>
                    <p className="text-xs text-[var(--studio-muted)]">
                      {isTh ? 'เชื่อมต่อมือถือเพื่อช่วยโพสต์ขึ้นแอป Shopee / TikTok' : 'Connect Android USB phone for mobile posting'}
                    </p>
                  </div>
                </div>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={async () => setAdbInfo(await rpc<NonNullable<typeof adbInfo>>('phone.devices'))}
                >
                  <RefreshCw className="h-3.5 w-3.5" /> {isTh ? 'สแกนมือถือ' : 'Scan'}
                </Button>
              </div>
              {adbInfo && (
                <div className="mt-3 rounded-xl bg-[var(--studio-surface-2)] p-3 text-xs">
                  <div className="font-semibold">{adbInfo.message}</div>
                  {adbInfo.devices.map((d) => (
                    <div key={d.serial} className="mt-1 flex items-center justify-between">
                      <span>📱 {d.model} ({d.serial})</span>
                      <Badge tone="emerald">{d.state}</Badge>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          )}

          {/* Status Filter Tabs */}
          <div className="flex flex-wrap gap-1.5">
            {(
              [
                { id: 'all', label: `ทั้งหมด (${platformPosts.length})` },
                { id: 'draft', label: '📝 ร่าง' },
                { id: 'scheduled', label: '🕒 ตั้งเวลา' },
                { id: 'published', label: '✅ โพสต์แล้ว' },
                { id: 'failed', label: 'ไม่สำเร็จ' },
              ] as const
            ).map((st) => (
              <button
                key={st.id}
                onClick={() => setStatusTab(st.id)}
                className={`rounded-xl px-3 py-1.5 text-xs font-semibold cursor-pointer ${
                  statusTab === st.id
                    ? 'bg-teal-600 text-white'
                    : 'border border-[var(--studio-border)] bg-[var(--studio-surface)] text-[var(--studio-muted)]'
                }`}
              >
                {st.label}
              </button>
            ))}
          </div>

          {shownPosts.length === 0 ? (
            <Card className="p-8 text-center text-sm text-[var(--studio-muted)]">
              {isTh ? 'ยังไม่มีโพสต์ในรายการนี้' : 'No posts in this tab'}
            </Card>
          ) : (
            shownPosts.map((post) => {
              const fullText = `${post.caption}\n\n${post.hashtags.join(' ')}`.trim();
              return (
                <Card key={post.id} className="p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge tone={post.status === 'published' ? 'emerald' : post.status === 'failed' ? 'rose' : 'amber'}>
                          {post.status === 'published' && <CheckCircle2 className="h-3 w-3" />}
                          {post.status}
                        </Badge>
                        {post.pinBasket && platform === 'tiktok' && <Badge tone="teal">🛒 ปักตะกร้า</Badge>}
                        {post.autoSound && platform === 'tiktok' && <Badge tone="sky">🎵 ใส่เสียง</Badge>}
                        {post.linkPlacement === 'comment' && platform === 'facebook' && (
                          <Badge tone="sky">💬 ลิงก์ในคอมเมนต์</Badge>
                        )}
                      </div>
                      <h3 className="mt-1.5 text-sm font-bold">{post.title}</h3>
                      <p className="mt-1 whitespace-pre-wrap text-xs text-[var(--studio-muted)]">{fullText}</p>
                      {post.resultNote && (
                        <p className="mt-1 text-[11px] text-emerald-500">{post.resultNote}</p>
                      )}
                    </div>
                    <button
                      onClick={async () => {
                        await rpc('posts.delete', { id: post.id });
                        await refresh();
                      }}
                      className="rounded-lg p-1 hover:bg-[var(--studio-surface-2)] cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5 text-rose-500" />
                    </button>
                  </div>
                  <div className="mt-3 flex flex-wrap gap-2 border-t border-[var(--studio-border)] pt-2.5">
                    <Button size="sm" variant="primary" onClick={() => void handlePublish(post.id, fullText)}>
                      <ExternalLink className="h-3.5 w-3.5" />
                      {isTh ? 'ไม่รอเวลาที่ตั้งไว้ โพสต์ตอนนี้เลย' : 'Publish Now'}
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        void navigator.clipboard.writeText(fullText);
                        notify('คัดลอกแคปชันแล้ว!');
                      }}
                    >
                      <Copy className="h-3.5 w-3.5" /> คัดลอก
                    </Button>
                  </div>
                </Card>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
