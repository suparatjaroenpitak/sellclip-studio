import type {
  MarketProduct,
  PresenterProfile,
  StudioDatabase,
  StudioSettings,
  StylePreset,
  WatermarkPreset,
} from './types';
import { inferRealSellingPointsFromProduct, sanitizeForAiMediaPrompt } from './prompt-templates';
import { formatSoldLabel, getEffectiveSalesCount, inferThaiCategory } from './product-pull';

export const THAI_FONT_CATALOG = [
  { id: 'IBM Plex Sans Thai', label: 'IBM Plex Sans Thai (Clean Modern)' },
  { id: 'Kanit', label: 'Kanit (Bold Impact)' },
  { id: 'Prompt', label: 'Prompt (Geometric Sans)' },
  { id: 'Sarabun', label: 'Sarabun (Crisp Editorial)' },
  { id: 'Mitr', label: 'Mitr (Friendly Rounded)' },
  { id: 'Chakra Petch', label: 'Chakra Petch (Tech Sport)' },
  { id: 'Bai Jamjuree', label: 'Bai Jamjuree (Sharp Minimal)' },
  { id: 'Mali', label: 'Mali (Playful Hand)' },
  { id: 'Itim', label: 'Itim (Cute Display)' },
  { id: 'Sriracha', label: 'Sriracha (Brush Expressive)' },
] as const;

