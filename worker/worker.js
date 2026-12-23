/**
 * أرخص سعر — API Worker
 * يجيب نتائج البحث لايف من المتاجر المصرية اللي بتتقرأ فعليًا.
 * مفيش أي تسجيل دخول ولا شراء: قراءة صفحات بحث عامة فقط.
 */

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET,OPTIONS',
  'Access-Control-Allow-Headers': 'content-type',
  'Access-Control-Max-Age': '86400',
};

const STORES = [
  { id: 'amazon', name: 'أمازون مصر', short: 'أمازون' },
  { id: 'raya', name: 'راية شوب', short: 'راية' },
  { id: 'elaraby', name: 'العربي جروب', short: 'العربي' },
  { id: 'cairocart', name: 'كايرو كارت', short: 'كايرو كارت' },
  { id: 'ehab', name: 'إيهاب جروب', short: 'إيهاب' },
  { id: 'elghazawy', name: 'الغزاوي', short: 'الغزاوي' },
  { id: 'raneen', name: 'رنين', short: 'رنين' },
  { id: 'btech', name: 'بي تك', short: 'بي تك' },
];

/* ------------------------------------------------------------------ */
/* helpers                                                             */
/* ------------------------------------------------------------------ */

function json(obj, status = 200, extra = {}) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { ...CORS, 'content-type': 'application/json; charset=utf-8', ...extra },
  });
}

async function fetchText(url, opts = {}, ms = 12000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    const res = await fetch(url, { ...opts, signal: ctrl.signal, redirect: 'follow' });
    const text = await res.text();
    return { ok: res.ok, status: res.status, text };
  } finally {
    clearTimeout(t);
  }
}

function decodeEntities(s = '') {
  return s
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)));
}

