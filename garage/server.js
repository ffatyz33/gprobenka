// Рабочая версия: данные на сервере (Supabase), вход через Telegram, админка для владельца.
// Подключается после основного скрипта и подменяет хранение данных.

const CFG = window.GW_CONFIG || {};
let isAdmin = false;
const PH = {};            // кэш фото: id -> dataURL
const ADMIN = { clients: [], bundle: null };

// ---------- запросы к серверу ----------
async function api(action, payload = {}) {
  if (!CFG.url || !CFG.key) throw new Error('Сервер не настроен');
  const r = await fetch(CFG.url.replace(/\/$/, '') + '/rest/v1/rpc/api', {
    method: 'POST',
    // новый ключ Supabase (sb_publishable_…) отправляется только в apikey, старый (JWT) ещё и в Authorization
    headers: Object.assign({ 'Content-Type': 'application/json', apikey: CFG.key }, CFG.key.startsWith('eyJ') ? { Authorization: 'Bearer ' + CFG.key } : {}),
    body: JSON.stringify({ init_data: (tg && tg.initData) || '', action, payload }),
  });
  const txt = await r.text();
  let data = null; try { data = JSON.parse(txt); } catch (e) {}
  if (!r.ok) {
    const msg = (data && (data.message || data.hint)) || txt || ('Ошибка ' + r.status);
    const human = { not_admin: 'Нет доступа', bad_signature: 'Telegram не подтвердил вход', expired: 'Сессия устарела, перезапустите приложение',
      no_bot_token: 'На сервере не указан токен бота', car_taken: 'Эта машина уже привязана к другому аккаунту' }[msg];
    if (/could not find the function|schema cache/i.test(msg)) throw new Error('база ещё не создана: в Supabase не запущен файл setup.sql');
    throw new Error(human || msg);
  }
  return data;
}

// ---------- данные с сервера в приложение ----------
const fmtDate = ms => new Date(ms).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });
const fmtDateTime = ms => fmtDate(ms) + ', ' + new Date(ms).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
// отметка этапа: дата и время
const stamp = () => { const d = new Date(); return d.getDate() + ' ' + d.toLocaleDateString('ru-RU', { month: 'short' }).replace('.', '') + ', ' + d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }); };
function mapOrder(o) {
  const steps = (SERVICES[o.service] || { steps: [] }).steps;
  return { id: o.id, car: o.car, service: o.service, status: o.status, km: o.km || 0, done: o.done || [], note: o.note, tg_id: o.tg_id,
    date: fmtDateTime(o.created), created: o.created,
    photos: steps.map((_, i) => ((o.photos || {})[i] || []).map(id => ({ id }))) };
}
function normCar(c) { c.notes = c.notes || []; c.maint = c.maint || {}; c.kmLog = c.kmLog || []; c.g = c.g || 'g3'; if (PH[c.photoId]) c.photoData = PH[c.photoId]; return c; }
function applyBundle(b) {
  isAdmin = !!b.isAdmin;
  const cl = b.client || {};
  const loy = (cl.data && cl.data.loyalty) || { points: 0, visits: 0, num: String(cl.tg_id || '').slice(-8).replace(/(\d{4})(\d{4})/, '$1 $2') };
  applyData({ client: { first: cl.first || '', last: cl.last || '', phone: cl.phone || '', tgId: cl.tg_id }, cars: (b.cars || []).map(normCar), orders: (b.orders || []).map(mapOrder), loyalty: loy });
  mode = 'full';
  user = { client: CLIENT, cars: CARS, orders: ORDERS, loyalty: LOYALTY };
}

// ---------- фото ----------
async function fetchPhotos(ids) {
  const need = [...new Set(ids)].filter(id => id && !PH[id]);
  for (let i = 0; i < need.length; i += 6) {
    const part = await api('photos', { ids: need.slice(i, i + 6) }).catch(() => ({}));
    Object.assign(PH, part);
  }
}
async function loadPhotos(cars) {
  await fetchPhotos(cars.map(c => c.photoId));
  cars.forEach(c => { if (PH[c.photoId]) c.photoData = PH[c.photoId]; });
}
function fillPhotos(root) {
  const els = [...(root || document).querySelectorAll('[data-pid]')];
  const paint = () => els.forEach(el => { const d = PH[el.dataset.pid]; if (d && !el.dataset.done) { el.style.backgroundImage = 'url(' + d + ')'; el.dataset.done = 1; el.classList.add('loaded'); } });
  paint();
  fetchPhotos(els.map(e => e.dataset.pid)).then(paint);
}
function pickPhotos(multi, done) {
  const inp = document.createElement('input');
  inp.type = 'file'; inp.accept = 'image/*'; inp.multiple = !!multi;
  inp.onchange = async () => {
    const out = [];
    for (const f of inp.files) out.push(await shrink(f, 1100, 0.66));
    if (out.length) done(out);
  };
  inp.click();
}
function shrink(f, max, q) {
  return new Promise(res => {
    const img = new Image(), url = URL.createObjectURL(f);
    img.onload = () => {
      const k = Math.min(1, max / Math.max(img.width, img.height));
      const cv = document.createElement('canvas'); cv.width = Math.round(img.width * k); cv.height = Math.round(img.height * k);
      const cx = cv.getContext('2d'); cx.fillStyle = '#1a2120'; cx.fillRect(0, 0, cv.width, cv.height); cx.drawImage(img, 0, 0, cv.width, cv.height);
      URL.revokeObjectURL(url); res(cv.toDataURL('image/jpeg', q));
    };
    img.onerror = () => res(null);
    img.src = url;
  }).then(x => x);
}