export const DEFAULT_STYLES: StylePreset[] = [
  {
    id: 'st-ugc-review',
    emoji: '📱',
    name: 'Authentic UGC Review',
    nameTh: 'รีวิวบ้านๆ สไตล์คนใช้จริง',
    category: 'ugc',
    audioMode: 'talking',
    aspectRatio: '9:16',
    durationSec: 8,
    description: 'มุมกล้องมือถือแบบครีเอเตอร์ใช้จริง แสงธรรมชาติสมจริง ภาพคลีนไม่มีตัวหนังสือเพี้ยน + แถบข้อความคมชัด',
    displayTextTemplate: 'ใช้จริงแล้วชอบ • {{product}}',
    showDisplayText: true,
    imagePromptTemplate:
      'Photorealistic vertical {{aspect_ratio}} calm steady creator showcase frame strictly on topic ({{topic}}). {{presenter}} clearly presenting {{product}} ({{scene_scale}}), relaxed natural posture, warm even window daylight, realistic textures, balanced composition. Render clean bold modern Thai headline text "{{display_text}}" and matching short rounded pill callout badges highlighting {{selling_point}} directly on the frame, no watermark.',
    promptTemplate:
      'Vertical {{aspect_ratio}} calm steady showcase video ({{duration}}s) strictly on topic ({{topic}}). {{presenter}} presents {{product}} ({{scene_scale}}) highlighting {{selling_point}}. {{product_action}} {{camera_motion}}, relaxed even natural daylight and realistic physics. {{speech_cue}} Display clean bold modern Thai headline text "{{display_text}}" and matching short rounded pill callout badges highlighting {{selling_point}} directly inside the video, no watermark.',
    gradient: ['#0f766e', '#14b8a6'],
    badge: 'UGC',
    favorite: true,
    builtIn: true,
  },
  {
    id: 'st-unboxing',
    emoji: '📦',
    name: 'Fast Unboxing Reveal',
    nameTh: 'แกะกล่องเปิดพัสดุแบบไว',
    category: 'ugc',
    audioMode: 'voiceover',
    aspectRatio: '9:16',
    durationSec: 8,
    description: 'มุม 45 องศาแสงธรรมชาติ แกะโชว์ตัวสินค้าจริงคมชัดสมจริง + หัวข้อคมชัดไม่เพี้ยน',
    displayTextTemplate: 'แกะดูของจริง • {{product}}',
    showDisplayText: true,
    imagePromptTemplate:
      'Photorealistic vertical {{aspect_ratio}} calm steady 45-degree first-look frame strictly on topic ({{topic}}) showcasing {{product}} ({{scene_scale}}) with exact original finish and details, soft even morning daylight, crisp optical focus. Render clean bold modern Thai headline text "{{display_text}}" and matching short rounded pill callout badges highlighting {{selling_point}} directly on the frame, no watermark.',
    promptTemplate:
      'Vertical {{aspect_ratio}} calm steady reveal video ({{duration}}s) strictly on topic ({{topic}}). {{product_action}} Highlighting {{selling_point}} on {{product}} ({{scene_scale}}), {{camera_motion}}, crisp natural morning light and real material reflections. {{speech_cue}} Display clean bold modern Thai headline text "{{display_text}}" and matching short rounded pill callout badges highlighting {{selling_point}} directly inside the video, no watermark.',
    gradient: ['#0e7490', '#22d3ee'],
    badge: 'Unboxing',
    favorite: true,
    builtIn: true,
  },
  {
    id: 'st-flash-sale',
    emoji: '⚡',
    name: 'Viral Hook Spotlight',
    nameTh: 'เปิดคลิปดึงสายตา 3 วิแรก',
    category: 'promo',
    audioMode: 'talking',
    aspectRatio: '9:16',
    durationSec: 8,
    description: 'จังหวะภาพคมชัดสมจริง ดึงดูดตั้งแต่ 3 วิแรก ไร้งานภาพแข็งหรือข้อความเพี้ยน',
    displayTextTemplate: 'ของมันต้องมี • {{product}}',
    showDisplayText: true,
    imagePromptTemplate:
      'Photorealistic vertical {{aspect_ratio}} sharp steady natural-light hero shot strictly on topic ({{topic}}). {{presenter}} presenting {{product}} ({{scene_scale}}) clearly with exact original shape and colors against a clean modern real-world backdrop, balanced rim light. Render clean bold modern Thai headline text "{{display_text}}" and matching short rounded pill callout badges highlighting {{selling_point}} directly on the frame, no watermark.',
    promptTemplate:
      'Vertical {{aspect_ratio}} calm steady short-form spotlight ({{duration}}s) strictly on topic ({{topic}}). Clear composed reveal of {{product}} ({{scene_scale}}) showcasing {{selling_point}}. {{presenter}} demonstrates steadily with calm posture. {{product_action}} {{camera_motion}}, true daylight clarity. {{speech_cue}} Display clean bold modern Thai headline text "{{display_text}}" and matching short rounded pill callout badges highlighting {{selling_point}} directly inside the video, no watermark.',
    gradient: ['#b45309', '#f59e0b'],
    badge: 'Viral Hook',
    favorite: true,
    builtIn: true,
  },
  {
    id: 'st-before-after',
    emoji: '✨',
    name: 'Before & After Proof',
    nameTh: 'เทียบก่อน-หลังใช้ให้เห็นชัด',
    category: 'product',
    audioMode: 'voiceover',
    aspectRatio: '9:16',
    durationSec: 8,
    description: 'โชว์ผลลัพธ์การใช้งานจริงในชีวิตประจำวัน แสงธรรมชาติสมจริง',
    displayTextTemplate: 'ใช้จริงเห็นชัด • {{product}}',
    showDisplayText: true,
    imagePromptTemplate:
      'Photorealistic vertical {{aspect_ratio}} bright real-life demonstration frame featuring {{product}} ({{scene_scale}}) in authentic everyday use with exact original design and colors, natural daylight, crisp clarity highlighting {{selling_point}}. Render clean bold modern Thai headline text "{{display_text}}" and matching short rounded pill callout badges highlighting {{selling_point}} directly on the frame, no watermark.',
    promptTemplate:
      'Vertical {{aspect_ratio}} authentic real-life demonstration video ({{duration}}s). Smooth natural progression showing effortless everyday use of {{product}} ({{scene_scale}}) highlighting {{selling_point}}, neat realistic outcome, true natural daylight, {{camera_motion}}. {{speech_cue}} Display clean bold modern Thai headline text "{{display_text}}" and matching short rounded pill callout badges highlighting {{selling_point}} directly inside the video, no watermark.',
    gradient: ['#047857', '#34d399'],
    badge: 'Proof',
    favorite: false,
    builtIn: true,
  },
  {
    id: 'st-studio-clean',
    emoji: '🏛️',
    name: 'Minimal Studio Hero',
    nameTh: 'สตูดิโอคลีน พรีเมียมหรู',
    category: 'product',
    audioMode: 'voiceover',
    aspectRatio: '9:16',
    durationSec: 8,
    description: 'สตูดิโอมินิมอลแสงนุ่มระดับไฮเอนด์ สัดส่วนสินค้าสมจริง หมุนกล้องช้าๆ คมกริบ',
    displayTextTemplate: '{{product}} • งานสวยพรีเมียม',
    showDisplayText: true,
    imagePromptTemplate:
      'Photorealistic vertical {{aspect_ratio}} bright steady luxury minimalist editorial frame strictly on topic ({{topic}}) of {{product}} ({{scene_scale}}) with exact original silhouette, materials, and natural proportions, soft architectural sunlight, clean neutral backdrop. Render clean bold modern Thai headline text "{{display_text}}" and matching short rounded pill callout badges highlighting {{selling_point}} directly on the frame, no watermark.',
    promptTemplate:
      'Vertical {{aspect_ratio}} calm steady minimalist editorial film ({{duration}}s) strictly on topic ({{topic}}). {{product}} ({{scene_scale}}) bathed in soft architectural sunlight and gentle natural reflections. {{product_action}} {{camera_motion}}, ultra-clean realistic environment highlighting {{selling_point}}. {{speech_cue}} Display clean bold modern Thai headline text "{{display_text}}" and matching short rounded pill callout badges highlighting {{selling_point}} directly inside the video, no watermark.',
    gradient: ['#334155', '#64748b'],
    badge: 'Studio',
    favorite: false,
    builtIn: true,
  },
  {
    id: 'st-macro-detail',
    emoji: '🔬',
    name: 'Macro Texture Closeup',
    nameTh: 'โคลสอัพเจาะเนื้อสัมผัส',
    category: 'product',
    audioMode: 'silent',
    aspectRatio: '9:16',
    durationSec: 8,
    description: 'เลนส์มาโครโฟกัสพื้นผิว วัสดุ และงานประกอบจริงแบบคมกริบ ไร้เสียงพูดรบกวน',
    displayTextTemplate: 'ดีเทลชัดทุกมุม • {{product}}',
    showDisplayText: true,
    imagePromptTemplate:
      'Photorealistic vertical {{aspect_ratio}} 90mm cinema macro close-up frame of {{product}} ({{scene_scale}}) showing authentic surface texture, fine craftsmanship, and original colors, creamy shallow bokeh, natural light falloff. Render clean bold modern Thai headline text "{{display_text}}" and matching short rounded pill callout badges highlighting {{selling_point}} directly on the frame, no watermark.',
    promptTemplate:
      'Vertical {{aspect_ratio}} cinema macro lens film ({{duration}}s). Silky slow glide across real surface textures, edges, and fine build quality of {{product}} ({{scene_scale}}) showcasing {{selling_point}}, natural light reflections, creamy shallow depth of field. {{speech_cue}} Display clean bold modern Thai headline text "{{display_text}}" and matching short rounded pill callout badges highlighting {{selling_point}} directly inside the video, no watermark.',
    gradient: ['#1e3a8a', '#3b82f6'],
    badge: 'Macro',
    favorite: false,
    builtIn: true,
  },
  {
    id: 'st-bedroom-minimal',
    emoji: '🛋️',
    name: 'Aesthetic Cozy Room',
    nameTh: 'มุมห้องมินิมอลคุมโทน',
    category: 'ugc',
    audioMode: 'voiceover',
    aspectRatio: '9:16',
    durationSec: 8,
    description: 'โทนอบอุ่นมินิมอลแสงแดดเช้าสมจริง สบายตา เหมาะกับของแต่งบ้าน บิวตี้ และแกดเจ็ต',
    displayTextTemplate: 'มุมโปรดที่ต้องมี • {{product}}',
    showDisplayText: true,
    imagePromptTemplate:
      'Photorealistic vertical {{aspect_ratio}} sunlit minimalist contemporary Thai home interior with warm cream tones and natural oak accents. {{presenter}} naturally showcasing {{product}} ({{scene_scale}}) with exact original colors and shape, golden morning window shadows, cozy filmic color grading. Render clean bold modern Thai headline text "{{display_text}}" and matching short rounded pill callout badges highlighting {{selling_point}} directly on the frame, no watermark.',
    promptTemplate:
      'Vertical {{aspect_ratio}} serene sunlit minimalist interior clip ({{duration}}s). Warm natural textures, soft morning sunbeams, {{presenter}} naturally demonstrates {{product}} ({{scene_scale}}) highlighting {{selling_point}}, calm authentic movement, {{camera_motion}}. {{speech_cue}} Display clean bold modern Thai headline text "{{display_text}}" and matching short rounded pill callout badges highlighting {{selling_point}} directly inside the video, no watermark.',
    gradient: ['#92400e', '#d97706'],
    badge: 'Aesthetic',
    favorite: false,
    builtIn: true,
  },
  {
    id: 'st-fashion-tryon',
    emoji: '👗',
    name: 'Outfit Try-On Mirror',
    nameTh: 'ลองชุดหน้ากระจกเต็มตัว',
    category: 'fashion',
    audioMode: 'talking',
    aspectRatio: '9:16',
    durationSec: 8,
    description: 'ลุคบุ๊กลองชุด/ไอเทมแฟชั่นหน้ากระจก แสงธรรมชาติเห็นทรงผ้าและสัดส่วนชัด',
    displayTextTemplate: 'ลุควันนี้ • {{product}}',
    showDisplayText: true,
    imagePromptTemplate:
      'Photorealistic vertical {{aspect_ratio}} modern full-body lookbook frame in a bright airy dressing room with tall mirror. {{presenter}} wearing or styling {{product}} ({{scene_scale}}) with exact original cut, fabric texture, and colors, crisp natural daylight. Render clean bold modern Thai headline text "{{display_text}}" and matching short rounded pill callout badges highlighting {{selling_point}} directly on the frame, no watermark.',
    promptTemplate:
      'Vertical {{aspect_ratio}} effortless realistic fashion lookbook video ({{duration}}s). Bright airy room, {{presenter}} wears and styles {{product}} ({{scene_scale}}), turns smoothly to showcase real fabric drape, fit, and {{selling_point}}, natural movement, crisp daylight clarity. {{speech_cue}} Display clean bold modern Thai headline text "{{display_text}}" and matching short rounded pill callout badges highlighting {{selling_point}} directly inside the video, no watermark.',
    gradient: ['#831843', '#ec4899'],
    badge: 'Fashion',
    favorite: false,
    builtIn: true,
  },
  {
    id: 'st-silent-hands',
    emoji: '🤲',
    name: 'Silent ASMR Hands Demo',
    nameTh: 'สาธิตไร้เสียงพูด (ASMR)',
    category: 'silent',
    audioMode: 'silent',
    aspectRatio: '9:16',
    durationSec: 8,
    description: 'โฟกัสการใช้งานจริงแบบ ASMR ไม่เห็นหน้า ไม่พูดขายของ คมชัดสบายตา',
    displayTextTemplate: 'ใช้งานง่ายมาก • {{product}}',
    showDisplayText: true,
    imagePromptTemplate:
      'Photorealistic vertical {{aspect_ratio}} faceless close-up real-life frame demonstrating {{product}} ({{scene_scale}}) with exact original shape, details, and colors, natural graceful human hands interacting realistically, bright soft natural side lighting, crisp focus. Render clean bold modern Thai headline text "{{display_text}}" and matching short rounded pill callout badges highlighting {{selling_point}} directly on the frame, no watermark.',
    promptTemplate:
      'Vertical {{aspect_ratio}} faceless ASMR realistic demonstration ({{duration}}s). Calm natural hands interacting with {{product}} ({{scene_scale}}) to show {{selling_point}}, satisfying realistic motion, bright diffused natural daylight, steady crisp focus. {{speech_cue}} Display clean bold modern Thai headline text "{{display_text}}" and matching short rounded pill callout badges highlighting {{selling_point}} directly inside the video, no watermark.',
    gradient: ['#115e59', '#2dd4bf'],
    badge: 'Faceless',
    favorite: true,
    builtIn: true,
  },
  {
    id: 'st-silent-flatlay',
    emoji: '🪴',
    name: 'Flatlay Overhead Showcase',
    nameTh: 'มุมท็อป Flatlay จัดพร็อพ',
    category: 'silent',
    audioMode: 'silent',
    aspectRatio: '9:16',
    durationSec: 8,
    description: 'มุมท็อปจัดพร็อพมินิมอลสมจริง ซูมเข้าช้าๆ แสงแดดธรรมชาติไร้เสียงพูด',
    displayTextTemplate: 'ไอเทมน่าใช้ • {{product}}',
    showDisplayText: true,
    imagePromptTemplate:
      'Photorealistic vertical {{aspect_ratio}} refined editorial showcase of {{product}} ({{scene_scale}}) with exact original colors and details, styled with minimal real everyday props and subtle natural botanical shadows. Render clean bold modern Thai headline text "{{display_text}}" and matching short rounded pill callout badges highlighting {{selling_point}} directly on the frame, no watermark.',
    promptTemplate:
      'Vertical {{aspect_ratio}} serene editorial showcase film ({{duration}}s). {{product}} ({{scene_scale}}) styled with curated minimal everyday props, soft shifting morning window shadows, silky slow push-in zoom highlighting {{selling_point}}, crisp natural focus. {{speech_cue}} Display clean bold modern Thai headline text "{{display_text}}" and matching short rounded pill callout badges highlighting {{selling_point}} directly inside the video, no watermark.',
    gradient: ['#3f6212', '#84cc16'],
    badge: 'Flatlay',
    favorite: false,
    builtIn: true,
  },
  {
    id: 'st-market-street',
    emoji: '🛍️',
    name: 'Local Lifestyle Street',
    nameTh: 'ฟีลเดินเที่ยว/ไลฟ์สไตล์นอกบ้าน',
    category: 'promo',
    audioMode: 'talking',
    aspectRatio: '9:16',
    durationSec: 8,
    description: 'บรรยากาศนอกบ้าน/คาเฟ่/ถนนเมืองไทยแสงธรรมชาติสมจริง ไม่ดูขายของ',
    displayTextTemplate: 'พกใช้ได้ทุกวัน • {{product}}',
    showDisplayText: true,
    imagePromptTemplate:
      'Photorealistic vertical {{aspect_ratio}} calm steady Thai lifestyle frame strictly on topic ({{topic}}). {{presenter}} clearly showcasing {{product}} ({{scene_scale}}) with exact original shape and colors, softly blurred authentic outdoor backdrop, warm even sunlight. Render clean bold modern Thai headline text "{{display_text}}" and matching short rounded pill callout badges highlighting {{selling_point}} directly on the frame, no watermark.',
    promptTemplate:
      'Vertical {{aspect_ratio}} calm steady daytime Thai lifestyle clip ({{duration}}s) strictly on topic ({{topic}}). {{presenter}} calmly showcases {{product}} ({{scene_scale}}) highlighting {{selling_point}}. {{product_action}} {{camera_motion}}, warm even sunlight, zero camera shake. {{speech_cue}} Display clean bold modern Thai headline text "{{display_text}}" and matching short rounded pill callout badges highlighting {{selling_point}} directly inside the video, no watermark.',
    gradient: ['#9a3412', '#fb923c'],
    badge: 'Lifestyle',
    favorite: false,
    builtIn: true,
  },
  {
    id: 'st-factory-direct',
    emoji: '🔍',
    name: 'Quality Check Showcase',
    nameTh: 'เช็กงานจริง คัดคุณภาพชัดๆ',
    category: 'promo',
    audioMode: 'talking',
    aspectRatio: '9:16',
    durationSec: 8,
    description: 'ซูมเช็กงานประกอบและคุณภาพวัสดุจริงอย่างเป็นธรรมชาติ น่าเชื่อถือ (ไม่พูดเรื่องคลังสินค้า)',
    displayTextTemplate: 'เช็กงานจริง • {{product}}',
    showDisplayText: true,
    imagePromptTemplate:
      'Photorealistic vertical {{aspect_ratio}} crisp bright natural-light close inspection frame. {{presenter}} carefully checking the real build quality and finish of {{product}} ({{scene_scale}}) with exact original design and colors, clean modern studio space, honest editorial tone. Render clean bold modern Thai headline text "{{display_text}}" and matching short rounded pill callout badges highlighting {{selling_point}} directly on the frame, no watermark.',
    promptTemplate:
      'Vertical {{aspect_ratio}} trustworthy real-world quality check clip ({{duration}}s). Bright clean modern setting, {{presenter}} inspects build details and demonstrates {{product}} ({{scene_scale}}) highlighting {{selling_point}}, steady crisp focus, relaxed authentic human delivery. {{speech_cue}} Display clean bold modern Thai headline text "{{display_text}}" and matching short rounded pill callout badges highlighting {{selling_point}} directly inside the video, no watermark.',
    gradient: ['#1e293b', '#475569'],
    badge: 'Quality',
    favorite: false,
    builtIn: true,
  },
  {
    id: 'st-friend-recommend',
    emoji: '☕',
    name: 'Bestie Cafe Chat',
    nameTh: 'เพื่อนมาป้ายยาคุยเป็นกันเอง',
    category: 'ugc',
    audioMode: 'talking',
    aspectRatio: '9:16',
    durationSec: 8,
    description: 'POV คุยกับเพื่อนแบบเป็นธรรมชาติ ไม่ดูโฆษณา เสียงพูดเป็นกันเองสมจริง',
    displayTextTemplate: 'เพื่อนถามเยอะมาก • {{product}}',
    showDisplayText: true,
    imagePromptTemplate:
      'Photorealistic vertical {{aspect_ratio}} candid warm Thai lifestyle POV frame. {{presenter}} naturally sharing {{product}} ({{scene_scale}}) with exact original details and colors in soft afternoon window light, genuine relaxed expression, organic color tones. Render clean bold modern Thai headline text "{{display_text}}" and matching short rounded pill callout badges highlighting {{selling_point}} directly on the frame, no watermark.',
    promptTemplate:
      'Vertical {{aspect_ratio}} warm casual Thai friend-chat POV clip ({{duration}}s). {{presenter}} naturally shares and demonstrates {{product}} ({{scene_scale}}) highlighting {{selling_point}}, soft afternoon window light, organic friendly vibe, {{camera_motion}}. {{speech_cue}} Display clean bold modern Thai headline text "{{display_text}}" and matching short rounded pill callout badges highlighting {{selling_point}} directly inside the video, no watermark.',
    gradient: ['#065f46', '#10b981'],
    badge: 'Friendly',
    favorite: false,
    builtIn: true,
  },
  {
    id: 'st-live-cover',
    emoji: '🎬',
    name: 'Bold Caption Headline',
    nameTh: 'คลิปเน้นข้อความหัวข้อเด่นชัด',
    category: 'promo',
    audioMode: 'talking',
    aspectRatio: '9:16',
    durationSec: 8,
    description: 'จัดเฟรมพร้อมให้ Meta.ai เจนแถบข้อความหัวข้อและป้ายจุดขายภาษาไทยสวยเด่นในภาพและวิดีโอโดยตรง (ไม่ใช้ FFmpeg)',
    displayTextTemplate: '{{product}} • จุดเด่นครบ',
    showDisplayText: true,
    imagePromptTemplate:
      'Photorealistic vertical {{aspect_ratio}} crisp modern creator portrait featuring {{presenter}} showcasing {{product}} ({{scene_scale}}) clearly with exact original shape and colors, clean bright soft daylight. Render clean bold modern Thai headline text "{{display_text}}" at the upper area and short matching rounded pill callout badges highlighting {{selling_point}}, crisp layout, high contrast, no watermark.',
    promptTemplate:
      'Vertical {{aspect_ratio}} clean high-clarity vertical showcase ({{duration}}s). {{presenter}} presents {{product}} ({{scene_scale}}) steadily demonstrating {{selling_point}}, crisp natural daylight, {{camera_motion}}. {{speech_cue}} Display clean bold modern Thai headline text "{{display_text}}" and matching rounded pill callout badges highlighting key points directly inside the video with consistent stylish typography, no watermark.',
    gradient: ['#4c1d95', '#8b5cf6'],
    badge: 'Headline',
    favorite: true,
    builtIn: true,
  },
  {
    id: 'st-meta-headline-cta',
    emoji: '🔥',
    name: 'Meta.ai Full Review + Headline',
    nameTh: 'Meta.ai รีวิวครบชุด (ข้อความ + ป้ายจุดขาย)',
    category: 'promo',
    audioMode: 'talking',
    aspectRatio: '9:16',
    durationSec: 10,
    description: 'เทมเพลตครบชุดให้ Meta.ai เจนทั้งภาพ วิดีโอ คำพูดไทย ข้อความหัวข้อ และป้ายจุดขายในคลิปโดยตรง (ไม่ใช้ FFmpeg)',
    displayTextTemplate: '{{product}} • คุ้มเกินราคา',
    showDisplayText: true,
    imagePromptTemplate:
      'Photorealistic vertical {{aspect_ratio}} crisp steady creator showcase frame strictly on topic ({{topic}}). {{presenter}} calmly presenting {{product}} ({{scene_scale}}) with exact original shape, details, and colors, warm balanced natural daylight. Render clean bold modern Thai headline text "{{display_text}}" and sleek rounded pill feature badges showing {{selling_point}} directly on the frame with clean readable typography, no watermark.',
    promptTemplate:
      'Vertical {{aspect_ratio}} complete calm steady showcase video ({{duration}}s) strictly on topic ({{topic}}) generated natively by Meta.ai. Open steadily on {{product}} ({{scene_scale}}), then {{presenter}} calmly demonstrates real-world use highlighting {{selling_point}}. {{product_action}} {{camera_motion}}, calm natural expression, true physical scale and even lighting. {{speech_cue}} Render clean bold modern Thai headline text "{{display_text}}" and matching short rounded pill callout badges highlighting key selling points directly inside the video with steady legible typography, no watermark.',
    gradient: ['#be123c', '#f97316'],
    badge: 'Meta Full',
    favorite: true,
    builtIn: true,
  },
  {
    id: 'st-meta-3sec-hook-list',
    emoji: '⚡',
    name: 'Meta.ai 3s Hook + Key Points',
    nameTh: 'Meta.ai เปิดฮุก 3 วิ + ป้ายจุดเด่น',
    category: 'promo',
    audioMode: 'talking',
    aspectRatio: '9:16',
    durationSec: 10,
    description: 'เปิดคลิปดึงสายตา 3 วิแรก ให้ Meta.ai เจนข้อความหัวข้อและป้ายจุดเด่นขึ้นมาในคลิปโดยตรง (ไม่ใช้ FFmpeg)',
    displayTextTemplate: 'ต้องรู้ก่อนซื้อ • {{product}}',
    showDisplayText: true,
    imagePromptTemplate:
      'Photorealistic vertical {{aspect_ratio}} steady first-frame showcase photo strictly on topic ({{topic}}). {{presenter}} presenting {{product}} ({{scene_scale}}) clearly in even bright daylight with exact original finish and colors, sharp optical focus. Render clean modern Thai hook headline "{{display_text}}" and compact rounded pill badges showcasing {{selling_point}} neatly inside the frame, no watermark.',
    promptTemplate:
      'Vertical {{aspect_ratio}} calm steady short-form showcase video ({{duration}}s) strictly on topic ({{topic}}) natively by Meta.ai. First 3 seconds clearly spotlight {{product}} ({{scene_scale}}) in steady balanced frame, then calmly show details of {{selling_point}}. {{product_action}} {{camera_motion}}, even natural daylight, calm steady pacing. {{speech_cue}} Include crisp modern Thai hook headline "{{display_text}}" and static clean rounded pill callout badges highlighting {{selling_point}} directly inside the video, clean legible design, no watermark.',
    gradient: ['#0369a1', '#06b6d4'],
    badge: 'Meta Hook',
    favorite: true,
    builtIn: true,
  },
  {
    id: 'st-meta-compare-value',
    emoji: '💎',
    name: 'Meta.ai Value & Build Breakdown',
    nameTh: 'Meta.ai เทียบความคุ้ม + ป้ายชัดเจน',
    category: 'product',
    audioMode: 'voiceover',
    aspectRatio: '9:16',
    durationSec: 10,
    description: 'เน้นงานประกอบจริงและความคุ้มค่า ให้ Meta.ai เจนข้อความและป้ายจุดเด่นสไตล์มินิมอลในคลิปโดยตรง (ไม่ใช้ FFmpeg)',
    displayTextTemplate: 'คัดมาให้แล้ว • {{product}}',
    showDisplayText: true,
    imagePromptTemplate:
      'Photorealistic vertical {{aspect_ratio}} clean editorial tabletop showcase of {{product}} ({{scene_scale}}) with exact original geometry, materials, and colors, soft architectural daylight, neat minimalist backdrop. Render refined modern Thai title text "{{display_text}}" and clean minimal rounded callout badges highlighting {{selling_point}} directly on the frame, no watermark.',
    promptTemplate:
      'Vertical {{aspect_ratio}} trustworthy editorial product breakdown ({{duration}}s) natively by Meta.ai. Smooth steady camera movement showcasing build quality, real textures, and everyday practicality of {{product}} ({{scene_scale}}) highlighting {{selling_point}}, {{camera_motion}}, realistic shadows and reflections. {{speech_cue}} Render clean editorial Thai title "{{display_text}}" and minimal rounded pill feature badges summarizing {{selling_point}} directly inside the video, balanced readable layout, no watermark.',
    gradient: ['#0f766e', '#10b981'],
    badge: 'Meta Value',
    favorite: false,
    builtIn: true,
  },
  {
    id: 'st-meta-gaming-showcase',
    emoji: '🎮',
    name: 'Meta.ai Gaming & Gear Spotlight',
    nameTh: 'Meta.ai รีวิวเกม & อุปกรณ์เสริม (ป้าย+ข้อความ)',
    category: 'product',
    audioMode: 'talking',
    aspectRatio: '9:16',
    durationSec: 10,
    description: 'ออกแบบสำหรับหมวด Game และ Accessories ให้ Meta.ai เจนข้อความและป้ายสเปก/จุดเด่นโทนเกมมิ่งในคลิปโดยตรง (ไม่ใช้ FFmpeg)',
    displayTextTemplate: 'สายเกมต้องลอง • {{product}}',
    showDisplayText: true,
    imagePromptTemplate:
      'Photorealistic vertical {{aspect_ratio}} sleek modern desk setup photo with subtle soft ambient teal-and-warm rim lighting. {{presenter}} naturally showcasing {{product}} ({{scene_scale}}) with exact original buttons, finish, and colors, crisp lens focus. Render sharp bold modern Thai headline text "{{display_text}}" and sleek glowing rounded pill feature badges highlighting {{selling_point}} directly on the frame, no watermark.',
    promptTemplate:
      'Vertical {{aspect_ratio}} crisp modern gaming and accessories showcase ({{duration}}s) natively by Meta.ai. Smooth close-up glide revealing real buttons, ergonomics, ports, and tactile build of {{product}} ({{scene_scale}}) demonstrating {{selling_point}} on a clean softly lit desk setup, {{camera_motion}}, authentic natural motion. {{speech_cue}} Render sharp modern Thai headline "{{display_text}}" and sleek matching rounded pill callout badges highlighting key features directly inside the video with cohesive gaming aesthetic, no watermark.',
    gradient: ['#312e81', '#0ea5e9'],
    badge: 'Meta Game',
    favorite: true,
    builtIn: true,
  },
  {
    id: 'st-meta-all-features',
    emoji: '📋',
    name: 'Meta.ai All-in-One Spec & Features',
    nameTh: 'Meta.ai สรุปคุณสมบัติครบ จบในคลิปเดียว',
    category: 'product',
    audioMode: 'talking',
    aspectRatio: '9:16',
    durationSec: 10,
    description:
      'รวมคุณสมบัติและจุดเด่นทั้งหมดของสินค้าครบในคลิปเดียว ทั้งภาพ ป้ายจุดขายภาษาไทย และคำพูดอธิบายครบจบจาก Meta.ai (กล้องนิ่ง ตรงหัวข้อ ไม่ใช้ FFmpeg)',
    displayTextTemplate: 'ครบจบในคลิปเดียว • {{product}}',
    showDisplayText: true,
    imagePromptTemplate:
      'Photorealistic vertical {{aspect_ratio}} calm steady all-in-one product overview frame strictly on topic ({{topic}}). {{presenter}} clearly presenting {{product}} ({{scene_scale}}) with exact original shape, details, labels, and colors in crisp balanced natural daylight. Render clean bold modern Thai headline text "{{display_text}}" and neat organized rounded pill feature badges summarizing ALL key specs and features ({{all_selling_points}}) directly on the frame, uncluttered layout, high readability, no watermark.',
    promptTemplate:
      'Vertical {{aspect_ratio}} calm steady complete all-in-one feature summary video ({{duration}}s) strictly on topic ({{topic}}) generated natively by Meta.ai. Start steadily on {{product}} ({{scene_scale}}), then systematically present EVERY key feature and benefit in one seamless clip ({{all_selling_points}}). {{product_action}} {{camera_motion}}, calm natural expression, realistic proportions, even natural daylight, zero camera shake. {{speech_cue}} Make sure the spoken Thai explanation covers all listed product features clearly and concisely in order from start to finish within this single clip. Render crisp modern Thai headline "{{display_text}}" and neat static rounded pill callout badges listing each key feature ({{all_selling_points}}) directly inside the video, clean readable typography, no watermark.',
    gradient: ['#0f766e', '#2563eb'],
    badge: 'ครบจบในคลิป',
    favorite: true,
    builtIn: true,
  },
];