function stripTags(s = '') {
  return decodeEntities(s.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
}

/** توحيد النص العربي/اللاتيني للمقارنة */
function norm(s = '') {
  return s
    .toLowerCase()
    .replace(/[\u064B-\u0652\u0670\u0640]/g, '') // تشكيل وتطويل
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokensOf(q) {
  return norm(q)
    .split(' ')
    .filter((t) => t.length > 1 || /^\d+$/.test(t));
}

function priceOf(s = '') {
  const m = String(s).replace(/\u200f|\u200e/g, '').match(/(\d[\d,\.]*)/);
  if (!m) return null;
  const n = Number(m[1].replace(/,/g, ''));
  return Number.isFinite(n) && n > 0 ? n : null;
}

/* ------------------------------------------------------------------ */
/* connectors                                                          */
/* ------------------------------------------------------------------ */

/** أمازون مصر — قراءة صفحة البحث */
async function amazon(q) {
  const url = `https://www.amazon.eg/s?k=${encodeURIComponent(q)}`;
  const headers = {
    'User-Agent': UA,
    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
    'Accept-Language': 'ar-EG,ar;q=0.9,en-US;q=0.8,en;q=0.7',
    'Cache-Control': 'no-cache',
  };
  let text = '';
  let lastErr = '';
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt) await new Promise((r) => setTimeout(r, 900 * attempt));
    const res = await fetchText(url, { headers }, 14000);
    if (res.ok && res.text.includes('s-search-result')) {
      text = res.text;
      break;
    }
    lastErr = res.ok ? 'no results parsed' : `HTTP ${res.status}`;
  }
  if (!text) throw new Error(lastErr || 'blocked');
  const blocks = text.split('data-component-type="s-search-result"').slice(1);
  if (!blocks.length) throw new Error('no results parsed');
  const out = [];
  for (const b of blocks.slice(0, 30)) {
    const asin = (b.match(/\/dp\/([A-Z0-9]{10})/) || [])[1];
    if (!asin) continue;
    const title =
      decodeEntities((b.match(/<h2[^>]*aria-label="([^"]+)"/) || [])[1] || '') ||
      stripTags((b.match(/data-cy="title-recipe"[\s\S]*?<h2[^>]*>([\s\S]*?)<\/h2>/) || [])[1] || '');
    if (!title) continue;
    let price = null;
    let listPrice = null;
    const priceBlock = b.match(/<span class="a-price"[^>]*>[\s\S]{0,400}?<\/span><\/span>/);
    if (priceBlock) {
      const off = priceBlock[0].match(/<span class="a-offscreen">([^<]+)<\/span>/);
      if (off) price = priceOf(off[1]);
    }
    const listM = b.match(/سعر القائمه:\s*([^<"]+)/);
    if (listM) listPrice = priceOf(listM[1]);
    if (!price) continue;
    const img = (b.match(/<img[^>]*class="s-image"[^>]*src="([^"]+)"/) || [])[1] || null;
    const outOfStock = /غير متوفر|Currently unavailable|لا يمكن شراؤه/i.test(b);
    out.push({
      store: 'amazon',
      title,
      price,
      listPrice: listPrice && listPrice > price ? listPrice : null,
      currency: 'EGP',
      url: `https://www.amazon.eg/dp/${asin}`,
      image: img,
      availability: outOfStock ? 'out' : 'in',
    });
  }
  if (!out.length) throw new Error('no results parsed');
  return out;
}

/** المتاجر اللي بتدعم Magento GraphQL */
const GQL_QUERY = `query search($q: String!, $n: Int!) {
  products(search: $q, pageSize: $n) {
    total_count
    items {
      name
      sku
      url_key
      stock_status
      image { url }
      price_range {
        minimum_price {
          final_price { value currency }
          regular_price { value }
        }
      }
    }
  }
}`;

function magento(storeId, endpoint, productUrl) {
  return async (q) => {
    const res = await fetchText(
      endpoint,
      {
        method: 'POST',
        headers: {
          'User-Agent': UA,
          'Content-Type': 'application/json',
          Accept: 'application/json',
          Origin: 'https://hassanmahmoud93.github.io',
        },
        body: JSON.stringify({ query: GQL_QUERY, variables: { q, n: 24 } }),
      },
      14000
    );
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    let data;
    try {
      data = JSON.parse(res.text);
    } catch {
      throw new Error('bad json');
    }
    const items = data?.data?.products?.items;
    if (!items) throw new Error('bad payload');
    return items
      .map((it) => {
        const final = it?.price_range?.minimum_price?.final_price;
        const reg = it?.price_range?.minimum_price?.regular_price;
        const price = Number(final?.value);
        if (!Number.isFinite(price) || price <= 0) return null;
        return {
          store: storeId,
          title: it.name,
          price,
          listPrice: reg && Number(reg.value) > price ? Number(reg.value) : null,
          currency: final.currency || 'EGP',
          url: productUrl(it),
          image: it?.image?.url || null,
          availability: /IN_STOCK/i.test(it.stock_status || '') ? 'in' : 'out',
        };
      })
      .filter(Boolean);
  };
}


/** إيهاب جروب — WooCommerce Store API */
async function ehab(q) {
  const url = `https://www.ehabgroup.com/wp-json/wc/store/v1/products?search=${encodeURIComponent(q)}&per_page=24`;
  const res = await fetchText(url, { headers: { 'User-Agent': UA, Accept: 'application/json' } }, 14000);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  let items;
  try {
    items = JSON.parse(res.text);
  } catch {
    throw new Error('bad json');
  }
  if (!Array.isArray(items)) throw new Error('bad payload');
  return items
    .map((it) => {
      const p = it.prices || {};
      const div = Math.pow(10, Number(p.currency_minor_unit || 0));
      const price = Number(p.price) / div;
      const reg = Number(p.regular_price) / div;
      if (!Number.isFinite(price) || price <= 0) return null;
      return {
        store: 'ehab',
        title: it.name,
        price,
        listPrice: Number.isFinite(reg) && reg > price ? reg : null,
        currency: p.currency_code || 'EGP',
        url: it.permalink,
        image: (it.images && it.images[0] && it.images[0].src) || null,
        availability: it.is_in_stock ? 'in' : 'out',
      };
    })
    .filter(Boolean);
}

/** الغزاوي — قراءة صفحة البحث */
async function elghazawy(q) {
  const url = `https://www.elghazawy.com/ar/search?q=${encodeURIComponent(q)}`;
  const res = await fetchText(
    url,
    { headers: { 'User-Agent': UA, Accept: 'text/html,application/xhtml+xml', 'Accept-Language': 'ar-EG,ar;q=0.9' } },
    18000
  );
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const html = res.text;
  if (/<title>\s*404/i.test(html)) throw new Error('no results parsed');
  const parts = html.split('elghazawy.com/ar/product/').slice(1);
  const out = [];
  const seen = new Set();
  for (const seg of parts) {
    const hrefM = seg.match(/^(\d+\/[^"']+)/);
    const titleM = seg.match(/<p>([^<]{3,220})<\/p>/);
    const priceM = seg.match(/<h4[^>]*>\s*([\d,\.]+)\s*جنيه/);
    if (!hrefM || !titleM || !priceM) continue;
    const price = Number(priceM[1].replace(/,/g, ''));
    if (!Number.isFinite(price) || price <= 0) continue;
    const link = 'https://elghazawy.com/ar/product/' + hrefM[1];
    if (seen.has(link)) continue;
    seen.add(link);
    const img = (seg.match(/data-src="(https:\/\/elghazawy[^"]+)"/) || [])[1] || null;
    const sold = /sale-sold-label[^>]*>\s*\S/.test(seg) || /نفذت الكمية/.test(seg);
    out.push({
      store: 'elghazawy',
      title: decodeEntities(titleM[1]).trim(),
      price,
      currency: 'EGP',
      url: link,
      image: img,
      availability: sold ? 'out' : 'in',
    });
  }
  if (!out.length) throw new Error('no results parsed');
  return out.slice(0, 30);
}


/** رنين — Vertex search API بتاع الموقع */
async function raneen(q) {
  const url = `https://www.raneen.com/ar/vertex/search/query/?q=${encodeURIComponent(q)}&sort=relevance&page=0`;
  const res = await fetchText(url, { headers: { 'User-Agent': UA, Accept: 'application/json' } }, 15000);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  let j;
  try {
    j = JSON.parse(res.text);
  } catch {
    throw new Error('bad json');
  }
  const items = Array.isArray(j.products) ? j.products : [];
  if (!items.length) throw new Error('no results parsed');
  return items
    .map((p) => {
      const price = Number(p.price);
      const orig = Number(p.originalPrice);
      if (!Number.isFinite(price) || price <= 0) return null;
      return {
        store: 'raneen',
        title: p.title,
        price,
        listPrice: Number.isFinite(orig) && orig > price ? orig : null,
        currency: p.currencyCode || 'EGP',
        url: String(p.url || '').split('?')[0],
        image: p.imageUrl || null,
        availability: /IN_STOCK/i.test(p.availability || '') ? 'in' : 'out',
      };
    })
    .filter(Boolean);
}


/** بي تك — قراءة صفحة البحث (Next.js؛ أحيانًا بترجع نسخة من غير منتجات فبنعيد المحاولة) */
async function btech(q) {
  const url = `https://btech.com/ar/s?q=${encodeURIComponent(q)}`;
  const headers = {
    'User-Agent': UA,
    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Accept-Language': 'ar-EG,ar;q=0.9,en;q=0.8',
  };
  let html = '';
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt) await new Promise((r) => setTimeout(r, 800 * attempt));
    const res = await fetchText(url, { headers }, 18000);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    if (res.text.includes('product-card-title')) {
      html = res.text;
      break;
    }
  }
  if (!html) throw new Error('no results parsed');
  const segs = html.split('data-testid="product-card"').slice(1);
  const out = [];
  const seen = new Set();
  for (const seg of segs) {
    const href = (seg.match(/data-testid="product-card-link" href="([^"]+)"/) || [])[1];
    const title = (seg.match(/data-testid="product-card-title">([^<]{2,300})</) || [])[1];
    const priceRaw = (seg.match(/data-testid="current-price"[^>]*>([^<]+)</) || [])[1];
    if (!href || !title || !priceRaw) continue;
    const price = priceOf(priceRaw);
    if (!price) continue;
    const link = 'https://btech.com' + href.split('?')[0];
    if (seen.has(link)) continue;
    seen.add(link);
    const oldRaw = (seg.match(/data-testid="(?:old|regular|list)-price"[^>]*>([^<]+)</) || [])[1];
    const oldPrice = oldRaw ? priceOf(oldRaw) : null;
    const img = (seg.match(/<img[^>]+src="([^"]+)"/) || [])[1] || null;
    const sold = /نفذت الكمية|غير متوفر/.test(seg);
    out.push({
      store: 'btech',
      title: decodeEntities(title).trim(),
      price,
      listPrice: oldPrice && oldPrice > price ? oldPrice : null,
      currency: 'EGP',
      url: link,
      image: img,
      availability: sold ? 'out' : 'in',
    });
  }
  if (!out.length) throw new Error('no results parsed');
  return out.slice(0, 30);
}

const CONNECTORS = {
  amazon,
  raya: magento('raya', 'https://api-rayashop.global.ssl.fastly.net/graphql', (it) => {
    const key = it.url_key || it.sku;
    return `https://www.rayashop.com/ar/${encodeURIComponent(key)}`;
  }),
  elaraby: magento('elaraby', 'https://www.elarabygroup.com/graphql', (it) => {
    const key = it.url_key || it.sku;
    return `https://www.elarabygroup.com/ar/${encodeURIComponent(key)}`;
  }),
  cairocart: magento('cairocart', 'https://www.cairocart.com/graphql', (it) => {
    const key = it.url_key || it.sku;
    return `https://www.cairocart.com/${encodeURIComponent(key)}.html`;
  }),
  ehab,
  elghazawy,
  raneen,
  btech,
};

/* ------------------------------------------------------------------ */
/* فلترة الصلة والترتيب                                               */
/* ------------------------------------------------------------------ */

/** كلمات العلامات التجارية: عربي <-> إنجليزي */
const ALIASES = {
  'ايفون': 'iphone',
  'ابل': 'apple',
  'سامسونج': 'samsung',
  'جالاكسي': 'galaxy',
  'شاومي': 'xiaomi',
  'هونر': 'honor',
  'ريلمي': 'realme',
  'اوبو': 'oppo',
  'هواوي': 'huawei',
  'توشيبا': 'toshiba',
  'سوني': 'sony',
  'بوش': 'bosch',
  'كاندي': 'candy',
  'انديست': 'indesit',
  'اريستون': 'ariston',
  'بيكو': 'beko',
  'فريش': 'fresh',
  'تورنيدو': 'tornado',
  'زانوسي': 'zanussi',
  'شارب': 'sharp',
  'باناسونيك': 'panasonic',
  'فيليبس': 'philips',
  'ديل': 'dell',
  'لينوفو': 'lenovo',
  'اسوس': 'asus',
  'ايسر': 'acer',
  'ايباد': 'ipad',
  'ايربودز': 'airpods',
  'ماك': 'mac',
  'بلايستيشن': 'playstation',
  'غساله': 'washing',
  'ثلاجه': 'refrigerator',
  'ديب': 'deep',
  'فريزر': 'freezer',
  'بوتاجاز': 'cooker',
  'تكييف': 'air',
  'مكيف': 'air',
  'تلفزيون': 'tv',
  'لاب': 'laptop',
  'لابتوب': 'laptop',
};

/** كلمات تدل على إكسسوار مش المنتج نفسه */
const ACCESSORY = [
  'جراب', 'كفر', 'حمايه', 'واقي', 'واقى', 'زجاج', 'مقسي', 'ملصق', 'غطاء', 'كابل',
  'شاحن', 'ادابتر', 'محول', 'فيلم', 'سكرين', 'ستاند', 'حامل', 'لاصق', 'منظف',
  'متوافق', 'متوافقه', 'كييس', 'شنطه', 'شاشه', 'حامي', 'حافظه', 'حافظ', 'باج', 'wallet',
  'case', 'cover', 'protector', 'screen', 'cable', 'charger', 'adapter', 'film',
  'holder', 'stand', 'strap', 'skin', 'tempered', 'compatible', 'sleeve', 'glass', 'guard',
];

function canonTok(t) {
  return ALIASES[t] || t;
}

function analyse(items, q) {
  const qTokens = tokensOf(q);
  const qCanon = Array.from(new Set(qTokens.map(canonTok)));
  // كلمة إكسسوار موجودة في البحث نفسه مش بتتحسب إكسسوار
  const qAccTerms = ACCESSORY.filter((a) =>
    qTokens.some((t) => t === a || canonTok(t) === a || a.includes(t))
  );

  const scored = items.map((it) => {
    const titleNorm = norm(it.title);
    const titleCanon = new Set(titleNorm.split(' ').map(canonTok));
    let hit = 0;
    for (const t of qCanon) if (titleCanon.has(t) || titleNorm.includes(t)) hit++;
    const rel = qCanon.length ? hit / qCanon.length : 0;
    const acc = ACCESSORY.some((a) => !qAccTerms.includes(a) && titleNorm.includes(a));
    return { ...it, _rel: rel, _acc: acc };
  });

  // أرضية سعرية: أي حاجة أرخص بكتير من متوسط نفس البحث غالبًا إكسسوار أو قطعة غيار
  const pool = scored.filter((x) => x._rel === 1 && !x._acc).map((x) => x.price).sort((a, b) => a - b);
  const median = pool.length ? pool[Math.floor(pool.length / 2)] : 0;
  const floor = pool.length >= 4 && qAccTerms.length === 0 ? median * 0.25 : 0;
  for (const x of scored) if (!x._acc && floor && x.price < floor) x._acc = true;

  const exact = scored.filter((x) => x._rel === 1 && !x._acc);
  const noAcc = scored.filter((x) => !x._acc);
  let mode = 'exact';
  let chosen = exact;
  if (exact.length < 3) {
    chosen = noAcc.length ? noAcc : scored;
    mode = noAcc.length ? 'no-accessories' : 'all';
  }
  const results = chosen
    .sort((a, b) => a.price - b.price)
    .map(({ _rel, _acc, ...it }) => ({ ...it, rel: Math.round(_rel * 100) }));
  return { results, mode, qTokens };
}

/* ------------------------------------------------------------------ */
/* طرق الدفع والتقسيط — من صفحات المتاجر نفسها                        */
/* ------------------------------------------------------------------ */

const PAYMENTS = {
  amazon: {
    store: 'amazon',
    methods: ['بطاقات ائتمان (فيزا/ماستركارد/أمريكان إكسبريس)', 'بطاقات خصم (فيزا/ماستركارد/ميزة)', 'محافظ إلكترونية (فودافون كاش/اتصالات كاش/أورنج كاش)', 'الدفع عند الاستلام', 'بطاقات هدايا'],
    installments: {
      published: true,
      summary:
        'تقسيط بالبطاقات الائتمانية عبر 11 بنك وشريك دفع. الحد الأدنى 500 جنيه لمعظم البنوك (بنك مصر من 1000 جنيه)، وخطط من 3 لـ 48 شهر حسب البنك. الفايدة أو الرسوم الإدارية بتختلف من بنك لبنك، وفيه عروض 0% بفايدة على خطط محددة.',
      banks: [
        { bank: 'NBK', plans: '6 شهور (3.08%) · 12 و18 شهر (2.95%) · 24 و36 شهر (2.75%)', fees: '0 جنيه' },
        { bank: 'كريدي أجريكول', plans: '6 و12 شهر (2.80%) · 18 و24 و36 و48 شهر (2.50%)', fees: '0 جنيه' },
        { bank: 'التجاري وفا بنك', plans: '6 شهور 0% · 12 شهر 0% · 18 و24 و36 شهر (1.75%)', fees: '7% إداري على 6 شهور، 14% على 12 شهر' },
        { bank: 'CIB', plans: '6 شهور (11.06%) · 10 (17.72%) · 12 (18.76%) · 18 (28.11%) · 24 (37.91%) · 30 (48.14%) · 36 (58.78%)', fees: '0 جنيه' },
        { bank: 'بنك الإمارات دبي الوطني', plans: '6 (0%) · 9 (0%) · 12 (0%) · 18 (0%) · 24 (0%) · 36 (0%)', fees: '6.5% / 9% / 11.5% / 15.5% / 20% / 26.5% حسب المدة' },
        { bank: 'بنك الإسكندرية', plans: '6 (0%) · 12 (0%) · 18 (0%) · 24 (0%) · 36 (0%)', fees: '8% / 8.5% / 19% / 25% / 33% حسب المدة' },
        { bank: 'مشرق', plans: '6 (1.36%) · 12 (1.92%) · 18 (1.66%) · 24 (1.71%) · 36 (1.93%)', fees: '0 جنيه' },
        { bank: 'البنك العربي', plans: '3 (3.00%) · 6 (2.49%) · 9 (2.25%) · 12 (2.00%)', fees: '0 جنيه' },
        { bank: 'FAB', plans: '6 و12 و18 و24 و36 و48 شهر (2.95%)', fees: '0 جنيه' },
        { bank: 'HSBC', plans: '6 و12 شهر (2.70%)', fees: '0 جنيه' },
        { bank: 'QNB', plans: '6 و9 و12 شهر (2.18%) · 18 و24 (1.98%) · 30 و36 (1.81%)', fees: '0 جنيه' },
        { bank: 'بنك مصر', plans: '3 (0%) · 6 (0%) · 9 (0%) · 12 (0%) · 24 (0%) · 36 (0%)', fees: '7% / 10% / 13% / 16% / 27% / 36% حسب المدة', min: '1000 جنيه (6 شهور من 2000، 24 شهر من 3000، 36 شهر من 4000)' },
      ],
      note: 'التقسيط مش متاح على الدفع عند الاستلام ولا بطاقات الخصم. الموافقة بتاعة البنك هي اللي بتحدد.',
      source: 'https://www.amazon.eg/-/en/gp/help/customer/display.html?nodeId=202054460',
      sourceLabel: 'صفحة تقسيط البنوك على أمازون مصر',
      checkedAt: '2026-12-24',
    },
  },
  raya: {
    store: 'raya',
    methods: ['بطاقات ائتمان وخصم', 'الدفع عند الاستلام', 'تقسيط مباشر من راية (تقسيطي)'],
    installments: {
      published: true,
      summary:
        'راية شوب عندها «تقسيطي» — تقسيط مباشر موافقة خلال 30 دقيقة، وعروض بدون فوائد وبدون مقدم على فترات محددة، بالإضافة لعروض بنوك (QNB وغيرها).',
      banks: [],
      note: 'الشروط والمدة بتتغير حسب العرض والمنتج؛ راجع صفحة العرض قبل الشراء.',
      source: 'https://www.rayashop.com/ar/installment-offers/zero-interest-zero-down-payment',
      sourceLabel: 'صفحة عروض التقسيط على راية شوب',
      checkedAt: '2026-12-24',
    },
  },
  elaraby: {
    store: 'elaraby',
    methods: ['بطاقات ائتمان وخصم', 'الدفع عند الاستلام', 'تقسيط بنكي على مشتريات العربي جروب'],
    installments: {
      published: true,
      summary:
        'العربي جروب بيعلن عروض تقسيط بنكية على مشترياته (منها QNB: 6 أو 12 شهر بدون فوائد وبدون مقدم). الخطط نفسها بتتفق عليها مع البنك المُصدر للبطاقة.',
      banks: [{ bank: 'QNB', plans: '6 أو 12 شهر بدون فوائد وبدون مقدم (عرض معلن)', fees: 'حسب البنك' }],
      note: 'الأرقام دي من إعلان العرض البنكي؛ الخطة النهائية بتظهر عند الدفع.',
      source: 'https://www.qnb.com/sites/qnb/qnbegypt/document/ar/arelaraby',
      sourceLabel: 'صفحة عرض QNB للعربي جروب',
      checkedAt: '2026-12-24',
    },
  },
  cairocart: {
    store: 'cairocart',
    methods: ['بطاقات ائتمان وخصم', 'Sympl للتقسيط', 'الدفع عند الاستلام'],
    installments: {
      published: true,
      summary: 'كايرو كارت بتدعم الدفع بالتقسيط عبر Sympl (تقسيط على أقساط بدون بطاقة ائتمان).',
      banks: [],
      note: 'التفاصيل والحد الأدنى على صفحة Sympl عند كايرو كارت.',
      source: 'https://cairocart.com/en/sympl-payment',
      sourceLabel: 'صفحة Sympl على كايرو كارت',
      checkedAt: '2026-12-24',
    },
  },
  elghazawy: {
    store: 'elghazawy',
    methods: ['بطاقات ائتمان وخصم', 'الدفع عند الاستلام'],
    installments: {
      published: false,
      summary: '',
      banks: [],
      note: 'مفيش خطط تقسيط منشورة على صفحات البحث/المنتج اللي اتفحصت.',
      source: 'https://elghazawy.com/',
      sourceLabel: 'موقع الغزاوي',
      checkedAt: '2026-12-24',
    },
  },
  ehab: {
    store: 'ehab',
    methods: ['بطاقات ائتمان وخصم', 'الدفع عند الاستلام', 'تقسيط عبر valU و Forsa'],
    installments: {
      published: true,
      summary:
        'إيهاب جروب بيعرض على موقعه تقسيط عبر valU و Forsa، لكنه مش ناشر خطط تفصيلية (عدد الشهور أو الفايدة أو الرسوم) على صفحات المنتج — الخطة بتظهر عند إتمام الطلب.',
      banks: [],
      note: 'الأرقام مش منشورة على الموقع، فمفيش أرقام هنا.',
      source: 'https://www.ehabgroup.com/',
      sourceLabel: 'الصفحة الرئيسية لإيهاب جروب',
      checkedAt: '2026-12-24',
    },
  },
  raneen: {
    store: 'raneen',
    methods: ['بطاقات ائتمان وخصم', 'الدفع عند الاستلام'],
    installments: {
      published: false,
      summary: '',
      banks: [],
      note: 'مفيش خطط تقسيط منشورة على صفحات البحث/المنتج اللي اتفحصت.',
      source: 'https://www.raneen.com/',
      sourceLabel: 'موقع رنين',
      checkedAt: '2026-12-24',
    },
  },
  btech: {
    store: 'btech',
    methods: ['بطاقات ائتمان وخصم', 'الدفع عند الاستلام', 'تقسيط بنكي'],
    installments: {
      published: false,
      summary: '',
      banks: [],
      note: 'خطط التقسيط بتظهر على صفحة المنتج/الدفع في بي تك حسب البنك؛ التطبيق لسه بيجيبها من صفحة المنتج نفسها.',
      source: 'https://btech.com/',
      sourceLabel: 'موقع بي تك',
      checkedAt: '2026-12-24',
    },
  },
};

/* ------------------------------------------------------------------ */
/* routes                                                              */
/* ------------------------------------------------------------------ */

export default {
  async fetch(request) {
    const url = new URL(request.url);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });

    if (url.pathname === '/' || url.pathname === '/health') {
      return json({ ok: true, stores: STORES.map((s) => s.id), time: new Date().toISOString() });
    }








    if (url.pathname === '/payments') {
      return json({ stores: STORES, payments: PAYMENTS });
    }

    if (url.pathname === '/search') {
      const q = (url.searchParams.get('q') || '').trim().slice(0, 120);
      if (q.length < 2) return json({ error: 'اكتب كلمة بحث أطول' }, 400);

      const cacheKey = new Request(
        `https://as3ar.cache/v8/search?q=${encodeURIComponent(norm(q))}`,
        { method: 'GET' }
      );
      try {
        const hit = await caches.default.match(cacheKey);
        if (hit) {
          const body = await hit.text();
          return new Response(body, {
            headers: { ...CORS, 'content-type': 'application/json; charset=utf-8', 'x-cache': 'hit' },
          });
        }
      } catch {}

      const started = Date.now();
      const settled = await Promise.allSettled(
        STORES.map(async (s) => {
          const fn = CONNECTORS[s.id];
          const t0 = Date.now();
          const items = await fn(q);
          return { id: s.id, items, ms: Date.now() - t0 };
        })
      );

      const stores = [];
      let all = [];
      settled.forEach((r, i) => {
        const s = STORES[i];
        if (r.status === 'fulfilled') {
          const items = r.value.items;
          stores.push({
            id: s.id,
            name: s.name,
            short: s.short,
            ok: true,
            count: items.length,
            ms: r.value.ms,
          });
          all = all.concat(items);
        } else {
          const msg = String(r.reason?.message || r.reason || 'error');
          stores.push({
            id: s.id,
            name: s.name,
            short: s.short,
            ok: false,
            error: /abort/i.test(msg) ? 'timeout' : msg,
          });
        }
      });

      // فلترة الصلة: كل كلمة من البحث في اسم المنتج + استبعاد الإكسسوارات
      const { results, mode } = analyse(all, q);

      const cheapest = results.length ? results[0] : null;
      const payload = {
        query: q,
        stores,
        mode,
        results: results.slice(0, 60),
        cheapest: cheapest
          ? { price: cheapest.price, store: cheapest.store, title: cheapest.title, url: cheapest.url }
          : null,
        ms: Date.now() - started,
        fetchedAt: new Date().toISOString(),
      };

      const body = JSON.stringify(payload);
      const res = new Response(body, {
        headers: { ...CORS, 'content-type': 'application/json; charset=utf-8', 'x-cache': 'miss' },
      });
      try {
        const toCache = new Response(body, {
          headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'max-age=600' },
        });
        await caches.default.put(cacheKey, toCache);
      } catch {}
      return res;
    }

    return json({ error: 'not found' }, 404);
  },
};
