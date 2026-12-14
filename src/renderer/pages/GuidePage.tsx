import React from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowRight,
  Clapperboard,
  Droplet,
  Film,
  LayoutDashboard,
  Megaphone,
  Music2,
  Package,
  Plug,
  Settings,
  Sparkles,
  UserRound,
} from 'lucide-react';
import { useStudio } from '@renderer/lib/store';
import { Button, Card, PageHeader } from '@renderer/components/ui';

export const GuidePage: React.FC = () => {
  const { lang } = useStudio();
  const navigate = useNavigate();
  const isTh = lang === 'th';

  const chapters = [
    { num: '00', icon: <LayoutDashboard className="h-4 w-4" />, title: 'ภาพรวมสตูดิโอ', desc: 'ดูสถิติคลังสินค้า วิดีโอ คิวงาน และเช็กลิสต์เริ่มต้น', to: '/' },
    { num: '01', icon: <UserRound className="h-4 w-4" />, title: 'บัญชีของฉัน & มือถือ ADB', desc: 'เชื่อมบัญชี TikTok, Shopee, Lazada, Facebook, Flow/Meta แยก Session อิสระ', to: '/accounts' },
    { num: '02', icon: <Sparkles className="h-4 w-4" />, title: 'ตั้งค่า LLM (API & CLI)', desc: 'ใส่คีย์ OpenRouter / Anthropic / OpenAI / Gemini / Ollama หรือใช้เทมเพลตฟรี', to: '/llm' },
    { num: '03', icon: <Package className="h-4 w-4" />, title: 'ตลาดสินค้า & คลังสินค้าทุกแพลตฟอร์ม', desc: 'ดึงสินค้าจาก TikTok, Shopee, Lazada, Facebook พร้อมจัดหมวดและปรับชื่อ AI', to: '/products' },
    { num: '04', icon: <Droplet className="h-4 w-4" />, title: 'พรีเซนเตอร์ สไตล์ และลายน้ำเคลื่อนไหว', desc: 'สร้างคาแรคเตอร์ประจำช่อง ปรับสไตล์ และลากวางลายน้ำไทยบนจอตัวอย่าง 9:16', to: '/watermarks' },
    { num: '05', icon: <Clapperboard className="h-4 w-4" />, title: 'สร้างวิดีโอสินค้า AI', desc: 'เลือกสินค้า พรีเซนเตอร์ สไตล์ ความยาวฉาก ลายน้ำ แล้วสร้างคลิป MP4/WebM', to: '/create' },
    { num: '06', icon: <Film className="h-4 w-4" />, title: 'คลังวิดีโอ & AI ตัดต่อ', desc: 'จัดการสถานะคลิป ใส่ซับไทย ป้าย Hook และเสียง SFX แบบเดี่ยวหรือหลายคลิปพร้อมกัน', to: '/editing' },
    { num: '07', icon: <Music2 className="h-4 w-4" />, title: 'โพสต์ TikTok ปักตะกร้า', desc: 'เขียนแคปชันป้ายยา เลือกปักตะกร้า ใส่เสียง For You และตั้งระยะห่างโพสต์', to: '/post/tiktok' },
    { num: '08', icon: <Megaphone className="h-4 w-4" />, title: 'โพสต์ Facebook & Shopee', desc: 'เลือกลิงก์ในแคปชั่นหรือคอมเมนต์แรกใต้ Reel และเชื่อมมือถือ ADB สำหรับ Shopee', to: '/post/facebook' },
    { num: '09', icon: <Settings className="h-4 w-4" />, title: 'ตั้งค่าทั่วไป & สำรองข้อมูล', desc: 'จัดการโฟลเดอร์เก็บข้อมูล สำรอง/กู้คืนไฟล์ JSON และตั้งค่า FFmpeg', to: '/settings' },
    { num: '10', icon: <Plug className="h-4 w-4" />, title: 'เชื่อมต่อ AI (MCP Server)', desc: 'เชื่อมต่อ Antigravity, Claude Code, Claude Desktop หรือ ChatGPT คุม 22 เครื่องมือ', to: '/mcp' },
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        title={isTh ? 'คู่มือการใช้งาน' : 'Interactive Studio Guide'}
        subtitle={
          isTh
            ? 'เลือกเรื่องที่อยากรู้ครบทั้ง 11 บท แล้วกระโดดไปใช้งานบนหน้าจริงได้ทันที'
            : '11-chapter interactive walkthrough covering every SellClip Studio screen.'
        }
      />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {chapters.map((ch) => (
          <Card key={ch.num} className="flex flex-col justify-between p-5">
            <div>
              <div className="mb-3 flex items-center justify-between">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-teal-500/15 text-teal-500">
                  {ch.icon}
                </div>
                <span className="font-mono text-lg font-extrabold text-[var(--studio-border)]">
                  {ch.num}
                </span>
              </div>
              <h3 className="text-sm font-bold">{ch.title}</h3>
              <p className="mt-1.5 text-xs leading-relaxed text-[var(--studio-muted)]">{ch.desc}</p>
            </div>
            <div className="mt-4 border-t border-[var(--studio-border)] pt-3">
              <Button size="sm" variant="secondary" className="w-full" onClick={() => navigate(ch.to)}>
                {isTh ? 'เปิดหน้านี้เลย' : 'Open Page'}
                <ArrowRight className="h-3.5 w-3.5" />
              </Button>
            </div>
          </Card>
        ))}
      </div>
    </div>
  );
};