export const DEFAULT_PRESENTERS: PresenterProfile[] = [
  {
    id: 'pr-mint',
    name: 'Nong Mint (Lifestyle Creator)',
    role: 'Friendly Thai Female Reviewer',
    gender: 'female',
    ageRange: '24-28',
    tone: 'Warm, relatable, clear articulation',
    wardrobe: 'Soft cream knit top, minimalist jewelry',
    promptDescriptor:
      'Thai woman in her mid-20s with warm natural smile, shoulder-length dark hair, casual cream top, friendly lifestyle creator energy',
    avatarUrl: null,
    accentColor: '#0d9488',
    favorite: true,
    createdAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'pr-ton',
    name: 'P’Ton (Gadget & Home Tester)',
    role: 'Practical Tech & Home Reviewer',
    gender: 'male',
    ageRange: '28-34',
    tone: 'Direct, trustworthy, detail-oriented',
    wardrobe: 'Clean charcoal polo or olive overshirt',
    promptDescriptor:
      'Thai man around 30 with tidy short hair, smart-casual dark overshirt, confident hands-on product reviewer demeanor',
    avatarUrl: null,
    accentColor: '#0284c7',
    favorite: true,
    createdAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'pr-faceless',
    name: 'Studio Hands (Faceless)',
    role: 'Hands-Only ASMR Demonstrator',
    gender: 'neutral',
    ageRange: 'Any',
    tone: 'Calm, neat, precision focus on product',
    wardrobe: 'Clean neutral sleeves, tidy nails',
    promptDescriptor:
      'Faceless close-up creator hands only, clean neutral backdrop, smooth deliberate gestures demonstrating the product clearly',
    avatarUrl: null,
    accentColor: '#6366f1',
    favorite: false,
    createdAt: '2026-01-01T00:00:00.000Z',
  },
];