// ---------- сохранение (подменяет облако Telegram) ----------
let saveTimer = null, savePromise = Promise.resolve();
function payloadAll() {
  return { client: { first: CLIENT.first, last: CLIENT.last, phone: CLIENT.phone, data: { loyalty: LOYALTY } },
    cars: CARS.map((c, i) => { const x = { ...c, order: i }; delete x.photoData; return x; }) };
}
function saveNow() {
  clearTimeout(saveTimer);
  savePromise = savePromise.then(() => api('save_all', payloadAll()))
    .then(() => { saveStatus.t = Date.now(); saveStatus.err = null; })
    .catch(e => { saveStatus.err = e.message; toast('Не сохранилось: ' + e.message); });
  return savePromise;
}
function persist() {
  if (mode !== 'full') return Promise.resolve();
  clearTimeout(saveTimer);
  return new Promise(res => { saveTimer = setTimeout(() => saveNow().then(res), 500); });
}
function savePhoto(c) {
  if (mode !== 'full' || !c.photoData) return;
  const data = c.photoData;
  saveNow().then(() => api('car_photo', { car_id: c.id, data }))
    .then(r => { c.photoId = r.id; PH[r.id] = data; saveStatus.t = Date.now(); })
    .catch(e => toast('Фото не загрузилось: ' + e.message));
}

// ---------- мелкое уведомление ----------
function toast(text) {
  let t = $('toast');
  if (!t) { document.body.insertAdjacentHTML('beforeend', '<div id="toast" class="toast"></div>'); t = $('toast'); }
  t.textContent = text; t.classList.add('on');
  clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('on'), 3200);
}

// ---------- экраны: загрузка, ошибка, админка ----------
document.head.insertAdjacentHTML('beforeend', `<style>
  .boot { min-height: 100vh; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 14px; text-align: center; padding: 0 20px; }
  .boot .dotsrow { display: flex; gap: 6px; } .boot .dotsrow i { width: 7px; height: 7px; border-radius: 50%; background: var(--acc); animation: blink 1.2s infinite; }
  .boot .dotsrow i:nth-child(2) { animation-delay: .2s; } .boot .dotsrow i:nth-child(3) { animation-delay: .4s; }
  .toast { position: fixed; left: 16px; right: 16px; bottom: calc(var(--tabh) + 12px); z-index: 80; background: #2a1512; border: 1px solid rgba(255,75,62,.4); color: #ffd9d4;
    border-radius: 14px; padding: 12px 14px; font-size: 14px; transform: translateY(30px); opacity: 0; pointer-events: none; transition: transform .5s var(--spring), opacity .3s; }
  .toast.on { transform: none; opacity: 1; }
  .ph[data-pid], .aph[data-pid] { background: #1a2120 center / cover no-repeat; }
  .ph[data-pid]:not(.loaded)::after, .aph[data-pid]:not(.loaded)::after { content: ""; position: absolute; inset: 0; background: linear-gradient(100deg, transparent 30%, rgba(255,255,255,.06) 50%, transparent 70%); animation: shine 1.4s infinite; }
  .ac-row { display: flex; align-items: center; gap: 12px; padding: 14px 0; cursor: pointer; }
  .ac-row + .ac-row { border-top: 1px solid var(--line); }
  .ac-main { flex: 1; min-width: 0; }
  .ac-name { font-weight: 500; font-size: 16px; }
  .ac-sub { color: var(--hint); font-size: 13px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .ac-badge { min-width: 24px; height: 24px; border-radius: 12px; background: var(--acc); color: var(--acc-ink); display: flex; align-items: center; justify-content: center; font-family: "Space Mono", monospace; font-size: 12px; padding: 0 7px; }
  .a-list { background: var(--s1); border-radius: 18px; padding: 0 16px; }
  .a-stage { background: var(--s1); border-radius: 16px; padding: 14px 16px; margin-bottom: 8px; border: 1px solid transparent; }
  .a-stage.cur { border-color: rgba(212,255,26,.45); }
  .a-stage.done .st-name { color: var(--acc); }
  .a-photos { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 10px; }
  .aph { width: 64px; height: 64px; border-radius: 10px; position: relative; overflow: hidden; cursor: pointer; }
  .a-mt-row { padding: 9px 0; border-top: 1px solid var(--line); }
  .a-mt-row:first-of-type { border-top: 0; }
  .aph-x { position: absolute; top: 3px; right: 3px; width: 22px; height: 22px; border-radius: 50%; border: 0; background: rgba(0,0,0,.65); color: #fff; font-size: 15px; line-height: 1; cursor: pointer; z-index: 2; }
  .aph.add { border: 1px dashed var(--dim); display: flex; align-items: center; justify-content: center; color: var(--acc); font-size: 22px; background: none; }
  .a-actions { display: grid; gap: 8px; margin-top: 18px; }
  .a-actions .btn.danger { background: none; color: var(--red); border: 1px solid rgba(255,75,62,.35); }
  .a-tel { color: var(--acc); text-decoration: none; }
</style>`);
document.body.insertAdjacentHTML('afterbegin', `
<section class="screen" id="s-boot"><div class="boot"><div class="brand">GHOSTWORKS</div><div class="dotsrow"><i></i><i></i><i></i></div><div class="sub" id="bootMsg">Загружаем ваши данные</div><button class="btn ghost press" id="bootRetry" style="display:none;width:auto;padding:14px 22px">Повторить</button></div></section>
<section class="screen" id="s-admin">
  <div class="top"><button class="back press" data-back>← НАЗАД</button><div class="mono">Админка</div></div>
  <div class="row"><div class="h1">Клиенты</div><button class="link press" id="aRefresh">Обновить</button></div>
  <input class="field" id="aSearch" placeholder="Имя, телефон или госномер" style="margin:14px 0" autocomplete="off">
  <div id="aList"></div>
</section>
<section class="screen" id="s-aclient">
  <div class="top"><button class="back press" data-back>← НАЗАД</button><div class="mono">Клиент</div></div>
  <div id="acBody"></div>
</section>
<section class="screen" id="s-aorder">
  <div class="top"><button class="back press" data-back>← НАЗАД</button><div class="mono" id="aoNum">Заказ</div></div>
  <div id="aoBody"></div>
</section>`);
$('bootRetry').onclick = () => boot();
SUBS.admin = 'tab/profile';
DEPTH_EXTRA = { admin: 2, aclient: 3, aorder: 4, boot: 0 };
STAG.admin = '#s-admin .h1, #s-admin .field, #aList .ac-row';
STAG.aclient = '#acBody > *';
STAG.aorder = '#aoBody > *';

