import type { ProductItem, ProductSourcePlatform } from './types';
import { inferRealSellingPointsFromProduct, trimAtWordBoundary } from './prompt-templates';

export interface ParsedCatalogRow {
  externalProductId: string;
  name: string;
  shortName: string;
  category: string;
  price: number;
  commissionRate: number;
  monthlySales: number;
  soldLabel: string;
  affiliateUrl: string;
  sourcePlatform: ProductSourcePlatform;
  description: string;
  images: string[];
  sellingPoints: string[];
}

export function detectProductPlatform(
  urlOrText: string,
  fallback: ProductSourcePlatform = 'manual',
): ProductSourcePlatform {
  const s = urlOrText.toLowerCase();
  if (s.includes('tiktok')) return 'tiktok';
  if (s.includes('shopee') || s.includes('shope.ee')) return 'shopee';
  if (s.includes('lazada')) return 'lazada';
  if (s.includes('facebook') || s.includes('fb.com') || s.includes('fb.me')) return 'facebook';
  return fallback;
}

export function extractExternalProductId(urlOrId: string): string {
  const trimmed = urlOrId.trim();
  if (/^\d{6,20}$/.test(trimmed)) return trimmed;
  const patterns = [
    /-i\.(\d+\.\d+)/,
    /\/product\/\d+\/(\d+)/,
    /\/product\/(\d+)/,
    /\/item\/(\d+)/,
    /i(\d{7,18})/,
    /(\d{8,19})/,
  ];
  for (const re of patterns) {
    const m = trimmed.match(re);
    if (m?.[1]) return m[1];
  }
  return String(Date.now()).slice(-10);
}

export function mapPlatformCategoryToThai(rawCategory?: string | null): string | null {
  const s = String(rawCategory || '').replace(/\s+/g, ' ').trim();
  if (!s) return null;
  if (
    /^(?:all|ทั้งหมด|commissions?\s*xtra|ค่าคอม.*พิเศษ|top\s*performing|ขายดี|free\s*sample|ตัวอย่างฟรี|featured|แนะนำ|general|ทั่วไป)$/i.test(
      s,
    )
  ) {
    return null;
  }
  const knownThai = new Set([
    'Game',
    'Accessories',
    'จักรยานและจักรยานไฟฟ้า',
    'รถ',
    'อุปกรณ์รถ',
    'รถไฟฟ้า',
    'อุปกรณ์รถไฟฟ้า',
    'อุปกรณ์อิเล็กทรอนิกส์และไอที',
    'ความงามและของใช้ส่วนตัว',
    'แฟชั่นและเครื่องแต่งกาย',
    'กีฬาและออกกำลังกาย',
    'อาหารและเครื่องดื่ม',
    'เครื่องมือและกิจกรรมกลางแจ้ง',
    'เครื่องครัว',
    'อุปกรณ์เครื่องใช้ภายในบ้าน',
    'ทองคำและเครื่องประดับ',
    'งานพิมพ์และหนังสือ',
  ]);
  if (knownThai.has(s)) return s;
  const low = s.toLowerCase();
  if (/cycl|bicycle|bicycl|e-?bike|จักรยาน/.test(low)) return 'จักรยานและจักรยานไฟฟ้า';
  if (/ev\s*(?:accessor|charger|wall\s*charger|part)|อุปกรณ์รถไฟฟ้า|สายชาร์จรถไฟฟ้า|หัวชาร์จ\s*ev/.test(low))
    return 'อุปกรณ์รถไฟฟ้า';
  if (/electric\s*vehicle|electric\s*motorcycle|รถไฟฟ้า|มอเตอร์ไซค์ไฟฟ้า|มอไซต์ไฟฟ้า|\bev\b/.test(low))
    return 'รถไฟฟ้า';
  if (/auto|motor|vehicle|car\b|ยานยนต์|มอเตอร์|รถยนต์/.test(low)) return 'อุปกรณ์รถ';
  if (/gam(?:e|ing)|console|เกม/.test(low)) return 'Game';
  if (/accessor|อุปกรณ์เสริม/.test(low)) return 'Accessories';
  if (/mobile|tablet|computer|laptop|electron|audio|camera|tech|gadget|มือถือ|แท็บเล็ต|คอม|อิเล็กทรอนิกส์|ไอที|กล้อง/.test(low))
    return 'อุปกรณ์อิเล็กทรอนิกส์และไอที';
  if (/sport|outdoor|fitness|กีฬา|ออกกำลัง/.test(low)) return 'กีฬาและออกกำลังกาย';
  if (/beauty|health|personal\s*care|skincare|makeup|ความงาม|สุขภาพ|สกินแคร์|เครื่องสำอาง/.test(low))
    return 'ความงามและของใช้ส่วนตัว';
  if (/fashion|apparel|cloth|shoe|bag|wear|แฟชั่น|เสื้อผ้า|รองเท้า|กระเป๋า/.test(low))
    return 'แฟชั่นและเครื่องแต่งกาย';
  if (/food|beverag|drink|snack|grocery|อาหาร|เครื่องดื่ม|ขนม/.test(low))
    return 'อาหารและเครื่องดื่ม';
  if (/book|stationer|print|หนังสือ|เครื่องเขียน|สิ่งพิมพ์/.test(low)) return 'งานพิมพ์และหนังสือ';
  if (/jewel|gold|watch|ทอง|เครื่องประดับ/.test(low)) return 'ทองคำและเครื่องประดับ';
  if (/kitchen|cook|ครัว/.test(low)) return 'เครื่องครัว';
  if (/tool|camp|garden|hardware|เครื่องมือ|แคมป์|กลางแจ้ง|ช่าง/.test(low))
    return 'เครื่องมือและกิจกรรมกลางแจ้ง';
  if (/home|living|appliance|furnitur|household|ในบ้าน|ของใช้/.test(low))
    return 'อุปกรณ์เครื่องใช้ภายในบ้าน';
  return null;
}