export const DEFAULT_WATERMARKS: WatermarkPreset[] = [
  {
    id: 'wm-clean-tag',
    name: 'มุมบนขวา คลีนโปร่งแสง',
    kind: 'text',
    text: '@MyShopDeals • พิกัดตะกร้า',
    imagePath: null,
    fontFamily: 'IBM Plex Sans Thai',
    fontSize: 34,
    fontWeight: 700,
    color: '#ffffff',
    strokeColor: '#0f172a',
    strokeWidth: 4,
    boxEnabled: true,
    boxColor: '#0f172a',
    boxOpacity: 0.45,
    opacity: 0.9,
    positionX: 74,
    positionY: 10,
    animation: 'static',
    direction: 'ltr',
    speed: 3,
    scale: 1,
    createdAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'wm-bounce-shield',
    name: 'ลายน้ำเด้งกันดูดคลิป (Bounce)',
    kind: 'text',
    text: 'รีวิวจริง • กดตะกร้าซ้ายล่าง',
    imagePath: null,
    fontFamily: 'Kanit',
    fontSize: 36,
    fontWeight: 700,
    color: '#ecfdf5',
    strokeColor: '#065f46',
    strokeWidth: 4,
    boxEnabled: false,
    boxColor: '#000000',
    boxOpacity: 0.35,
    opacity: 0.65,
    positionX: 50,
    positionY: 50,
    animation: 'bounce',
    direction: 'ltr',
    speed: 3,
    scale: 1,
    createdAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'wm-ticker-scroll',
    name: 'แถบวิ่งโปรโมชัน (Scroll RTL)',
    kind: 'text',
    text: 'ส่งฟรี มีเก็บปลายทาง • พิกัดหน้าโปรไฟล์',
    imagePath: null,
    fontFamily: 'Prompt',
    fontSize: 32,
    fontWeight: 600,
    color: '#fef08a',
    strokeColor: '#1e293b',
    strokeWidth: 3,
    boxEnabled: true,
    boxColor: '#0f172a',
    boxOpacity: 0.6,
    opacity: 0.92,
    positionX: 50,
    positionY: 84,
    animation: 'move',
    direction: 'rtl',
    speed: 4,
    scale: 1,
    createdAt: '2026-01-01T00:00:00.000Z',
  },
];