// ---------- кабинет ----------
const _renderProfile = renderProfile;
renderProfile = function () {
  _renderProfile();
  $('mePhone').innerHTML = esc(CLIENT.phone) + '<br><span style="color:' + (saveStatus.err ? 'var(--red)' : 'var(--hint)') + '">' +
    (saveStatus.err ? 'Ошибка сохранения: ' + esc(saveStatus.err) : saveStatus.t ? 'Сохранено на сервере в ' + new Date(saveStatus.t).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }) : 'Данные на сервере') + '</span>';
  let row = $('adminRow');
  if (!row) {
    document.querySelector('#s-profile .list').insertAdjacentHTML('afterbegin', '<div class="item press" id="adminRow" data-go="admin"><span style="color:var(--acc)">Админка</span><span class="val">→</span></div>');
    row = $('adminRow');
  }
  row.style.display = isAdmin ? '' : 'none';
  $('logout').closest('.list').style.display = 'none';
  $('delWrap').style.display = '';
};
$('delAcc').onclick = () => {
  haptic('medium');
  openSheet('<h3>Удалить аккаунт?</h3><p>Профиль, машины, пробег, история замен и фото удалятся с сервера. Регистрацию придётся пройти заново</p>' +
    '<button class="btn acc press" id="delYes" style="background:var(--red);color:#fff">Удалить</button><button class="btn ghost press" id="delNo">Отмена</button>');
  $('delNo').onclick = closeSheet;
  $('delYes').onclick = async () => {
    try { await api('delete_me'); closeSheet(); resetOb('full'); boot(); } catch (e) { toast(e.message); }
  };
};

// ---------- клиент: вкладка «В работе» ----------
const _renderWork = renderWork;
renderWork = function () {
  const list = ORDERS.filter(o => o.status === 'work' || o.status === 'wait');
  if (!list.length) return _renderWork();
  $('workBody').innerHTML = '<div class="h1">Машины у нас</div><div class="sub" style="margin-bottom:18px">Нажмите на машину, чтобы посмотреть этапы и фото</div>' +
    list.map(o => o.status === 'work' ? workCard(o) :
      '<div class="card press" data-o="' + o.id + '"><div class="card-head"><div><div class="t-strong" style="font-size:19px">' + esc((carById(o.car) || {}).name || '') + '</div>' +
      '<div class="plate">' + esc((carById(o.car) || {}).plate || '') + '</div></div>' + chip('wait') + '</div>' +
      '<div class="row" style="margin-top:16px"><span class="t-strong">' + SERVICES[o.service].name + '</span><span class="mono">ждём машину</span></div></div>').join('');
};

