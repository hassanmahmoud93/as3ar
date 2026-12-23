/* أرخص سعر — منطق الواجهة */
(function () {
  'use strict';

  // عنوان الـ Worker (بيتغير بعد النشر)
  var API = window.AS3AR_API || 'https://as3ar-api.workers.dev';

  var state = {
    query: '',
    data: null,
    payments: null,
    stores: [],
    sort: 'price',
    inStockOnly: false,
    storeFilter: null,
  };

  var $ = function (id) { return document.getElementById(id); };

  function fmt(n) {
    if (n == null || !isFinite(n)) return '—';
    var s = Math.round(n * 100) / 100;
    var parts = String(s).split('.');
    parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    return parts.join('.');
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function storeName(id) {
    var s = state.stores.find(function (x) { return x.id === id; });
    return s ? s.name : id;
  }

  /* ---------------- data ---------------- */

  function loadPayments() {
    return fetch(API + '/payments')
      .then(function (r) { return r.json(); })
      .then(function (d) {
        state.payments = d.payments || {};
        state.stores = d.stores || [];
        $('storeListFoot').textContent = state.stores.map(function (s) { return s.name; }).join(' · ');
      })
      .catch(function () {
        $('storeListFoot').textContent = 'أمازون مصر · راية شوب · العربي جروب · كايرو كارت';
      });
  }

  function search(q) {
    q = (q || '').trim();
    if (q.length < 2) return;
    state.query = q;
    $('q').value = q;
    $('intro').hidden = true;
    $('toolbar').hidden = true;
    $('cheapest').hidden = true;
    $('empty').hidden = true;
    $('results').innerHTML = skeletons();
    $('storeStatus').innerHTML = '<span class="pill"><span class="dot"></span>بندوّر في المتاجر…</span>';
    history.replaceState(null, '', '?q=' + encodeURIComponent(q));
    try { localStorage.setItem('as3ar.last', q); } catch (e) {}

    fetch(API + '/search?q=' + encodeURIComponent(q))
      .then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      })
      .then(function (d) {
        state.data = d;
        state.storeFilter = null;
        render();
      })
      .catch(function () {
        $('results').innerHTML = '';
        $('storeStatus').innerHTML = '';
        showEmpty('مش قادر أوصل لخدمة البحث', 'جرّب تاني بعد شوية. لو المشكلة مستمرة يبقى السيرفر مش متاح دلوقتي.');
      });
  }

  function skeletons() {
    var out = '';
    for (var i = 0; i < 4; i++) {
      out += '<div class="skel"><div class="b b1"></div><div><div class="b b2"></div><div class="b b3"></div><div class="b b4"></div></div></div>';
    }
    return out;
  }

  function showEmpty(title, body) {
    $('empty').hidden = false;
    $('empty').innerHTML = '<strong>' + esc(title) + '</strong>' + esc(body);
  }

  /* ---------------- render ---------------- */

  function render() {
    var d = state.data;
    if (!d) return;

    // حالة المتاجر
    $('storeStatus').innerHTML = d.stores
      .map(function (s) {
        if (s.ok) {
          return '<span class="pill" title="' + esc(s.count + ' نتيجة') + '"><span class="dot"></span>' + esc(s.short) + ' (' + s.count + ')</span>';
        }
        return '<span class="pill bad" title="' + esc(errorText(s.error)) + '"><span class="dot"></span>' + esc(s.short) + ': مش متاح دلوقتي</span>';
      })
      .join('');

    // أرخص سعر
    if (d.cheapest) {
      var c = d.cheapest;
      $('cheapest').hidden = false;
      $('cheapest').innerHTML =
        '<div class="label">أرخص سعر لقيته</div>' +
        '<div class="price">' + fmt(c.price) + ' <small>ج.م</small></div>' +
        '<div class="store">في ' + esc(storeName(c.store)) + '</div>' +
        '<div class="title">' + esc(c.title) + '</div>' +
        '<a href="' + esc(c.url) + '" target="_blank" rel="noopener nofollow">افتح المنتج عند المتجر ↗</a>';
    }

    $('toolbar').hidden = false;

    // فلتر المتاجر
    var present = {};
    d.results.forEach(function (r) { present[r.store] = (present[r.store] || 0) + 1; });
    var chips = d.stores
      .filter(function (s) { return s.ok; })
      .map(function (s) {
        var on = state.storeFilter === s.id ? ' on' : '';
        return '<button type="button" data-store="' + s.id + '" class="' + on.trim() + '">' + esc(s.short) + ' (' + (present[s.id] || 0) + ')</button>';
      });
    if (state.storeFilter) chips.unshift('<button type="button" data-store="" class="">كل المتاجر</button>');
    $('storeFilter').innerHTML = chips.join('');

    renderResults();
  }

  function errorText(e) {
    if (!e) return 'خطأ غير معروف';
    if (/timeout|abort/i.test(e)) return 'المتجر مبيردّش بسرعة';
    if (/503|429|403|401|520|521/.test(e)) return 'المتجر رافض الطلبات دلوقتي (حماية من البوتات)';
    return e;
  }

  function renderResults() {
    var d = state.data;
    var items = d.results.slice();
    if (state.storeFilter) items = items.filter(function (r) { return r.store === state.storeFilter; });
    if (state.inStockOnly) items = items.filter(function (r) { return r.availability === 'in'; });

    if (state.sort === 'priceDesc') items.sort(function (a, b) { return b.price - a.price; });
    else if (state.sort === 'rel') items.sort(function (a, b) { return (b.rel || 0) - (a.rel || 0) || a.price - b.price; });
    else items.sort(function (a, b) { return a.price - b.price; });

    var okStores = d.stores.filter(function (s) { return s.ok; }).length;
    var modeNote = d.mode === 'exact' ? 'نتايج مطابقة للي كتبته' : d.mode === 'no-accessories' ? 'استبعدنا الإكسسوارات' : 'أوسع نتائج ممكنة';
    $('resultMeta').textContent = items.length + ' نتيجة من ' + okStores + ' متجر · ' + modeNote + ' · اتقرأت ' + timeAgo(d.fetchedAt);

    var bestPrice = items.length ? Math.min.apply(null, items.map(function (i) { return i.price; })) : null;

    $('results').innerHTML = items
      .map(function (r, idx) {
        var best = r.price === bestPrice;
        var img = r.image
          ? '<img class="thumb" src="' + esc(r.image) + '" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.style.visibility=\'hidden\'" />'
          : '<div class="thumb-ph">مفيش صورة</div>';
        var was = r.listPrice ? '<span class="was">' + fmt(r.listPrice) + '</span>' : '';
        var avail = r.availability === 'in'
          ? '<span class="avail in">متوفر</span>'
          : r.availability === 'out' ? '<span class="avail out">غير متوفر</span>' : '';
        return (
          '<article class="card' + (best ? ' best' : '') + '">' +
            img +
            '<div class="card-main">' +
              '<div class="card-top">' +
                '<span class="store-pill">' + esc(storeName(r.store)) + '</span>' +
                avail +
                (best ? '<span class="avail in">الأرخص</span>' : '') +
              '</div>' +
              '<h3>' + esc(r.title) + '</h3>' +
              '<div class="price-row"><span class="price">' + fmt(r.price) + ' <small>ج.م</small></span>' + was + '</div>' +
              '<div class="actions">' +
                '<a class="btn primary" href="' + esc(r.url) + '" target="_blank" rel="noopener nofollow">افتح المنتج ↗</a>' +
                '<button type="button" class="btn" data-pay="' + esc(r.store) + '">طرق الدفع والتقسيط</button>' +
              '</div>' +
            '</div>' +
          '</article>'
        );
      })
      .join('');

    if (!items.length) {
      var failed = d.stores.filter(function (s) { return !s.ok; });
      showEmpty(
        'مفيش نتايج للبحث ده',
        failed.length ? 'المتاجر دي مش متاحة دلوقتي: ' + failed.map(function (s) { return s.short; }).join('، ') + '. جرّب كلمة أبسط أو ابعد عن الماركة.' : 'جرّب تكتب اسم المنتج بشكل أبسط، أو بالموديل بدل الوصف.'
      );
    } else {
      $('empty').hidden = true;
    }
  }

  function timeAgo(iso) {
    var t = Date.parse(iso || '');
    if (!t) return 'الآن';
    var s = Math.max(0, Math.round((Date.now() - t) / 1000));
    if (s < 60) return 'دلوقتي';
    if (s < 3600) return 'من ' + Math.round(s / 60) + ' دقيقة';
    return 'من ' + Math.round(s / 3600) + ' ساعة';
  }

  /* ---------------- payments sheet ---------------- */

  function openPayments(storeId) {
    var p = state.payments && state.payments[storeId];
    var name = storeName(storeId);
    var html = '<h3 id="sheetTitle">' + esc(name) + ' — طرق الدفع والتقسيط</h3>';

    if (!p) {
      html += '<p class="none">مفيش بيانات دفع محفوظة للمتجر ده.</p>';
    } else {
      html += '<p class="sub">اللي المتجر نفسه نشره، مش تقديرات مننا.</p>';
      if (p.methods && p.methods.length) {
        html += '<h4>طرق الدفع</h4><div class="mchips">' +
          p.methods.map(function (m) { return '<span>' + esc(m) + '</span>'; }).join('') + '</div>';
      }
      var inst = p.installments || {};
      html += '<h4>التقسيط</h4>';
      if (inst.published) {
        html += '<p style="font-size:13.5px;margin:0 0 8px">' + esc(inst.summary || '') + '</p>';
        if (inst.banks && inst.banks.length) {
          html += '<table class="banks"><thead><tr><th>البنك</th><th>الخطط</th><th>الرسوم / الحد الأدنى</th></tr></thead><tbody>' +
            inst.banks.map(function (b) {
              return '<tr><td><strong>' + esc(b.bank) + '</strong></td><td>' + esc(b.plans) + '</td><td>' + esc(b.fees || '—') + (b.min ? '<br><span style="color:#64748b">' + esc(b.min) + '</span>' : '') + '</td></tr>';
            }).join('') + '</tbody></table>';
        }
        if (inst.note) html += '<div class="note">' + esc(inst.note) + '</div>';
        if (inst.source) {
          html += '<p class="src">المصدر: <a href="' + esc(inst.source) + '" target="_blank" rel="noopener nofollow">' + esc(inst.sourceLabel || 'صفحة المتجر') + '</a>' +
            (inst.checkedAt ? ' · آخر تحقق: ' + esc(inst.checkedAt) : '') + '</p>';
        }
      } else {
        html += '<p class="none">المتجر مش ناشر خطط تقسيط.</p>';
      }
    }

    $('sheetContent').innerHTML = html;
    $('sheet').hidden = false;
    document.body.style.overflow = 'hidden';
  }

  function closeSheet() {
    $('sheet').hidden = true;
    document.body.style.overflow = '';
  }

  /* ---------------- events ---------------- */

  document.addEventListener('click', function (e) {
    var t = e.target;
    if (t.closest('[data-close]')) { closeSheet(); return; }
    var pay = t.closest('[data-pay]');
    if (pay) { openPayments(pay.getAttribute('data-pay')); return; }
    var chip = t.closest('#storeFilter button');
    if (chip) {
      var id = chip.getAttribute('data-store');
      state.storeFilter = id || null;
      render();
      return;
    }
    var ex = t.closest('#examples button');
    if (ex) { search(ex.getAttribute('data-q')); return; }
  });

  $('searchForm').addEventListener('submit', function (e) {
    e.preventDefault();
    search($('q').value);
  });

  $('sort').addEventListener('change', function (e) {
    state.sort = e.target.value;
    renderResults();
  });

  $('inStockOnly').addEventListener('change', function (e) {
    state.inStockOnly = e.target.checked;
    renderResults();
  });

  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') closeSheet();
  });

  /* ---------------- boot ---------------- */

  loadPayments().then(function () {
    var params = new URLSearchParams(location.search);
    var q = params.get('q');
    if (!q) { try { q = localStorage.getItem('as3ar.last'); } catch (err) {} }
    if (q) search(q);
  });
})();