export function resolveImportedCategory(name: string, rawCategory?: string | null): string {
  const inferred = inferThaiCategory(name);
  const mapped = mapPlatformCategoryToThai(rawCategory);
  if (inferred !== 'อุปกรณ์เครื่องใช้ภายในบ้าน') return inferred;
  if (mapped) return mapped;
  return inferred;
}

export function inferThaiCategory(text: string): string {
  const t = String(text || '');
  // Normalize decomposed Thai sara am (nikhahit + sara aa) so "สําหรับ" matches "สำหรับ"
  const norm = t.replace(/\u0E4D\u0E32/g, '\u0E33');

  if (
    !/สวิตช์ไฟ|สวิทช์ไฟ|ไฟสูง|ไฟเลี้ยว|ผ่าหมาก|คอนโทรลเลอร์.*(?:จักร?ยาน|24\s*v|36\s*v|48\s*v|60\s*v|72\s*v)|จักร?ยาน.*คอนโทรลเลอร์/i.test(
      norm,
    ) &&
    /ni?tendo|joy[\s-]?con|playstation|\bps[2-5]\b|\bp[45]\b|xbox|steam\s*deck|ds\s*lite|\bpsp\b|game\s*boy|gta\s*(?:vi|v|iv|[4-6])|roblox|pubg|gaming|เล่นเกม|ถุงนิ้ว.*เกม|ปลอกนิ้ว.*เกม|อนาลอค|rocker\s*caps?|jsaux|aolion|จอยเกม|จอย\s*(?:ps|p[45]|pubg|มือถือ|บลูทูธ|ไร้สาย)|คอนโทรลเลอร์|\bcontroller\b|switch\s*(?:1|2|oled|lite|case|rocker|dock)|(?:สวิตช์|สวิทช์)\s*(?:1|2|oled|lite)|(?:สำหรับ|สําหรับ)\s*(?:switch|สวิตช์|สวิทช์)/i.test(
      norm,
    )
  ) {
    return 'Game';
  }
  if (/ทองคำ|ทองแท่ง|ทองแผ่น|สร้อยทอง|แหวนทอง|กำไลทอง|aurora|เครื่องประดับ|เพชร/i.test(norm)) {
    return 'ทองคำและเครื่องประดับ';
  }
  if (
    !/โต๊ะ|ชั้นวาง|เก้าอี้|แท็บเล็ต|\btablet\b|\bipad\b|tab\s*a\d|ebook\s*reader/i.test(norm) &&
    /การ์ดแต่งงาน|การ์ดงานแต่ง|พิมพ์การ์ด|นามบัตร|หนังสือ|คู่มือ|เจาะลึก|แบบบ้าน|สรุปกฎหมาย|เตรียมสอบ|สมุด|สติกเกอร์/i.test(
      norm,
    )
  ) {
    return 'งานพิมพ์และหนังสือ';
  }
  // 4-way clear Vehicle & EV separation: รถ / อุปกรณ์รถ / รถไฟฟ้า / อุปกรณ์รถไฟฟ้า (+ จักรยานและจักรยานไฟฟ้า)
  const hasPartOrAccessory =
    /สายพ่วงแบต|จั๊มแบต|jump\s*start|wall\s*charger|ev\s*charger|เครื่องชาร์จ|หัวชาร์จ|สายชาร์จ|ที่ชาร์จ|อะแดปเตอร์|charger|หมวกกันน็อค|หมวกกันน็อก|น้ำยาขจัดคราบ|น้ำยาล้าง|น้ำมันเครื่อง|น้ำมันเกียร์|น้ำมัน.*โซ่|chain\s*lube|ที่จับโทรศัพท์|ที่วางมือถือ|ที่วางโทรศัพท์|ที่วางแก้ว|ที่ใส่ขวดน้ำ|พัดลมติดรถ|พัดลมในรถ|กล่องเก็บ|กล่องท้าย|กล่องหลัง|ปิ๊บหลัง|กระบะท้าย|กระเป๋าหลัง|กระเป๋าเดินทาง|กระเป๋า|แฮนด์|ที่แขวน|แขวนผู้ถือ|ตะขอ|วาล์วปลด|บังโคลน|หลังคามอเตอร์|หลังคารถ|เต็นท์รถ|ผ้าคลุม|หัวน็อต|น็อต|สกรู|โบ้ลท์|ชามคลัท?ช์|ที่หุ้มเบาะ|ผ้าหุ้มเบาะ|เสื่อรถ|เบาะแต่ง|เบาะหนัง|ยางรองเบาะ|ไฟเลี้ยว|ไฟตาแมว|ไฟหน้า\s*led|ไฟตัดหมอก|ขั้วไฟหน้า|ปลั๊กมัดไฟ|ปลั๊กกล่อง|สวิท?ช์|รีเลย์|กรองเบนซิน|กรอบป้าย|ป้ายทะเบียน|ท้ายสั้น|ถุงมือ|รองเท้า|แว่นตา|เข็มขัด|ป้องกันเอว|ฝาครอบ|ยางใน|ยางนอก|ยางรถ|ถังระเบิดลม|เครื่องระเบิดขอบ|ไดสตาร์ท|กันล้ม|เป๊กล้อ|บาร์เสริม|ชิวหน้า|บังลม|กล่อง\s*u-?box|ปากกาเขียนยาง|ปากกาแต้มสี|กล่องเก็บไอดี|ปอดไอดี|ชุดตั้งหางปลา|ซีลกันฝุ่น|เสื้อ\s*pcx|ฝาปิดโครง|ขายึด|กระจกมองหลัง|กระจกข้าง|ชุดสี|ยางรองแฟริ่ง|ชุดคอนโซน|ปลอกรอง|ผ้าพันท่อ|ยางพักเท้า|ปะเก็น|ตัวตัดโซ่|ที่ตัดโซ่|มอเตอร์สกู๊ตเตอร์|เฟืองขับ|action\s*camera\s*mount|ที่ยึดกล้อง|ขาตั้ง|ที่สูบลม|สูบลม|ปั๊มลม|ล็อค|กุญแจล็อค|แม่กุญแจ|ปลอกกุญแจ|เคสกุญแจ|ซองกุญแจ|อะไหล่/i.test(
      norm,
    );
  const isCompleteVehicleListing =
    /ติดตั้ง\s*99%|ติดตั้งรถแล้ว|พร้อมจดทะเบียน|รวมทะเบียน|ผ่อน\s*0%|รับรถ(?:เอง|ที่สาขา)|1000\s*w|1500\s*w|2000\s*w|72v\s*\d+\s*ah|48v\s*20\s*ah/i.test(
      norm,
    ) &&
    !/wall\s*charger|เครื่องชาร์จ|หลังคา|ผ้าคลุม|ฝาครอบ|สายชาร์จ|หัวชาร์จ|ที่วาง|มอเตอร์สกู๊ตเตอร์|ตะขอ|กระเป๋า|แฮนด์|ชุดสี|อะไหล่|น้ำมัน/i.test(
      norm,
    );
  const hasEvVehicleTerm =
    /รถไฟฟ้า|รถยนต์ไฟฟ้า|มอเตอร์?ไซค์?ไฟฟ้า|มอไซต์ไฟฟ้า|มอเตอร์ไซต์ไฟฟ้า|มอเตอร์ไซด์ไฟฟ้า|รถจักรยานยนต์ไฟฟ้า|สามล้อไฟฟ้า|สี่ล้อไฟฟ้า|electric\s*motorcycle|\bev\s*(?:wall\s*charger|charger|classic|motor|car)?\b|yadea|em\s*motor|honda\s*uc3|gowei|sabai[\s-]*(?:vintage|mall)|leeta|aima|saige|zongshen|tailg|luyuan/i.test(
      norm,
    );
  const hasMotoOrCarTerm =
    /มอไซต์|มอไซค์|มอเตอร์ไซค์|มอเตอร์ไซต์|มอเตอร์ไซด์|มอเตอไชค์|มอเตอ์ไซ|มอเตอณ์ไซ|มอเ.?ตอ.?ไซ|มอเตอตอร์|มอร์เตอไซ|มือเตอไซ|จักรยานยนต์|จักรยายนยนต์|รถยนต์|รถวิบาก|ฮอนด้า|ยามาฮ่า|ryuka|honda|yamaha|pcx|adv\s*\d*|scoopy|wave\s*\d*|click\s*\d*|giorno|lead\s*\d*|cbr\s*\d*|grand\s*filano|dream\s*125|ดรีม\s*125|fazzio|forza|nmax|aerox|vespa|kawasaki|suzuki|ducati|harley|motorbike|motorcycle|รถ6ล้อ|รถ\s*4\s*ล้อ|น้ำยาขจัดคราบเหลือง|บังโคลน|ไฟเลี้ยว|กรอบป้าย|สวิทย์ไฟสูง|สวิตช์ผ่าหมาก/i.test(
      norm,
    );

  // 1) Whole EV vehicle (including 3-wheel electric motorcycles like AIMA/Saige, GOWEI, Yadea, Honda UC3, Sabai, LEETA)
  const isWholeEv =
    hasEvVehicleTerm &&
    (isCompleteVehicleListing || !hasPartOrAccessory) &&
    !/wall\s*charger|เครื่องชาร์จ|หลังคา|ผ้าคลุม|ฝาครอบ|สายชาร์จ|หัวชาร์จ|ที่วาง|มอเตอร์สกู๊ตเตอร์|ตะขอ|กระเป๋า|แฮนด์/i.test(
      norm,
    );
  if (isWholeEv) {
    return 'รถไฟฟ้า';
  }

  // 2) EV vehicle accessories / chargers / covers / canopies / mounts (excluding pure pedal/folding bicycles)
  const isEvAccessory =
    (hasEvVehicleTerm &&
      hasPartOrAccessory &&
      !/จักรยาน(?:แม่บ้าน|เด็ก|พับ|เสือ|ทรงตัว|ผู้ใหญ่|ผู้สูงอายุ)/i.test(norm)) ||
    /wall\s*charger|เครื่องชาร์จรถไฟฟ้า|สายชาร์จรถไฟฟ้า|หัวชาร์จ\s*ev|เต็นท์รถยนต์ไฟฟ้า|ฝาครอบสกู๊ตเตอร์|มอเตอร์สกู๊ตเตอร์ไฟฟ้า|สกู๊ตเตอร์ไฟฟ้า.*(?:ที่วาง|กระเป๋า|อะไหล่|แบต|ชาร์จ)|(?:ที่วาง|ที่จับ|ผ้าคลุม|หลังคา|เต็นท์|เบาะ|ยาง|กระจก|กล่อง).*สกู๊ตเตอร์ไฟฟ้า/i.test(
      norm,
    );
  if (isEvAccessory && !/จักรยานไฟฟ้าขนาดเล็ก|จักรยานไฟฟ้าพับได้/i.test(norm)) {
    return 'อุปกรณ์รถไฟฟ้า';
  }

  // 3) Whole fuel motorcycle / car
  const isWholeFuelVehicle =
    !hasEvVehicleTerm &&
    (isCompleteVehicleListing || !hasPartOrAccessory) &&
    hasMotoOrCarTerm &&
    /รถมอเตอร์ไซค์|รถจักรยานยนต์|รถจักรยายนยนต์|รถวิบาก|honda\s*(?:wave|pcx|scoopy|click|giorno|lead|adv|cbr)|yamaha\s*grand\s*filano|ryuka|all\s*new\s*honda|new\s*honda|new\s*hond\b|ฮอนด้าเวฟ/i.test(
      norm,
    ) &&
    !/กล่อง|ชิวหน้า|เบาะ|ชุดสี|ชุดคอนโซน|ยางรอง|โบ้ลท์|ปลอกรอง|ขายึด|ปะเก็น|เสื้อ\s*pcx|ขั้วไฟ|ตะขอ|ที่แขวน/i.test(
      norm,
    );
  if (isWholeFuelVehicle) {
    return 'รถ';
  }

  // 4) Bicycle / E-Bike category (kept distinct from รถ / รถไฟฟ้า / อุปกรณ์รถ)
  const hasExplicitBike =
    /จักร์?ยาน(?!ยนต์)|เสือภูเขา|เสือหมอบ|\be-?bike\b|\bbicycle\b|\bbmx\b|\bmtb\b|ปั่นจักร์?ยาน|ขี่จักรยาน|จักรยานทรงตัว|เบาะจักรยาน|อานจักรยาน|ตะกร้า.*จักรยาน|แฮนด์จักรยาน|กระดิ่งจักรยาน|ปลอกแฮนด์จักรยาน|โซ่จักรยาน|ยางจักรยาน|สูบ(?:ลม)?จักรยาน|ไฟ(?:หน้า|ท้าย)?จักรยาน|หมวก(?:กันน็อค)?จักรยาน|ล็อคจักรยาน|กุญแจล็อคจักรยาน|ผ้าคลุมจักรยาน|จุกลมจักรยาน|คันเร่งจักรยาน|ใบจานจักรยาน|น็อตจักรยาน|บันไดจักรยาน|กระจกมองหลังจักรยาน|คอนโทรลเลอร์จักรยาน|จอแสดงผล.*จักรยาน/i.test(
      norm,
    );
  const hasStrongBikeSubject =
    /จักรยานไฟฟ้า|จักรยานเสือ|จักรยานแม่บ้าน|จักรยานเด็ก|จักรยานพับ|จักรยานทรงตัว|จักรยานผู้ใหญ่|จักรยานผู้สูงอายุ|จักรยานกายภาพ|เสือภูเขา|เสือหมอบ|\be-?bike\b|\bbicycle\b|อานจักรยาน|เบาะจักรยาน|กระดิ่งจักรยาน|ปลอกแฮนด์จักรยาน|กุญแจล็อคจักรยาน|ล็อคจักรยาน|สูบ(?:ลม)?จักรยาน|ตะกร้า(?:หน้า|หลัง)?(?:รถ)?จักรยาน|ใบจานจักรยาน|จุกลมจักรยาน|ผ้าคลุมจักรยาน|กระจกมองหลังจักรยาน|โซ่จักรยาน|ขาไถ.*จักรยาน|ชุดแปลงจักรยานไฟฟ้า|คอนโทรลเลอร์จักรยาน/i.test(
      norm,
    );
  if (hasExplicitBike && (!hasMotoOrCarTerm || hasStrongBikeSubject)) {
    return 'จักรยานและจักรยานไฟฟ้า';
  }

  // 5) Fuel / general vehicle accessories, parts, oils, mounts, helmets & care
  if (
    hasMotoOrCarTerm ||
    /สกูตเตอร์|สกู๊ตเตอร์|สายพ่วงแบต|จั๊มแบต|jump\s*start|น้ำยาขจัดคราบเหลืองไฟหน้า|ไฟหน้ารถ|ที่วางมือถือในรถยนต์|ในรถยนต์|กรองเบนซิน|กรอบป้ายทะเบียน|ขั้วไฟหน้า|ไฟตาแมว|ระเบิดขอบยาง|เครื่องชาร์จรถยนต์|แบตมอ|อะไหล่มอ|น้ำมัน.*โซ่|chain\s*lube|ถุงมือขับ/i.test(
      norm,
    )
  ) {
    return 'อุปกรณ์รถ';
  }
  if (
    !/น้ำมันเครื่อง|น้ำมัน.*โซ่|chain\s*lube/i.test(norm) &&
    /\baccessor(?:y|ies)\b|อุปกรณ์เสริม|เคส(?:มือถือ|โทรศัพท์|ซิลิโคน|กันกระแทก|ใส|หูฟัง|ไอแพด|ipad|iphone|ซัมซุง)|ฟิล์มกระจก|ฟิล์มกันรอย|กระจกนิรภัย|screen\s*protector|สายชาร์จ|หัวชาร์จ|อะแดปเตอร์|\badapter\b|\bcharger\b|แท่นชาร์จ|carrying\s*case|ที่วางโทรศัพท์|ที่วางมือถือ|ที่จับมือถือ|ที่ยึดกล้อง|ที่วางแก้ว|ที่ใส่ขวดน้ำ|กรงขวด|ขาตั้ง(?:กล้อง|โทรศัพท์|มือถือ|ข้าง)?|ไม้เซลฟี่|สายคล้อง|พวงกุญแจ|ปลอกมือ|กระจกมองหลัง|action\s*camera\s*mount|\bholder\b|\bstrap\b|\bprotector\b|\bcable\b/i.test(
      norm,
    )
  ) {
    return 'Accessories';
  }
  if (/ลู่วิ่ง|stepper|ออกกำลังกาย|ฟิตเนส|ดัมเบล|โยคะ|ฟุตบอล|sportswear/i.test(norm)) {
    return 'กีฬาและออกกำลังกาย';
  }
  if (
    /กันแดด|เซรั่ม|ครีม|ลิป|ขนตา|มาสคาร่า|แป้งพัฟ|เมคอัพ|น้ำหอม|parfum|perfume|body\s*oil|บอดี้\s*ออยล์|โลชั่น|สเปรย์น้ำแร่|เจลล้างหน้า|คลีนซิ่ง|มอยซ์เจอร์|ผิว|สิว|บิวตี้|beauty|serum|เครื่องโกนไฟฟ้า|ที่โกนผม|เครื่องกำจัดขน|เครื่องเล็มขน|กรูมมิ่ง|grooming|กันคิ้ว|โกนหนวด|ไดร์เป่าผม|เครื่องหนีบผม|เครื่องม้วนผม/i.test(
      norm,
    )
  ) {
    return 'ความงามและของใช้ส่วนตัว';
  }
  if (/(?:เสื้อ|กางเกง|รองเท้า|กระเป๋า|ถุงเท้า|หมวก|เดรส|แฟชั่น|fashion|oversize|hoodie|แจ็คเก็ต|แจ็กเก็ต)/i.test(norm) && !/ขัด|ทำความสะอาด|อ่างอาบน้ำ/i.test(norm)) {
    return 'แฟชั่นและเครื่องแต่งกาย';
  }
  if (/ไส้กรอก|ข้าวเหนียว|ขนม|ช็อกโกแลต|กาแฟ|ชาเขียว|ชาไทย|ชานม|อาหาร|น้ำพริก|พริกเกลือ|ผลไม้ดอง|สาหร่ายอบกรอบ|หมูยอ|ปลาร้า|น้ำจิ้ม|บะหมี่|มาม่า|โกโก้|โปรตีน|คอลลาเจน|วิตามิน|น้ำผึ้ง|ซอส|protein|snack|food/i.test(norm)) {
    return 'อาหารและเครื่องดื่ม';
  }
  if (/คอมพิวเตอร์|all[\s-]*in[\s-]*one|\baio\b|มอนิเตอร์|โน้ตบุ๊ก|โน๊ตบุ๊ค|แล็ปท็อป|laptop|notebook|การ์ดจอ|\brtx\s*\d{3,4}|\bgtx\s*\d{3,4}|\bcpu\b|\bram\b|\bssd\b|แท็บเล็ต|\btablet\b|\btcl\s*tab|\bipad\b|samsung\s*galaxy|iphone\s*\d|xiaomi|redmi\s*watch|smart\s*watch|apple\s*watch|สมาร์ทโฟน|พัดลม|พาวเวอร์|แบตสำรอง|power\s*station|solar|โซล่า?เซลล์|หูฟัง|ลำโพง|เครื่องเสียง|เพาเวอร์แอมป์|ไวไฟ|router|เราเตอร์|ซิมเทพ|ซิมเน็ต|dyson|usb|gadget|wifi/i.test(norm)) {
    return 'อุปกรณ์อิเล็กทรอนิกส์และไอที';
  }
  if (
    !/แมว|หมา|สุนัข|สัตว์เลี้ยง/i.test(norm) &&
    /แคมป์|เต็นท์|เต้นท์|เก้าอี้สนาม|เดินป่า|บล็อกไฟฟ้า|สว่าน|เครื่องมือช่าง|ปืนเป่าลมร้อน|heat\s*gun|เลื่อย|ประแจ|ไขควง|เครื่องเชื่อม|เครื่องเจียร|ปั๊มน้ำ|osuka|เกษตร|\btool\b|\bcamp/i.test(
      norm,
    )
  ) {
    return 'เครื่องมือและกิจกรรมกลางแจ้ง';
  }
  if (/เครื่องต้มไข่|เซรามิก|ถ้วย|จาน|แก้ว|หม้อ|กระทะ|ครัว|kitchen/i.test(norm)) {
    return 'เครื่องครัว';
  }
  return 'อุปกรณ์เครื่องใช้ภายในบ้าน';
}

