# SellClip Studio

**Clean-Room AI Affiliate Product Video Studio (MIT License)**

SellClip Studio เป็นแอปเดสก์ท็อป (Electron + React 19 + TypeScript + Tailwind CSS + FFmpeg) สำหรับสายทำคลิปป้ายยา / Affiliate Marketing ที่ออกแบบและเขียนโค้ดใหม่ทั้งหมดแบบ Clean-Room โดยไม่คัดลอกซอร์สโค้ด โลโก้ รูปภาพ เสียง หรือไฟล์ลิขสิทธิ์จากแอปอื่น

## ฟีเจอร์หลัก (18 หน้าจอครบวงจร)
- **แดชบอร์ดภาพรวม (`/`)** — สรุปสถิติคลังสินค้า คลิปวิดีโอ คิวงาน และเช็กลิสต์เริ่มต้นใช้งาน
- **จัดการบัญชีแยก Session (`/accounts`)** — เชื่อมบัญชี Google Flow, Meta AI, TikTok, Facebook, Shopee โดยใช้ Electron Partition (`persist:sellclip-acct-*`) แยกคุกกี้ชัดเจน
- **ตั้งค่า AI / LLM (`/llm`)** — รองรับ OpenAI, Google Gemini, Anthropic Claude, OpenRouter และ Ollama/Custom OpenAI-Compatible (พร้อมเทมเพลตภาษาไทยฟรีเมื่อยังไม่ใส่ API Key)
- **ตลาดสินค้าขายดี & นำเข้าลิงก์ (`/market`)** — ค้นหาสินค้าคอมมิชชันสูงแยกตามแพลตฟอร์ม (TikTok, Shopee, Lazada, Facebook) เรียงอันดับขายดี/ค่าคอม และดึงเข้าคลังใน 1 คลิก
- **คลังสินค้าทุกแพลตฟอร์ม (`/products`)** — แท็บคลัง TikTok / Shopee / Lazada / Facebook / อื่นๆ, ปุ่มดึงสินค้าจากคลังแพลตฟอร์ม, นำเข้าลิงก์หลายบรรทัด/CSV/JSON + สคริปต์ดึงหน้าเว็บจริง, จัดหมวด AI แบบกลุ่ม, ปรับชื่อ AI แบบกลุ่ม, เลือกหลายรายการ, ส่งออก CSV/JSON
- **รองรับทั้ง Desktop (Electron + FFmpeg) และ Web (Vercel)** — บน Vercel ทำงานเต็มรูปแบบด้วย Browser Canvas + MediaRecorder + IndexedDB + Vercel Serverless LLM/URL Proxy (`/api/llm`, `/api/pull-products`)
- **พรีเซนเตอร์ AI (`/presenters`)** — กำหนดคาแรคเตอร์พรีเซนเตอร์ เสื้อผ้า และโทนเสียงประจำช่อง
- **สไตล์วิดีโอ (`/styles`)** — 14+ สไตล์คลิป Affiliate (UGC, Unboxing, Flash Promo, Before/After, Macro, Faceless ASMR ฯลฯ) + สร้างสไตล์เองได้
- **ลายน้ำภาษาไทยเคลื่อนไหว (`/watermarks`)** — ฟอนต์ไทย SIL OFL 10 แบบ พรีวิวสด 60fps เรนเดอร์ PNG โปร่งแสงไม่สระลอย + FFmpeg Overlay ครบ 6 โหมด (`static`, `blink`, `fade`, `move` 4 ทิศ, `bounce`, `random`)
- **สร้างวิดีโอสินค้า (`/create`)** — สร้างคลิป MP4 แนวตั้ง 9:16 ในเครื่องได้ทันทีด้วย FFmpeg พร้อมภาพสินค้า/Hook/ลายน้ำ หรือส่ง Prompt ไป Google Flow / Meta AI
- **คลังวิดีโอ (`/library`)** — เล่นคลิป นำเข้า MP4 ฝังลายน้ำด่วน เปิดโฟลเดอร์ไฟล์ หรือส่งต่อเข้าห้องตัดต่อ/โพสต์
- **ห้องตัดต่อซับไตเติลไทย & SFX (`/editing`)** — ใส่ป้าย Hook ซับไตเติลแบบกำหนดเวลา ตัดต่อความยาว/ความเร็ว และผสมเสียงเอฟเฟกต์สังเคราะห์ (`whoosh`, `pop`, `ding`, `click`, `riser`) ด้วย FFmpeg + Canvas ล้วน (ไม่ติดลิขสิทธิ์ Remotion)
- **ลงคลิปหลายแพลตฟอร์ม (`/post/tiktok`, `/post/facebook`, `/post/shopee`)** — AI เขียนแคปชัน + แฮชแท็ก + คอมเมนต์แปะพิกัด คิวโพสต์ เปิดหน้าต่างโพสต์ของช่องนั้น และตัวตรวจจับมือถือ Android ADB
- **Built-in Local MCP Server (`/mcp`)** — เปิดเซิร์ฟเวอร์ MCP บน `127.0.0.1:47821/mcp` พร้อม Bearer Token และ 22 เครื่องมือ ให้ Antigravity / Claude / Cursor สั่งงานอัตโนมัติ
- **ประวัติการทำงาน คู่มือ และตั้งค่าระบบ (`/history`, `/guide`, `/settings`)** — สำรอง/กู้คืนข้อมูล JSON, สลับภาษา TH/EN และธีม Light/Dark

## วิธีรันใช้งาน

```bash
npm install
npm run build
npm start        # เปิดแอปเดสก์ท็อป Electron
# หรือโหมดพัฒนา
npm run dev      # Electron + Vite HMR
npm run dev:web  # เปิดทดสอบผ่านเบราว์เซอร์ (http://127.0.0.1:5178)
```
