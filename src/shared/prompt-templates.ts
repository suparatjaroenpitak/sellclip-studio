import type { PresenterProfile, ProductItem, StylePreset } from './types';

/**
 * Collapses repeated Shopee SEO keyword spam (e.g. "ขี่จักรยานขี่จักรยานขี่จักรยาน",
 * "การ์ดแต่งงาน การ์ดงานแต่ง") and cleans slash-separated duplicates.
 */
function deduplicateSeoSpam(text: string): string {
  let s = String(text || '');
  // Collapse immediate repeated Thai/Latin tokens of 3-24 chars repeated 2+ times
  s = s.replace(/([^\s]{3,24})(?:\s*\1){1,}/giu, '$1');
  // Simplify slash-stacked SEO synonyms like "AURORA ทองคำ / ทองคำแท่ง / ทองแผ่น 1 บาท" -> "AURORA ทองคำแท่ง 1 บาท"
  s = s.replace(/\s*\/\s*/g, ' ');
  // Remove consecutive duplicate words
  const words = s.split(/\s+/).filter(Boolean);
  const deduped: string[] = [];
  for (const w of words) {
    const prev = deduped[deduped.length - 1];
    if (prev && prev.toLowerCase() === w.toLowerCase()) continue;
    deduped.push(w);
  }
  return deduped.join(' ');
}

/**
 * Trims Thai/English text cleanly without slicing in the middle of an English word,
 * Thai leading vowel (เ แ โ ใ ไ), dangling conjunction, or unbalanced parenthesis.
 */