export const BESTSELLER_1K_CATEGORY = 'ขายดี 1,000+ ชิ้น';

export function formatSoldLabel(count: number): string {
  if (!count || count <= 0) return 'สินค้าใหม่';
  if (count >= 10000) return `${Math.floor(count / 1000)}พัน+ sold`;
  if (count >= 1000) return `${(count / 1000).toFixed(1)}พัน sold`;
  return `${count} sold`;
}

export function parseSalesNumber(raw: string): number {
  const s = String(raw || '').trim().toLowerCase().replace(/,/g, '');
  if (!s) return 0;
  const numMatch = s.match(/([\d.]+)/);
  if (!numMatch) return 0;
  const n = Number(numMatch[1]) || 0;
  if (/พัน|k\b/.test(s)) return Math.round(n * 1000);
  if (/หมื่น/.test(s)) return Math.round(n * 10000);
  if (/แสน/.test(s)) return Math.round(n * 100000);
  if (/ล้าน|m\b/.test(s)) return Math.round(n * 1000000);
  return Math.round(n);
}

export function getEffectiveSalesCount(
  product: { monthlySales?: number | null; soldLabel?: string | null } | null | undefined,
): number {
  if (!product) return 0;
  const ms = Number(product.monthlySales) || 0;
  const ls = parseSalesNumber(product.soldLabel || '');
  return Math.max(ms, ls);
}