// ---------- клиент: заказ с настоящими фото ----------
renderOrder = function (id, src) {
  const o = (src || ORDERS).find(x => x.id == id); if (!o || !STATUS[o.status]) return false;
  const svc = SERVICES[o.service], car = (src ? (ADMIN.bundle.cars || []) : CARS).find(c => c.id === o.car) || { name: '', plate: '' }, p = progress(o);
  $('o-num').textContent = 'Заказ № ' + o.id;
  $('o-chip').innerHTML = chip(o.status).replace('class="chip', 'class="pop chip');
  $('o-service').textContent = svc.name;
  $('o-car').textContent = car.name + ' · ' + car.plate + ' · ' + o.date;
  $('o-step').textContent = o.status === 'wait' ? '0 / ' + p.total : (o.status === 'done' ? p.total : p.n + 1) + ' / ' + p.total;
  $('o-km').dataset.count = o.km; $('o-km').textContent = '0';
  $('tl').innerHTML = svc.steps.map((s, i) => {
    const state = o.status === 'done' || i < o.done.length ? 'done' : (o.status === 'work' && i === o.done.length ? 'cur' : 'todo');
    const time = state === 'done' ? o.done[i] : state === 'cur' ? 'сейчас' : '';
    const ph = (o.photos[i] || []).map((f, k) => '<div class="ph press" data-pid="' + f.id + '" data-s="' + i + '" data-k="' + k + '"></div>').join('');
    return '<div class="st ' + state + '"><div class="dot"></div>' +
      '<div class="st-head"><div class="st-name">' + s[0] + '</div><div class="mono">' + time + '</div></div>' +
      (state !== 'todo' ? '<div class="st-note">' + s[1] + (state === 'cur' && s[2] && !(o.photos[i] || []).length ? '. Фото появятся после этапа' : '') + '</div>' : '') +
      (ph ? '<div class="photos">' + ph + '</div>' : '') + '</div>';
  }).join('');
  document.querySelectorAll('#tl .ph').forEach(el => el.onclick = () => openViewer(o, +el.dataset.s, +el.dataset.k));
  fillPhotos($('tl'));
  return true;
};
paintViewer = function () {
  const f = vList[vIdx];
  if (f.id) {
    V().className = 'v-img';
    const d = PH[f.id];
    V().style.background = d ? '#000 center / contain no-repeat url(' + d + ')' : '#111';
    if (!d) fetchPhotos([f.id]).then(() => { if (vList[vIdx] === f) paintViewer(); });
    $('v-name').textContent = '';
  } else { V().style.background = ''; V().className = 'v-img ' + f.g; $('v-name').textContent = f.n + '.JPG'; }
  $('v-title').textContent = vTitle; $('v-count').textContent = (vIdx + 1) + '/' + vList.length;
};