export const DEFAULT_MARKET_PRODUCTS: MarketProduct[] = [
  {
    id: 'mk-101',
    externalProductId: '1733247433193523056',
    rank: 1,
    title: 'พัดลมพกพาไฮสปีด ปรับลม 100 ระดับ จอ LED ชาร์จ Type-C ลมแรงเทอร์โบ',
    description: 'พัดลมพกพาพลังเทอร์โบ 13,000 RPM ปรับความแรงละเอียด 1-100 ระดับ หน้าจอ LED บอกแบต เหมาะกับหน้าร้อนไทย',
    category: 'อุปกรณ์อิเล็กทรอนิกส์และไอที',
    price: 259,
    commissionRate: 14,
    monthlySales: 54200,
    soldLabel: '50พัน+ sold',
    rating: 4.9,
    source: 'tiktok',
    productUrl: 'https://shop.tiktok.com/view/product/1733247433193523056?region=TH',
    imageUrl: 'https://images.unsplash.com/photo-1585771724684-38269d6639fd?auto=format&fit=crop&w=600&q=80',
    badgeColor: '#0d9488',
    highlights: ['ลมแรงเทียบเทอร์โบ 13,000 RPM', 'แบตอึด 4000mAh ใช้ได้ทั้งวัน', 'ขนาดพกพาใส่กระเป๋าเล็กได้'],
    favorite: true,
    addedProductId: null,
  },
  {
    id: 'mk-102',
    externalProductId: '40868381633',
    rank: 2,
    title: 'เซรั่มกันแดดเนื้อน้ำ SPF50+ PA++++ ไม่วอก ไม่เป็นคราบ คุมมันทั้งวัน',
    description: 'เซรั่มกันแดดบางเบาซึมไวใน 5 วินาที คุมมันกันเหงื่อ ผิวแพ้ง่ายใช้ได้ ไม่มีน้ำหอมและพาราเบน',
    category: 'ความงามและของใช้ส่วนตัว',
    price: 189,
    commissionRate: 18,
    monthlySales: 24900,
    soldLabel: '24พัน+ sold',
    rating: 4.8,
    source: 'shopee',
    productUrl: 'https://shopee.co.th/product/291847512/40868381633',
    imageUrl: 'https://images.unsplash.com/photo-1556228720-195a672e8a03?auto=format&fit=crop&w=600&q=80',
    badgeColor: '#e11d48',
    highlights: ['เนื้อบางเบาซึมไวใน 5 วินาที', 'คุมมันกันเหงื่อเหมาะกับแดดไทย', 'ไม่มีน้ำหอม ผิวแพ้ง่ายใช้ได้'],
    favorite: true,
    addedProductId: null,
  },
  {
    id: 'mk-103',
    externalProductId: '27613459050',
    rank: 3,
    title: 'เก้าอี้พับแคมป์ปิ้งขนาดเล็ก พกพาสะดวก รับน้ำหนักได้ 120 กก. ผ้า Oxford',
    description: 'เก้าอี้พับสนามโครงเหล็กแข็งแรง พับเก็บเล็กใส่กระเป๋าเป้ได้ เหมาะเดินป่า ตกปลา หรือพกติดรถ',
    category: 'เครื่องมือและกิจกรรมกลางแจ้ง',
    price: 69,
    commissionRate: 8,
    monthlySales: 51800,
    soldLabel: '50พัน+ sold',
    rating: 4.9,
    source: 'shopee',
    productUrl: 'https://shopee.co.th/product/518290441/27613459050',
    imageUrl: 'https://images.unsplash.com/photo-1504280390367-361c6d9f38f4?auto=format&fit=crop&w=600&q=80',
    badgeColor: '#ea580c',
    highlights: ['กางง่ายใน 2 วินาที พับเก็บประหยัดที่', 'โครงขาแข็งแรงรับน้ำหนักได้สูง', 'ผ้า Oxford กันละอองน้ำทำความสะอาดง่าย'],
    favorite: false,
    addedProductId: null,
  },
  {
    id: 'mk-104',
    externalProductId: '1733587410864539046',
    rank: 4,
    title: 'น้ำยาซักผ้าสูตรเข้มข้น กลิ่นฟลอรัลเฟรช 500 มล. ลดกลิ่นอับซักกลางคืน',
    description: 'น้ำยาซักผ้ากลิ่นหอมติดผ้ายาวนาน ขจัดคราบฝังลึก ซักตากในที่ร่มไม่มีกลิ่นอับ ถุงเติมสุดคุ้ม',
    category: 'อุปกรณ์เครื่องใช้ภายในบ้าน',
    price: 39,
    commissionRate: 10,
    monthlySales: 38400,
    soldLabel: '38พัน+ sold',
    rating: 4.9,
    source: 'tiktok',
    productUrl: 'https://shop.tiktok.com/view/product/1733587410864539046?region=TH',
    imageUrl: 'https://images.unsplash.com/photo-1583947581924-860bda6a26df?auto=format&fit=crop&w=600&q=80',
    badgeColor: '#7c3aed',
    highlights: ['กลิ่นหอมละมุนติดผ้าตลอดวัน', 'ลดกลิ่นอับแม้ตากในคอนโด', 'ราคาจับต้องง่ายคนกดซ้ำบ่อย'],
    favorite: false,
    addedProductId: null,
  },
  {
    id: 'mk-105',
    externalProductId: '42509315324',
    rank: 5,
    title: 'พาวเวอร์สเตชันพกพา 300W แบตสำรองแคมป์ปิ้ง ชาร์จไฟบ้านและโซลาร์เซลล์',
    description: 'สถานีไฟฟ้าพกพาขนาดกะทัดรัด รองรับปลั๊ก AC 220V + USB-C PD + ไฟฉายฉุกเฉิน เหมาะสายแคมป์และติดบ้าน',
    category: 'อุปกรณ์อิเล็กทรอนิกส์และไอที',
    price: 1749,
    commissionRate: 7,
    monthlySales: 1860,
    soldLabel: '1.8พัน sold',
    rating: 4.9,
    source: 'shopee',
    productUrl: 'https://shopee.co.th/product/390128771/42509315324',
    imageUrl: 'https://images.unsplash.com/photo-1609091839311-d5365f9ff1c5?auto=format&fit=crop&w=600&q=80',
    badgeColor: '#0284c7',
    highlights: ['จ่ายไฟเสถียร 300W ชาร์จโน้ตบุ๊กและพัดลมได้', 'ชาร์จไฟโซลาร์เซลล์กลางแจ้งได้', 'ค่าคอมต่อชิ้นสูงคุ้มค่าทำคลิปรีวิว'],
    favorite: false,
    addedProductId: null,
  },
  {
    id: 'mk-106',
    externalProductId: '1729765753486936594',
    rank: 6,
    title: 'เซ็ตถ้วยเซรามิกสไตล์มินิมอล 2 ใบ พร้อมกล่องของขวัญ ลายพาสเทล',
    description: 'ถ้วยเซรามิกเนื้อหนาเข้าไมโครเวฟได้ 2 ใบต่อเซ็ต ลวดลายน่ารักพร้อมกล่องหูหิ้วเหมาะซื้อใช้เองและให้เป็นของขวัญ',
    category: 'เครื่องครัว',
    price: 49,
    commissionRate: 12,
    monthlySales: 19200,
    soldLabel: '19พัน+ sold',
    rating: 4.8,
    source: 'tiktok',
    productUrl: 'https://shop.tiktok.com/view/product/1729765753486936594?region=TH',
    imageUrl: 'https://images.unsplash.com/photo-1578749556568-bc2c40e68b61?auto=format&fit=crop&w=600&q=80',
    badgeColor: '#059669',
    highlights: ['เข้าไมโครเวฟและเครื่องล้างจานได้', 'แพ็กเกจกล่องของขวัญถ่ายคลิปสวยมาก', 'ราคาเบาๆ ปิดการขายไว'],
    favorite: false,
    addedProductId: null,
  },
  {
    id: 'mk-107',
    externalProductId: '9823415021',
    rank: 7,
    title: 'ไม้ถูพื้นรีดน้ำอัตโนมัติ ถังปั่นแยกน้ำดี-น้ำเสีย หัวม็อบหมุน 360 องศา',
    description: 'ชุดม็อบแยกน้ำสะอาดและน้ำสกปรกในถังเดียว รีดน้ำได้แห้งไวไม่ต้องใช้มือบิด ประหยัดเวลาทำงานบ้าน',
    category: 'อุปกรณ์เครื่องใช้ภายในบ้าน',
    price: 349,
    commissionRate: 12,
    monthlySales: 14500,
    soldLabel: '14พัน+ sold',
    rating: 4.9,
    source: 'lazada',
    productUrl: 'https://www.lazada.co.th/products/spin-mop-auto-i9823415021.html',
    imageUrl: 'https://images.unsplash.com/photo-1581578731548-c64695cc6952?auto=format&fit=crop&w=600&q=80',
    badgeColor: '#2563eb',
    highlights: ['แยกน้ำสะอาด-น้ำสกปรกในถังเดียว', 'หัวม็อบหมุน 360 องศาเข้าใต้โซฟาได้', 'ประหยัดน้ำ ไม่เลอะมือ'],
    favorite: false,
    addedProductId: null,
  },
  {
    id: 'mk-108',
    externalProductId: '9823415889',
    rank: 8,
    title: 'เสื้อยืดทรง Oversize ผ้าคอตตอนพรีเมียม 240gsm หนานุ่มไม่ต้องรีด',
    description: 'เสื้อยืดคอกลมทรงสวย ผ้าคอตตอนคอมบ์เกรดพรีเมียม ทิ้งตัวดีไม่ย้วยง่าย มีให้เลือก 12 สีเอิร์ธโทน',
    category: 'แฟชั่นและเครื่องแต่งกาย',
    price: 169,
    commissionRate: 15,
    monthlySales: 21300,
    soldLabel: '21พัน+ sold',
    rating: 4.8,
    source: 'lazada',
    productUrl: 'https://www.lazada.co.th/products/oversize-cotton-tee-i9823415889.html',
    imageUrl: 'https://images.unsplash.com/photo-1521572163474-6864f9cf17ab?auto=format&fit=crop&w=600&q=80',
    badgeColor: '#9333ea',
    highlights: ['ผ้าหนานุ่มทิ้งตัวสวย ไม่ย้วย', 'ระบายอากาศดี ไม่ร้อน', 'มี 12 สีเอิร์ธโทนแมตช์ง่าย'],
    favorite: false,
    addedProductId: null,
  },
  {
    id: 'mk-109',
    externalProductId: '1731712209031891951',
    rank: 9,
    title: 'ถุงมือผ้าเคลือบยางอเนกประสงค์ แพ็ก 6 คู่ แถม 6 คู่ งานสวน งานช่าง',
    description: 'ถุงมือไนลอนเคลือบกันลื่น ระบายอากาศดี หยิบจับกระชับมือ คุ้มสุดๆ แพ็กใหญ่ 12 คู่',
    category: 'เครื่องมือและกิจกรรมกลางแจ้ง',
    price: 64,
    commissionRate: 9,
    monthlySales: 16800,
    soldLabel: '16พัน+ sold',
    rating: 4.8,
    source: 'tiktok',
    productUrl: 'https://shop.tiktok.com/view/product/1731712209031891951?region=TH',
    imageUrl: 'https://images.unsplash.com/photo-1416879595882-3373a0480b5b?auto=format&fit=crop&w=600&q=80',
    badgeColor: '#0f766e',
    highlights: ['แพ็ก 12 คู่ราคาหลักสิบสุดคุ้ม', 'กันลื่นหยิบจับกระชับมือ', 'เหมาะทั้งงานสวน งานบ้าน และงานช่าง'],
    favorite: false,
    addedProductId: null,
  },
  {
    id: 'mk-110',
    externalProductId: '884120934',
    rank: 10,
    title: 'แก้วเก็บความเย็นสแตนเลส 316 พร้อมหลอดซิลิโคน 900ml ไม่มีไอน้ำเกาะ',
    description: 'แก้วสแตนเลสเกรดอาหาร 316 เก็บความเย็นยาวนาน 18 ชม. วางในช่องวางแก้วรถยนต์ได้พอดี',
    category: 'เครื่องครัว',
    price: 219,
    commissionRate: 16,
    monthlySales: 28900,
    soldLabel: '28พัน+ sold',
    rating: 4.9,
    source: 'facebook',
    productUrl: 'https://www.facebook.com/marketplace/item/884120934',
    imageUrl: 'https://images.unsplash.com/photo-1602143407151-7111542de6e8?auto=format&fit=crop&w=600&q=80',
    badgeColor: '#1d4ed8',
    highlights: ['เก็บน้ำแข็งนาน 18 ชม. ไม่มีไอน้ำเกาะ', 'ก้นแก้ววางช่องวางแก้วในรถได้พอดี', 'ฝาปิดสนิทพกพาไม่หก'],
    favorite: true,
    addedProductId: null,
  },
  {
    id: 'mk-111',
    externalProductId: '40868399102',
    rank: 11,
    title: 'พ็อกเก็ตไวไฟ 4G LTE พกพา ใส่ซิมได้ทุกค่าย แชร์ได้ 10 เครื่องพร้อมกัน',
    description: 'Pocket WiFi พกพาแบตอึด รองรับซิมเทพทุกเครือข่าย เหมาะทำงานนอกสถานที่และสายท่องเที่ยว',
    category: 'อุปกรณ์อิเล็กทรอนิกส์และไอที',
    price: 643,
    commissionRate: 8,
    monthlySales: 3120,
    soldLabel: '3.1พัน sold',
    rating: 4.8,
    source: 'shopee',
    productUrl: 'https://shopee.co.th/product/619044210/40868399102',
    imageUrl: 'https://images.unsplash.com/photo-1544197150-b99a580bb7a8?auto=format&fit=crop&w=600&q=80',
    badgeColor: '#0369a1',
    highlights: ['ใส่ซิมเปิดเครื่องใช้งานได้ทันที', 'แชร์ไวไฟได้สูงสุด 10 อุปกรณ์', 'ขนาดเล็กพกใส่กระเป๋ากางเกงได้'],
    favorite: false,
    addedProductId: null,
  },
  {
    id: 'mk-112',
    externalProductId: '991234811',
    rank: 12,
    title: 'โกโก้ครั้นช์มินิกระปุก 60 กรัม รวม 15 รสยอดฮิต ขนมทานเล่นสุดฟิน',
    description: 'ขนมกรุบกรอบเคลือบช็อกโกแลตเข้มข้น มีให้เลือกกว่า 15 รสชาติ กระปุกซีลแน่นพกพาง่าย',
    category: 'อาหารและเครื่องดื่ม',
    price: 25,
    commissionRate: 10,
    monthlySales: 62000,
    soldLabel: '60พัน+ sold',
    rating: 4.9,
    source: 'facebook',
    productUrl: 'https://www.facebook.com/marketplace/item/991234811',
    imageUrl: 'https://images.unsplash.com/photo-1511381939415-e44015466834?auto=format&fit=crop&w=600&q=80',
    badgeColor: '#b45309',
    highlights: ['มี 15 รสให้เลือกถ่ายคลิปรีวิวง่าย', 'ราคากระปุกละ 25 บาท ซื้อง่ายขายคล่อง', 'ยอดสั่งซ้ำสูงมาก'],
    favorite: false,
    addedProductId: null,
  },
  {
    id: 'mk-113',
    externalProductId: '1734991028475612',
    rank: 13,
    title: 'หูฟังบลูทูธไร้สาย ANC ตัดเสียงรบกวน แบตอึด 36 ชม. เสียงเบสแน่น',
    description: 'หูฟัง TWS ตัดเสียงรบกวนระดับสตูดิโอ ไมค์ชัดคุยสายสบาย กันเหงื่อ IPX5 เหมาะสายทำงานและออกกำลังกาย',
    category: 'อุปกรณ์อิเล็กทรอนิกส์และไอที',
    price: 389,
    commissionRate: 13,
    monthlySales: 27400,
    soldLabel: '27พัน+ sold',
    rating: 4.9,
    source: 'tiktok',
    productUrl: 'https://shop.tiktok.com/view/product/1734991028475612?region=TH',
    imageUrl: 'https://images.unsplash.com/photo-1590658268037-6bf12165a8df?auto=format&fit=crop&w=600&q=80',
    badgeColor: '#0d9488',
    highlights: ['ANC ตัดเสียงรบกวนรอบข้างเงียบสนิท', 'แบตใช้งานต่อเนื่อง 36 ชั่วโมง', 'เชื่อมต่อไวทั้ง iOS และ Android'],
    favorite: false,
    addedProductId: null,
  },
  {
    id: 'mk-114',
    externalProductId: '41209873411',
    rank: 14,
    title: 'เซรั่มวิตามินซีเข้มข้น 20% ลดรอยดำหน้าใส ซึมไวไม่เหนอะหนะ 30ml',
    description: 'เซรั่มบำรุงผิวหน้าสูตรอ่อนโยน ช่วยลดจุดด่างดำ เติมความชุ่มชื้น ผิวกระจ่างใสใน 14 วัน',
    category: 'ความงามและของใช้ส่วนตัว',
    price: 229,
    commissionRate: 20,
    monthlySales: 19800,
    soldLabel: '19พัน+ sold',
    rating: 4.9,
    source: 'shopee',
    productUrl: 'https://shopee.co.th/product/221983741/41209873411',
    imageUrl: 'https://images.unsplash.com/photo-1620916566398-39f1143ab7be?auto=format&fit=crop&w=600&q=80',
    badgeColor: '#e11d48',
    highlights: ['ค่าคอมสูง 20% ทำคลิปป้ายยาคุ้มมาก', 'เนื้อเซรั่มใสซึมทันทีไม่เหนียว', 'รีวิวผู้ใช้จริงแน่น 4.9 ดาว'],
    favorite: true,
    addedProductId: null,
  },
  {
    id: 'mk-115',
    externalProductId: '9824901122',
    rank: 15,
    title: 'กระเป๋าเป้โน้ตบุ๊กกันน้ำ 15.6 นิ้ว ช่องชาร์จ USB ดีไซน์มินิมอล',
    description: 'เป้ทำงานและเดินทาง ผ้า Oxford กันละอองน้ำ มีช่องกันกระแทกโน้ตบุ๊ก สายสะพายนุ่มไม่ปวดไหล่',
    category: 'แฟชั่นและเครื่องแต่งกาย',
    price: 319,
    commissionRate: 14,
    monthlySales: 12600,
    soldLabel: '12พัน+ sold',
    rating: 4.8,
    source: 'lazada',
    productUrl: 'https://www.lazada.co.th/products/waterproof-laptop-backpack-i9824901122.html',
    imageUrl: 'https://images.unsplash.com/photo-1553062407-98eeb64c6a62?auto=format&fit=crop&w=600&q=80',
    badgeColor: '#4f46e5',
    highlights: ['ใส่โน้ตบุ๊ก 15.6 นิ้วและของใช้ครบ', 'ผ้ากันน้ำทำความสะอาดง่าย', 'มีพอร์ต USB ด้านข้างชาร์จสะดวก'],
    favorite: false,
    addedProductId: null,
  },
  {
    id: 'mk-116',
    externalProductId: '774102938',
    rank: 16,
    title: 'ไฟ LED ถ่ายคอนเทนต์พกพา ปรับสีได้ 3 โทน แบตในตัว ติดมือถือได้',
    description: 'ไฟเสริมสำหรับครีเอเตอร์สายป้ายยาและไลฟ์สด ปรับอุณหภูมิแสงอุ่น-ขาวได้ 3 ระดับ ชาร์จ Type-C',
    category: 'อุปกรณ์อิเล็กทรอนิกส์และไอที',
    price: 279,
    commissionRate: 17,
    monthlySales: 15100,
    soldLabel: '15พัน+ sold',
    rating: 4.9,
    source: 'facebook',
    productUrl: 'https://www.facebook.com/marketplace/item/774102938',
    imageUrl: 'https://images.unsplash.com/photo-1516035069371-29a1b244cc32?auto=format&fit=crop&w=600&q=80',
    badgeColor: '#d97706',
    highlights: ['ช่วยให้คลิปขายสินค้าสว่างผิวสวยทันที', 'ปรับความสว่างและโทนสีได้ละเอียด', 'พกง่ายชาร์จ USB-C'],
    favorite: false,
    addedProductId: null,
  },
];