export function isBestseller1k(
  product: { monthlySales?: number | null; soldLabel?: string | null } | null | undefined,
): boolean {
  return getEffectiveSalesCount(product) >= 1000;
}

/**
 * RFC-4180 compliant CSV/TSV parser that preserves commas and newlines inside quoted fields
 * (e.g. Thai product titles containing commas or formatted prices like "1,299.00").
 */
export function parseDelimitedRows(text: string, sep: ',' | '\t'): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"' && field.length === 0) {
      inQuotes = true;
    } else if (ch === sep) {
      row.push(field.trim());
      field = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') i++;
      row.push(field.trim());
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field.trim());
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  row.push(field.trim());
  if (row.some((c) => c.length > 0)) rows.push(row);
  return rows;
}

/**
 * Parses CSV, JSON, or multi-line URL/Product ID text exported from
 * TikTok Showcase, Shopee Affiliate (EN & TH BatchProductLinks CSV), Lazada AdSense, Facebook, or SellClip Export.
 */
export function parseImportedCatalogText(
  rawText: string,
  defaultPlatform: ProductSourcePlatform = 'shopee',
): ParsedCatalogRow[] {
  const trimmed = rawText.replace(/^\uFEFF/, '').trim();
  if (!trimmed) return [];

  // 1. JSON array or object { products / items }
  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      const arr = Array.isArray(parsed)
        ? parsed
        : typeof parsed === 'object' && parsed !== null
          ? ((parsed as Record<string, unknown>).products ||
              (parsed as Record<string, unknown>).items ||
              (parsed as Record<string, unknown>).data ||
              [])
          : [];
      if (Array.isArray(arr) && arr.length > 0) {
        return arr.map((raw, idx) => {
          const r = (raw || {}) as Record<string, unknown>;
          const url = String(r.affiliateUrl || r.offerLink || r.productUrl || r.url || r.link || '');
          const name = String(r.name || r.title || r.productName || r.product_name || `Product #${idx + 1}`).trim();
          const platform =
            (r.sourcePlatform as ProductSourcePlatform) ||
            (r.platform as ProductSourcePlatform) ||
            detectProductPlatform(url, defaultPlatform);
          const monthlySales = Number(r.monthlySales || r.sales || r.sold || 0) || 0;
          const imgs: string[] = [];
          if (Array.isArray(r.images)) {
            imgs.push(...r.images.map(String).filter(Boolean));
          } else if (typeof r.image === 'string' && r.image) {
            imgs.push(r.image);
          } else if (typeof r.imageUrl === 'string' && r.imageUrl) {
            imgs.push(r.imageUrl);
          }
          return {
            externalProductId: String(
              r.externalProductId || r.productId || r.itemId || r.item_id || extractExternalProductId(url || String(idx + 1)),
            ),
            name,
            shortName: String(r.shortName || name.slice(0, 48)),
            category: r.category ? resolveImportedCategory(name, String(r.category)) : inferThaiCategory(name),
            price: Number(String(r.price || '0').replace(/[^\d.]/g, '')) || 0,
            commissionRate: Number(String(r.commissionRate || r.commission || '8').replace(/[^\d.]/g, '')) || 8,
            monthlySales,
            soldLabel: String(r.soldLabel || formatSoldLabel(monthlySales)),
            affiliateUrl: url,
            sourcePlatform: platform,
            description: String(r.description || ''),
            images: imgs,
            sellingPoints: Array.isArray(r.sellingPoints)
              ? r.sellingPoints.map(String).filter(Boolean)
              : [`ดึงจากคลัง ${platform.toUpperCase()}`],
          };
        });
      }
    } catch {
      // fall through to CSV / URL parser
    }
  }

  // 2. CSV / TSV (RFC-4180 parser handling quoted commas, BOM, Thai & English Shopee Affiliate headers)
  const firstLine = trimmed.split(/\r?\n/, 1)[0] || '';
  if ((firstLine.includes(',') || firstLine.includes('\t')) && !firstLine.trim().startsWith('http')) {
    const sep: ',' | '\t' = firstLine.includes('\t') ? '\t' : ',';
    const allRows = parseDelimitedRows(trimmed, sep);
    if (allRows.length >= 2) {
      const headers = allRows[0].map((h) => h.replace(/^\uFEFF/, '').trim().toLowerCase());
      const idxId = headers.findIndex((h) =>
        /^(item\s*id|product\s*id|รหัสสินค้า|sku|id)$|item_id|product_id|รหัสสินค้า/.test(h),
      );
      const idxName = headers.findIndex(
        (h) =>
          !/รหัส|ลิงก์|link|url|shop|ร้านค้า/.test(h) &&
          /item\s*name|product\s*name|ชื่อสินค้า|^name$|^title$|ชื่อรายการ/.test(h),
      );
      const idxPrice = headers.findIndex((h) => /price|ราคา/.test(h));
      const idxComRate = headers.findIndex(
        (h) => /comm(ission)?\s*rate|อัตราค่าคอม|คอม.*%|commissionrate/.test(h),
      );
      const idxComFallback = headers.findIndex((h) => /comm|คอม|%/.test(h));
      const idxOfferUrl = headers.findIndex((h) =>
        /offer\s*link|affiliate|short\s*link|ลิงก์ข้อเสนอ|ลิงก์แนะนำ|ลิงก์แอฟ/.test(h),
      );
      const idxProductUrl = headers.findIndex((h) => /product\s*link|ลิงก์สินค้า|url|link|ลิงก์/.test(h));
      const idxImg = headers.findIndex((h) => /img|image|photo|cover|รูป/.test(h));
      const idxSold = headers.findIndex((h) => /sold|sales|ยอดขาย|ขายแล้ว|ขายได้|จำนวนขาย|ปริมาณการขาย/.test(h));
      const idxCategory = headers.findIndex((h) => /categor|หมวดหมู่|หมวด/.test(h));

      if (idxName >= 0 || idxOfferUrl >= 0 || idxProductUrl >= 0 || idxId >= 0) {
        return allRows.slice(1).map((cols, i) => {
          // Prefer official Affiliate short link (s.shopee / shope.ee / vt.tiktok / s.lazada) anywhere in row
          const shortAffiliateCol = cols.find((c) =>
            /^https?:\/\/(s\.shopee\.|shope\.ee\/|vt\.tiktok\.|vm\.tiktok\.|s\.lazada\.|c\.lazada\.)/i.test(c),
          );
          const offerUrl = idxOfferUrl >= 0 ? cols[idxOfferUrl] || '' : '';
          const productUrl = idxProductUrl >= 0 ? cols[idxProductUrl] || '' : '';
          const anyHttpCol = cols.find((c) => /^https?:\/\//i.test(c)) || '';
          const url = shortAffiliateCol || offerUrl || productUrl || anyHttpCol;

          const rawId = idxId >= 0 ? cols[idxId] || '' : '';
          const fallbackNameCol =
            cols.find(
              (c, ci) =>
                ci !== idxId &&
                c.length > 6 &&
                !/^https?:\/\//i.test(c) &&
                !/^[\d,.\s฿%]+$/.test(c),
            ) || `Product #${i + 1}`;
          const name = (idxName >= 0 && cols[idxName]) || fallbackNameCol;

          const priceRaw = idxPrice >= 0 ? cols[idxPrice] || '' : '';
          const price = Number(priceRaw.replace(/[^\d.]/g, '')) || 0;

          const comColIdx = idxComRate >= 0 ? idxComRate : idxComFallback;
          const comRaw = comColIdx >= 0 ? cols[comColIdx] || '' : '';
          let com = Number(comRaw.replace(/[^\d.]/g, '')) || 8;
          if (com > 0 && com < 1 && !comRaw.includes('%')) {
            com = Math.round(com * 1000) / 10;
          }

          const soldRaw = idxSold >= 0 ? cols[idxSold] || '' : '';
          const sold = parseSalesNumber(soldRaw);
          const img = idxImg >= 0 ? cols[idxImg] || '' : '';
          const platform = detectProductPlatform(url || productUrl, defaultPlatform);
          const externalProductId =
            (rawId && rawId.replace(/[^\dA-Za-z._-]/g, '')) ||
            extractExternalProductId(productUrl || url || String(i));

          const rawCat = idxCategory >= 0 ? cols[idxCategory] || '' : '';
          const inferredCat = resolveImportedCategory(name, rawCat);
          const realPoints = inferRealSellingPointsFromProduct(name, inferredCat).slice(0, 2);
          return {
            externalProductId,
            name,
            shortName: trimAtWordBoundary(name, 46),
            category: inferredCat,
            price,
            commissionRate: com,
            monthlySales: sold,
            soldLabel: soldRaw && /sold|พัน|หมื่น|แสน|ล้าน|k|m|ขาย/i.test(soldRaw) ? soldRaw : formatSoldLabel(sold),
            affiliateUrl: url,
            sourcePlatform: platform,
            description: realPoints[0] || '',
            images: img && /^https?:\/\//i.test(img) ? [img] : [],
            sellingPoints: realPoints,
          };
        });
      }
    }
  }

  // 3. Plain list of URLs or Product IDs (one or more per line)
  const rawLines = trimmed
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const lines: string[] = [];
  for (const rawLine of rawLines) {
    const urls = rawLine.match(/https?:\/\/[^\s"'<>]+/gi);
    if (urls && urls.length > 1) {
      for (const u of urls) {
        const cleaned = u.replace(/[),.;]+$/, '').trim();
        if (cleaned) lines.push(cleaned);
      }
    } else if (urls && urls.length === 1 && !/^https?:\/\//i.test(rawLine)) {
      const cleaned = urls[0].replace(/[),.;]+$/, '').trim();
      if (cleaned) lines.push(cleaned);
    } else {
      lines.push(rawLine);
    }
  }
  return lines.map((line) => {
    const platform = detectProductPlatform(line, defaultPlatform);
    const id = extractExternalProductId(line);
    const isUrl = /^https?:\/\//i.test(line);
    return {
      externalProductId: id,
      name: `สินค้า ${platform.toUpperCase()} #${id}`,
      shortName: `สินค้า ${platform.toUpperCase()} #${id}`,
      category: 'อุปกรณ์เครื่องใช้ภายในบ้าน',
      price: 199,
      commissionRate: platform === 'tiktok' ? 10 : platform === 'shopee' ? 8 : 9,
      monthlySales: 0,
      soldLabel: 'เพิ่งดึงใหม่',
      affiliateUrl: isUrl ? line : '',
      sourcePlatform: platform,
      description: `นำเข้าจาก ${platform.toUpperCase()} ID ${id}`,
      images: [],
      sellingPoints: ['พร้อมปรับชื่อและสรุปจุดขายด้วย AI'],
    };
  });
}

