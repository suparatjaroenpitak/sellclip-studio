import type { PresenterProfile, ProductItem, StylePreset } from './types';

/**
 * Trims Thai/English text cleanly without slicing in the middle of an English word,
 * Thai leading vowel (เ แ โ ใ ไ), combining vowel/tone mark, or dangling punctuation.
 */
export function trimAtWordBoundary(raw: string, maxLen: number): string {
  const s = String(raw || '').replace(/\s+/g, ' ').trim();
  if (s.length <= maxLen) return s;

  let cut = s.slice(0, maxLen);
  const lastSpace = cut.lastIndexOf(' ');
  if (lastSpace >= Math.floor(maxLen * 0.55)) {
    cut = cut.slice(0, lastSpace);
  }
  // Remove dangling trailing punctuation, broken Thai leading vowels, or dangling conjunctions ("และ", "กับ", "หรือ")
  cut = cut.replace(/[\s•\-+/|:,(\[เแโใไ]+$/g, '').trim();
  cut = cut.replace(/\s+(?:และ|กับ|หรือ|ที่|ของ|ใน|สำหรับ|พร้อม|รุ่น|แบบ)$/u, '').trim();
  // Avoid leaving a trailing lone 1-character Thai consonant fragment after a space (e.g. "1500W แ")
  cut = cut.replace(/\s+[^\s]{1}$/u, '').trim();
  // Strip any unbalanced trailing "(" left behind after truncation
  if ((cut.match(/\(/g) || []).length > (cut.match(/\)/g) || []).length) {
    cut = cut.replace(/\([^)]*$/, '').trim();
  }
  return cut || s.slice(0, maxLen).trim();
}

/**
 * Strips promotional, marketplace, warehouse, commission, and serial-code spam
 * that causes Meta.ai to generate fake "Shopee" signs, robotic "ส่งตรงจากคลังช้อปปี้" voiceovers,
 * or policy refusals — while preserving genuine product names and visual details.
 */
export function sanitizeForAiMediaPrompt(raw: string): string {
  return String(raw || '')
    .replace(/【[^】]*】/g, ' ')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\((?=[^)]*(?:#|AKL|SKU|รหัส|ผ่อน|เสริม|Preorder|Spaylater|เล่นฟรี|บริษัทโดยตรง))[^)]*\)/gi, ' ')
    .replace(/\b[A-Z0-9]{2,}-[A-Z0-9]{3,}(?:\/[A-Z0-9."+-]+){2,}\b/gi, ' ')
    .replace(/(?:ดึงตรง|ส่งตรง|นำเข้าอัตโนมัติ)\s*จาก(?:คลัง|บัญชี)?[^\n•,;.]*/gi, ' ')
    .replace(/จากคลัง\s*\S*/gi, ' ')
    .replace(/จากบัญชี\s*\S+/gi, ' ')
    .replace(/สินค้าคัดสรรพร้อมลิงก์ป้ายยา|เหมาะสำหรับทำคลิปสั้นรีวิว|พร้อมลิงก์ป้ายยา/gi, ' ')
    .replace(/ค่าคอม\s*[\d.,]*%?/gi, ' ')
    .replace(/พร้อมลิงก์\s*affiliate/gi, ' ')
    .replace(/\b(?:affiliate|shopee|shoppy|tiktok\s*shop|lazada|spaylater|preorder|pre-order)\b/gi, ' ')
    .replace(/ช้อปปี้|ชอปปี้|ติ๊กต๊อก|ลาซาด้า/gi, ' ')
    .replace(/ลิงก์สินค้า|ปักตะกร้า|ตะกร้าส้ม|ตะกร้าเหลือง|กดตะกร้า|ชวนคลิก/gi, ' ')
    .replace(
      /ผ่อนชำระ[^,\]\)\n]*|ผ่อนนานสูงสุด[^,\]\)\n]*|รับรถเองที่ร้านใกล้บ้าน|รับหน้าร้านเท่านั้น|พร้อมจดทะเบียน|พรบ\.|จัดส่งภายในประเทศ|จัดส่งภายใน\s*\d+\s*วัน|พร้อมส่ง|ส่งฟรี|ส่งด่วน|ขายดีอันดับ\s*\d+|โค้ดส่วนลด|โปรโมชั่น|ลดราคา|ราคาถูก|ของแท้\s*100%/gi,
      ' ',
    )
    .replace(/energetic\s+short-form\s+commercial/gi, 'authentic modern short-form lifestyle video')
    .replace(/high-contrast\s+retail\s+energy/gi, 'crisp editorial studio lighting')
    .replace(/commercial\s+product\s+film/gi, 'cinematic minimalist product film')
    .replace(/\bcommercial\b/gi, 'editorial lifestyle showcase')
    .replace(/[🔥🚚👉⚡✨💥🛒•]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function cleanDisplayTextForVideo(raw: string, fallback = 'ของดีใช้จริง บอกต่อ'): string {
  // Preserve " • " separator so FFmpeg libass wraps cleanly into 2 balanced lines!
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

export function extractCleanProductName(product: ProductItem | null, maxLen = 46): string {
  // Always read full `product.name` first so legacy truncated `shortName` (e.g. "มอไซต") never causes broken words!
  const raw = (product?.name || product?.shortName || 'สินค้าไลฟ์สไตล์')
    .replace(/^\(([^)]+)\)\s*/, '$1 ')
    .replace(/\(([^)]{2,36})\)/g, ' $1 ');
  const cleaned = sanitizeForAiMediaPrompt(raw);
  return trimAtWordBoundary(cleaned || 'สินค้าไลฟ์สไตล์', maxLen) || 'สินค้าไลฟ์สไตล์';
}

/**
 * Infers realistic, human-sounding Thai selling points directly from a product's name & category
 * (replaces internal marketplace metadata like "ดึงตรงจากคลัง SHOPEE" everywhere!).
 */
export function inferRealSellingPointsFromProduct(name: string, category = ''): string[] {
  const hay = `${name} ${category}`.toLowerCase();
  if (/มอไซต์|มอเตอร์ไซค์|รถไฟฟ้า|สกู๊ตเตอร์|จักรยานไฟฟ้า|yadea|ev\s*bike/.test(hay)) {
    return [
      'ดีไซน์สปอร์ตเรียบหรู ขับขี่นุ่มนวลคล่องตัว',
      'พลังงานไฟฟ้าประหยัด ใช้งานในเมืองได้ทุกวัน',
      'ช่วงล่างแน่น โครงสร้างแข็งแรงมั่นใจทุกเส้นทาง',
    ];
  }
  if (/เก้าอี้นวด|massage\s*chair/.test(hay)) {
    return [
      'ระบบนวดผ่อนคลายครบทุกจุด นั่งสบายหลังเลิกงาน',
      'เบาะนุ่มดีไซน์หรู วางมุมไหนของบ้านก็ดูลงตัว',
      'ปรับโหมดนวดได้หลากหลาย ผ่อนคลายทั้งตัวที่บ้าน',
    ];
  }
  if (/คอมพิวเตอร์|all\s*in\s*one|\baio\b|โน้ตบุ๊ก|โน๊ตบุ๊ค|laptop|monitor|หน้าจอ/.test(hay)) {
    return [
      'หน้าจอใหญ่คมชัด ดีไซน์บางประหยัดพื้นที่โต๊ะทำงาน',
      'ทำงานลื่นไหล วางบนโต๊ะดูเรียบคลีนเป็นระเบียบ',
      'ครบจบในเครื่องเดียว พร้อมใช้งานได้ทันทีทุกวัน',
    ];
  }
  if (/steam\s*deck|เกม|console|จอย|ps5|nintendo|switch/.test(hay)) {
    return [
      'หน้าจอสีสดคมชัด จับถนัดมือพกพาเล่นได้ทุกที่',
      'เครื่องลื่นตอบสนองไว สนุกได้ทั้งอยู่บ้านและเดินทาง',
      'ดีไซน์กระชับมือ เล่นเพลินได้ยาวต่อเนื่อง',
    ];
  }
  if (/ลำโพง|หูฟัง|speaker|headphone|earbud|ไมค์/.test(hay)) {
    return [
      'เสียงคมชัดเบสแน่นเต็มอารมณ์ ดีไซน์เท่จัดวางสวย',
      'เชื่อมต่อไว ใช้งานง่ายทั้งในห้องและปาร์ตี้',
      'รายละเอียดเสียงชัด งานประกอบแข็งแรงดูพรีเมียม',
    ];
  }
  if (/ไวไฟ|wifi|พาวเวอร์|power\s*station|แบตสำรอง|สายชาร์จ|หัวชาร์จ|โซลาร์|บล็อกไฟฟ้า|สว่าน/.test(hay)) {
    return [
      'พกพาสะดวก ใช้งานคล่องตัวได้ทุกที่ทุกสถานการณ์',
      'ออกแบบแข็งแรงทนทาน ตอบโจทย์การใช้งานจริงทุกวัน',
      'หยิบใช้งานง่าย ประหยัดเวลาและสะดวกขึ้นเยอะ',
    ];
  }
  if (/เซรั่ม|สเปรย์|ครีม|ลิป|กันแดด|เมคอัพ|โลชั่น|น้ำหอม|คลีนซิ่ง|มาส์ก|ขนตา|ออยล์|ผิว|ความงาม|บิวตี้/.test(hay)) {
    return [
      'เนื้อสัมผัสบางเบาใช้ง่าย สบายผิวไม่เหนอะหนะ',
      'ช่วยให้ลุคประจำวันดูเรียบเนียนมั่นใจตลอดวัน',
      'แพ็กเกจสวยพกพาง่าย หยิบใช้สะดวกทุกเช้า',
    ];
  }
  if (/เสื้อ|กางเกง|รองเท้า|กระเป๋า|ถุงเท้า|ชุด|แฟชั่น|หมวก/.test(hay)) {
    return [
      'เนื้อผ้านุ่มใส่สบาย ระบายอากาศดีแมตช์ง่ายทุกวัน',
      'ทรงสวยตัดเย็บเนี้ยบ ใส่ได้ทั้งวันลุคดูดีเป็นธรรมชาติ',
      'ดีไซน์เรียบเท่ ใส่ง่ายเข้าได้กับหลายสไตล์',
    ];
  }
  if (/ครัว|ต้มไข่|หม้อ|กระทะ|แก้ว|พัดลม|ผ้าขนหนู|บ้าน|ห้อง|แคมป์|เก้าอี้/.test(hay)) {
    return [
      'ใช้งานง่ายในบ้าน ช่วยให้กิจวัตรประจำวันสะดวกขึ้นมาก',
      'ดีไซน์มินิมอลสะอาดตา จัดวางเข้ากับทุกมุมห้อง',
      'วัสดุคุณภาพดี ทนทาน คุ้มค่ากับการใช้งานระยะยาว',
    ];
  }
  return [
    'ดีไซน์เรียบสวย ใช้งานจริงได้ทุกวันแบบคุ้มค่า',
    'งานประกอบละเอียด จับถนัดมือและใช้งานง่ายมาก',
    'ช่วยยกระดับการใช้งานประจำวันให้สะดวกและลงตัวขึ้น',
  ];
}

export function extractCleanSellingPoint(product: ProductItem | null, seedIdx?: number): string {
  const isBoilerplate = (s: string) =>
    !s ||
    s.length < 5 ||
    /^(ค่าคอม|affiliate|พร้อมลิงก์|ดึงตรง|ส่งตรง|นำเข้าอัตโนมัติ|จากคลัง|จากบัญชี|สินค้าคัดสรร|เหมาะสำหรับทำคลิป|shopee|tiktok|lazada|imported from)/i.test(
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
  if (!isBoilerplate(desc) && desc.length >= 8) {
    return trimAtWordBoundary(desc, 58);
  }

  const inferred = inferRealSellingPointsFromProduct(product?.name || '', product?.category || '');
  const idx =
    seedIdx !== undefined
      ? Math.abs(seedIdx) % inferred.length
      : Math.floor(Math.random() * inferred.length);
  return inferred[idx];
}

export interface ProductScaleScene {
  isLargeItem: boolean;
  scaleInstruction: string;
  realisticSetting: string;
}

/**
 * Ensures Meta.ai keeps true real-world proportions (so an electric scooter or massage chair
 * is NEVER shrunk into a tiny shoebox held in two hands!).
 */
export function inferProductScaleAndScene(product: ProductItem | null): ProductScaleScene {
  const hay = `${product?.name || ''} ${product?.category || ''}`.toLowerCase();

  if (/มอไซต์|มอเตอร์ไซค์|รถไฟฟ้า|สกู๊ตเตอร์|จักรยานไฟฟ้า|yadea/.test(hay)) {
    return {
      isLargeItem: true,
      scaleInstruction:
        'TRUE FULL-SIZE life-scale parked electric vehicle on real ground (strictly NEVER miniature, NEVER inside a cardboard box, NEVER held in hands); presenter stands naturally beside it',
      realisticSetting: 'sunlit clean modern Thai residential driveway or airy urban storefront street',
    };
  }
  if (/เก้าอี้นวด|โซฟา|โต๊ะทำงาน|ตู้เย็น|เครื่องซักผ้า|เครื่องปรับอากาศ|แอร์|เตียง/.test(hay)) {
    return {
      isLargeItem: true,
      scaleInstruction:
        'TRUE FULL-SIZE life-scale furniture/appliance placed naturally on the floor (strictly NEVER miniature, NEVER held in hands); presenter relaxes in or gestures naturally beside it',
      realisticSetting: 'bright sunlit modern Thai living room with warm wood floor and soft linen curtains',
    };
  }
  if (/คอมพิวเตอร์|all\s*in\s*one|\baio\b|มอนิเตอร์|หน้าจอ|ลำโพง.*นิ้ว|ทีวี|\btv\b/.test(hay)) {
    return {
      isLargeItem: true,
      scaleInstruction:
        'TRUE FULL-SIZE realistic scale resting firmly on a real modern desk or media console (never floating or shrunk awkwardly); presenter sits or leans naturally beside the workspace',
      realisticSetting: 'clean sunlit contemporary home office desk or warm modern living room',
    };
  }
  return {
    isLargeItem: false,
    scaleInstruction:
      'accurate true-to-life 1:1 physical proportions matching the exact reference product shape, materials, and original packaging',
    realisticSetting: 'warm sunlit contemporary Thai apartment interior with natural window light',
  };
}

const NATURAL_THAI_SPEECH_ANGLES = [
  (name: string, point: string) =>
    `ลองใช้ ${name} มาสักพักแล้ว ชอบตรงที่${point} หยิบใช้จริงได้ทุกวันเลย`,
  (name: string, point: string) =>
    `ตัวนี้คือ ${name} ที่หลายคนถามถึง ดีเทลจริงงานสวยมาก แล้วก็${point}`,
  (name: string, point: string) =>
    `ถ้ากำลังมองหา ${name} อยู่ อยากให้ลองดูตัวนี้เลย เพราะ${point}`,
  (name: string, point: string) =>
    `เพิ่งได้ลองใช้ ${name} จริงๆ ฟีลใช้งานคือดีเกินคาด ${point} แบบลงตัวมาก`,
  (name: string, point: string) =>
    `พามาดู ${name} แบบใกล้ๆ กันครับ ตัวจริงงานประกอบเนี๊ยบแล้วก็${point}`,
  (name: string, point: string) =>
    `ตั้งแต่ได้ ${name} ตัวนี้มา ชีวิตสะดวกขึ้นเยอะเลย ชอบสุดคือ${point}`,
];

const CAMERA_MOTION_VARIATIONS = [
  'smooth natural handheld smartphone sway with gentle focus pull onto key textures',
  'steady slow push-in dolly shot revealing realistic surfaces and natural window light',
  'organic subtle arc pan showing real-world scale, reflections, and craftsmanship',
  'relaxed candid creator framing with natural breathing motion and authentic lighting',
];

export function buildVariedSpeechCue(
  style: StylePreset | null,
  productName: string,
  sellingPoint: string,
  seedIdx?: number,
): string {
  if (style?.audioMode === 'silent') {
    return 'Crisp realistic ambient room tone and subtle natural tactile foley sounds only — NO speech, NO narrator, NO commercial jingle.';
  }
  const shortName = trimAtWordBoundary(productName, 26);
  const shortPoint = trimAtWordBoundary(sellingPoint, 42);
  const idx =
    seedIdx !== undefined
      ? Math.abs(seedIdx) % NATURAL_THAI_SPEECH_ANGLES.length
      : Math.floor(Math.random() * NATURAL_THAI_SPEECH_ANGLES.length);
  const sampleLine = NATURAL_THAI_SPEECH_ANGLES[idx](shortName, shortPoint);
  return `Authentic relaxed everyday Thai creator voiceover (warm conversational human tone, NEVER robotic TV-ad voice, NEVER mentioning any marketplace or warehouse): "${sampleLine}"`;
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
      language === 'th' ? `รีวิวใช้จริง • ${productShort}` : `Real Review • ${productShort}`,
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
    language === 'th' ? `รีวิวใช้จริง • ${productShort}` : `Real Review • ${productShort}`,
    34,
  );
}

/**
 * Strips any legacy "reading \"...\"" / baked-in AI text commands from prompts sent to Meta.ai / Veo
 * so diffusion models NEVER render garbled Thai letters — real typography is overlaid cleanly by FFmpeg!
 */
export function stripBakedTextInstructionsForAiModel(prompt: string): string {
  return String(prompt || '')
    .replace(
      /,?\s*(?:clean|subtle|sleek|refined|prominent|modern|minimal|editorial|floating|bold-clean)?\s*(?:upper|top|minimal|modern|editorial|floating|soft|rounded|aesthetic|fashion)?\s*(?:safe zone|negative space|space|area|third|margin)?\s*(?:with\s+)?(?:subtle\s+|modern\s+|clean\s+|crisp\s+|prominent\s+|refined\s+|rounded\s+pill\s+)?(?:editorial\s+|fashion\s+|floating\s+|display\s+|caption\s+|title\s+|headline\s+|callout\s+|overlay\s+|top\s+)?(?:typography|headline|title|text|caption|label|badge|banner)\s*(?:overlay\s*)?reading\s*"[^"]*"(?:\s*(?:in|at)\s+(?:upper|top)[^.,]*)?/gi,
      '',
    )
    .replace(/\breading\s*"[^"]*"/gi, '')
    .replace(/\s+,/g, ',')
    .replace(/,\s*,+/g, ',')
    .replace(/\s+/g, ' ')
    .trim();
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
 * Resolves realistic, varied 2026 image + video prompts (with ZERO marketplace spam & ZERO garbled AI text)
 * plus a crisp word-safe `displayText` rendered cleanly via FFmpeg libass Thai typography after download.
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
  const productName = extractCleanProductName(opts.product, 46);
  const sellingPoint = extractCleanSellingPoint(opts.product);
  const scaleScene = inferProductScaleAndScene(opts.product);
  const motionHint =
    CAMERA_MOTION_VARIATIONS[Math.floor(Math.random() * CAMERA_MOTION_VARIATIONS.length)];
  const speechCue = buildVariedSpeechCue(opts.style, productName, sellingPoint);

  const presenterDesc = opts.presenter
    ? `${opts.presenter.name} (${opts.presenter.promptDescriptor})`
    : scaleScene.isLargeItem
      ? 'natural clean showcase with no presenter blocking the product'
      : 'clean natural hands-only or tabletop product showcase';

  const wantDisplayText =
    opts.includeDisplayText !== undefined
      ? opts.includeDisplayText
      : opts.style?.showDisplayText !== false || Boolean(opts.customDisplayText?.trim());
  const displayText = wantDisplayText
    ? resolveDisplayText(opts.style, opts.product, opts.customDisplayText, language)
    : '';

  const fillVars = (tpl: string): string =>
    tpl
      .replaceAll('{{product}}', productName)
      .replaceAll('{{selling_point}}', sellingPoint)
      .replaceAll('{{display_text}}', displayText || trimAtWordBoundary(productName, 24))
      .replaceAll('{{presenter}}', presenterDesc)
      .replaceAll('{{scene_scale}}', `${scaleScene.scaleInstruction}, in ${scaleScene.realisticSetting}`)
      .replaceAll('{{camera_motion}}', motionHint)
      .replaceAll('{{speech_cue}}', speechCue)
      .replaceAll('{{aspect_ratio}}', aspectRatio)
      .replaceAll('{{duration}}', String(durationSec));

  const rawImgTpl =
    opts.style?.imagePromptTemplate ||
    'Photorealistic vertical {{aspect_ratio}} candid lifestyle photo shot on 35mm lens featuring {{product}} ({{scene_scale}}), {{presenter}}, soft natural daylight, authentic textures, clean uncluttered upper negative space, strictly no text, no banners, no store logos, no watermark.';

  const rawVidTpl =
    opts.style?.promptTemplate ||
    'Vertical {{aspect_ratio}} realistic lifestyle video ({{duration}}s) of {{product}} ({{scene_scale}}) highlighting {{selling_point}}. {{presenter}}, {{camera_motion}}, true natural daylight, realistic physics. {{speech_cue}} Strictly NO baked-in text, NO floating captions, NO banners, NO logos, NO watermark.';

  let imagePrompt = sanitizeForAiMediaPrompt(stripBakedTextInstructionsForAiModel(fillVars(rawImgTpl)));
  let videoPrompt = sanitizeForAiMediaPrompt(stripBakedTextInstructionsForAiModel(fillVars(rawVidTpl)));

  // Guarantee large items (EV scooters, massage chairs, AIO desktops) always get explicit full-scale realism cues
  if (scaleScene.isLargeItem) {
    if (!/full-size|life-scale/i.test(imagePrompt)) {
      imagePrompt = `${imagePrompt} ${scaleScene.scaleInstruction} in ${scaleScene.realisticSetting}.`;
    }
    if (!/full-size|life-scale/i.test(videoPrompt)) {
      videoPrompt = `${videoPrompt} ${scaleScene.scaleInstruction} in ${scaleScene.realisticSetting}.`;
    }
  }

  // Always inject varied speech / ambient audio direction into videoPrompt if custom template omitted {{speech_cue}}
  if (!rawVidTpl.includes('{{speech_cue}}') && !/voiceover|ambient|foley/i.test(videoPrompt)) {
    videoPrompt = `${videoPrompt} ${speechCue}`;
  }

  // Always enforce clean zero-garbled-text visuals inside Meta.ai (real crisp Thai text is overlaid via FFmpeg libass!)
  if (!/no baked-in text|no text/i.test(imagePrompt)) {
    imagePrompt = `${imagePrompt} Clean uncluttered upper space, strictly no baked-in text, no captions, no store signs, no watermark.`;
  }
  if (!/no baked-in text|no text/i.test(videoPrompt)) {
    videoPrompt = `${videoPrompt} Clean uncluttered upper space, strictly no baked-in text, no captions, no store signs, no watermark.`;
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