export function trimAtWordBoundary(raw: string, maxLen: number): string {
  const s = String(raw || '').replace(/\s+/g, ' ').trim();
  if (s.length <= maxLen) return s;

  let cut = s.slice(0, maxLen);
  const lastSpace = cut.lastIndexOf(' ');
  if (lastSpace >= Math.floor(maxLen * 0.5)) {
    cut = cut.slice(0, lastSpace);
  }
  cut = cut.replace(/[\s•\-+/|:,(\[เแโใไ]+$/g, '').trim();
  cut = cut.replace(/\s+(?:และ|กับ|หรือ|ที่|ของ|ใน|สำหรับ|พร้อม|รุ่น|แบบ|โดย|จาก)$/u, '').trim();
  cut = cut.replace(/\s+[^\s]{1}$/u, '').trim();
  if ((cut.match(/\(/g) || []).length > (cut.match(/\)/g) || []).length) {
    cut = cut.replace(/\([^)]*$/, '').trim();
  }
  return cut || s.slice(0, maxLen).trim();
}

/**
 * Strips promotional, marketplace, warehouse, import-source, commission, and serial-code spam
 * so Meta.ai / Veo NEVER hallucinate fake store banners or say "ส่งตรงจากคลัง" / "นำเข้าจากไฟล์คลัง".
 */
export function sanitizeForAiMediaPrompt(raw: string): string {
  const cleaned = String(raw || '')
    .replace(/[\uFFFD\uD800-\uDFFF]/g, ' ')
    .replace(/【[^】]*】/g, ' ')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/^[^\s\[]*\]\s*/g, ' ')
    .replace(/[\[\]]/g, ' ')
    .replace(/ติดตั้งรถแล้ว|ติดตั้ง\s*99%|ประกอบแล้ว\s*100%|มอบของขวัญ\s*\d+\s*ชิ้น/gi, ' ')
    .replace(
      /\((?=[^)]*(?:#|AKL|SKU|รหัส|ผ่อน|เสริม|Preorder|Spaylater|เล่นฟรี|บริษัทโดยตรง|ใส่ซิมไม่ได้|จัดทำ))[^)]*\)/gi,
      ' ',
    )
    .replace(/\b[A-Z0-9]{2,}-[A-Z0-9]{3,}(?:\/[A-Z0-9."+-]+){2,}\b/gi, ' ')
    .replace(/(?:ดึงตรง|ส่งตรง|นำเข้าอัตโนมัติ|นำเข้า)\s*จาก(?:คลัง|ไฟล์คลัง|ไฟล์|บัญชี)?[^\n•,;.]*/gi, ' ')
    .replace(/จาก(?:ไฟล์)?คลัง\s*\S*/gi, ' ')
    .replace(/จากบัญชี\s*\S+/gi, ' ')
    .replace(/สินค้าคัดสรรพร้อมลิงก์ป้ายยา|เหมาะสำหรับทำคลิปสั้นรีวิว|พร้อมลิงก์ป้ายยา/gi, ' ')
    .replace(/ค่าคอม\s*[\d.,]*%?/gi, ' ')
    .replace(/พร้อมลิงก์\s*affiliate/gi, ' ')
    .replace(/\b(?:affiliate|shopee|shoppy|tiktok\s*shop|lazada|spaylater|preorder|pre-order)\b/gi, ' ')
    .replace(/ช้อปปี้|ชอปปี้|ติ๊กต๊อก|ลาซาด้า/gi, ' ')
    .replace(/ลิงก์สินค้า|ปักตะกร้า|ตะกร้าส้ม|ตะกร้าเหลือง|กดตะกร้า|ชวนคลิก/gi, ' ')
    .replace(/\b\d+\s*แถม\s*\d+\b|\bซื้อ\s*\d+\s*แถม\s*\d+\b|\b12\.12\b|\b11\.11\b|\b13-14\s*นี้\b/gi, ' ')
    .replace(
      /ผ่อนชำระ[^,\]\)\n]*|ผ่อนนานสูงสุด[^,\]\)\n]*|รับรถเองที่ร้านใกล้บ้าน|รับหน้าร้านเท่านั้น|พร้อมจดทะเบียน|พรบ\.|จัดส่งภายในประเทศ|จัดส่งภายใน\s*\d+\s*วัน|พร้อมส่ง|ส่งฟรี|ส่งด่วน|ขายดีอันดับ\s*\d+|โค้ดส่วนลด|โปรโมชั่น|ลดราคา|ราคาถูก|\*?ของแท้\*?\s*(?:100%)?/gi,
      ' ',
    )
    .replace(/energetic\s+short-form\s+commercial/gi, 'authentic modern short-form lifestyle video')
    .replace(/high-contrast\s+retail\s+energy/gi, 'crisp editorial studio lighting')
    .replace(/commercial\s+product\s+film/gi, 'cinematic minimalist product film')
    .replace(/\bcommercial\b/gi, 'editorial lifestyle showcase')
    .replace(/[🔥🚚👉⚡✨💥🛒☁️•*]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  return deduplicateSeoSpam(cleaned)
    .replace(/^[\s\u0E31\u0E34-\u0E3A\u0E47-\u0E4E.,\-/]+/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function cleanDisplayTextForVideo(raw: string, fallback = 'ของดีใช้จริง บอกต่อ'): string {
  const withPlaceholder = String(raw || '')
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/\s*•\s*/g, ' __BULLET__ ');
  const cleaned = sanitizeForAiMediaPrompt(withPlaceholder)
    .replace(/\s*__BULLET__\s*/g, ' • ')
    .replace(/^•\s*|\s*•$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return trimAtWordBoundary(cleaned || fallback, 38);
}

export function extractCleanProductName(product: ProductItem | null, maxLen = 40): string {
  const raw = (product?.name || product?.shortName || 'สินค้าไลฟ์สไตล์')
    .replace(/^\(([^)]+)\)\s*/, '$1 ')
    .replace(/\(([^)]{2,32})\)/g, ' $1 ');
  const cleaned = sanitizeForAiMediaPrompt(raw);
  return trimAtWordBoundary(cleaned || 'สินค้าไลฟ์สไตล์', maxLen) || 'สินค้าไลฟ์สไตล์';
}

export interface ProductDomainProfile {
  domain: string;
  isLargeItem: boolean;
  /** Concise physical scale + natural real-world setting for the product */
  scene: string;
  /** Concise, authentic visual action for how this exact product is shown */
  action: string;
  /** Genuine Thai selling points matching THIS product domain */
  sellingPoints: string[];
  /** Natural, complete everyday Thai voiceover lines (uses {p} for polite particle ครับ/ค่ะ) */
  speechLines: string[];
}

/**
 * Classifies a product strictly from its real title (NEVER fooled by generic fallback category)
 * into 18 specific real-world domains so visuals, physical scale, selling points, and Thai speech
 * ALWAYS match the actual product naturally!
 */
export function classifyProductDomain(name: string): ProductDomainProfile {
  const hay = String(name || '').toLowerCase();

  // 1. Gold bullion & jewelry
  if (/ทองคำ|ทองแท่ง|ทองแผ่น|สร้อยทอง|แหวนทอง|กำไลทอง|aurora|จี้ทอง|เครื่องประดับ|เพชร/.test(hay)) {
    return {
      domain: 'gold_jewelry',
      isLargeItem: false,
      scene: 'luxury soft-lit dark velvet tray on a sunlit marble tabletop, crisp natural specular highlights',
      action: 'gentle slow close-up tilt revealing the gleaming metallic luster, sharp engraved stamp, and authentic case',
      sellingPoints: [
        'เนื้อทองเงาสวย ลายปั๊มคมชัด แพ็กเกจหรูเหมาะเก็บสะสม',
        'งานประณีตดูพรีเมียม มอบเป็นของขวัญหรือเก็บออมก็คุ้ม',
        'ดีเทลคมชัด สวยสง่า เก็บได้ยาวนานมีคุณค่า',
      ],
      speechLines: [
        'ดูเนื้อทองกับลายปั๊มใกล้ๆ เลย{p} เงาสวยคมชัด เก็บออมหรือให้เป็นของขวัญคือดูดีมาก',
        'ใครกำลังมองหาทองสะสมไว้ ตัวนี้งานเนี้ยบ แพ็กเกจสวย น่าเก็บมาก{p}',
        'พามาดูดีเทลของจริงใกล้ๆ {p} งานประณีตเงาวับ เหมาะทั้งสะสมและมอบในโอกาสพิเศษเลย',
      ],
    };
  }

  // 2. Prefab house / architectural building
  if (/บ้านน็อคดาวน์|บ้านสำเร็จรูป|เถียงนา|บ้านพักสำเร็จรูป/.test(hay)) {
    return {
      domain: 'prefab_house',
      isLargeItem: true,
      scene: 'TRUE FULL-SIZE life-scale modern prefab house outdoors on a sunlit green lawn under clear morning sky',
      action: 'smooth cinematic architectural walk-around tracking shot revealing the full exterior, roofline, windows, and porch',
      sellingPoints: [
        'ดีไซน์สวยทันสมัย โครงสร้างแข็งแรง จัดสรรพื้นที่ลงตัว',
        'ติดตั้งรวดเร็ว พร้อมเข้าอยู่หรือทำเป็นมุมพักผ่อนในสวนได้ทันที',
        'โปร่งโล่งรับแสงธรรมชาติ ใช้งานได้หลากหลายทั้งอยู่เองและทำรีสอร์ท',
      ],
      speechLines: [
        'พามาดูแบบบ้านของจริงกัน{p} ดีไซน์สวยทันสมัย โครงสร้างแข็งแรง จัดพื้นที่ลงตัวมาก',
        'ใครอยากมีบ้านพักหรือมุมทำงานในสวน แบบนี้คือจบสวย โปร่งสบาย น่าอยู่มาก{p}',
      ],
    };
  }

  // 3. Wedding invitations, printing, stationery, books, blueprints
  if (/การ์ดแต่งงาน|การ์ดงานแต่ง|พิมพ์การ์ด|นามบัตร|สติกเกอร์|หนังสือ|แบบบ้าน|แบบก่อสร้าง|เจาะลึก|คู่มือ|สมุด/.test(hay)) {
    return {
      domain: 'wedding_print_books',
      isLargeItem: false,
      scene: 'bright sunlit linen tabletop with soft morning window shadows and clean editorial styling',
      action: 'graceful close-up hands gently holding and angling the printed piece in soft daylight to show fine paper grain and sharp print colors',
      sellingPoints: [
        'กระดาษเนื้อหนาจับถนัดมือ สีพิมพ์คมชัดสวยตรงปก',
        'งานพิมพ์ละเอียด โทนสีละมุนสะอาดตา ดูพรีเมียมทุกใบ',
        'รายละเอียดคมกริบ อ่านง่าย จัดวางสวยพร้อมใช้งานทันที',
      ],
      speechLines: [
        'ดูเนื้อกระดาษกับสีพิมพ์ใกล้ๆ เลย{p} คมชัดสีสวยสด งานละเอียดดูพรีเมียมมาก',
        'ใครกำลังมองหางานพิมพ์สวยๆ ตัวนี้สีตรงปก กระดาษหนาจับถนัดมือ งานออกมาดูดีมาก{p}',
        'มาดูงานจริงกันชัดๆ {p} รายละเอียดคมกริบ โทนสีสวยสะอาดตา ถูกใจแน่นอน',
      ],
    };
  }

  // 4A. Complete EV vehicles (รถไฟฟ้า — electric motorcycles, EV 2/3/4-wheelers, EV scooters)
  const hasPartWord =
    /wall\s*charger|ev\s*charger|เครื่องชาร์จ|หัวชาร์จ|สายชาร์จ|ที่ชาร์จ|อะแดปเตอร์|หมวกกันน็อค|หมวกกันน็อก|น้ำยา|น้ำมันเครื่อง|น้ำมันเกียร์|น้ำมัน.*โซ่|chain\s*lube|ที่จับโทรศัพท์|ที่วางมือถือ|ที่วางโทรศัพท์|ที่วางแก้ว|พัดลมติดรถ|กล่องเก็บ|กล่องท้าย|กระเป๋าหลัง|กระเป๋า|แฮนด์|ที่แขวน|ตะขอ|หลังคามอเตอร์|หลังคารถ|เต็นท์รถ|ผ้าคลุม|น็อต|สกรู|โบ้ลท์|ชามคลัท?ช์|ที่หุ้มเบาะ|เบาะแต่ง|ไฟเลี้ยว|ไฟตาแมว|ขั้วไฟหน้า|ปลั๊กมัดไฟ|กรองเบนซิน|กรอบป้าย|ท้ายสั้น|ถุงมือ|รองเท้า|แว่นตา|ฝาครอบ|ยางใน|ยางนอก|ถังระเบิดลม|ไดสตาร์ท|กันล้ม|บาร์เสริม|ชิวหน้า|บังโคลน|บังลม|สายพ่วงแบต|จั๊มแบต|มอเตอร์สกู๊ตเตอร์|เฟืองขับ|ที่ยึดกล้อง|ขาตั้ง|สูบลม|ปั๊มลม|อะไหล่|ชุดสี/.test(
      hay,
    );
  const isCompleteEvFlag =
    /ติดตั้ง\s*99%|ติดตั้งรถแล้ว|พร้อมจดทะเบียน|รวมทะเบียน|ผ่อน\s*0%|รับรถ(?:เอง|ที่สาขา)|1000\s*w|1500\s*w|72v\s*\d+\s*ah|48v\s*20\s*ah/.test(
      hay,
    ) && !/wall\s*charger|เครื่องชาร์จ|หลังคา|ผ้าคลุม|ฝาครอบ|สายชาร์จ|หัวชาร์จ|ที่วาง|ตะขอ|กระเป๋า|แฮนด์/.test(hay);
  const hasEvWord =
    /รถไฟฟ้า|รถยนต์ไฟฟ้า|มอเตอร์?ไซค์?ไฟฟ้า|มอไซต์ไฟฟ้า|มอเตอร์ไซต์ไฟฟ้า|มอเตอร์ไซด์ไฟฟ้า|รถจักรยานยนต์ไฟฟ้า|สามล้อไฟฟ้า|สี่ล้อไฟฟ้า|electric\s*motorcycle|\bev\b|yadea|em\s*motor|honda\s*uc3|gowei|sabai[\s-]*(?:vintage|mall)|leeta|aima|saige/.test(
      hay,
    );
  const hasMotoCarWord =
    /มอไซต์|มอไซค์|มอเตอร์ไซค์|มอเตอร์ไซต์|มอเตอร์ไซด์|มอเตอไชค์|มอเตอ์ไซ|มอร์เตอไซ|มือเตอไซ|จักรยานยนต์|รถยนต์|รถวิบาก|honda|yamaha|ryuka|\bpcx\b|adv\s*\d*|scoopy|wave\s*\d*|click\s*\d*|giorno|lead\s*\d*|cbr\s*\d*|grand\s*filano|vespa|kawasaki|suzuki|น้ำยาขจัดคราบเหลือง|บังโคลน|ไฟเลี้ยว|กรอบป้าย|สายพ่วงแบต|จั๊มแบต/.test(
      hay,
    );

  if (hasEvWord && (isCompleteEvFlag || !hasPartWord) && !/wall\s*charger|เครื่องชาร์จ|หลังคา|ผ้าคลุม|ฝาครอบ|ที่วาง|กระเป๋า|แฮนด์|ตะขอ/.test(hay)) {
    return {
      domain: 'ev_vehicle',
      isLargeItem: true,
      scene: 'TRUE FULL-SIZE electric vehicle parked completely still on a clean sunlit modern Thai EV showroom driveway — never miniature, never a fuel exhaust pipe, never in a box',
      action: 'calm steady locked-off tripod framing with an ultra-slow subtle showcase pan revealing the exact electric vehicle body, LED headlamp, seat, floorboard, and wheels, zero rapid motion',
      sellingPoints: [
        'ขับเคลื่อนพลังงานไฟฟ้าเงียบสนิท ประหยัดค่าชาร์จใช้งานได้ทุกวัน',
        'ดีไซน์ EV ทันสมัย แบตเตอรี่อึด ขี่คล่องตัวในเมือง',
        'โครงสร้างแข็งแรงมั่นคง นั่งสบาย ดูแลรักษาง่าย',
      ],
      speechLines: [
        'พามาดูรถไฟฟ้าคันจริงนิ่งๆ ชัดๆ {p} ทรงสวยทันสมัย ขี่เงียบประหยัดไฟ เหมาะใช้งานทุกวันมาก',
        'ดีไซน์คันนี้ลงตัวมาก{p} ไฟหน้าคมชัด เบาะนั่งสบาย ขี่ในเมืองคล่องตัวสุดๆ',
      ],
    };
  }

  // 4B. EV vehicle accessories & chargers (อุปกรณ์รถไฟฟ้า)
  if (
    (hasEvWord && hasPartWord && !/จักรยาน(?:แม่บ้าน|เด็ก|พับ|เสือ|ทรงตัว)/.test(hay)) ||
    /wall\s*charger|เครื่องชาร์จรถไฟฟ้า|สายชาร์จรถไฟฟ้า|หัวชาร์จ\s*ev|เต็นท์รถยนต์ไฟฟ้า|ฝาครอบสกู๊ตเตอร์|มอเตอร์สกู๊ตเตอร์ไฟฟ้า/.test(
      hay,
    )
  ) {
    return {
      domain: 'ev_accessory',
      isLargeItem: false,
      scene: 'neat sunlit modern home garage wall or tidy EV charging table with a softly blurred parked EV behind it — keep the exact accessory as the single sharp hero subject',
      action: 'calm steady locked-off tripod close-up keeping the EV accessory, charger, cable, or mount completely stable and sharp in frame, minimal slow hand placement only, zero camera shake',
      sellingPoints: [
        'ออกแบบสำหรับรถไฟฟ้าโดยเฉพาะ ใช้งานปลอดภัยได้มาตรฐาน',
        'ติดตั้งและใช้งานสะดวก ช่วยยืดอายุแบตเตอรี่และตัวรถ',
        'วัสดุแข็งแรงทนความร้อน เหมาะมีติดบ้านหรือติดรถไฟฟ้าทุกคัน',
      ],
      speechLines: [
        'คนใช้รถไฟฟ้าต้องดูชิ้นนี้เลย{p} ใช้งานง่าย ปลอดภัย ออกแบบมาตรงรุ่นกับรถไฟฟ้าโดยเฉพาะ',
        'ตัวช่วยสำหรับรถไฟฟ้าที่ใช้งานสะดวกมาก{p} งานแข็งแรง เรียบร้อย คุ้มค่ามาก',
      ],
    };
  }

  // 4C. Complete fuel motorcycles / cars (รถ)
  if (
    !hasEvWord &&
    (isCompleteEvFlag || !hasPartWord) &&
    hasMotoCarWord &&
    /รถมอเตอร์ไซค์|รถจักรยานยนต์|รถจักรยายนยนต์|รถวิบาก|honda\s*(?:wave|pcx|scoopy|click|giorno|lead|adv|cbr)|yamaha\s*grand\s*filano|ryuka|all\s*new\s*honda|new\s*honda|ฮอนด้าเวฟ/.test(
      hay,
    )
  ) {
    return {
      domain: 'fuel_vehicle',
      isLargeItem: true,
      scene: 'TRUE FULL-SIZE parked motorcycle or vehicle standing completely still on a clean sunlit modern Thai showroom courtyard — never miniature, never in a box',
      action: 'calm steady locked-off tripod showcase framing the real full-size body silhouette, headlamp, seat, exhaust, and wheels with ultra-slow gentle movement, zero shaky camera',
      sellingPoints: [
        'ดีไซน์สวยคลาสสิกหรือสปอร์ต ขับขี่นุ่มนวลมั่นใจทุกเส้นทาง',
        'เครื่องยนต์ทนทาน ประหยัดน้ำมัน ดูแลรักษาง่าย',
        'เบาะนั่งสบาย ช่วงล่างแน่น พร้อมขี่ใช้งานจริงได้ทุกวัน',
      ],
      speechLines: [
        'พามาดูตัวรถของจริงนิ่งๆ ชัดๆ {p} ทรงสวยงานสีเนี้ยบ เครื่องทนประหยัดน้ำมัน ขี่สบายมาก',
        'ใครมองหารถใช้งานประจำวัน คันนี้รูปทรงลงตัว ช่วงล่างแน่น ขี่คล่องตัวมาก{p}',
      ],
    };
  }

  // 5A. Bicycles & E-Bikes (จักรยานและจักรยานไฟฟ้า)
  if (/จักร์?ยาน(?!ยนต์)|เสือภูเขา|เสือหมอบ|\be-?bike\b|\bbicycle\b|\bmtb\b|กระดิ่งจักรยาน|อานจักรยาน|เบาะจักรยาน|ล็อคจักรยาน|โซ่จักรยาน|สูบลมจักรยาน/.test(hay)) {
    return {
      domain: 'bicycle_ebike',
      isLargeItem: /จักรยานไฟฟ้า|จักรยานแม่บ้าน|จักรยานเสือ|จักรยานพับ|จักรยานเด็ก|จักรยานทรงตัว|e-?bike|bicycle/.test(hay) && !/กระดิ่ง|เบาะ|อาน|ล็อค|โซ่|สูบ|ไฟ|กระจก|ตะกร้า|ปลอก|จุกลม/.test(hay),
      scene: 'bright quiet sunlit Thai park path or tidy home courtyard showing the exact bicycle, folding e-bike, or cycling gear clearly in natural daylight',
      action: 'calm steady locked-off tripod showcase keeping the exact bicycle or cycling accessory sharp and still in frame with very gentle slow framing only, zero shaky motion',
      sellingPoints: [
        'น้ำหนักเบา แข็งแรง ใช้งานปั่นในเมืองหรือออกกำลังกายสะดวก',
        'วัสดุทนทาน ประกอบเรียบร้อย เหมาะกับสายปั่นทุกวัน',
        'ดีไซน์สวยใช้งานง่าย ดูแลรักษาง่ายคุ้มค่ามาก',
      ],
      speechLines: [
        'สายปั่นดูชิ้นนี้ชัดๆ เลย{p} งานดีแข็งแรง ใช้งานง่าย เหมาะพกใช้ปั่นจริงทุกวัน',
        'ดีเทลเรียบร้อยคุ้มราคามาก{p} ใช้งานสะดวก ทั้งสายปั่นทั่วไปและสายเดินทางเลย',
      ],
    };
  }

  // 5B. Vehicle accessories, parts, oils & care (อุปกรณ์รถ)
  if (hasMotoCarWord || /สกูตเตอร์|สกู๊ตเตอร์|น้ำมัน.*โซ่|chain\s*lube|ถุงมือขับ|หมวกกันน็อก|หมวกกันน็อค|อะไหล่รถ|น้ำมันเครื่อง|ยางรถ|ล้างรถ|เคลือบสี/.test(hay)) {
    return {
      domain: 'vehicle_accessory',
      isLargeItem: false,
      scene: 'bright clean modern home garage workbench or neat automotive care table in soft even daylight, keeping ONLY the exact vehicle accessory, part, or bottle as the sharp centered hero subject',
      action: 'calm steady locked-off tripod close-up product showcase, stable hands holding or resting the exact item still in frame to show real shape, material, and label clearly, zero rapid motion',
      sellingPoints: [
        'ใช้งานง่าย ช่วยดูแลและอัปเกรดรถให้พร้อมใช้งานทุกวัน',
        'วัสดุแข็งแรงทนทาน ติดตั้งหรือพกติดรถไว้ได้สะดวกมาก',
        'ช่วยลดการสึกหรอและยืดอายุการใช้งานรถได้อย่างคุ้มค่า',
      ],
      speechLines: [
        'คนมีรถควรมีติดไว้เลย{p} ใช้งานง่าย แข็งแรง ช่วยดูแลรถให้พร้อมใช้งานได้ตลอด',
        'พามาดูงานจริงใกล้ๆ นิ่งๆ {p} วัสดุหนา แน่น คุ้มค่าและติดตั้งใช้งานง่ายมาก',
      ],
    };
  }

  // 6. Fitness & home workout machines
  if (/ลู่วิ่ง|stepper|ออกกำลังกาย|ดัมเบล|โยคะ|ฟิตเนส|จักรยานออกกำลัง/.test(hay)) {
    return {
      domain: 'fitness_equipment',
      isLargeItem: true,
      scene: 'TRUE FULL-SIZE fitness equipment on a sunlit modern home workout wood floor with clean airy background',
      action: 'steady realistic showcase showing solid frame stability and smooth effortless home workout motion',
      sellingPoints: [
        'โครงสร้างแข็งแรงมั่นคง ออกกำลังกายที่บ้านได้สะดวกทุกวัน',
        'ประหยัดพื้นที่ จัดวางมุมห้องได้ลงตัวไม่ต้องไปฟิตเนส',
        'ใช้งานง่าย เล่นคาร์ดิโอเรียกเหงื่อได้ทุกเช้า-เย็น',
      ],
      speechLines: [
        'ออกกำลังกายที่บ้านได้ง่ายๆ เลย{p} เครื่องนี้วางมุมห้องได้สบาย โครงสร้างแน่นเล่นได้ทุกวัน',
        'ใครไม่ค่อยมีเวลาไปฟิตเนส มีเครื่องนี้ติดบ้านไว้คือตอบโจทย์ เดินหรือคาร์ดิโอได้ทุกเช้าเลย{p}',
      ],
    };
  }

  // 7. Camping, tents, outdoor gear & portable power stations
  if (/เต็นท์|เต้นท์|เก้าอี้แคมป์|เก้าอี้สนาม|แคมป์ปิ้ง|เดินป่า|กลางแจ้ง|พาวเวอร์สเตชัน|power\s*station|โซลาร์/.test(hay)) {
    return {
      domain: 'camping_outdoor',
      isLargeItem: true,
      scene: 'bright golden-hour outdoor lawn or shaded campsite park with lush greenery softly blurred in background',
      action: 'natural outdoor demonstration revealing sturdy foldable construction and real-world outdoor setup',
      sellingPoints: [
        'พับเก็บง่าย พกพาสะดวก กางใช้งานจริงกลางแจ้งแข็งแรงมาก',
        'วัสดุทนทานรับน้ำหนักได้ดี พร้อมลุยทุกทริปแคมป์และงานกลางแจ้ง',
        'ใช้งานอเนกประสงค์ได้ทั้งออกทริป ปิกนิก และหน้าบ้าน',
      ],
      speechLines: [
        'สายแคมป์หรือสายออกทริปต้องชอบ{p} พับเก็บง่าย พกพาสะดวก กางใช้งานจริงแข็งแรงมาก',
        'พกออกไปใช้นอกบ้านได้สบายเลย{p} โครงสร้างแน่น ใช้งานได้หลากหลายทริปเลย',
      ],
    };
  }

  // 8. Food, snacks, beverages (strictly avoid matching "ธรรมชาติ"!)
  if (/ไส้กรอก|ข้าวเหนียว|ขนม|อาหาร|กาแฟ|ชาเขียว|ชาไทย|ชานม|น้ำพริก|หมูฝอย|หมูแดด|เครื่องดื่ม|โปรตีน|คอลลาเจน|ช็อกโกแลต|โกโก้/.test(hay)) {
    return {
      domain: 'food_snack',
      isLargeItem: false,
      scene: 'warm sunlit Thai dining table with clean ceramic plate and inviting natural side lighting',
      action: 'appetizing close-up reveal highlighting rich fresh texture and delicious golden color in natural daylight',
      sellingPoints: [
        'รสชาติเข้มข้นกลมกล่อม หอมอร่อยทานเพลินทุกคำ',
        'ทำง่ายสะดวก ทานได้ทั้งครอบครัว อร่อยเหมือนซื้อหน้าร้าน',
        'วัตถุดิบคัดสรรสดใหม่ เก็บติดบ้านไว้ทานได้ทุกมื้อ',
      ],
      speechLines: [
        'ดูความน่ากินใกล้ๆ เลย{p} กลิ่นหอม เนื้อแน่น รสชาติกลมกล่อม กินเพลินมาก',
        'ใครสายกินต้องลองเลย{p} อร่อยทำง่าย ทานได้ทั้งครอบครัว หมดจานไวแน่นอน',
      ],
    };
  }

  // 9. Makeup & eye/lip beauty
  if (/ลิป|\blip\b|ขนตา|มาสคาร่า|แป้งพัฟ|รองพื้น|บลัช|เมคอัพ|คุชชั่น|setting\s*spray|อายแชโดว์|อายไลเนอร์/.test(hay)) {
    return {
      domain: 'makeup_beauty',
      isLargeItem: false,
      scene: 'bright sunlit vanity mirror table with flattering soft natural window daylight',
      action: 'beauty close-up showcasing true sleek packaging, natural color finish, and effortless lightweight wear',
      sellingPoints: [
        'สีสวยละมุนติดทน ดูเป็นธรรมชาติไม่หนักหน้า',
        'ใช้ง่ายมือใหม่ก็แต่งสวย พกเติมระหว่างวันได้สะดวก',
        'ฟินิชเนียนสวย เข้ากับทุกลุคการแต่งหน้าประจำวัน',
      ],
      speechLines: [
        'ดูสีกับฟินิชใกล้ๆ เลย{p} สวยละมุนมาก แต่งง่ายเข้ากับลุคประจำวันสุดๆ',
        'ตัวนี้คือหยิบแต่งบ่อยมาก{p} ติดทน ดูเป็นธรรมชาติ พกเติมระหว่างวันได้สบาย',
      ],
    };
  }

  // 10. Perfume, body oil & skincare
  if (/น้ำหอม|parfum|perfume|body\s*oil|บอดี้\s*ออยล์|ออยล์|เซรั่ม|ครีม|โลชั่น|กันแดด|สเปรย์น้ำแร่|เจลล้างหน้า|คลีนซิ่ง|มอยซ์เจอร์|มาส์ก|ผิว|สิว/.test(hay)) {
    return {
      domain: 'perfume_skincare',
      isLargeItem: false,
      scene: 'bright airy sunlit vanity counter with clean ceramic accents and soft morning window glow',
      action: 'close-up lifestyle reveal showing the bottle clearly and lightweight texture gently blending onto skin',
      sellingPoints: [
        'เนื้อสัมผัสบางเบา ซึมไวสบายผิวไม่เหนอะหนะตลอดวัน',
        'กลิ่นหอมละมุนใช้ง่าย ช่วยดูแลผิวให้ดูเรียบเนียนสดใส',
        'อ่อนโยนใช้ได้ทุกวัน แพ็กเกจสวยหยิบใช้สะดวกทุกเช้า-เย็น',
      ],
      speechLines: [
        'ตัวนี้ใช้แล้วชอบฟีลมากเลย{p} เนื้อบางเบา ซึมไวไม่เหนอะหนะ หยิบใช้ได้ทุกวัน',
        'ใครกำลังหาตัวช่วยดูแลผิวอยู่ ลองดูขวดนี้เลย{p} ใช้ง่าย สบายผิว หอมละมุนมาก',
        'พามาดูเนื้อสัมผัสใกล้ๆ เลย{p} นุ่มลื่นเกลี่ยง่าย ใช้เป็นประจำทุกเช้า-เย็นคือดีมาก',
      ],
    };
  }

  // 11. Fashion, clothing & sportswear (strictly avoid matching "ชุดขัด" cleaning kits!)
  if (/(?:เสื้อ|กางเกง|รองเท้า|กระเป๋า|ถุงเท้า|หมวก|เดรส|แฟชั่น|sportswear|warrix|yuedpao|hoodie|แจ็คเก็ต)/.test(hay) && !/ขัด|ทำความสะอาด|อ่างอาบน้ำ/.test(hay)) {
    return {
      domain: 'fashion_sportswear',
      isLargeItem: false,
      scene: 'bright airy minimalist dressing corner with soft natural window daylight',
      action: 'natural lookbook showcase highlighting crisp fabric weave, comfortable fit, and clean stitching details',
      sellingPoints: [
        'เนื้อผ้านุ่มใส่สบาย ระบายอากาศได้ดีเหมาะกับอากาศเมืองไทย',
        'ทรงสวยตัดเย็บเนี้ยบ แมตช์ง่ายใส่ได้ทั้งวันลุคดูดี',
        'ดีไซน์เรียบเท่ ใส่เที่ยว ออกกำลังกาย หรือใส่ประจำวันก็ลงตัว',
      ],
      speechLines: [
        'ดูเนื้อผ้ากับทรงใกล้ๆ เลย{p} ผ้านุ่มใส่สบาย ระบายอากาศดี แมตช์ง่ายได้หลายลุค',
        'ทรงนี้คือใส่ง่ายมาก{p} ตัดเย็บเนี้ยบ ใส่ไปเที่ยวหรือใส่ทุกวันก็ดูดีสบายตัว',
      ],
    };
  }

  // 12. Massage chairs & home furniture
  if (/เก้าอี้นวด|โซฟา|โต๊ะทำงาน|เตียง|ตู้เสื้อผ้า|เฟอร์นิเจอร์/.test(hay)) {
    return {
      domain: 'massage_furniture',
      isLargeItem: true,
      scene: 'TRUE FULL-SIZE furniture placed naturally in a sunlit contemporary Thai living room with warm wood floor',
      action: 'smooth room pan revealing plush ergonomic design, real-world proportions, and relaxing comfort',
      sellingPoints: [
        'เบาะนุ่มดีไซน์หรู นั่งสบายผ่อนคลายหายเหนื่อยหลังเลิกงาน',
        'วางมุมห้องนั่งเล่นดูสวยลงตัว เหมาะพักผ่อนได้ทั้งครอบครัว',
        'งานหุ้มประณีต โครงสร้างแข็งแรงใช้งานได้ยาวนาน',
      ],
      speechLines: [
        'วางในห้องนั่งเล่นคือสวยลงตัวมาก{p} นั่งสบาย ผ่อนคลายหายเหนื่อยหลังเลิกงานเลย',
        'ดีไซน์หรู นั่งนุ่มสบายมาก{p} เหมาะมีติดบ้านไว้พักผ่อนได้ทั้งครอบครัว',
      ],
    };
  }

  // 13. Desktop computers, monitors, large speakers, Dyson/air purifiers
  if (/คอมพิวเตอร์|all\s*in\s*one|\baio\b|มอนิเตอร์|โน้ตบุ๊ก|โน๊ตบุ๊ค|ลำโพง|speaker|dyson|ฟอกอากาศ|ทีวี|พัดลมตั้งพื้น/.test(hay)) {
    return {
      domain: 'computer_audio_appliance',
      isLargeItem: true,
      scene: 'TRUE FULL-SIZE clean modern desk or sunlit living room console — realistic full-scale placement, never held in mid-air',
      action: 'steady smooth orbital pan highlighting crisp screen/finish, clean modern silhouette, and tidy workspace integration',
      sellingPoints: [
        'ดีไซน์ทันสมัยวางบนโต๊ะหรือมุมห้องแล้วดูเรียบคลีน',
        'ประสิทธิภาพจัดเต็ม ครบจบในเครื่องเดียวใช้งานลื่นไหล',
        'งานประกอบสวยแข็งแรง ตอบโจทย์ทั้งทำงานและความบันเทิง',
      ],
      speechLines: [
        'วางบนโต๊ะหรือมุมห้องแล้วดูคลีนมาก{p} งานประกอบสวย ดีไซน์ทันสมัย ใช้งานได้เต็มที่เลย',
        'ตัวนี้ครบจบมาก{p} ทั้งดีไซน์ที่ดูเรียบหรูและการใช้งานที่ตอบโจทย์ทุกวัน',
      ],
    };
  }

  // 14. SIM cards, routers, pocket WiFi
  if (/ซิมเทพ|ซิมเน็ต|ซิม\s*ais|ซิม\s*true|router|เราเตอร์|mesh|พ็อกเก็ตไวไฟ|pocket\s*wifi/.test(hay)) {
    return {
      domain: 'sim_network',
      isLargeItem: false,
      scene: 'tidy sunlit modern desk with smartphone and laptop beside the compact device or SIM pack',
      action: 'crisp close-up showcase showing the neat compact device clearly on a bright modern desk',
      sellingPoints: [
        'เชื่อมต่ออินเทอร์เน็ตลื่นไหลเสถียร ใช้งานง่ายได้ทันที',
        'สะดวกทั้งทำงานนอกสถานที่ ดูสตรีมมิ่ง และแชร์ใช้งานหลายเครื่อง',
        'ตั้งค่าง่ายไม่ยุ่งยาก คุ้มค่าสำหรับคนใช้อินเทอร์เน็ตทุกวัน',
      ],
      speechLines: [
        'ใครเน้นใช้งานเน็ตลื่นๆ ไม่สะดุด ตัวนี้ตอบโจทย์มาก{p} ใช้งานง่ายสะดวกทั้งทำงานและดูคอนเทนต์',
        'ตัวนี้ช่วยให้เชื่อมต่อเน็ตได้เสถียรขึ้นเยอะเลย{p} ตั้งค่าง่าย คุ้มค่ามาก',
      ],
    };
  }

  // 15. Handheld electronics, chargers, fans, screen protectors, gaming
  if (/steam\s*deck|สายชาร์จ|หัวชาร์จ|charger|พัดลม.*พกพา|jisulife|ฟิล์มกระจก|เคสมือถือ|หูฟัง|แบตสำรอง|power\s*bank|ขาตั้งมือถือ/.test(hay)) {
    return {
      domain: 'handheld_gadget',
      isLargeItem: false,
      scene: 'bright clean modern desk surface with soft natural daylight',
      action: 'hands smoothly demonstrating the compact gadget at realistic 1:1 hand scale with sharp close-up on ports and finish',
      sellingPoints: [
        'ขนาดกะทัดรัดพกพาง่าย จับถนัดมือใช้งานได้ทุกที่',
        'ชาร์จไวใช้งานเสถียร งานประกอบแข็งแรงดูพรีเมียม',
        'แกดเจ็ตคู่ใจที่หยิบใช้งานจริงได้ทุกวันคุ้มมาก',
      ],
      speechLines: [
        'พกพาง่าย ใช้งานสะดวกมาก{p} ดีไซน์สวย งานประกอบดี หยิบใช้ได้ทุกวันเลย',
        'ใครหาแกดเจ็ตใช้งานจริงจัง ตัวนี้ตอบโจทย์มาก{p} ขนาดกะทัดรัด พกไปได้ทุกที่',
      ],
    };
  }

  // 16. Kitchen, cleaning & household utilities
  if (/เครื่องต้มไข่|หม้อ|กระทะ|แก้ว|แปรง.*ขัด|ทำความสะอาด|ถุงขยะ|กระดาษเช็ดหน้า|ผ้าขนหนู|ไม้ถูพื้น|เครื่องดูดฝุ่น|น้ำยา|ซักผ้า|อ่างอาบน้ำ/.test(hay)) {
    return {
      domain: 'kitchen_cleaning_home',
      isLargeItem: false,
      scene: 'bright clean modern Thai kitchen counter or tidy sunlit home utility area with natural daylight',
      action: 'practical hands-on close-up showing effortless everyday home use and crisp build details',
      sellingPoints: [
        'ช่วยให้งานบ้านและงานครัวง่ายขึ้น ประหยัดเวลาได้เยอะ',
        'วัสดุดีใช้งานทนทาน หยิบใช้สะดวกสะอาดเป็นระเบียบ',
        'ของใช้ประจำบ้านที่คุ้มค่า ใช้งานจริงได้ทุกวัน',
      ],
      speechLines: [
        'ตัวนี้ช่วยให้งานบ้านง่ายขึ้นเยอะเลย{p} ใช้งานสะดวก ประหยัดเวลาไปได้มาก',
        'มีติดบ้านไว้คือคุ้มมาก{p} หยิบใช้งานง่าย ช่วยให้บ้านเป็นระเบียบขึ้นทันที',
      ],
    };
  }

  // 17. Power tools & DIY hardware
  if (/บล็อกไฟฟ้า|สว่าน|ไขควง|ประแจ|เครื่องมือช่าง|osuka|ตัดหญ้า|เลื่อย/.test(hay)) {
    return {
      domain: 'tools_hardware',
      isLargeItem: false,
      scene: 'clean bright home workshop bench in crisp natural daylight',
      action: 'steady hands-on close-up demonstrating the solid ergonomic grip and heavy-duty tool build',
      sellingPoints: [
        'จับถนัดมือ แรงดี วัสดุดูแข็งแรงทนทานใช้งานหนักได้สบาย',
        'งานช่างหรืองานซ่อมในบ้านจบง่าย ช่วยทุ่นแรงได้เยอะมาก',
        'พกพาสะดวก ครบจบสำหรับงาน DIY และซ่อมบำรุงทั่วไป',
      ],
      speechLines: [
        'งานช่างหรืองานซ่อมในบ้านจบง่ายเลย{p} ตัวเครื่องจับถนัดมือ แรงดี วัสดุดูแข็งแรงมาก',
        'มีติดบ้านไว้ใช้งานได้สารพัดเลย{p} ใช้งานคล่องตัว ช่วยทุ่นแรงได้เยอะมาก',
      ],
    };
  }

  // 17b. Farming, poultry & pet supplies
  if (/รังไก่|ไก่ไข่|ฟักไข่|สัตว์เลี้ยง|อาหารแมว|อาหารหมา|สุนัข|ทรายแมว|กรงสัตว์|ปุ๋ย|เมล็ดพันธุ์|เกษตร/.test(hay)) {
    return {
      domain: 'farming_pets',
      isLargeItem: false,
      scene: 'bright clean sunlit home backyard or tidy farm/pet area in warm natural daylight',
      action: 'practical real-life close-up showing sturdy material, smart layout, and everyday usability',
      sellingPoints: [
        'วัสดุแข็งแรงทนทาน ทำความสะอาดง่าย ใช้งานได้ยาวนาน',
        'ออกแบบใช้งานจริงได้สะดวก ตอบโจทย์คนเลี้ยงสัตว์และงานเกษตร',
        'โครงสร้างแน่นหนา จัดวางใช้งานง่ายคุ้มค่ามาก',
      ],
      speechLines: [
        'ตัวนี้ใช้งานจริงสะดวกมาก{p} วัสดุแข็งแรง ทำความสะอาดง่าย คุ้มค่าเลย',
      ],
    };
  }

  // 18. Clean universal fallback (NEVER mentions "มุมห้อง" or "ในบ้าน"!)
  return {
    domain: 'general_lifestyle',
    isLargeItem: false,
    scene: 'clean bright sunlit modern tabletop with soft natural daylight and shallow depth of field',
    action: 'steady realistic close-up showcase highlighting exact original shape, fine craftsmanship, and authentic colors',
    sellingPoints: [
      'งานจริงดีเทลสวยตรงปก วัสดุดูดีน่าใช้งาน',
      'ออกแบบมาอย่างลงตัว ใช้งานง่ายคุ้มค่าเกินราคา',
      'รายละเอียดประณีต สีสวยสะอาดตา ตรงปกทุกมุม',
    ],
    speechLines: [
      'พามาดูของจริงใกล้ๆ กัน{p} งานดีเทลสวย ตรงปก ดูน่าใช้มากเลย',
      'ใครกำลังเล็งตัวนี้อยู่ บอกเลยว่างานจริงสวยเกินคาด วัสดุโอเคเลย{p}',
      'มาดูรายละเอียดของจริงกันชัดๆ {p} สีสวย งานเรียบร้อย น่าใช้มาก',
    ],
  };
}

/**
 * Infers realistic, domain-accurate Thai selling points directly from a product's title.
 */
export function inferRealSellingPointsFromProduct(name: string, _category = ''): string[] {
  return [...classifyProductDomain(name).sellingPoints];
}

export function extractCleanSellingPoint(product: ProductItem | null, seedIdx?: number): string {
  const isBoilerplate = (s: string) =>
    !s ||
    s.length < 5 ||
    /^(ค่าคอม|affiliate|พร้อมลิงก์|ดึงตรง|ส่งตรง|นำเข้า|จากคลัง|จากไฟล์|จากบัญชี|สินค้าคัดสรร|เหมาะสำหรับทำคลิป|shopee|tiktok|lazada|imported from|ใช้งานง่ายในบ้าน\s*ช่วยให้กิจวัตร|ดีไซน์มินิมอลสะอาดตา\s*จัดวางเข้ากับทุกมุมห้อง)/i.test(
      s,
    );

  const points = (product?.sellingPoints || [])
    .map((sp) => sanitizeForAiMediaPrompt(sp))
    .filter((sp) => !isBoilerplate(sp));

  if (points.length > 0) {
    const idx =
      seedIdx !== undefined
        ? Math.abs(seedIdx) % points.length
        : Math.floor(Math.random() * points.length);
    return trimAtWordBoundary(points[idx], 58);
  }

  const desc = sanitizeForAiMediaPrompt(product?.description || '');
  if (!isBoilerplate(desc) && desc.length >= 8 && desc.length <= 72) {
    return trimAtWordBoundary(desc, 58);
  }

  const inferred = classifyProductDomain(product?.name || '').sellingPoints;
  const idx =
    seedIdx !== undefined
      ? Math.abs(seedIdx) % inferred.length
      : Math.floor(Math.random() * inferred.length);
  return inferred[idx];
}

export function extractAllSellingPoints(product: ProductItem | null, maxPoints = 4): string {
  const isBoilerplate = (sp: string) =>
    !sp ||
    sp.length < 6 ||
    /^(นำเข้า|จากคลัง|จากไฟล์|ค่าคอม|affiliate|ดึงตรง|ส่งตรง|สินค้าจากคลัง|ใช้งานง่ายในบ้าน\s*ช่วยให้กิจวัตร|ดีไซน์มินิมอลสะอาดตา\s*จัดวางเข้ากับทุกมุมห้อง|วัสดุคุณภาพดี\s*ทนทาน\s*คุ้มค่ากับการใช้งานระยะยาว)/i.test(
      sp,
    );
  const collected: string[] = [];
  const seen = new Set<string>();
  const addPoint = (raw: string) => {
    const cleanRaw = sanitizeForAiMediaPrompt(raw);
    const cleaned = cleanRaw.length <= 72 ? cleanRaw : trimAtWordBoundary(cleanRaw, 72);
    if (!cleaned || isBoilerplate(cleaned)) return;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    collected.push(cleaned);
  };
  if (Array.isArray(product?.sellingPoints)) {
    for (const sp of product.sellingPoints) {
      addPoint(sp);
      if (collected.length >= maxPoints) break;
    }
  }
  const desc = sanitizeForAiMediaPrompt(product?.description || '');
  if (collected.length < 2 && desc && desc.length >= 8 && desc.length <= 90) {
    addPoint(desc);
  }
  if (collected.length < 2) {
    const inferred = classifyProductDomain(product?.name || '').sellingPoints;
    for (const sp of inferred) {
      addPoint(sp);
      if (collected.length >= maxPoints) break;
    }
  }
  return collected.slice(0, maxPoints).join(' • ');
}

export interface ProductScaleScene {
  isLargeItem: boolean;
  scaleInstruction: string;
  realisticSetting: string;
}

export function inferProductScaleAndScene(product: ProductItem | null): ProductScaleScene {
  const dom = classifyProductDomain(product?.name || '');
  return {
    isLargeItem: dom.isLargeItem,
    scaleInstruction: dom.isLargeItem
      ? `full life-scale proportions (${dom.action})`
      : `true 1:1 real-world proportions (${dom.action})`,
    realisticSetting: dom.scene,
  };
}

const CAMERA_MOTION_VARIATIONS = [
  'rock-steady locked-off tripod framing with calm minimal natural movement and zero camera shake',
  'ultra-slow smooth gentle push-in with steady level horizon and crisp sharp optical focus',
  'calm stable eye-level composition with very subtle slow framing and zero whip or zoom jumps',
  'still balanced tripod shot with natural calm pacing and sharp steady focus on the product',
];

const DOMAIN_TOPIC_LABELS_TH: Record<string, string> = {
  gold_jewelry: 'ทองคำและเครื่องประดับ',
  prefab_house: 'บ้านสำเร็จรูป',
  wedding_print_books: 'งานพิมพ์และหนังสือ',
  ev_vehicle: 'รถไฟฟ้า',
  ev_accessory: 'อุปกรณ์รถไฟฟ้า',
  fuel_vehicle: 'รถ',
  bicycle_ebike: 'จักรยานและจักรยานไฟฟ้า',
  vehicle_accessory: 'อุปกรณ์รถ',
  fitness_equipment: 'กีฬาและออกกำลังกาย',
  camping_outdoor: 'เครื่องมือและกิจกรรมกลางแจ้ง',
  food_snack: 'อาหารและเครื่องดื่ม',
  makeup_beauty: 'ความงามและเมคอัพ',
  perfume_skincare: 'ความงามและดูแลผิว',
  fashion_sportswear: 'แฟชั่นและเครื่องแต่งกาย',
  electronics_gadget: 'อุปกรณ์อิเล็กทรอนิกส์และไอที',
  home_kitchen: 'เครื่องครัว',
  home_cleaning_appliance: 'อุปกรณ์เครื่องใช้ภายในบ้าน',
  general: 'สินค้าไลฟ์สไตล์',
};

export function buildVariedSpeechCue(
  style: StylePreset | null,
  _product: ProductItem | null,
  presenter: PresenterProfile | null,
  _seedIdx?: number,
): string {
  if (style?.audioMode === 'silent') {
    return 'Natural crisp ambient sound and realistic tactile foley matching the scene only — no speaking, no voiceover, no music jingle.';
  }
  const voiceTone =
    presenter?.gender === 'female'
      ? 'friendly natural Thai female creator voice'
      : presenter?.gender === 'male'
        ? 'friendly natural Thai male creator voice'
        : 'friendly natural Thai creator voice';
  return `ให้คุณคิดและกำหนดคำพูดของตัวละครหรือเสียงพากย์ภาษาไทยขึ้นเองโดยอัตโนมัติ ให้พูดจานิ่งๆ สุขุม ฟังสบาย เป็นธรรมชาติ และตรงกับตัวสินค้าและหัวข้อในฉากเท่านั้น ไม่ตะโกนไม่เร่งจังหวะ ไม่พูดนอกเรื่อง (${voiceTone}, spontaneously improvise calm, steady, on-topic conversational Thai dialogue strictly describing this exact product and scene, relaxed even pacing).`;
}

export function resolveDisplayText(
  style: StylePreset | null,
  product: ProductItem | null,
  customDisplayText?: string,
  language: 'th' | 'en' = 'th',
): string {
  const productShort = extractCleanProductName(product, 24);
  if (customDisplayText && customDisplayText.trim()) {
    return cleanDisplayTextForVideo(
      customDisplayText.replaceAll('{{product}}', productShort),
      language === 'th' ? `รีวิวของจริง • ${productShort}` : `Real Look • ${productShort}`,
    );
  }
  if (style?.displayTextTemplate?.trim()) {
    return cleanDisplayTextForVideo(
      style.displayTextTemplate
        .replaceAll('{{product}}', productShort)
        .replaceAll('{{selling_point}}', extractCleanSellingPoint(product).slice(0, 22)),
    );
  }
  return trimAtWordBoundary(
    language === 'th' ? `รีวิวของจริง • ${productShort}` : `Real Look • ${productShort}`,
    34,
  );
}

/**
 * Pass-through helper retained for API compatibility.
 * Text headlines and callout badges are now generated directly by Meta.ai (not stripped or burned via FFmpeg).
 */
export function stripBakedTextInstructionsForAiModel(prompt: string): string {
  return String(prompt || '').replace(/\s+/g, ' ').trim();
}

export interface ResolvedPromptBundle {
  productName: string;
  sellingPoint: string;
  displayText: string;
  imagePrompt: string;
  videoPrompt: string;
  hasDisplayText: boolean;
}

/**
 * Resolves calm, steady, topic-accurate image + video prompts tailored to THIS exact product
 * (matching its real environment, physical scale, authentic locked-off action, and calm Thai speech)
 * with native Meta.ai Thai headline text and rounded pill callout badges (no FFmpeg text burning).
 */
export function resolveStylePrompts(opts: {
  style: StylePreset | null;
  product: ProductItem | null;
  presenter: PresenterProfile | null;
  aspectRatio?: '9:16' | '16:9' | '1:1';
  durationSec?: number;
  customDisplayText?: string;
  includeDisplayText?: boolean;
  language?: 'th' | 'en';
}): ResolvedPromptBundle {
  const aspectRatio = opts.aspectRatio || opts.style?.aspectRatio || '9:16';
  const durationSec = opts.durationSec || opts.style?.durationSec || 8;
  const language = opts.language || 'th';
  const productName = extractCleanProductName(opts.product, 40);
  const dom = classifyProductDomain(opts.product?.name || '');
  const sellingPoint = extractCleanSellingPoint(opts.product);
  const allSellingPoints = extractAllSellingPoints(opts.product, 4);
  const motionHint =
    CAMERA_MOTION_VARIATIONS[Math.floor(Math.random() * CAMERA_MOTION_VARIATIONS.length)];
  const speechCue = buildVariedSpeechCue(opts.style, opts.product, opts.presenter);

  const isFaceless = !opts.presenter || /faceless|hands/i.test(`${opts.presenter.name} ${opts.presenter.promptDescriptor}`);
  const presenterCue = isFaceless
    ? dom.isLargeItem
      ? 'Clean unobstructed product view with no person blocking the product'
      : 'Clean faceless close-up hands gently showcasing the product'
    : dom.isLargeItem
      ? `${opts.presenter!.promptDescriptor}, standing or relaxing naturally beside the full-size product`
      : `${opts.presenter!.promptDescriptor}, naturally showcasing the product`;

  const wantDisplayText =
    opts.includeDisplayText !== undefined
      ? opts.includeDisplayText
      : opts.style?.showDisplayText !== false || Boolean(opts.customDisplayText?.trim());
  const displayText = wantDisplayText
    ? resolveDisplayText(opts.style, opts.product, opts.customDisplayText, language)
    : '';

  // Honor the active style's actual image/video prompt templates (both built-in Meta.ai templates and custom styles!)
  const hasStyleTemplate = Boolean(
    opts.style && (opts.style.imagePromptTemplate?.trim() || opts.style.promptTemplate?.trim()),
  );

  let imagePrompt: string;
  let videoPrompt: string;

  const topicLabel = opts.product?.category?.trim() || DOMAIN_TOPIC_LABELS_TH[dom.domain] || 'สินค้าไลฟ์สไตล์';

  if (hasStyleTemplate && opts.style) {
    const fillVars = (tpl: string): string =>
      tpl
        .replaceAll('{{product}}', productName)
        .replaceAll('{{topic}}', topicLabel)
        .replaceAll('{{all_selling_points}}', allSellingPoints)
        .replaceAll('{{selling_point}}', sellingPoint)
        .replaceAll('{{display_text}}', displayText || trimAtWordBoundary(productName, 24))
        .replaceAll('{{presenter}}', presenterCue)
        .replaceAll('{{scene_scale}}', dom.scene)
        .replaceAll('{{product_action}}', dom.action)
        .replaceAll('{{camera_motion}}', motionHint)
        .replaceAll('{{speech_cue}}', speechCue)
        .replaceAll('{{aspect_ratio}}', aspectRatio)
        .replaceAll('{{duration}}', String(durationSec));

    imagePrompt = sanitizeForAiMediaPrompt(fillVars(opts.style.imagePromptTemplate || ''));
    const rawVideoFilled = fillVars(opts.style.promptTemplate || '');
    const needsActionAppend =
      !opts.style.promptTemplate?.includes('{{product_action}}') &&
      !rawVideoFilled.includes(dom.action.slice(0, 24));
    videoPrompt = sanitizeForAiMediaPrompt(
      needsActionAppend ? `${rawVideoFilled} Action: ${dom.action}.` : rawVideoFilled,
    );
  } else {
    const styleMood = opts.style?.name || 'Calm Steady Showcase';
    const textClause =
      wantDisplayText && displayText
        ? `Include clean bold modern Thai headline text "${displayText}" and matching short rounded pill callout badges highlighting ${sellingPoint} directly inside the frame, high contrast and readable, no watermark.`
        : 'Strictly no text, no banners, no store logos, no watermark.';
    imagePrompt = sanitizeForAiMediaPrompt(
      `Photorealistic vertical ${aspectRatio} ${styleMood} photo strictly on topic (${topicLabel}) featuring ${productName} in ${dom.scene}. ${presenterCue}. Exact original product shape, details, and colors. Balanced calm natural daylight. ${textClause}`,
    );
    videoPrompt = sanitizeForAiMediaPrompt(
      `Vertical ${aspectRatio} calm steady ${styleMood} video (${durationSec}s) strictly on topic (${topicLabel}) of ${productName} in ${dom.scene}. ${dom.action}. ${presenterCue}. ${motionHint}, true natural daylight and realistic physics. ${speechCue} ${textClause}`,
    );
  }

  return {
    productName,
    sellingPoint,
    displayText,
    imagePrompt: imagePrompt.replace(/\s+/g, ' ').trim(),
    videoPrompt: videoPrompt.replace(/\s+/g, ' ').trim(),
    hasDisplayText: Boolean(wantDisplayText && displayText),
  };
}