// ---------- регистрация и новая машина через сервер ----------
const _obNext = $('obNext').onclick;
$('obNext').onclick = async () => {
  const lastStep = ob.step === obSteps().length - 1;
  if (!lastStep) return _obNext();
  saveOb();
  const btn = $('obNext'); btn.disabled = true; const label = btn.textContent; btn.textContent = 'Сохраняем…';
  try {
    if (obAdd) {
      const c = carFromOb('c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5));
      CARS.push(c); await saveNow(); savePhoto(c);
      obAdd = false; carSel = c.id; notify('success'); location.hash = 'tab/car';
    } else {
      const c = carFromOb('c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5));
      const photo = c.photoData; delete c.photoData;
      const b = await api('register', { client: { first: ob.first, last: ob.last, phone: ob.phone, data: {} }, cars: [c] });
      applyBundle(b);
      if (photo) { CARS[0].photoData = photo; savePhoto(CARS[0]); }
      saveStatus.t = Date.now(); notify('success'); location.hash = 'tab/car';
    }
  } catch (e) { toast(e.message); }
  btn.disabled = false; btn.textContent = label;
};

// ---------- админка ----------
async function renderAdmin() {
  $('aList').innerHTML = '<div class="sub">Загружаем клиентов…</div>';
  try { ADMIN.clients = await api('admin_clients'); } catch (e) { $('aList').innerHTML = '<div class="sub">' + esc(e.message) + '</div>'; return; }
  paintClients();
  show('admin', '');
}
function paintClients() {
  const q = ($('aSearch').value || '').trim().toLowerCase();
  const list = ADMIN.clients.filter(c => !q || [c.first, c.last, c.phone, ...c.cars.map(x => x.name + ' ' + x.plate)].join(' ').toLowerCase().includes(q));
  $('aList').innerHTML = list.length ? '<div class="a-list">' + list.map(c =>
    '<div class="ac-row press" data-ac="' + c.tg_id + '"><div class="ava" style="width:42px;height:42px;font-size:16px">' + esc(((c.first || ' ')[0] + (c.last || ' ')[0]).toUpperCase()) + '</div>' +
    '<div class="ac-main"><div class="ac-name">' + esc((c.first || '') + ' ' + (c.last || '')) + '</div>' +
    '<div class="ac-sub">' + esc(c.phone || '') + ' · ' + esc(c.cars.map(x => x.name + ' ' + (x.plate || '')).join(', ') || 'без машины') + '</div></div>' +
    (c.active ? '<div class="ac-badge">' + c.active + '</div>' : '<span class="mono">→</span>') + '</div>').join('') + '</div>'
    : '<div class="sub">' + (q ? 'Никого не нашли' : 'Пока никто не зарегистрировался') + '</div>';
  $('aList').querySelectorAll('[data-ac]').forEach(el => el.onclick = () => { haptic('light'); location.hash = 'aclient/' + el.dataset.ac; });
}
$('aSearch').oninput = paintClients;
$('aRefresh').onclick = () => { haptic('light'); renderAdmin(); };

async function loadAClient(tgId) {
  const b = await api('admin_client', { tg_id: +tgId });
  b.cars = (b.cars || []).map(c => ({ ...c, notes: c.notes || [], maint: c.maint || {} }));
  b.orders = (b.orders || []).map(mapOrder);
  ADMIN.bundle = b;
  return b;
}
// ТО клиента глазами админа: что меняли, когда, что пора
const MON_GEN = ['январь','февраль','март','апрель','май','июнь','июль','август','сентябрь','октябрь','ноябрь','декабрь'];
function aLastText(r) {
  if (!r || r.unknown || (r.km == null && !r.date)) return 'клиент не знает, когда меняли';
  const parts = [];
  if (r.km != null) parts.push('при ' + fmtKm(r.km) + ' км');
  if (r.date) { const [y, m] = String(r.date).split('-'); parts.push(m ? MON_GEN[+m - 1] + ' ' + y : y); }
  return 'меняли ' + parts.join(', ');
}
function aMaintHtml(c) {
  if (!c.maint) return '';
  const rows = maintFor(c).map(m => ({ m, st: maintState(c, m) }))
    .sort((a, b) => (b.st.lv === 'unk' ? .85 : b.st.frac) - (a.st.lv === 'unk' ? .85 : a.st.frac));
  const over = rows.filter(x => x.st.lv === 'over').length, soon = rows.filter(x => x.st.lv === 'soon').length;
  const log = (c.kmLog || []).slice(-4).reverse();
  return '<div class="a-mt">' +
    '<div class="row" style="margin-top:14px"><span class="mono">ТО и замены</span><span class="mono">' +
      (over ? '<span style="color:var(--red)">пора: ' + over + '</span>' : '') + (over && soon ? ' · ' : '') + (soon ? '<span style="color:var(--org)">скоро: ' + soon + '</span>' : '') + (!over && !soon ? (rows.every(x => x.st.lv === 'unk') ? 'нет данных' : 'всё в норме') : '') + '</span></div>' +
    rows.map(({ m, st }) => '<div class="a-mt-row"><div class="row"><span>' + m.name + '</span><span class="tag ' + st.lv + '">' + st.tag + '</span></div>' +
      '<div class="sub" style="font-size:12px">' + aLastText(st.r) + (st.lv !== 'unk' ? ' · ' + st.text.toLowerCase() : '') + '</div></div>').join('') +
    (log.length ? '<div class="mono" style="margin-top:12px">Пробег обновлял</div>' + log.map(x => '<div class="sub" style="font-size:12px">' + fmtDate(x.t) + ' · ' + fmtKm(x.km) + ' км</div>').join('') : '') +
    '</div>';
}
async function renderAClient(tgId, quiet) {
  if (!quiet) $('acBody').innerHTML = '<div class="sub">Загружаем…</div>';
  let b; try { b = await loadAClient(tgId); } catch (e) { $('acBody').innerHTML = '<div class="sub">' + esc(e.message) + '</div>'; return; }
  const cl = b.client || {};
  const tel = (cl.phone || '').replace(/[^\d+]/g, '');
  $('acBody').innerHTML =
    '<div class="me"><div class="ava">' + esc(((cl.first || ' ')[0] + (cl.last || ' ')[0]).toUpperCase()) + '</div><div><div class="me-name">' + esc(cl.first || '') + '<br>' + esc(cl.last || '') + '</div>' +
    '<div class="mono"><a class="a-tel" href="tel:' + esc(tel) + '">' + esc(cl.phone || '') + '</a><br>с ' + (cl.created ? fmtDate(cl.created) : '') + '</div></div></div>' +
    '<div class="section"><div class="mono">Машины</div></div>' +
    (b.cars.length ? b.cars.map(c => {
      const act = b.orders.find(o => o.car === c.id && (o.status === 'work' || o.status === 'wait'));
      return '<div class="card" style="cursor:default"><div class="card-head"><div><div class="t-strong" style="font-size:19px">' + esc(c.name) + '</div>' +
        '<div class="plate">' + esc(c.plate || '') + '</div>' + (carSpec(c) ? '<div class="mono" style="margin-top:8px">' + esc(carSpec(c)) + '</div>' : '') + '</div>' +
        '<div style="text-align:right"><span class="mono">Пробег</span><div style="font-family:Doto,monospace;font-weight:600;font-size:22px">' + fmtKm(c.km || 0) + '</div></div></div>' +
        aMaintHtml(c) +
        (act ? '<div class="status live press" data-ao="' + act.id + '" style="margin-top:14px"><div class="row"><span class="t-strong">' + SERVICES[act.service].name + '</span>' + chip(act.status) + '</div>' +
          '<div class="sub" style="margin-top:6px">' + (act.status === 'wait' ? 'Ждём машину' : 'Этап ' + Math.min(act.done.length + 1, SERVICES[act.service].steps.length) + ' из ' + SERVICES[act.service].steps.length) + ' · открыть →</div></div>'
          : '<button class="btn acc press" data-new="' + c.id + '" style="margin-top:14px">Новый заказ</button>') + '</div>';
    }).join('') : '<div class="sub">Машин нет</div>') +
    '<div class="section"><div class="mono">Все заказы</div></div>' +
    (b.orders.length ? '<div class="a-list">' + b.orders.map(o => '<div class="ac-row press" data-ao="' + o.id + '"><div class="ac-main"><div class="ac-name">' + SERVICES[o.service].name + '</div>' +
      '<div class="ac-sub">' + esc(((b.cars.find(c => c.id === o.car) || {}).name) || 'машина удалена') + ' · ' + o.date + '</div></div>' + chip(o.status) + '</div>').join('') + '</div>'
      : '<div class="sub">Заказов пока не было</div>');
  $('acBody').querySelectorAll('[data-ao]').forEach(el => el.onclick = () => { haptic('light'); location.hash = 'aorder/' + el.dataset.ao; });
  $('acBody').querySelectorAll('[data-new]').forEach(el => el.onclick = () => newOrderSheet(cl.tg_id, b.cars.find(c => c.id === el.dataset.new)));
  if (!quiet) show('aclient', '');
}
function newOrderSheet(tgId, car) {
  haptic('light');
  let svc = null, st = 'work';
  openSheet('<div class="mono" style="text-align:center">' + esc(car.name) + ' · ' + esc(car.plate || '') + '</div><h3 style="margin-top:6px">Новый заказ</h3><p>Выберите работы</p>' +
    '<div class="kind-pills" id="nsSvc">' + Object.keys(SERVICES).map(k => '<button class="pill press" data-v="' + k + '">' + SERVICES[k].name + '</button>').join('') + '</div>' +
    '<div class="kind-pills" id="nsSt"><button class="pill press on" data-v="work">Машина уже у нас</button><button class="pill press" data-v="wait">Ждём машину</button></div>' +
    '<div class="opts"><input class="field" id="nsKm" inputmode="numeric" placeholder="Пробег при приёмке" value="' + (car.km ? fmtKm(car.km) : '') + '">' +
    '<input class="field" id="nsNote" placeholder="Комментарий, необязательно"></div><div style="height:16px"></div>' +
    '<button class="btn acc press" id="nsGo" disabled>Создать заказ</button>');
  $('nsSvc').querySelectorAll('button').forEach(b => b.onclick = () => { svc = b.dataset.v; pick($('nsSvc'), b); haptic('light'); $('nsGo').disabled = false; });
  $('nsSt').querySelectorAll('button').forEach(b => b.onclick = () => { st = b.dataset.v; pick($('nsSt'), b); haptic('light'); });
  $('nsKm').oninput = () => { const v = $('nsKm').value.replace(/\D/g, '').slice(0, 7); $('nsKm').value = v ? fmtKm(+v) : ''; };
  $('nsGo').onclick = async () => {
    $('nsGo').disabled = true; $('nsGo').textContent = 'Создаём…';
    try {
      const o = await api('admin_order_create', { tg_id: tgId, car_id: car.id, service: svc, status: st, km: $('nsKm').value.replace(/\D/g, ''), note: $('nsNote').value.trim() });
      notify('success'); closeSheet(); location.hash = 'aorder/' + o.id;
    } catch (e) { toast(e.message); $('nsGo').disabled = false; $('nsGo').textContent = 'Создать заказ'; }
  };
}

let aoCur = null;
async function renderAOrder(id, quiet) {
  let o = ADMIN.bundle && ADMIN.bundle.orders.find(x => x.id == id);
  if (!o) {
    // заказ открыт напрямую (например, после обновления страницы): ищем, чей он
    try {
      if (!ADMIN.clients.length) ADMIN.clients = await api('admin_clients');
      for (const c of ADMIN.clients) { const b = await loadAClient(c.tg_id); if (b.orders.find(x => x.id == id)) break; }
    } catch (e) {}
    o = ADMIN.bundle && ADMIN.bundle.orders.find(x => x.id == id);
  }
  if (!o) { $('aoBody').innerHTML = '<div class="sub">Заказ не найден</div>'; show('aorder', ''); return; }
  aoCur = o;
  backTo = 'aclient/' + ADMIN.bundle.client.tg_id;
  const b = ADMIN.bundle, car = b.cars.find(c => c.id === o.car) || { name: 'машина удалена', plate: '' };
  const steps = SERVICES[o.service].steps, n = o.done.length;
  $('aoNum').textContent = 'Заказ № ' + o.id;
  $('aoBody').innerHTML =
    chip(o.status) + '<div class="o-service">' + SERVICES[o.service].name + '</div>' +
    '<div class="sub">' + esc(car.name) + ' · ' + esc(car.plate) + ' · ' + esc(b.client.first + ' ' + b.client.last) + '</div>' +
    '<div class="mono" style="margin-top:10px">Создан ' + o.date + (o.km ? ' · пробег ' + fmtKm(o.km) + ' км' : '') + '</div>' +
    (o.note ? '<div class="note">' + esc(o.note) + '</div>' : '') +
    '<div class="section"><div class="mono">Этапы</div><div class="mono">' + (o.status === 'done' ? steps.length : n) + ' / ' + steps.length + '</div></div>' +
    steps.map((s, i) => {
      const state = o.status === 'done' || i < n ? 'done' : (o.status === 'work' && i === n ? 'cur' : 'todo');
      const ph = (o.photos[i] || []);
      return '<div class="a-stage ' + state + '"><div class="row"><span class="st-name t-strong">' + s[0] + '</span><span class="mono">' + (state === 'done' ? (o.done[i] || 'готово') : state === 'cur' ? 'сейчас' : '') + '</span></div>' +
        '<div class="a-photos">' + ph.map((f, k) => '<div class="aph press" data-pid="' + f.id + '" data-s="' + i + '" data-k="' + k + '"><button class="aph-x" data-x="' + f.id + '" data-s="' + i + '" aria-label="Удалить фото">×</button></div>').join('') +
        '<button class="aph add press" data-add="' + i + '" aria-label="Добавить фото">+</button></div></div>';
    }).join('') +
    '<div class="a-actions">' +
      (o.status === 'wait' ? '<button class="btn acc press" id="aoStart">Машина приехала, начать работу</button>' : '') +
      (o.status === 'work' ? '<button class="btn acc press" id="aoNext">Готово: ' + steps[Math.min(n, steps.length - 1)][0] + '</button>' : '') +
      (n > 0 ? '<button class="btn ghost press" id="aoPrev">Вернуть этап «' + steps[Math.min(n, steps.length) - 1][0] + '»</button>' : '') +
      '<button class="btn danger press" id="aoDel">Удалить заказ</button>' +
    '</div>';
  fillPhotos($('aoBody'));
  const upd = async (patch) => {
    try {
      const r = await api('admin_order_update', { id: o.id, ...patch });
      const m = mapOrder(r); const i = ADMIN.bundle.orders.findIndex(x => x.id == o.id); ADMIN.bundle.orders[i] = m;
      notify('success'); renderAOrder(o.id, true); show('aorder', 'fade');
    } catch (e) { toast(e.message); }
  };
  const now = stamp;
  if ($('aoStart')) $('aoStart').onclick = () => upd({ status: 'work' });
  if ($('aoNext')) $('aoNext').onclick = () => { const d = [...o.done, now()]; upd({ done: d, status: d.length >= steps.length ? 'done' : 'work' }); };
  if ($('aoPrev')) $('aoPrev').onclick = () => upd({ done: o.done.slice(0, -1), status: 'work' });
  $('aoDel').onclick = () => {
    openSheet('<h3>Удалить заказ?</h3><p>Этапы и все фото заказа удалятся, клиент их больше не увидит</p>' +
      '<button class="btn acc press" id="odYes" style="background:var(--red);color:#fff">Удалить</button><button class="btn ghost press" id="odNo">Отмена</button>');
    $('odNo').onclick = closeSheet;
    $('odYes').onclick = async () => { try { await api('admin_order_delete', { id: o.id }); closeSheet(); location.hash = 'aclient/' + b.client.tg_id; } catch (e) { toast(e.message); } };
  };
  $('aoBody').querySelectorAll('[data-add]').forEach(el => el.onclick = () => pickPhotos(true, async list => {
    const stage = +el.dataset.add;
    el.textContent = '…';
    for (let i = 0; i < list.length; i++) {
      if (!list[i]) continue;
      el.textContent = (i + 1) + '/' + list.length;
      try { const r = await api('admin_photo_add', { order_id: o.id, stage, data: list[i] }); PH[r.id] = list[i]; (o.photos[stage] = o.photos[stage] || []).push({ id: r.id }); }
      catch (e) { toast('Фото не загрузилось: ' + e.message); break; }
    }
    notify('success'); renderAOrder(o.id, true);
  }));
  const delPhoto = async (pid, stage) => {
    await api('admin_photo_delete', { id: pid });
    const st = o.photos[stage]; const i = st.findIndex(f => f.id === pid); if (i >= 0) st.splice(i, 1);
  };
  const askDel = (pid, stage) => {
    openSheet('<div style="height:220px;border-radius:16px;background:#000 center/contain no-repeat url(' + (PH[pid] || '') + ')"></div><h3 style="margin-top:16px">Удалить фото?</h3><p>Клиент его больше не увидит</p>' +
      '<button class="btn acc press" id="pdYes" style="background:var(--red);color:#fff">Удалить</button><button class="btn ghost press" id="pdNo">Отмена</button>');
    $('pdNo').onclick = closeSheet;
    $('pdYes').onclick = async () => { try { await delPhoto(pid, stage); notify('success'); closeSheet(); renderAOrder(o.id, true); } catch (e) { toast(e.message); } };
  };
  $('aoBody').querySelectorAll('.aph-x').forEach(b => b.onclick = ev => { ev.stopPropagation(); haptic('light'); askDel(b.dataset.x, +b.dataset.s); });
  $('aoBody').querySelectorAll('.aph[data-pid]').forEach(el => el.onclick = () => {
    const pid = el.dataset.pid, stage = +el.dataset.s;
    haptic('light');
    openSheet('<div style="height:260px;border-radius:16px;background:#000 center/contain no-repeat url(' + (PH[pid] || '') + ')"></div><div style="height:16px"></div>' +
      '<button class="btn acc press" id="phRep">Заменить фото</button>' +
      '<button class="btn ghost press" id="phDel" style="color:var(--red)">Удалить фото</button><button class="btn ghost press" id="phNo">Закрыть</button>');
    $('phNo').onclick = closeSheet;
    $('phDel').onclick = () => askDel(pid, stage);
    $('phRep').onclick = () => pickPhotos(false, async list => {
      if (!list[0]) return;
      $('phRep').disabled = true; $('phRep').textContent = 'Загружаем…';
      try {
        const r = await api('admin_photo_add', { order_id: o.id, stage, data: list[0] });
        PH[r.id] = list[0];
        const st = o.photos[stage], i = st.findIndex(f => f.id === pid);
        st.splice(i >= 0 ? i + 1 : st.length, 0, { id: r.id });
        await delPhoto(pid, stage);
        notify('success'); closeSheet(); renderAOrder(o.id, true);
      } catch (e) { toast('Не получилось заменить: ' + e.message); $('phRep').disabled = false; $('phRep').textContent = 'Заменить фото'; }
    });
  });
  if (!quiet) show('aorder', '');
}

// маршруты админки
extraRoute = function (page, parts) {
  if (page === 'admin') { if (!isAdmin) { location.hash = 'tab/profile'; return true; } renderAdmin(); }
  if (page === 'aclient') { if (!isAdmin) { location.hash = 'tab/profile'; return true; } backTo = 'admin'; renderAClient(parts[1]); }
  if (page === 'aorder') { if (!isAdmin) { location.hash = 'tab/profile'; return true; } renderAOrder(parts[1]); }
  return false;
};

// ---------- обновление данных клиента, когда приложение снова открыли ----------
document.addEventListener('visibilitychange', async () => {
  if (document.hidden || mode !== 'full' || !CLIENT.first) return;
  try {
    const b = await api('me'); if (!b.registered) return;
    const keepSel = carSel; applyBundle(b); await loadPhotos(CARS); carSel = carById(keepSel) ? keepSel : carSel;
    if (['car', 'work', 'profile'].includes(current)) { route(); }
    else if (current === 'order') { const id = location.hash.split('/')[1]; renderOrder(id); }
  } catch (e) {}
});

// ---------- запуск ----------
async function boot() {
  history.replaceState(null, '', location.pathname + location.search + '#boot');
  show('boot', '');
  $('bootRetry').style.display = 'none';
  $('bootMsg').textContent = 'Загружаем ваши данные';
  if (!tg || !tg.initData) { $('bootMsg').innerHTML = 'Откройте приложение через бота в Telegram'; return; }
  try {
    const b = await api('me');
    if (b.registered) {
      applyBundle(b); await loadPhotos(CARS);
      let last = null; try { last = JSON.parse(lsGet('gw_last') || 'null'); } catch (e) {}
      const h = last && last.m === 'full' && Date.now() - last.t < 15 * 60 * 1000 && last.h ? last.h : 'tab/car';
      location.hash = h;
    } else {
      mode = 'full'; obFor = 'full'; obAdd = false; resetOb('full');
      const u = b.tg || (tg.initDataUnsafe && tg.initDataUnsafe.user) || {};
      ob.first = u.first_name || ''; ob.last = u.last_name || '';
      location.hash = 'login';
    }
  } catch (e) {
    $('bootMsg').textContent = 'Не получилось связаться с сервером: ' + e.message;
    $('bootRetry').style.display = '';
  }
}
boot();
window.userReady = Promise.resolve(false);