export function createDefaultSettings(mcpToken: string): StudioSettings {
  return {
    language: 'th',
    theme: 'dark',
    ffmpegPath: '',
    ffprobePath: '',
    adbPath: '',
    defaultAspectRatio: '9:16',
    defaultDurationSec: 8,
    mcpEnabled: false,
    mcpPort: 47821,
    mcpToken,
    llm: {
      activeProvider: 'openai',
      providers: {
        openai: {
          apiKey: '',
          baseUrl: 'https://api.openai.com/v1',
          model: 'gpt-4o-mini',
        },
        gemini: {
          apiKey: '',
          baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
          model: 'gemini-2.5-flash',
        },
        anthropic: {
          apiKey: '',
          baseUrl: 'https://api.anthropic.com/v1',
          model: 'claude-3-5-haiku-latest',
        },
        openrouter: {
          apiKey: '',
          baseUrl: 'https://openrouter.ai/api/v1',
          model: 'google/gemini-2.5-flash',
        },
        custom: {
          apiKey: '',
          baseUrl: 'http://127.0.0.1:11434/v1',
          model: 'llama3.2',
        },
      },
    },
  };
}

export function createInitialDatabase(mcpToken: string): StudioDatabase {
  const now = new Date().toISOString();
  return {
    version: 1,
    accounts: [],
    products: [
      {
        id: 'prod-demo-fan',
        externalProductId: '1733247433193523056',
        name: 'พัดลมพกพาไฮสปีด ปรับลม 100 ระดับ จอ LED',
        shortName: 'พัดลมเทอร์โบ 100 ระดับ',
        category: 'อุปกรณ์อิเล็กทรอนิกส์และไอที',
        price: 259,
        commissionRate: 14,
        monthlySales: 54200,
        soldLabel: '50พัน+ sold',
        affiliateUrl: 'https://shop.tiktok.com/view/product/1733247433193523056?region=TH',
        sourcePlatform: 'tiktok',
        description: 'พัดลมพกพาพลังเทอร์โบ ปรับความแรงละเอียด 1-100 ระดับ หน้าจอดิจิทัลบอกแบต ชาร์จเร็ว Type-C',
        sellingPoints: [
          'ลมแรงสะใจ 13,000 RPM คลายร้อนทันที',
          'ปรับได้ละเอียด 100 ระดับ พร้อมจอ LED',
          'แบต 4000mAh พกเที่ยวได้ทั้งวัน',
        ],
        images: ['https://images.unsplash.com/photo-1585771724684-38269d6639fd?auto=format&fit=crop&w=600&q=80'],
        mainImageIndex: 0,
        favorite: true,
        aiCategorized: true,
        aiRenamed: true,
        createdAt: now,
        updatedAt: now,
      },
    ],
    market: DEFAULT_MARKET_PRODUCTS,
    presenters: DEFAULT_PRESENTERS,
    styles: DEFAULT_STYLES,
    watermarks: DEFAULT_WATERMARKS,
    generations: [],
    videos: [],
    posts: [],
    history: [
      {
        id: 'hist-welcome',
        kind: 'system',
        title: 'SellClip Studio Ready',
        detail: 'Initialized clean-room local workspace with starter presets.',
        status: 'ok',
        createdAt: now,
      },
    ],
    settings: createDefaultSettings(mcpToken),
  };
}