/**
 * Generates a portable CSV export string for the user's product catalog.
 */
export function exportProductsToCsv(products: ProductItem[]): string {
  const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const header = ['productId', 'platform', 'name', 'category', 'price', 'commissionRate', 'monthlySales', 'affiliateUrl', 'imageUrl'];
  const rows = products.map((p) => [
    p.externalProductId || p.id,
    p.sourcePlatform,
    p.name,
    p.category,
    p.price,
    p.commissionRate,
    p.monthlySales || 0,
    p.affiliateUrl,
    p.images[p.mainImageIndex] || p.images[0] || '',
  ]);
  return [header.map(esc).join(','), ...rows.map((r) => r.map(esc).join(','))].join('\n');
}

/**
 * Safe, read-only browser console snippet allowing users to extract visible
 * product cards from their own logged-in TikTok Showcase / Shopee Affiliate / Lazada tab
 * and paste the JSON straight into SellClip Studio (Web or Desktop).
 */
export const BROWSER_WAREHOUSE_EXTRACTOR_SNIPPET = `(() => {
  const host = location.hostname;
  const platform = host.includes('tiktok') ? 'tiktok' : host.includes('shopee') ? 'shopee' : host.includes('lazada') ? 'lazada' : host.includes('facebook') ? 'facebook' : 'manual';
  const cards = Array.from(document.querySelectorAll('a[href], [class*="product"], [class*="card"], [class*="item"], tr'));
  const seen = new Set();
  const items = [];
  for (const el of cards) {
    const img = el.querySelector('img')?.src || '';
    const text = (el.innerText || '').trim();
    if (!img || text.length < 8 || text.length > 500) continue;
    const href = el.href || el.querySelector('a[href]')?.href || location.href;
    const lines = text.split('\\n').map(s => s.trim()).filter(Boolean);
    const name = lines.find(l => l.length > 8 && !/^฿|^THB|^\\d+%/.test(l)) || lines[0];
    if (!name || seen.has(name)) continue;
    seen.add(name);
    const priceMatch = text.match(/(?:฿|THB)\\s*([\\d,]+(?:\\.\\d+)?)/i);
    const comMatch = text.match(/(\\d+(?:\\.\\d+)?)\\s*%/);
    items.push({
      sourcePlatform: platform,
      name: name.slice(0, 120),
      price: priceMatch ? Number(priceMatch[1].replace(/,/g, '')) : 0,
      commissionRate: comMatch ? Number(comMatch[1]) : 8,
      affiliateUrl: href,
      image: img.startsWith('http') ? img : ''
    });
    if (items.length >= 40) break;
  }
  copy(JSON.stringify(items, null, 2));
  console.log('SellClip Studio: Copied ' + items.length + ' products from ' + platform + '! Paste into SellClip Import.');
})();`;