/**
 * Safely migrates & backfills older localStorage / JSON studio databases so
 * missing fields (description, externalProductId, imageUrl, affiliateUrl, rank)
 * can never cause runtime crashes and always receive upgraded catalog data.
 */
export function migrateStudioDatabase(
  parsed: Partial<StudioDatabase>,
  fallbackToken: string,
): StudioDatabase {
  const defaults = createInitialDatabase(parsed.settings?.mcpToken || fallbackToken);
  const mergedSettings = {
    ...createDefaultSettings(parsed.settings?.mcpToken || fallbackToken),
    ...(parsed.settings || {}),
    llm: {
      ...defaults.settings.llm,
      ...(parsed.settings?.llm || {}),
      providers: {
        ...defaults.settings.llm.providers,
        ...(parsed.settings?.llm?.providers || {}),
      },
    },
  };

  // Merge market items by ID or title: keep user's favorite & addedProductId while upgrading photos/links/fields
  const oldMarketList = Array.isArray(parsed.market) ? parsed.market : [];
  const existingMarketById = new Map(oldMarketList.map((m) => [m.id, m]));
  const mergedMarket = DEFAULT_MARKET_PRODUCTS.map((defItem) => {
    const old =
      existingMarketById.get(defItem.id) ||
      oldMarketList.find((m) => m.title && defItem.title.startsWith(m.title.slice(0, 18)));
    if (!old) return { ...defItem };
    return {
      ...defItem,
      favorite: typeof old.favorite === 'boolean' ? old.favorite : defItem.favorite,
      addedProductId: old.addedProductId ?? null,
    };
  });
  for (const old of oldMarketList) {
    // Drop obsolete v1 built-in seeds (mk-*) that are superseded by DEFAULT_MARKET_PRODUCTS
    if (/^mk-/i.test(old.id || '')) continue;
    if (!mergedMarket.some((d) => d.id === old.id)) {
      mergedMarket.push({
        ...old,
        externalProductId: old.externalProductId || old.id,
        rank: old.rank ?? mergedMarket.length + 1,
        description: old.description || (old.highlights || []).join(' • '),
        soldLabel: old.soldLabel || `${old.monthlySales || 0} sold`,
        productUrl:
          old.productUrl && !old.productUrl.includes('example.com')
            ? old.productUrl
            : 'https://shopee.co.th/search?keyword=' + encodeURIComponent(old.title || 'สินค้าขายดี'),
        imageUrl:
          old.imageUrl ||
          'https://images.unsplash.com/photo-1585771724684-38269d6639fd?auto=format&fit=crop&w=600&q=80',
      });
    }
  }

  // Backfill product images, externalProductId, and affiliate links from matching market items
  const mergedProducts = (Array.isArray(parsed.products) ? parsed.products : defaults.products).map(
    (prod) => {
      const matched = mergedMarket.find(
        (m) =>
          (prod.externalProductId && m.externalProductId === prod.externalProductId) ||
          m.title === prod.name ||
          (prod.name && m.title.includes(prod.name.slice(0, 16))) ||
          (prod.shortName && m.title.includes(prod.shortName.slice(0, 12))),
      );
      const hasValidLink =
        prod.affiliateUrl &&
        prod.affiliateUrl !== 'https://www.tiktok.com' &&
        prod.affiliateUrl !== 'https://shopee.co.th' &&
        prod.affiliateUrl !== 'https://www.lazada.co.th' &&
        prod.affiliateUrl !== 'https://www.facebook.com' &&
        !prod.affiliateUrl.includes('example.com');
      // Strip legacy internal marketplace/file boilerplate AND v4 mismatched home-appliance fallback points
      // out of existing products so every product has genuinely matching selling points & accurate category!
      const isLegacyWrongPoint = (sp: string) =>
        sp.length < 6 ||
        /^(นำเข้า|จากคลัง|จากไฟล์|ค่าคอม|affiliate|ดึงตรง|ส่งตรง|ใช้งานง่ายในบ้าน\s*ช่วยให้กิจวัตร|ดีไซน์มินิมอลสะอาดตา\s*จัดวางเข้ากับทุกมุมห้อง|วัสดุคุณภาพดี\s*ทนทาน\s*คุ้มค่ากับการใช้งานระยะยาว)/i.test(
          sp,
        );
      const cleanedPoints = (Array.isArray(prod.sellingPoints) ? prod.sellingPoints : [])
        .map((sp) => sanitizeForAiMediaPrompt(sp))
        .filter((sp) => !isLegacyWrongPoint(sp));
      const finalPoints =
        cleanedPoints.length > 0
          ? cleanedPoints
          : inferRealSellingPointsFromProduct(prod.name || '').slice(0, 2);
      const rawDesc = prod.description || matched?.description || '';
      const cleanDesc =
        /^(นำเข้า|imported from|ใช้งานง่ายในบ้าน\s*ช่วยให้กิจวัตร|ดีไซน์มินิมอลสะอาดตา\s*จัดวางเข้ากับทุกมุมห้อง)/i.test(
          rawDesc.trim(),
        )
          ? finalPoints[0] || ''
          : rawDesc;
      const prevVersion = Number(parsed.version || 0);
      const refreshedCategory =
        prevVersion < 12 && !prod.aiCategorized ? inferThaiCategory(prod.name || '') : prod.category;

      const effSales = Math.max(
        getEffectiveSalesCount(prod),
        matched?.monthlySales ? Number(matched.monthlySales) || 0 : 0,
      );
      const rawSoldLabel = prod.soldLabel || matched?.soldLabel || '';
      const healedSoldLabel =
        effSales >= 1000 && (!rawSoldLabel || rawSoldLabel === 'สินค้าใหม่')
          ? formatSoldLabel(effSales)
          : rawSoldLabel;

      return {
        ...prod,
        category: refreshedCategory || inferThaiCategory(prod.name || ''),
        externalProductId: prod.externalProductId || matched?.externalProductId || prod.id,
        description: cleanDesc,
        sellingPoints: finalPoints,
        soldLabel: healedSoldLabel,
        monthlySales: effSales,
        affiliateUrl: hasValidLink
          ? prod.affiliateUrl
          : matched?.productUrl || prod.affiliateUrl || '',
        images:
          Array.isArray(prod.images) && prod.images.length > 0
            ? prod.images
            : matched?.imageUrl
              ? [matched.imageUrl]
              : [],
      };
    },
  );

  // Auto-upgrade built-in style presets to latest realistic 2026 prompt & display-text templates
  // while preserving user's favorite toggles and all custom user-created styles!
  const oldStyles = Array.isArray(parsed.styles) ? parsed.styles : [];
  const oldStylesById = new Map(oldStyles.map((s) => [s.id, s]));
  const upgradedBuiltIns = DEFAULT_STYLES.map((defSt) => {
    const prev = oldStylesById.get(defSt.id);
    if (!prev) return { ...defSt };
    return {
      ...defSt,
      favorite: typeof prev.favorite === 'boolean' ? prev.favorite : defSt.favorite,
    };
  });
  const customStyles = oldStyles.filter(
    (s) => !s.builtIn && !DEFAULT_STYLES.some((d) => d.id === s.id),
  );
  const mergedStyles = [...customStyles, ...upgradedBuiltIns];

  return {
    ...defaults,
    ...parsed,
    version: 12,
    styles: mergedStyles,
    market: mergedMarket,
    products: mergedProducts,
    settings: mergedSettings,
  };
}
