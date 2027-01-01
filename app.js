/* 鸟笼 · 界面逻辑（无框架、无 CDN、断网可用） */

const $ = (s) => document.querySelector(s);
const stage = $('#stage');
const inputEl = $('#input');
const btnSend = $('#btnSend');
const audio = $('#bgm');
const keepAlive = $('#keepAlive');

const S = {
  cfg: null,
  manifest: null,
  state: null,
  busy: false,
  typing: false,
  skip: false,
  attachNotes: [],
  bgIndex: 0,
  bgmStarted: false,
  povJudgeSeq: 0,
  lastCgAt: 0,
  mode: 'offline',
  histOffline: [],
  histOnline: [],
  histKagami: [],       // 线上第二个联系人：平井 鏡太郎
  histKyoko: [],        // 线上第三个联系人：京子
  chatWith: 'chou',     // 当前在跟谁聊：chou / kagami / kyoko
  chatView: 'list',     // 线上先出「消息」列表，点进某个人才是聊天页
  clTab: 'in',          // 消息列表：收件箱 / 陌生消息
  histView: 'offline',
  memSel: null,         // 记忆抽屉：多选删除时选中的条目 id 集合
  hsSel: null,          // 历史抽屉：多选删除时选中的句子集合（key = "记录索引:句索引"）
  memory: [],
  queue: [],
  queueTimer: null,
  look: { bg: '', ava: '' },   // 线上聊天：自定义壁纸 / 对方头像（只存本机）
  letterWho: 'tobari',   // 信：写给谁
  letterView: 'write',   // 信：write / box / read
};

/* 只列资源里真有的脸：以前带着 'smile'，模型写 [smile] 会通过校验然后退回 normal，
   于是一段话里表情在 normal 和真表情之间来回跳，看着一顿一顿。 */
const FACE_ORDER = ['normal', 'sulk', 'down', 'closed_smile', 'surprised', 'angry',
  'grin', 'grin_blush', 'laugh', 'laugh_blush', 'hurt', 'awkward', 'threat', 'silhouette'];

function enc(u) { return String(u).split('/').map(encodeURIComponent).join('/'); }
function assetUrl(file) {
  // manifest.meta.rev 一变，浏览器就会重新抓图，避免旧立绘缓存
  const v = (S.manifest && S.manifest.meta && S.manifest.meta.rev) || 1;
  return 'assets/' + enc(file) + '?v=' + v;
}

/* ---------------- 缩放舞台（816×624 等比，原包 scWidth/scHeight） ---------------- */
const MOBILE_UA = /iPhone|iPad|iPod|Android|Mobile|HarmonyOS/i.test(navigator.userAgent);

/* iOS/PWA 的刘海与底部横条：env() 必须在真实元素上取，不能在 JS 里直接读 */
function safeInsets() {
  const d = document.createElement('div');
  d.style.cssText = 'position:fixed;top:0;left:0;width:0;height:0;visibility:hidden;pointer-events:none;' +
    'padding-top:env(safe-area-inset-top,0px);padding-bottom:env(safe-area-inset-bottom,0px);';
  document.body.appendChild(d);
  const cs = getComputedStyle(d);
  const top = parseFloat(cs.paddingTop) || 0;
  const bottom = parseFloat(cs.paddingBottom) || 0;
  d.remove();
  return { top, bottom };
}

function fitStage() {
  const w = window.innerWidth;
  /* 手机主屏 PWA / App 全屏里，iOS 报的 innerHeight 常比眼睛看到的高一截
     （屏幕最下面那条系统区画不进去）。照 innerHeight 排舞台，输入行会被推到
     看得见的那块下面，看着就像「被对话框的黑底吃掉了」。
     所以高度以 visualViewport（真看得见的那块）为准；键盘弹起时不动它（键盘另有 --kbd 处理）。 */
  let h = window.innerHeight;
  const vv = window.visualViewport;
  if (vv && vv.height > 200) {
    const covered = window.innerHeight - vv.height - (vv.offsetTop || 0);
    if (covered > 0 && covered < 120) h = vv.height;
  }
  const s = Math.min(w / 816, h / 624);
  const portrait = h > w * 1.2;
  const touch = matchMedia('(pointer: coarse)').matches || MOBILE_UA || Math.min(w, h) < 640;
  const safe = safeInsets();
  // 主屏幕 PWA / App 内 WebView 里 iOS 常把 safe-area-inset-top 报成 0，
  // 这时按屏幕是否被地址栏吃掉高度来判断：全屏（gap 很小）就一定得自己补状态栏，
  // 否则顶栏会被系统状态栏盖住，返回键点不到。
  const standalone = navigator.standalone === true ||
    matchMedia('(display-mode: standalone)').matches ||
    matchMedia('(display-mode: fullscreen)').matches;
  const iosLike = /iPhone|iPad|iPod/i.test(navigator.userAgent);
  let safeTop = safe.top;
  let safeBottom = safe.bottom;
  // gap ≈ 0 说明页面是从屏幕最顶边铺下来的（PWA 全屏 / App 全屏 WebView），
  // 这时 env() 又报 0，就必须自己补状态栏高度；gap 在几十像素说明上面已经让过了，不要重复补。
  const gap = Math.max(0, (window.screen.height || 0) - window.innerHeight);
  const edgeToEdge = standalone || gap < 24;
  if (touch && safeTop < 20 && edgeToEdge) {
    safeTop = iosLike ? (window.innerWidth >= 375 ? 59 : 47) : 28;
  }
  if (touch && safeBottom < 8 && edgeToEdge) {
    safeBottom = iosLike ? 34 : 16;
  }
  /* iOS 26.1 起，主屏幕 PWA 会在屏幕最下面留一条系统区：屏幕 874、页面只给 812，
     那 62 任何网页内容都画不进去（WebKit bug 323403 / 313800，数值一模一样）。
     既然系统已经白给了这段空白，我们就不必再按 safe-area 让一次，否则输入栏上方
     会堆出「34 + 62」一大条白。这里只把「线上层」用的 --safe-bottom 归零。 */
  const sysBottomBar = standalone && iosLike && gap >= 40 && gap <= 90;
  const safeBottomOnline = sysBottomBar ? 0 : safeBottom;
  // 舞台整体是 scale(s) 的，安全区要换成舞台内坐标，否则会被一起缩小
  stage.style.setProperty('--safe-top-local', (safeTop / s).toFixed(1) + 'px');
  stage.style.setProperty('--safe-bottom-local', (safeBottom / s).toFixed(1) + 'px');
  // 线上聊天页是挂在 body 上的，不在舞台的缩放里，所以另存一份真实像素值给它用
  document.documentElement.style.setProperty('--safe-top', safeTop + 'px');
  document.documentElement.style.setProperty('--safe-bottom', safeBottomOnline + 'px');
  stage.style.setProperty('--scale', s.toFixed(4));
  document.body.classList.toggle('standalone', standalone);
  document.body.classList.toggle('portrait', portrait);
  document.body.classList.toggle('touch', touch);
  if (portrait) {
    // 竖屏：舞台只负责容纳 UI（顶栏/对话框/输入行），画面本身放进一个严格 4:3 的窗口里。
    stage.style.height = Math.round(h / s) + 'px';
    stage.style.marginTop = '0px';
    stage.style.top = '0px';
    stage.style.transformOrigin = 'top center';
    // 顶栏只有一行（.topbar），高度按舞台单位换算成真实像素；
    // 改 style.css 里 body.touch .topbar 的 height 时，这个数要一起改。
    const topbarU = touch ? 60 : 46;
    const topbarH = Math.round(topbarU * s) + safeTop;
    const bottomH = (touch ? 72 : 56) + safeBottom;
    const avail = Math.max(200, h - topbarH - bottomH);
    // 4:3 窗口：高度最多占「顶栏以下、输入行以上」的 94%，宽度可以超出屏幕、左右裁一点
    const picPx = Math.min(Math.round((h - topbarH) * 0.78), Math.round(avail * 0.94));
    const topPx = topbarH;
    stage.style.setProperty('--pich', (picPx / s).toFixed(1) + 'px');
    stage.style.setProperty('--picw', (picPx * 4 / 3 / s).toFixed(1) + 'px');
    stage.style.setProperty('--pictop', (topPx / s).toFixed(1) + 'px');
  } else {
    stage.style.height = '624px';
    stage.style.marginTop = '-312px';
    stage.style.top = '50%';
    stage.style.transformOrigin = 'center center';
  }
  syncAppBox();   // 线上层的铺满尺寸跟着一起刷新
}
function ambient(src) {
  const el = $('#ambient');
  if (el && src) el.style.backgroundImage = 'url("' + src + '")';
}
window.addEventListener('resize', fitStage);
window.addEventListener('orientationchange', () => setTimeout(fitStage, 260));

/* 手机键盘弹起时，键盘会盖住屏幕下面一截。量出被盖住的高度，
   把输入行整体抬上去，聊天区也多留出这么多，最后一句就不会被挡住。 */
function syncKeyboard() {
  const vv = window.visualViewport;
  if (!vv) return;
  const s = parseFloat(getComputedStyle(stage).getPropertyValue('--scale')) || 1;
  const covered = Math.max(0, window.innerHeight - vv.height - vv.top);
  const k = Math.round(covered / s);
  stage.style.setProperty('--kbd', (k > 8 ? k : 0) + 'px');
  const body = $('#lineBody');
  syncChatPad();
  if (body && k > 8) body.scrollTop = body.scrollHeight;
}
if (window.visualViewport) {
  window.visualViewport.addEventListener('resize', syncKeyboard);
  window.visualViewport.addEventListener('scroll', syncKeyboard);
}
window.addEventListener('resize', syncKeyboard);
/* 底部除了输入栏，还可能浮着「已排队 N 条」的提示条；把两者实际占的高度
   一起算成聊天区的下边距，最后一条消息就不会被压在它们下面。 */
let padLock = false, padAgain = false;
function syncChatPad() {
  if (padLock) { padAgain = true; return; }
  padLock = true;
  try { syncChatPadNow(); } finally {
    padLock = false;
    if (padAgain) { padAgain = false; requestAnimationFrame(syncChatPad); }
  }
}
function syncChatPadNow() {
  const bodyEl = $('#lineBody');
  const comp = document.querySelector('.line-composer');
  if (!bodyEl || !comp) return;
  const s = parseFloat(getComputedStyle(stage).getPropertyValue('--scale')) || 1;
  // 输入栏被藏起来（多选态 / 消息列表）时它的 top 会变成 0，
  // 照旧算会得出一千多像素的下边距，消息直接被顶出屏幕。
  if (getComputedStyle(comp).display === 'none') {
    const bar = $('#msBar');
    const bh = bar && bar.classList.contains('on') ? bar.getBoundingClientRect().height : 0;
    bodyEl.style.paddingBottom = Math.round(bh / s) + 28 + 'px';
    return;
  }
  const stageBottom = stage.getBoundingClientRect().bottom;
  let top = comp.getBoundingClientRect().top;
  const hint = $('#lineHint');
  if (hint && hint.classList.contains('on')) {
    const hr = hint.getBoundingClientRect();
    if (hr.height > 0) top = Math.min(top, hr.top);
  }
  const pad = Math.max(0, Math.round((stageBottom - top) / s) + 14);
  const nearBottom = bodyEl.scrollHeight - bodyEl.scrollTop - bodyEl.clientHeight < 80;
  bodyEl.style.paddingBottom = pad + 'px';
  if (nearBottom) bodyEl.scrollTop = bodyEl.scrollHeight;
}
window.syncChatPad = syncChatPad;
if (window.ResizeObserver) {
  const ro = new ResizeObserver(() => syncChatPad());
  const comp = document.querySelector('.line-composer');
  if (comp) ro.observe(comp);
}
if (window.MutationObserver) {
  const hintEl = $('#lineHint');
  if (hintEl) new MutationObserver(() => syncChatPad()).observe(hintEl, { attributes: true, attributeFilter: ['class', 'style'] });
}
setInterval(() => { if (!document.hidden) syncChatPad(); }, 900);

document.addEventListener('focusin', (e) => {
  if (e.target && e.target.id === 'lineInput') setTimeout(syncKeyboard, 60);
});
document.addEventListener('focusout', (e) => {
  if (e.target && e.target.id === 'lineInput') setTimeout(syncKeyboard, 220);
});


/* ---------------- 数据加载 ---------------- */
async function getJSON(url, opt) {
  return PureAPI.request(url, opt);
}

/* 关门这件事只在这一个地方做：调用后 Index 里那个看门狗就自动收手。 */
function splashOff() {
  window.__bcBooted = true;
  const sp = $('#splash');
  if (!sp) return;
  sp.classList.add('hide');
  setTimeout(() => { if (sp.parentNode) sp.remove(); }, 700);
}

async function boot() {
  fitStage();
  /* 动效类靠定时器清，后台回来定时器可能已经没了：动画一结束就自己摘类。 */
  const spEl = $('#sprite');
  if (spEl && !spEl.dataset.animHook) {
    spEl.dataset.animHook = '1';
    const ANIM_CLASS = { sInL: 'enter-l', sInR: 'enter-r', sOutL: 'leave-l', sOutR: 'leave-r', hitShake: 'hit' };
    spEl.addEventListener('animationend', (e) => {
      const cls = ANIM_CLASS[e.animationName];
      if (cls && spEl.classList.contains(cls)) spEl.classList.remove(cls);
    });
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) setTimeout(() => healSprite(false), 160);
    });
    window.addEventListener('pageshow', () => setTimeout(() => healSprite(false), 160));
  }
  const [cfgRes, manRes, stRes, hisRes, hisOn, hisK, hisKy] = await Promise.all([
    getJSON('/api/config'), getJSON('/api/manifest'), getJSON('/api/state'),
    getJSON('/api/history?channel=offline'), getJSON('/api/history?channel=online'),
    getJSON('/api/history?channel=online2'), getJSON('/api/history?channel=online3'),
  ]);
  S.cfg = cfgRes.config;
  S.manifest = manRes.manifest;
  S.state = stRes.state;
  registerNotifyWorker();
  updateNotifyUI();
  loadLook();
  // 重开时回到当前视角自己的地点，而不是另一边的背景
  const bootBg = (S.state.pov === 'char' ? S.state.bg_char : S.state.bg_user);
  if (bootBg && bgItem(bootBg)) S.state.background = bootBg;

  buildSelects();
  await applyState(S.state, true);
  /* 首屏先让他站定，再把常换的几张脸一张张缓下来（串行，别跟首屏抢带宽） */
  {
    const bust0 = (activeSpriteGroup() || {}).bust || {};
    const warm = ['sulk', 'closed_smile', 'grin', 'down'].filter((k) => bust0[k]);
    let wi = 0;
    const step = () => {
      if (wi >= warm.length) return;
      sprPrep(assetUrl(bust0[warm[wi++]].file)).then(() => setTimeout(step, 700));
    };
    setTimeout(step, 1400);
  }
  const hist = hisRes.history || [];      // 线下说过的话
  S.histOffline = hist;
  S.histOnline = hisOn.history || [];     // 帳那条线（另一条线，不互相复制）
  S.histKagami = hisK.history || [];      // 鏡太郎那条线
  S.histKyoko = (hisKy && hisKy.history) || [];   // 京子那条线
  renderHistory(hist, $('#histLog'), 'offline');
  renderOnlineHistory(S.histOnline);
  renderChatList();
  applyOnlineLook();
  showLastLine(hist);
  updateRetryBtn();

  const ui = S.cfg.ui || {};
  setSpeed(ui.typing_speed ?? 30);
  setFont(ui.font_size ?? 24);
  applyBgmVolume(ui.bgm_volume ?? 0.6);

  splashOff();

  const hasHistory = hist.length > 0;
  idleBoot();
  idleMarkAct();
  if (!hasHistory && !S.histOnline.length) {
    if ((S.cfg.api || {}).has_key) {
      opening();
    } else {
      toast('接口还没填：右上角「设置」里填 Base URL / Key / 模型名');
      setSpeaker('');
      typeText('（这是第一次打开。填好接口后，他会先说话。）', 'inner');
    }
  }
}
document.addEventListener('DOMContentLoaded', () => {
  /* 启动失败时别只给一块白屏：把错误摆出来，再给一个重载按钮。
     最常见的是浏览器缓存了半旧的文件，重载一次就好。 */
  const fail = (e) => {
    if (document.getElementById('bootFail')) return;
    const msg = (e && (e.stack || e.message)) || String(e || '未知错误');
    const d = document.createElement('div');
    d.id = 'bootFail';
    d.style.cssText = 'position:fixed;inset:0;z-index:99999;background:#12100e;color:#e8dcc8;font:15px/1.7 -apple-system,sans-serif;padding:28px 20px;overflow:auto;';
    d.innerHTML = '<div style="font-size:17px;margin-bottom:10px">页面没能启动</div>'
      + '<div style="opacity:.75;margin-bottom:16px">多半是缓存里留着旧的脚本。点下面重载一次；还不行就把这段发我。</div>'
      + '<button id="bootReload" style="font:inherit;padding:10px 18px;margin-bottom:18px;background:#2a2118;color:#e8dcc8;border:1px solid #6b5a45;border-radius:8px">重载页面</button>'
      + '<pre style="white-space:pre-wrap;font-size:12px;opacity:.6"></pre>';
    document.body.appendChild(d);
    d.querySelector('pre').textContent = msg;
    d.querySelector('#bootReload').onclick = () => location.reload();
  };
  /* 兜底：boot 里的某个 await 卡住（图片、接口、存档）也别把门焊死，9 秒后先开门。 */
  setTimeout(() => { if (!window.__bcBooted) splashOff(); }, 9000);
  window.addEventListener('error', (e) => fail(e.error || e.message));
  window.addEventListener('unhandledrejection', (e) => fail(e.reason));
  try { boot().catch(fail); } catch (e) { fail(e); }
});

/* ---------------- 素材下拉 ---------------- */
/* 背景按类别分组（build 258）：雅乐代邸 / 公寓 / 街道 / 学校 / 咖啡馆 / 百货店 / 交通 / 天空 / 其他。
   分组名来自 manifest 里每张图的 group 字段，顺序固定，别让“其他”跑在最前面。 */
const BG_GROUPS = ['雅乐代邸', '九重的公寓', '街道·巷', '学校', '咖啡馆·餐厅', '百货店·娱乐', '交通·近郊', '天空·海', '其他地点'];
function buildSelects() {
  const bgSel = $('#fBg');
  bgSel.innerHTML = '';
  const groups = new Map();
  (S.manifest.bg || []).forEach((it) => {
    const g = BG_GROUPS.indexOf(it.group) >= 0 ? it.group : '其他地点';
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push(it);
  });
  const ordered = [...groups.keys()].sort((a, b) => {
    const ia = BG_GROUPS.indexOf(a), ib = BG_GROUPS.indexOf(b);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
  });
  ordered.forEach((g) => {
    const og = document.createElement('optgroup');
    og.label = g;
    groups.get(g).forEach((it) => {
      const o = document.createElement('option');
      o.value = it.id;
      o.textContent = it.label;
      og.appendChild(o);
    });
    bgSel.appendChild(og);
  });

  fillFaceSelect((S.state && S.state.expression) || 'normal');

  const bgmSel = $('#fBgm');
  bgmSel.innerHTML = '';
  (function () {
    const o = document.createElement('option');
    o.value = 'auto';
    o.textContent = '跟随场景';
    bgmSel.appendChild(o);
  })();
  (S.manifest.bgm || []).forEach((it) => {
    const o = document.createElement('option');
    o.value = it.id;
    o.textContent = it.label;
    bgmSel.appendChild(o);
  });

  const ui = S.cfg.ui || {};
  bgSel.value = ui.background || 'bg_010';
  $('#fFace').value = ui.expression || 'normal';
  bgmSel.value = ui.bgm || 'auto';
}

/* ---------------- 画面状态 ---------------- */
function bgItem(id) { return (S.manifest.bg || []).find((x) => x.id === id); }
function bgLabelOf(id) {
  const it = bgItem(id);
  return (it && it.label) || '';
}
/* 设置里的「场景背景」跟着当前场景走：剧情里换过背景，打开设置看到的就是现在这一张，
   保存时也不会把它写回默认的那张。场景不在精选列表里就临时插一条。 */
function syncBgSelectWithScene(cur) {
  const sel = $('#fBg');
  if (!sel) return;
  const now = String(cur || (S.state && S.state.background) || '');
  Array.prototype.slice.call(sel.options || []).forEach((o) => { if (o.dataset && o.dataset.tmp) o.remove(); });
  if (now && !Array.prototype.some.call(sel.options, (o) => o.value === now)) {
    const o = document.createElement('option');
    o.value = now;
    o.dataset.tmp = '1';
    const lb = bgLabelOf(now);
    o.textContent = lb ? ('当前场景 · ' + lb) : ('当前场景 · ' + now);
    sel.appendChild(o);
  }
  if (now) sel.value = now;
}
function bgmItem(id) { return (S.manifest.bgm || []).find((x) => x.id === id); }
function cgItem(id) { return (S.manifest.cg || []).find((x) => x.id === id); }

/* 换背景：先把图画好再换层。图挂了（404、文件名编码问题、缓存坏掉）就退回默认背景，
   不会留下一整块黑。 */
function paintBg(it, instant) {
  const layers = [$('#bg'), $('#bgNext')];
  const front = layers[S.bgIndex % 2];
  const back = layers[(S.bgIndex + 1) % 2];
  const url = assetUrl(it.file);
  back.style.backgroundImage = 'url("' + url + '")';
  ambient(url);
  S.bgNow = it.id;
  if (instant) {
    front.style.transition = 'none';
    back.style.transition = 'none';
    back.style.opacity = 1;
    front.style.opacity = 0;
    S.bgIndex++;
    void back.offsetWidth;
    requestAnimationFrame(() => {
      front.style.transition = '';
      back.style.transition = '';
    });
    return;
  }
  back.style.opacity = 1;
  front.style.opacity = 0;
  S.bgIndex++;
}
function bgFallback(instant) {
  const ui = (S.cfg && S.cfg.ui) || {};
  const bad = S.bgBroken || (S.bgBroken = {});
  const cands = [bgItem(ui.background)].concat(S.manifest.bg || [])
    .filter((x) => x && !bad[x.id]);
  if (!cands.length) return;
  const it = cands[0];
  const img = new Image();
  img.onload = () => paintBg(it, instant);
  img.onerror = () => { bad[it.id] = 1; bgFallback(instant); };
  img.src = assetUrl(it.file);
}
function setBackground(id, instant) {
  const it = bgItem(id);
  if (!it) { bgFallback(instant); return; }
  // 已经是这张，而且画面上就是它：不用再换，免得每轮都闪一下
  if (S.bgNow === it.id && !(S.bgBroken || {})[it.id]) return;
  const img = new Image();
  img.onload = () => paintBg(it, instant);
  img.onerror = () => {
    (S.bgBroken || (S.bgBroken = {}))[it.id] = 1;
    bgFallback(instant);
  };
  img.src = assetUrl(it.file);
}

function spriteGroupForTimeline(timeline) {
  const base = (S.manifest || {}).sprite || {};
  if (String(timeline || '').toUpperCase() === 'E' && base.child) return base.child;
  return base;
}
function effectiveTimeline() {
  const st = S.state || {};
  if (st.dream && st.dream_timeline) return st.dream_timeline;
  // 回忆里的画面只换立绘组，不改现实的时间锚点
  if (st.flashback && st.flashback_timeline) return st.flashback_timeline;
  return (S.cfg || {}).timeline;
}
function activeSpriteGroup() {
  return spriteGroupForTimeline(effectiveTimeline());
}
function fillFaceSelect(preferred, timeline) {
  const faceSel = $('#fFace');
  if (!faceSel) return;
  const prev = preferred || faceSel.value;
  const tl = (timeline === undefined || timeline === null) ? (S.cfg || {}).timeline : timeline;
  const bust = (spriteGroupForTimeline(tl).bust) || {};
  faceSel.innerHTML = '';
  Object.keys(bust).forEach((k) => {
    const o = document.createElement('option');
    o.value = k;
    o.textContent = bust[k].label || k;
    faceSel.appendChild(o);
  });
  if (prev && bust[prev]) faceSel.value = prev;
}
/* 换脸不能把整张人淡到全透明再换图：以前是加 .swap 隐藏 180ms、换完再淡回来，
   手机上换一张大图还要重新解码上传纹理，一换就卡半秒，看着“一顿一顿”。
   现在 #sprite 里放上下两层 <img>，新脸先解码好，再只动两层的 opacity 交叉溶解。 */
const sprPrepped = new Map();
function sprPrep(url) {
  if (!url) return Promise.resolve('');
  if (sprPrepped.has(url)) return sprPrepped.get(url);
  const p = new Promise((res) => {
    let tries = 0;
    const load = () => {
      const im = new Image();
      im.onload = () => {
        const done = () => res(url);
        if (im.decode) im.decode().then(done).catch(done); else done();
      };
      im.onerror = () => {
        /* 一次取不到（GitHub Pages 偶发 503、手机上网络抖一下）就再试两次：
           以前直接把坏 URL 交回去，立绘会一直挂着浏览器的「?」破图。 */
        tries += 1;
        if (tries <= 2) { setTimeout(load, 260 * tries); return; }
        res('');
      };
      im.src = tries
        ? url + (url.indexOf('?') >= 0 ? '&' : '?') + 'r=' + tries + '_' + Date.now()
        : url;
    };
    load();
  }).then((ok) => {
    if (!ok) sprPrepped.delete(url);   // 失败不留缓存，下一轮还要再试
    return ok;
  });
  sprPrepped.set(url, p);
  if (sprPrepped.size > 60) {
    const first = sprPrepped.keys().next().value;
    if (first !== url) sprPrepped.delete(first);
  }
  return p;
}

/* 立绘两层 img 自身的兜底：真取不到时重试两次，仍失败就静默收掉这一层，
   不把浏览器的「?」破图留在画面上。 */
function sprImgGuard(img) {
  if (!img || img.__sguard) return;
  img.__sguard = 1;
  img.addEventListener('error', () => {
    const src = img.getAttribute('src');
    if (!src) return;
    const n = (img.__stry = (img.__stry || 0) + 1);
    const base = src.replace(/([?&])r=\d+_\d+/g, '').replace(/[?&]$/, '');
    if (n <= 2) {
      setTimeout(() => {
        if (img.getAttribute('src') === null) return;
        img.src = base + (base.indexOf('?') >= 0 ? '&' : '?') + 'r=' + n + '_' + Date.now();
      }, 240 * n);
    } else {
      img.removeAttribute('src');
    }
  });
  img.addEventListener('load', () => { img.__stry = 0; });
}
let sprLayer = 0;
const sprRetry = { url: '', n: 0, timer: 0 };
function setSprite(key, instant) {
  const bust = activeSpriteGroup().bust || {};
  const el = $('#sprite');
  /* 没有这张脸就别退回 normal：模型偶尔给个资源里不存在的表情键，
     一退回 normal、下一句又换回来，立绘就会来回闪。保持当前这张更自然。
     （首屏还没图时必须照常 fallback，不然什么都画不出来。） */
  if (key && !bust[key] && bust.normal && el.__sprUrl) return;
  const item = bust[key] || bust.normal;
  if (!item) return;
  const url = assetUrl(item.file);
  const layers = el.querySelectorAll('img.spr-layer');
  layers.forEach(sprImgGuard);
  if (layers.length < 2) {   // 兜底：老结构没有双层，退回背景图
    if (instant) { el.style.backgroundImage = 'url("' + url + '")'; return; }
    spriteSwapAt = Date.now();
    el.classList.add('swap');
    setTimeout(() => {
      el.style.backgroundImage = 'url("' + url + '")';
      el.classList.remove('swap');
    }, 180);
    return;
  }
  if (el.__sprUrl === url) return;
  el.__sprUrl = url;
  const next = layers[1 - sprLayer];
  const cur = layers[sprLayer];
  const paint = () => {
    if (el.__sprUrl !== url) return;   // 期间又换了脸，交给后一次
    next.src = url;
    if (instant) {
      next.style.transition = 'none';
      cur.style.transition = 'none';
      next.style.opacity = '1';
      cur.style.opacity = '0';
      requestAnimationFrame(() => { next.style.transition = ''; cur.style.transition = ''; });
    } else {
      next.style.transition = '';
      cur.style.transition = '';
      next.style.opacity = '1';
      cur.style.opacity = '0';
    }
    sprLayer = 1 - sprLayer;
  };
  if (instant) paint();
  else sprPrep(url).then((ok) => {
    /* 这张图这次没取到：保持现在这张脸，别把空图／破图换上去。
       然后隔一会儿自己再试（手机网络抽一下就过去，不用等下一句台词）。 */
    if (!ok) {
      if (el.__sprUrl === url) el.__sprUrl = '';
      if (sprRetry.url !== url) { sprRetry.url = url; sprRetry.n = 0; }
      if (sprRetry.n < 3) {
        sprRetry.n += 1;
        clearTimeout(sprRetry.timer);
        sprRetry.timer = setTimeout(() => {
          if (!el.__sprUrl && spriteShouldShow()) setSprite(key, false);
        }, 1500 * sprRetry.n);
      }
      return;
    }
    sprRetry.url = ''; sprRetry.n = 0;
    clearTimeout(sprRetry.timer);
    paint();
  });
}

let bgmWarmDone = false;
function autoBgm(bg) {
  if (String((S.cfg.ui || {}).bgm || 'auto') !== 'auto') return;   // 她手动选过就不抢
  // bgmForBg 在 engine.js 的闭包里，必须经 PureAPI 调用；拿不到就安静跳过，绝不能让 BGM 出错连累回复
  let id = null;
  try { id = (window.PureAPI && PureAPI.bgmForBg) ? PureAPI.bgmForBg(bg || (S.state && S.state.background)) : null; } catch (e) { id = null; }
  if (id) { try { setBgm(id); } catch (e) {} }
  // 一次就好：把最常出现的两首（纯喫茶、いつも通り）悄悄缓到本地，换场景不再等下载
  if (!bgmWarmDone && !audio.muted) {
    bgmWarmDone = true;
    setTimeout(() => { prefetchBgm('bgm_48'); prefetchBgm('bgm_20'); }, 4000);
  }
}
/* BGM 播放：以前直接把 5～8MB 的 ogg 挂到 <audio src>，
   Safari 边下边播，缓冲一断就“放着放着顿一下又继续”。
   改成先把整首拉成 Blob 再播：本地解码，网络再怎么抖都不影响。 */
const bgmBlob = new Map();      // url -> Promise<objectURL>
function bgmBlobUrl(url) {
  if (bgmBlob.has(url)) return bgmBlob.get(url);
  const p = fetch(url, { cache: 'force-cache' })
    .then((r) => { if (!r.ok) throw new Error('fetch ' + r.status); return r.blob(); })
    .then((b) => URL.createObjectURL(b))
    .catch((e) => { bgmBlob.delete(url); throw e; });
  bgmBlob.set(url, p);
  // 只留最近三首，别把内存吃满
  if (bgmBlob.size > 3) {
    const first = bgmBlob.keys().next().value;
    if (first !== url) {
      Promise.resolve(bgmBlob.get(first)).then((u) => { try { URL.revokeObjectURL(u); } catch (e) {} }).catch(() => {});
      bgmBlob.delete(first);
    }
  }
  return p;
}
const bgmWarm = {};
function prefetchBgm(id) {
  const it = bgmItem(id);
  if (!it) return;
  const url = assetUrl(it.file);
  if (bgmWarm[url]) return;
  bgmWarm[url] = true;
  try { bgmBlobUrl(url).catch(() => {}); } catch (e) {}
}
let bgmSeq = 0;
/* iOS Safari 里 <audio>.volume 基本是摆设，改了听不出变化；
   走 WebAudio 的 GainNode 才能真正调大小。 */
let bgmCtx = null, bgmGain = null, bgmSrcNode = null;
function ensureBgmGain() {
  if (bgmGain) {
    if (bgmCtx && bgmCtx.state === 'suspended') bgmCtx.resume().catch(() => {});
    return true;
  }
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return false;
  try {
    bgmCtx = new AC();
    bgmSrcNode = bgmCtx.createMediaElementSource(audio);
    bgmGain = bgmCtx.createGain();
    bgmSrcNode.connect(bgmGain);
    bgmGain.connect(bgmCtx.destination);
    const v = Number(($('#fVol') && $('#fVol').value) || 60) / 100;
    bgmGain.gain.value = Math.max(0, Math.min(1, v));
    return true;
  } catch (e) {
    bgmCtx = null; bgmGain = null; bgmSrcNode = null;
    return false;
  }
}
function bgmVol() {
  const raw = Number(($('#fVol') && $('#fVol').value) || 60) / 100;
  return Math.max(0, Math.min(1, Number.isFinite(raw) ? raw : 0.6));
}
function applyBgmVolume(v) {
  const vol = Math.max(0, Math.min(1, Number.isFinite(Number(v)) ? Number(v) : 0.6));
  if (ensureBgmGain()) {
    // 静音期间增益钉在 0：不然调音量、换场景都会把声音漏回来
    try { bgmGain.gain.value = audio.muted ? 0 : vol; } catch (e) {}
  }
  try { audio.volume = vol; } catch (e) {}
}
/* 静音开关真正落地的地方：iOS 上 <audio>.muted 走 WebAudio 那条链有时要等一拍才生效，
   所以同时把增益拉到 0（或还原），做到按下就断。 */
function setMuted(m, instant) {
  audio.muted = !!m;
  const btn = $('#btnMute');
  if (btn) btn.style.opacity = m ? '.4' : '1';
  if (ensureBgmGain()) {
    try {
      const t = bgmCtx.currentTime;
      bgmGain.gain.cancelScheduledValues(t);
      if (instant) {
        bgmGain.gain.setValueAtTime(m ? 0 : bgmVol(), t);
      } else {
        // 30ms 的短斜坡，避免爆音
        bgmGain.gain.setValueAtTime(bgmGain.gain.value, t);
        bgmGain.gain.linearRampToValueAtTime(m ? 0 : bgmVol(), t + 0.03);
      }
    } catch (e) {
      try { bgmGain.gain.value = m ? 0 : bgmVol(); } catch (e2) {}
    }
  }
  try {
    if (m) audio.pause();               // 静音就真停，iOS 上比只改 muted 更干脆
    else audio.play().catch(() => {});
  } catch (e) {}
}
function setBgm(id) {
  if (id === 'auto') { autoBgm(); return; }
  const it = bgmItem(id);
  if (!it) return;
  const url = assetUrl(it.file);
  if (audio.dataset.src === url && audio.src) return;
  audio.dataset.src = url;
  audio.dataset.id = id;
  S.bgmNow = id;
  if (audio.muted) return;                     // 静音时不占流量
  const seq = ++bgmSeq;
  const start = (src) => {
    if (seq !== bgmSeq) return;                // 已经切到别的曲子了
    audio.src = src;
    audio.loop = true;
    audio.play().catch(() => {});
  };
  bgmBlobUrl(url).then(start).catch(() => {
    // 拉不下来（离线／被拦）就退回边下边播，至少有声音
    if (seq !== bgmSeq) return;
    audio.src = url;
    audio.loop = true;
    audio.play().catch(() => {});
  });
}
/* 卡住就接着播，不要 seek（seek 本身会再顿一下） */
audio.addEventListener('waiting', () => {
  if (audio.paused || !audio.dataset.src) return;
  setTimeout(() => { if (!audio.paused) audio.play().catch(() => {}); }, 500);
});
audio.addEventListener('stalled', () => {
  if (audio.paused || !audio.dataset.src) return;
  setTimeout(() => { if (!audio.paused) audio.play().catch(() => {}); }, 800);
});
audio.addEventListener('error', () => {
  const id = audio.dataset.id;
  if (!id) return;
  if (bgmBlob.has(assetUrl((bgmItem(id) || {}).file || ''))) bgmBlob.delete(assetUrl(bgmItem(id).file));
  setTimeout(() => { audio.dataset.src = ''; setBgm(id); }, 900);
});
function showCg(id) {
  const it = cgItem(id);
  const el = $('#cg');
  if (!it) { el.classList.remove('show'); el.style.backgroundImage = ''; return; }
  el.style.backgroundImage = 'url("' + assetUrl(it.file) + '")';
  el.classList.add('show');
  S.lastCgAt = Date.now();
  el.onclick = () => el.classList.remove('show');
}

/* 配角立绘（平井鏡太郎）：他出场时站在画面右侧，帳自动退到左侧给他让位（不变暗）
   出场从右侧滑进来，退场朝右侧滑出去，换表情就不重播入场。 */
let guestTimer = 0;
let guestFadeTimer = 0;
function syncGuestSolo() {
  const el = document.getElementById('sprite2');
  if (!el) return;
  const g = S.state && S.state.guest;
  el.classList.toggle('solo', !!g && !spriteShouldShow());
}

/* 立绘图没取到就重试几次（GitHub Pages 偶尔 503 / 手机上一时网络抽风，
   以前失败就一直挂着浏览器的「?」破图）。三次都失败才收起来，不留问号。 */
function guestImgGuard(img) {
  if (!img || img.__guard) return;
  img.__guard = 1;
  img.addEventListener('error', () => {
    const src = img.getAttribute('src');
    if (!src) return;
    const n = (img.__try = (img.__try || 0) + 1);
    const base = src.replace(/([?&])r=\d+_\d+/g, '').replace(/[?&]$/, '');
    if (n <= 3) {
      setTimeout(() => {
        if (img.getAttribute('src') === null) return;
        img.src = base + (base.includes('?') ? '&' : '?') + 'r=' + n + '_' + Date.now();
      }, 220 * n);
    } else {
      img.removeAttribute('src');
      img.style.opacity = '0';
    }
  });
  img.addEventListener('load', () => {
    img.__try = 0;
    if (img.style.opacity === '0') img.style.opacity = '';
  });
}

function setGuest(id, faceKey, instant) {
  const el = $('#sprite2');
  const img = $('#sprite2img');
  const bust = $('#sprite');
  guestImgGuard(img);
  const g = (S.manifest.guests || {})[id];
  if (!g) {
    if (el.classList.contains('show') || el.classList.contains('leaving')) {
      if (instant) {
        el.classList.remove('show', 'leaving');
        if (img) img.removeAttribute('src');
      } else {
        // 先滑出去，片子滑完了再清图，不然会出现「人凭空消失」
        el.classList.remove('show');
        el.classList.add('leaving');
        clearTimeout(guestTimer);
        guestTimer = setTimeout(() => {
          el.classList.remove('leaving');
          if (img) img.removeAttribute('src');
        }, 320);
      }
    } else {
      el.classList.remove('show');
      if (img) img.removeAttribute('src');
    }
    bust.classList.remove('dim', 'shift');
    return null;
  }
  const key = (g.bust || {})[faceKey] ? faceKey : (g.order || ['calm'])[0];
  const item = (g.bust || {})[key];
  const shown = el.classList.contains('show');
  clearTimeout(guestTimer);
  if (shown && !instant) {
    /* 人已经在画面里。只有真的换了张脸才换图；
       同一张脸直接什么都不做——每句台词都会再调一次 setGuest。
       以前换脸要先把人淡到全透明、隔 150ms 再挂新图，手机上就是"闪一下"；
       现在先把新脸解码好再瞬时替换，中间不断人。 */
    const want = assetUrl(item.file);
    clearTimeout(guestFadeTimer);
    if (img && img.getAttribute('src') !== want) {
      sprPrep(want).then(() => {
        if (!img || img.getAttribute('src') === want) return;
        img.style.transition = '';
        img.style.opacity = '1';
        img.src = want;
      });
    } else if (img) {
      img.style.transition = '';
      img.style.opacity = '1';
    }
    bust.classList.add('shift');
    bust.classList.remove('away');
    syncGuestSolo();
    return { id: id, src: item.file, label: (item.label || ''), name: g.name || id };
  }
  if (img) {
    img.style.opacity = '';
    img.src = assetUrl(item.file);
  }
  el.classList.remove('leaving');
  el.classList.add('show');
  bust.classList.add('shift');
  // 有配角在画面里时不能再切整屏近景，否则会把他盖掉
  $('#near').classList.remove('show');
  bust.classList.remove('away');
  syncGuestSolo();
  return { id: id, src: item.file, label: (item.label || ''), name: g.name || id };
}

function setNear(dist, faceKey, instant) {
  const el = $('#near');
  const bust = $('#sprite');
  const near = activeSpriteGroup().near || {};
  if (String(effectiveTimeline() || '').toUpperCase() === 'E' || currentPov() === 'char' || dist !== 'near' || S.state.guest) {
    el.classList.remove('show');
    bust.classList.remove('away');
    healSprite(true);   // 特写退场时顺手校正一次（不播进场动画），别把半身留在隐藏态
    return;
  }
  /* 近景这档只有原包里真有的那几张脸；没有对应图就退回半身，
     不要拿「normal」顶替——那正是以前近景表情跟剧情对不上的原因。 */
  const item = near[faceKey] || null;
  if (!item) { el.classList.remove('show'); bust.classList.remove('away'); healSprite(true); return; }
  if (instant) el.style.transition = 'none';
  el.style.backgroundImage = 'url("' + assetUrl(item.file) + '")';
  el.classList.add('show');
  bust.classList.add('away');
  if (instant) requestAnimationFrame(() => { el.style.transition = ''; });
}

/* ---------- 立绘动效：进场 / 退场 / 受击 ----------
   以前他一“分开”就是 opacity:0 瞬间消失，配角出场也就是原地显影。
   现在统一走这里：帳从左边走进走出，配角从右边滑进来滑出去，挨打抖一下。 */
const SPRITE_IN_MS = 560;
const SPRITE_OUT_MS = 360;
let spritePresence = true;      // 帳此刻在不在画面里（跟 body.apart 同步）
let spriteAnimTimer = 0;
let spriteGoneTimer = 0;
let spriteSwapAt = 0;           // 换脸淡出开始的时刻，看门狗用

function spritePlay(kind) {
  const el = $('#sprite');
  if (!el) return;
  el.classList.remove('enter-l', 'enter-r', 'leave-l', 'leave-r');
  void el.offsetWidth;
  el.classList.add(kind);
  clearTimeout(spriteAnimTimer);
  spriteAnimTimer = setTimeout(() => el.classList.remove(kind), kind.startsWith('enter') ? SPRITE_IN_MS : SPRITE_OUT_MS);
}

/* apart 一变就调这里：进场先清 .gone 再滑入，退场先滑出 340ms 后再挂 .gone */
function syncSpritePresence(apart, instant) {
  const el = $('#sprite');
  if (!el) return;
  const want = !apart;
  if (want === spritePresence) {
    if (!want && !el.classList.contains('gone')) el.classList.add('gone');
    syncGuestSolo();
    return;
  }
  spritePresence = want;
  clearTimeout(spriteGoneTimer);
  if (want) {
    el.classList.remove('gone');
    if (!instant) spritePlay('enter-l');
  } else if (instant) {
    el.classList.add('gone');
  } else {
    spritePlay('leave-l');
    spriteGoneTimer = setTimeout(() => el.classList.add('gone'), 340);
  }
  syncGuestSolo();
}

/* 立绘“人间蒸发”看门狗：该在的时候不在了，就当场修回来。
   允许看不见他的只有四种：真的分开（apart）、近景特写占屏、夢里他不是人形、帳视角。
   其余情况只要 .gone / 退场类 / swap 残留 / opacity 掉到 0，一律清干净重显——
   这些类都靠 setTimeout 清，iOS 把页面挂后台时定时器会被节流甚至不再跑，
   回来就剩一个“人没了”的画面。 */
function spriteShouldShow() {
  if (!S.state) return false;
  if (document.body.classList.contains('formless')) return false;
  if (document.body.classList.contains('pov-char')) return true;   // 帳视角：他自己就在画面里，立绘照常站着
  if (S.state.dream) return true;            // 梦里他一定在场
  if (S.state.self_out) return false;        // 这一场根本是别人的戏（平井线、她一个人）：帳不站在这儿
  return !S.state.apart;
}
function healSprite(force) {
  const el = $('#sprite');
  if (!el || !spriteShouldShow()) return false;
  const near = $('#near');
  if (near && near.classList.contains('show')) return false;
  const animating = el.classList.contains('enter-l') || el.classList.contains('enter-r') || el.classList.contains('hit');
  const swapping = el.classList.contains('swap') && Date.now() - spriteSwapAt < 700;
  if (animating || swapping) return false;
  const cs = getComputedStyle(el);
  const blind = el.classList.contains('gone') || el.classList.contains('leave-l')
    || el.classList.contains('leave-r') || cs.visibility === 'hidden' || Number(cs.opacity) < 0.02;
  if (!blind) return false;
  clearTimeout(spriteGoneTimer);
  clearTimeout(spriteAnimTimer);
  ['gone', 'leave-l', 'leave-r', 'enter-l', 'enter-r', 'hit', 'swap', 'away'].forEach((c) => el.classList.remove(c));
  spritePresence = true;
  if (!force) spritePlay('enter-l');
  return true;
}

/* 受击抖动：s=轻推，m=挨了一下，l=重击（人物抖 + 画面晃 + 白闪） */
let impactBusyUntil = 0;
function stageImpact(level) {
  const now = Date.now();
  if (now < impactBusyUntil) return;
  impactBusyUntil = now + 260;
  const targets = [$('#sprite')];
  const g = $('#sprite2');
  if (g && g.classList.contains('show')) targets.push(g);
  targets.forEach((el) => {
    if (!el || el.classList.contains('gone')) return;
    el.classList.remove('hit');
    void el.offsetWidth;
    el.classList.add('hit');
    setTimeout(() => el.classList.remove('hit'), 460);
  });
  if (level === 'l') {
    const pic = $('#pic');
    if (pic) {
      pic.classList.remove('pic-hit');
      void pic.offsetWidth;
      pic.classList.add('pic-hit');
      setTimeout(() => pic.classList.remove('pic-hit'), 520);
    }
    const fl = $('#flash');
    if (fl) {
      fl.classList.remove('on');
      void fl.offsetWidth;
      fl.classList.add('on');
      setTimeout(() => fl.classList.remove('on'), 300);
    }
  }
}

/* 从这一句里判有没有“动手”：只认动作，不认形容词。整轮只抖一次，取最重那级。 */
const HIT_HARD_RE = /(一巴掌|一记耳光|耳光|重重|狠狠|重击|砸|摔|撞上|推倒|揪住|掐住|拽倒|一拳|踢|枪响|开枪|砰|轰|踹)/;
const HIT_SOFT_RE = /(一把抓住|抓住|攥住|按住|拍在|拍桌|猛地|用力|扯|拉开|拽|推了|推开他|推到|抵住|捏住)/;
function impactLevelOf(text) {
  const t = String(text || '');
  if (!t || t.length > 80) return '';
  if (HIT_HARD_RE.test(t)) return 'l';
  if (HIT_SOFT_RE.test(t)) return 'm';
  return '';
}

function pushState(patch, opt) {
  return getJSON('/api/state', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(Object.assign({ state: patch }, opt || {})),
  }).catch(() => null);
}
function bgPatchForCurrent(id) {
  const pov = currentPov();
  const patch = { background: id, apart: !!(S.state && S.state.apart) };
  if (S.state && S.state.apart) patch[pov === 'char' ? 'bg_char' : 'bg_user'] = id;
  else { patch.bg_user = id; patch.bg_char = id; }
  return patch;
}

/* 在设置里手动换场景背景，意思是“我现在就要看这张图”。
   事件图（CG）和近景特写会把背景整块盖住——不一起收掉的话，背景其实换了，
   画面上却看不出任何变化，看着就像“保存没生效”。 */
function clearBgCovers(changed) {
  if (!changed) return {};
  const st = S.state || {};
  const patch = {};
  if (st.cg) { st.cg = ''; showCg(''); patch.cg = ''; }
  if (st.dist === 'near') {
    st.dist = 'far';
    if ($('#fDist')) $('#fDist').value = 'far';
    setNear('far', st.expression || 'normal');
    patch.dist = 'far';
  }
  return patch;
}

const IMG_CACHE = new Map();
function preloadImage(url) {
  if (!url) return Promise.resolve();
  if (IMG_CACHE.has(url)) return IMG_CACHE.get(url);
  const p = new Promise((resolve) => {
    const img = new Image();
    let done = false;
    const finish = () => { if (done) return; done = true; resolve(); };
    img.onload = finish;
    img.onerror = finish;
    img.src = url;
    setTimeout(finish, 8000);
  });
  IMG_CACHE.set(url, p);
  return p;
}
function currentPov() { return (S.state && S.state.pov) === 'char' ? 'char' : 'user'; }
/* 梦里的他如果是动物／影子／物件，画面里没有这套立绘，就只走文字，别让人形站在那儿说自己是狗。 */
const FORM_NONHUMAN_RE = /(狗|犬|貓|猫|鸟|鳥|狼|狐狸|狐|兔子|兔|蛇|鱼|魚|蝴蝶|蝶|鹿|马|馬|牛|羊|熊|虎|豹|兽|獸|动物|動物|玩偶|人偶|木偶|影子|幽灵|幽靈|雕像|石像|树|樹|花|风|風|雪|光|书|書|镜子|鏡子|娃娃|布偶|纸|紙)/;
function syncFormUI() {
  const st = S.state || {};
  const form = st.dream ? String(st.dream_form || '') : '';
  document.body.classList.toggle('formless', !!form && FORM_NONHUMAN_RE.test(form));
}
function syncPovUi(pov, instant) {
  const isChar = pov === 'char';
  document.body.classList.toggle('pov-char', isChar);
  document.body.classList.toggle('pov-user', !isChar);
  // 梦里他就在眼前，不能因为「现实里分开了」把立绘藏掉。
  const apartNow = !!(S.state && S.state.apart) && !(S.state && S.state.dream);
  document.body.classList.toggle('apart', apartNow);
  const selfOut = !!(S.state && S.state.self_out) && !(S.state && S.state.dream);
  /* 帳视角：下面的字是他第一人称，但立绘照常站在台上（分开、退场也不收，这是他自己的视角） */
  syncSpritePresence(isChar ? false : (apartNow || selfOut), !!instant);
  syncFormUI();
  document.body.classList.toggle('timeline-e', String(effectiveTimeline() || '').toUpperCase() === 'E');
  const b = $('#btnPov');
  if (b) {
    b.textContent = isChar ? '帳' : '我';
    b.title = isChar ? '当前：帳视角（我方输入为旁白）' : '当前：我方视角（実雪第一人称）';
    b.classList.toggle('on', isChar);
  }
  const flag = $('#povFlag');
  if (flag) flag.classList.toggle('show', isChar);
  if (isChar) {
    $('#near').classList.remove('show');
    $('#sprite').classList.remove('pat');
  }
}
async function preloadStateImages(patch) {
  const pov = patch.pov === 'char' ? 'char' : (patch.pov === 'user' ? 'user' : currentPov());
  const apart = patch.apart === undefined ? !!(S.state && S.state.apart) : !!patch.apart;
  const group = activeSpriteGroup();
  const urls = [];
  if (patch.background) { const it = bgItem(patch.background); if (it) urls.push(assetUrl(it.file)); }
  if (pov === 'char' || !apart) {
    if (patch.expression) {
      const bust = group.bust || {};
      const it = bust[patch.expression] || bust.normal;
      if (it) urls.push(assetUrl(it.file));
    }
    if (pov === 'user' && !apart && patch.dist === 'near' && !patch.guest) {
      const near = group.near || {};
      const it = near[patch.expression] || near.normal;
      if (it) urls.push(assetUrl(it.file));
    }
  }
  if (patch.guest) {
    const gg = ((S.manifest || {}).guests || {})[patch.guest];
    if (gg) {
      const key = (gg.bust || {})[S.guestFace] ? S.guestFace : (gg.order || ['calm'])[0];
      const it = (gg.bust || {})[key];
      if (it) urls.push(assetUrl(it.file));
    }
  }
  await Promise.all(urls.map(preloadImage));
}
async function applyState(patch, instant) {
  if (!patch) return;
  await preloadStateImages(patch);
  // 先把静音状态放好，再决定要不要加载 BGM
  if (patch.muted !== undefined) {
    // 走同一个开关：静音要当场断，不能只改 element 的 muted（WebAudio 链路里会漏音）
    setMuted(!!patch.muted);
  }
  if (patch.background) setBackground(patch.background, instant);
  const nextApart = (patch.apart === undefined ? !!(S.state && S.state.apart) : !!patch.apart)
    && !(S.state && S.state.dream);
  if (patch.expression && !(currentPov() === 'user' && nextApart)) setSprite(patch.expression, instant);
  if (patch.bgm && patch.bgm !== 'auto') setBgm(patch.bgm);
  else autoBgm(patch.background);
  if (patch.cg !== undefined) showCg(patch.cg);
  if (patch.muted !== undefined && !patch.muted && S.bgmStarted) {
    // 取消静音时如果还没挂音源，就把当前这首接上（Blob 那套走一遍）
    if (!audio.src && audio.dataset.id) { audio.dataset.src = ''; setBgm(audio.dataset.id); }
    audio.play().catch(() => {});
  }
  S.state = Object.assign({}, S.state, patch);
  if (patch.apart === false) { S.state.bg_user = S.state.background; S.state.bg_char = S.state.background; }
  if (patch.guest !== undefined) setGuest(S.state.guest, S.guestFace || 'calm', instant);
  syncPovUi(S.state.pov || 'user', instant);
  setNear(S.state.dist || 'far', S.state.expression || 'normal', instant);
  /* 从“分开”回到“同处”（他回来了、她走到他跟前）时，patch 里往往只有 apart/self_out，
     没有 expression —— 光把立绘层放出来，里面还是空的，看着就是“碰上了却没有人”。
     这里补一次图：该在、但还没挂上图，就按当前表情挂上。 */
  if ((patch.apart === false || patch.self_out === false) && spriteShouldShow() && !$('#sprite').__sprUrl) {
    setSprite(S.state.expression || 'normal', !!instant);
  }
  healSprite(false);   // 状态说“该在”，画面却不在了，这里补回来
  if (S.mode === 'online') paintAvatar();
}

async function refreshPovScene(pov) {
  const seq = ++S.povJudgeSeq;
  try {
    const res = await getJSON('/api/scene', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pov }),
    });
    if (!res || !res.ok || seq !== S.povJudgeSeq || currentPov() !== pov) return;
    const patch = {
      bg_user: res.bg_user, bg_char: res.bg_char, apart: !!res.apart,
    };
    const target = pov === 'char' ? res.bg_char : res.bg_user;
    const changed = target && target !== S.state.background;
    S.state = Object.assign({}, S.state, patch);
    if (target) patch.background = target;
    if (changed) {
      await applyState(patch, false);
      const label = pov === 'char' ? res.char_label : res.user_label;
      if (label) toast('地点：' + label);
    } else {
      syncPovUi(currentPov());
    }
  } catch (e) { /* 判断失败就维持当前画面，不打断 */ }
}

async function setPov(pov) {
  if (S.mode === 'online') { toast('线上模式不切视角'); return; }
  const next = pov === 'char' ? 'char' : 'user';
  S.state.pov = next;
  // 先把各自记住的地点换上去；模型判断回来后再校正
  const target = next === 'char' ? S.state.bg_char : S.state.bg_user;
  if (target && bgItem(target) && target !== S.state.background) {
    S.state.background = target;
    setBackground(target, false);
  }
  syncPovUi(next);
  setSprite(S.state.expression || 'normal', true);
  setNear(S.state.dist || 'far', S.state.expression || 'normal', true);
  if (next === 'char') $('#near').classList.remove('show');
  await pushState({ pov: next, background: S.state.background }, { silent: true, keep_bg_slots: true });
  refreshPovScene(next);
}


/* ---------------- 文本：名牌 + 一句台词 ---------------- */
const sayEl = () => $('#say');
const speakerEl = () => $('#speaker');
const nextDot = () => $('#nextDot');

const NAME_HIM = '雅楽代 帳';
const NAME_ME = '九重 実雪';
const GUEST_NAMES = {
  kagami: '平井 鏡太郎',
  kyoko: '京子',
  sayuri: '小百合',
  father: '雅樂代 暁',
  mother: '雅樂代 香穗留',
};

/* 路人/环境声的说话人：有名字就用名字，没有名字就用具体身份 */
function isAmbientName(name) {
  const n = String(name || '').trim();
  if (!n || n.length > 16) return false;
  if (/^(帳|实雪|実雪|雅楽代|九重|平井|鏡太郎|镜太郎|暁|香[穗穂]留|かほる|我|你|他|她|旁白|旁白者|叙述|时间|地点|备注|控制|场景|画面)$/.test(n)) return false;
  if (/^(客人|路人|店員|店员|店長|店长|店主|老板|同學|同学|同級生|同级生|学生|學生|老师|教師|教师|前辈|前輩|后辈|後輩|阿姨|大叔|婆婆|爷爷|爺爺|奶奶|小姐|女士|先生|常客|服务员|服務員|收银员|收銀員|邻桌|鄰桌)/.test(n)) return true;
  if (/^[\u4e00-\u9fffぁ-んァ-ヶー]{2,6}$/.test(n)) return true;
  if (/^[A-Za-z][A-Za-z\-]{1,11}$/.test(n)) return true;
  return false;
}
function ambientSpeaker(scan) {
  const known = scan.match(/^(客人\s*[0-9０-９一二三四五六七八九十A-Za-z]+|路人(?:\s*[甲乙丙丁A-Za-z0-9０-９]*)?|店員|店员|常客)\s*[：:]\s*/);
  if (known) return { name: known[1].replace(/\s+/g, ''), length: known[0].length };
  const m = scan.match(/^([^\s：:，。！？、；「」『』（）()]{1,16})\s*[：:]\s*/);
  if (!m || !isAmbientName(m[1])) return null;
  return { name: m[1], length: m[0].length };
}

/* 一行是谁说的：`鏡太郎[cold]：「…」` 归配角；「…」归帳；括号里是心声；其余是旁白/动作（不显示名字） */
function parseLine(line) {
  const raw = String(line);
  const m = raw.match(/^(?:(?:平井|雅[樂乐楽]代)\s*)?(鏡太郎|镜太郎|京子|小百合|暁|香[穗穂]留|かほる)\s*(?:\[([A-Za-z_]+)\])?\s*[：:]\s*/);
  if (m) {
    // 正则只有两个捕获组：组1＝名字，组2＝表情键。之前写成 m[2]/m[3]，
    // 名字永远取到 undefined，于是连正确的「鏡太郎：」都被解析成 mother。
    const n = m[1];
    const gid = (n === '鏡太郎' || n === '镜太郎') ? 'kagami'
      : (n === '京子' ? 'kyoko' : (n === '小百合' ? 'sayuri' : (n === '暁' ? 'father' : 'mother')));
    return { who: GUEST_NAMES[gid], guest: gid, face: (m[2] || 'calm').toLowerCase(),
      text: raw.slice(m[0].length), kind: 'say' };
  }
  const wrapped = raw.trim().match(/^[「『]([\s\S]*)[」』]$/);
  const scan = wrapped ? wrapped[1] : raw;
  /* 模型会照原包脚本的样子把名字和表情键漏出来（帳[grin_blush]：「…」）。
     界面上不该出现这串东西：名字前缀吃掉，表情键拿去换立绘。 */
  const selfLab = raw.match(/^(?:雅[樂乐楽]代\s*)?(帳|帐|実雪|实雪)\s*(?:\[([A-Za-z_]+)\])?\s*[：:]\s*/) ||
                  raw.match(/^(?:雅[樂乐楽]代\s*)?(帳|帐|実雪|实雪)\s*(?:\[([A-Za-z_]+)\])?\s*(?=[「『])/);
  if (selfLab) {
    const me = (selfLab[1] === '実雪' || selfLab[1] === '实雪');
    const fk = selfLab[2] ? selfLab[2].toLowerCase() : '';
    const rest = raw.slice(selfLab[0].length).trim();
    const kind = /^[（(]/.test(rest) ? 'inner' : 'say';
    return { who: me ? NAME_ME : NAME_HIM, guest: '', face: (fk && FACE_ORDER.indexOf(fk) >= 0) ? fk : null,
      text: rest, kind: kind };
  }
  const amb = ambientSpeaker(scan);
  if (amb) {
    const txt = scan.slice(amb.length).trim().replace(/^[「『]/, '').replace(/[」』]$/, '');
    return { who: amb.name, guest: '', face: null, text: txt, kind: 'say', ambient: true };
  }
  const t = raw.trim();
  if (/^[「『]/.test(t)) return { who: NAME_HIM, guest: '', face: null, text: t, kind: 'say' };
  if (/^[（(]/.test(t)) return { who: NAME_HIM, guest: '', face: null, text: t, kind: 'inner' };
  return { who: '', guest: '', face: null, text: t, kind: 'nar' };
}

/* 显示层兜底：行首挂了帳的名字，可台词里却在被叫「雅楽代くん」「帳君」——那说的人就不可能是帳，
   这句话一定属于旁边的另一个说话人（同学、店员、路人）。改挂到最近一次出场的那个名字上；
   没有可用的名字时退成旁白，总之不能算帳说的。 */
/* 只靠身份称呼开口的人（男同学、店員、邻桌客人……）：他们不占配角立绘。 */
const NPC_ONLY_SAY_RE = /(?:^|\n)\s*(?:男同学|女同学|男同學|女同學|同班同学|同級生|同级生|男生|女生|那个男生|那個男生|那个女生|那個女生|同学|同學|路人[^\n：:]{0,6}|店員|店员|店主|店长|店長|老板|老闆|邻桌[^\n：:]{0,4}|鄰桌[^\n：:]{0,4}|客人[0-9０-９一二三四五六七八九十]*|常客)\s*[：:]/;
const SELF_THIRD_RE = /雅[樂乐楽]代\s*(?:くん|君|さん|様)|帳\s*(?:くん|君)/;
/* 旁白里点到的名字（「爱子听了我的话」「店員笑着」）：前一句是这种旁白时，
   下一句要是被错挂到帳头上，至少还能把名字找回来。 */
const NPC_HEAD_RE = /^([\u4e00-\u9fff]{2,3})(?:小姐|女士|さん|君|くん|先生)?(?=听|聽|说|說|看|笑|皱|皺|抬|低|凑|湊|点|點|摇|搖|叹|嘆|站|坐|伸|把|用|问|問|答|愣|楞|抿|哼|瞪|转|轉|靠|叫|缩|縮|歪|弯|彎|侧|側|扶|拍|推|拉|正|走|端|拿)/;
function npcHeadName(text) {
  const m = String(text || '').match(NPC_HEAD_RE);
  return (m && isAmbientName(m[1])) ? m[1] : '';
}
/* 显示层兜底：旁白里正在写京子（「京子小姐正拿着托盘…」），紧跟着一句却挂在帳名下，
   句子里还是「わね／のよ／かしら」这种女性语尾、也没有他的自称（俺／僕）——那这句是京子说的，
   台词归她、立绘也换成她。 */
const HIM_SELF_RE = /(俺|僕|おれ|ぼく)/;
const FEM_TAIL_RE = /(わね|わよ|のよ|かしら|だわ|ですわ|ませんわ|いやだわ|のよね)/;
function fixKyokoSpeaker(it, recentNar) {
  if (!it || it.guest || it.who !== NAME_HIM) return it;
  if (it.kind !== 'say') return it;
  const t = String(it.text || '');
  if (HIM_SELF_RE.test(t)) return it;
  if (!FEM_TAIL_RE.test(t)) return it;
  if (!/京子/.test(String(recentNar || ''))) return it;
  return Object.assign({}, it, { who: '京子', guest: 'kyoko', face: it.face || null });
}

function fixSelfThirdSpeaker(it, lastNpc) {
  if (!it || it.guest || it.who !== NAME_HIM) return it;
  if (it.kind !== 'say' && it.kind !== 'inner') return it;
  if (!SELF_THIRD_RE.test(String(it.text || '').slice(0, 40))) return it;
  return Object.assign({}, it, { who: lastNpc || '', guest: '', face: null });
}

function setSpeaker(name) { speakerEl().textContent = name; }

/* 历史里可能留着旧版泄漏的工具包装：显示前再洗一遍，别让 default_api 出现在抽屉里 */
/* 显示层兜底：行首挂着父母名字、说的却是同学口吻（自称“僕”、备考、叫我出来、
   屋台、苹果糖、要帮忙），这种行一定是镜太郎——只看内容本身，不依赖当轮消息。 */
const DISP_PARENT_LINE_RE = /^(?:(?:雅[樂乐楽]代)[\s・]*)?(香[穗穂]留|かほる|暁)(\s*(?:\[[^\]]*\])?\s*[：:])/;
const DISP_TONE_RE = /(叫我出来|我在忙|我还要备考|备考|森下|老师|同学|学校|咖啡屋|咖啡厅|待宵亭|纯喫茶|苹果糖|受験|勉強|呼び出|僕は|僕まで|なぜ僕|荷物持ち|屋台|りんご飴|勝手に|突然被叫|手伝う|手を貸|九重さんが|一言も言って)/;
// 本家背景 id（与 engine HOME_BG 保持一致）：父母在这里合理出场，纠错一律豁免。
const HOME_BG_IDS = new Set(['bg_001', 'bg_002', 'bg_003', 'bg_004', 'bg_005', 'bg_006', 'bg_007', 'bg_130']);
// 旁白说 guest 离场（出门、脚步声消失、背影远去……）：立绘必须跟着退场。
const GUEST_LEAVE_RE = /(平井|鏡太郎|镜太郎|京子|香[穗穂]留|二人|两人|他俩|他们|脚步声|背影)[\s\S]{0,30}(离开|离去|走出|走了(?!过来)|出去|出门|告辞|先回去|回去了|回家|消失|远去|渐远|退场|走开|回柜台|回到柜台|回后厨|进后厨|退到一边)|(?:离开|走出)[\s\S]{0,8}(房间|门口|大门|走廊|咖啡店|咖啡厅|店门)/;
function fixGuestDisplay(text) {
  // 本家场景：父母合理在场，不做显示层改名。
  if (S.state && HOME_BG_IDS.has(String(S.state.background))) return text;
  return String(text || '').split('\n').map((ln) => {
    const t = ln.trim();
    const m = t.match(DISP_PARENT_LINE_RE);
    if (!m) return ln;
    const body = t.slice(m[0].length);
    if (DISP_TONE_RE.test(body)) return ln.replace(DISP_PARENT_LINE_RE, '鏡太郎$2');
    return ln;
  }).join('\n');
}
function cleanAssistantText(text) {
  let s = String(text || '').replace(/\r/g, '');
  // 清掉模型漏出的韩文音节（例如「정呼」开头的정）；这个角色只说日文/中文
  s = s.replace(/[\u1100-\u11FF\u3130-\u318F\uA960-\uA97F\uAC00-\uD7AF\uD7B0-\uD7FF]/g, '');
  s = s.replace(/@+\s*@*\s*S\s*T\s*A\s*T\s*E/gi, '@@STATE');
  s = s.replace(/(^|\n)\s*(?:default_api|tool_call|function_call)\s*:[^\n{]*\{\s*content\s*:\s*/gi, '$1');
  s = s.replace(/default_api\s*:[^\n{]*\{\s*content\s*:\s*/gi, '');
  s = s.replace(/\bagw_emit_[0-9a-z]+\s*\{\s*content\s*:\s*/gi, '');
  const joined = s.split('\n').map((line) => {
    let t = line.trim().replace(/^["']+|["']+$/g, '');
    t = t.replace(/([^\n])[ \t]*@@STATE/gi, '$1\n@@STATE');
    const at = t.search(/@@STATE/i);
    if (at >= 0) t = t.slice(0, at).trim();
    if (!t || /^@@/.test(t)) return '';
    if (/^(?:default_api|agw_emit|tool_call|function_call|content)\s*[:：{]/i.test(t)) return '';
    return t;
  }).filter(Boolean).join('\n');
  // 所有 assistant 文本的统一出口都在这里，渲染层纠错做最后一道保险
  return fixGuestDisplay(joined);
}
/* 历史：照原版的样子，一行「名字：内容」，不用气泡；他发来的一串也按行拆 */
/* 每一行右边各有一个 ×，删掉的只是那一句；一句都删光，这条记录自己消失 */
function renderHistory(pairs, target, channel) {
  const ch = channel === 'online' ? 'online' : 'offline';
  target.innerHTML = '';
  if (!pairs || !pairs.length) {
    const d = document.createElement('div');
    d.className = 'hempty';
    d.textContent = '（这条线还没有记录）';
    target.appendChild(d);
    return;
  }
  let i = 0;
  let lastNpc = '';
  while (i < pairs.length) {
    const start = i;
    const p = pairs[i];
    const group = [p];
    if (p && p.role === 'user' && pairs[i + 1] && pairs[i + 1].role === 'assistant') {
      group.push(pairs[i + 1]);
    }
    const wrap = document.createElement('div');
    wrap.className = 'hgroup';
    group.forEach((item, gi) => {
      const isUser = item.role === 'user';
      const body = isUser ? String(item.content || '') : cleanAssistantText(item.content);
      body.split('\n').map((s) => s.trim()).filter(Boolean).forEach((s, li) => {
        const charPov = isUser && item.pov === 'char';
        const act = isUser && (/^[（(]/.test(s) || charPov); // 她自己的动作 / 帳视角旁白都不挂名字
        let pl = act ? { who: '', text: s } : (isUser ? { who: NAME_ME, text: s } : parseLine(s));
        if (pl && pl.ambient && pl.who) lastNpc = pl.who;
        else if (pl) { const h = npcHeadName(pl.text); if (h) lastNpc = h; }
        if (!isUser) pl = fixSelfThirdSpeaker(pl, lastNpc);
        const d = document.createElement('div');
        d.className = 'hrow ' + (isUser ? (pl.who ? 'me' : 'nar') : (pl.ambient ? 'npc' : (pl.who ? 'him' : 'nar')));
        /* 长按多选要按「记录索引 + 句索引」定位，删的时候才不会串行 */
        d.dataset.hi = String(start + gi);
        d.dataset.li = String(li);
        d.dataset.raw = s;
        const tx = document.createElement('span');
        tx.className = 'htxt';
        tx.textContent = (pl.who ? pl.who + '：' : '') + pl.text;
        const del = document.createElement('button');
        del.type = 'button';
        del.className = 'hdel-inline';
        del.title = '删掉这一句';
        del.setAttribute('aria-label', '删掉这一句');
        del.textContent = '×';
        del.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          deleteHistoryLine(ch, start + gi, li);
        });
        d.appendChild(tx);
        d.appendChild(del);
        wrap.appendChild(d);
      });
    });
    target.appendChild(wrap);
    i += group.length;
  }
  target.scrollTop = target.scrollHeight;
}

/* 整条 / 整轮删除（保留给内部重来用；抽屉里走单句删除） */
async function deleteHistoryRange(channel, index, count, quiet) {
  if (S.busy) { toast('等这一轮回复完再删'); return false; }
  const ch = channel === 'online' ? 'online' : 'offline';
  try {
    const r = await getJSON('/api/history/delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ channel: ch, index, count }),
    });
    if (!r.ok) { toast(r.error || '删除失败'); return false; }
    applyHistoryChange(ch, r.history);
    if (!quiet) toast('已删除，不再进入上下文');
    return true;
  } catch (e) {
    toast('删除失败：' + e.message);
    return false;
  }
}

/* 只删第 index 条记录里第 line 行（非空行计数），这一句不再进上下文 */
async function deleteHistoryLine(channel, index, line) {
  if (S.busy) { toast('等这一轮回复完再删'); return false; }
  const ch = channel === 'online' ? 'online' : 'offline';
  try {
    const r = await getJSON('/api/history/delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ channel: ch, index, line }),
    });
    if (!r.ok) { toast(r.error || '删除失败'); return false; }
    applyHistoryChange(ch, r.history);
    return true;
  } catch (e) {
    toast('删除失败：' + e.message);
    return false;
  }
}

/* 从某一句起，后面的全删（剧情回滚）：这句话之前的留着，这句所在那条只留它前面的行 */
async function truncateHistoryAt(channel, index, line) {
  if (S.busy) { toast('等这一轮回复完再删'); return false; }
  const ch = channel === 'online' ? 'online' : 'offline';
  try {
    const r = await getJSON('/api/history/truncate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ channel: ch, index, line }),
    });
    if (!r.ok) { toast(r.error || '删除失败'); return false; }
    applyHistoryChange(ch, r.history);
    toast(r.removed ? '后面的 ' + r.removed + ' 条都删掉了' : '已经删掉了');
    return true;
  } catch (e) {
    toast('删除失败：' + e.message);
    return false;
  }
}

/* ── 历史抽屉：长按多选删除（线下 / 线上两条线都能用）──────────
   和线上聊天气泡那套多选是一个思路：长按一句进选中态，点其它句加减，
   底部一条把「已选 N 句」和删除摆出来。删的粒度是「一句」，不是整段。 */
function hsKey(row) {
  return String(row.dataset.hi) + ':' + String(row.dataset.li);
}
function hsPaint() {
  const log = $('#histLog');
  if (!log || !S.hsSel) return;
  log.querySelectorAll('.hrow').forEach((r) => {
    if (r.dataset.hi === undefined) return;
    r.classList.toggle('picked', S.hsSel.has(hsKey(r)));
  });
  const n = S.hsSel.size;
  const c = $('#hsCount');
  if (c) c.textContent = n ? '已选 ' + n + ' 句' : '选几句要删的';
  const d = $('#hsDel');
  if (d) d.disabled = n === 0;
}
function hsEnter(seed) {
  const log = $('#histLog');
  if (!log) return;
  S.hsSel = new Set();
  log.classList.add('hs-on');
  const dr = $('#drawer');
  if (dr) dr.classList.add('hs-mode');
  const bar = $('#hsBar');
  if (bar) bar.classList.add('on');
  if (seed && seed.dataset && seed.dataset.hi !== undefined) S.hsSel.add(hsKey(seed));
  hsPaint();
}
function hsExit() {
  S.hsSel = null;
  const log = $('#histLog');
  if (log) {
    log.classList.remove('hs-on');
    log.querySelectorAll('.hrow.picked').forEach((r) => r.classList.remove('picked'));
  }
  const dr = $('#drawer');
  if (dr) dr.classList.remove('hs-mode');
  const bar = $('#hsBar');
  if (bar) bar.classList.remove('on');
}
async function hsDelete() {
  if (!S.hsSel || !S.hsSel.size) return;
  if (S.busy) { toast('等这一轮回复完再删'); return; }
  const ch = S.histView || 'offline';
  /* 倒序删：后面的句子先走，前面的索引就不会被顶掉 */
  const jobs = [...S.hsSel].map((k) => k.split(':').map((n) => Number(n)))
    .filter(([hi, li]) => Number.isInteger(hi) && Number.isInteger(li) && hi >= 0 && li >= 0)
    .sort((a, b) => (b[0] - a[0]) || (b[1] - a[1]));
  hsExit();
  let ok = 0;
  let last = null;
  try {
    for (const [index, line] of jobs) {
      const r = await getJSON('/api/history/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ channel: ch, index, line }),
      });
      if (r && r.ok) { ok += 1; last = r.history || []; }
    }
    if (last) applyHistoryChange(ch, last);
    if (ok) toast('删掉 ' + ok + ' 句，不再进入上下文');
    else toast('没删掉，记录可能已经变了');
  } catch (e) {
    toast('删除失败：' + e.message);
  }
}
/* ── 长按一句：弹出小菜单（复制 / 删除这句 / 多选）────────────
   iOS 上 navigator.clipboard 要用户手势，复制放在菜单按钮的 click 里就成立；
   不支持异步 API 的旧内核退回 textarea + execCommand。 */
let hsMenuRow = null;
function copyToClipboard(txt) {
  const text = String(txt || '');
  if (!text) return Promise.resolve(false);
  if (navigator.clipboard && navigator.clipboard.writeText) {
    return navigator.clipboard.writeText(text).then(() => true).catch(() => legacyCopy(text));
  }
  return Promise.resolve(legacyCopy(text));
}
function legacyCopy(text) {
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.left = '-9999px';
    ta.style.top = '0';
    document.body.appendChild(ta);
    ta.select();
    ta.setSelectionRange(0, text.length);
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch (e) { return false; }
}
function hsMenuClose() {
  hsMenuRow = null;
  const m = $('#hsMenu');
  if (m) m.hidden = true;
}
function hsMenuOpen(row) {
  const m = $('#hsMenu');
  if (!m || !row) return;
  hsMenuRow = row;
  m.hidden = false;
}
// 点别处就收起
document.addEventListener('pointerdown', (e) => {
  const m = $('#hsMenu');
  if (!m || m.hidden) return;
  if (e.target && e.target.closest && e.target.closest('#hsMenu')) return;
  hsMenuClose();
}, true);
(function bindHsMenu() {
  const m = $('#hsMenu');
  if (!m) return;
  m.addEventListener('click', async (e) => {
    const btn = e.target && e.target.closest && e.target.closest('button[data-act]');
    if (!btn) return;
    e.preventDefault();
    e.stopPropagation();
    const act = btn.getAttribute('data-act');
    const row = hsMenuRow;
    if (!row) { hsMenuClose(); return; }
    if (act === 'copy') {
      const tx = row.querySelector('.htxt');
      const txt = tx ? tx.textContent : String(row.dataset.raw || '');
      const ok = await copyToClipboard(txt);
      hsMenuClose();
      toast(ok ? '已复制这句' : '复制失败，长按那行试试手动选');
      return;
    }
    if (act === 'del') {
      hsMenuClose();
      const hi = Number(row.dataset.hi), li = Number(row.dataset.li);
      if (Number.isInteger(hi) && Number.isInteger(li)) deleteHistoryLine(S.histView || 'offline', hi, li);
      return;
    }
    if (act === 'cut') {
      hsMenuClose();
      const hi = Number(row.dataset.hi), li = Number(row.dataset.li);
      if (!Number.isInteger(hi)) return;
      const ch = S.histView || 'offline';
      const arr = histOf(ch);
      const left = Math.max(0, arr.length - hi);
      if (!confirm('从这一句起，后面 ' + left + ' 条记录全部删掉？\n删掉的内容以后不会再进入上下文，也找不回来了。')) return;
      truncateHistoryAt(ch, hi, li);
      return;
    }
    if (act === 'multi') {
      hsMenuClose();
      hsEnter(row);
    }
  }, true);
})();

/* 长按 460ms 弹出菜单；手指一移就当滚动，取消计时 */
function bindHistLongPress() {
  const log = $('#histLog');
  if (!log || log.dataset.hsBound) return;
  log.dataset.hsBound = '1';
  let timer = 0;
  let seed = null;
  let sx = 0;
  let sy = 0;
  let swallow = 0;
  let heldTop = -1;                    // 按住那一刻的滚动位置（-1 = 没在按住）
  const stop = () => { if (timer) { clearTimeout(timer); timer = 0; } };
  /* iOS / Safari 长按会顺手起原生文字选择，浏览器为了露出选区会把这一栏往回滚，
     看起来就是「长按一下，页面突然跳到最上面」。按之前的位置记下来，弹出菜单后按住不动，
     再顺手把被按的那一句放回视线里。 */
  const keepScroll = (row) => {
    const want = heldTop;
    const fix = () => {
      if (!log.isConnected) return;
      if (Math.abs(log.scrollTop - want) > 1) {
        log.style.scrollBehavior = 'auto';
        log.scrollTop = want;
        log.style.scrollBehavior = '';
      }
      if (row && row.isConnected) {
        const lr = log.getBoundingClientRect();
        const rr = row.getBoundingClientRect();
        if (rr.top < lr.top + 4 || rr.bottom > lr.bottom - 4) {
          row.scrollIntoView({ block: 'nearest' });
        }
      }
    };
    fix();
    requestAnimationFrame(fix);
    [60, 180, 360, 700].forEach((ms) => setTimeout(fix, ms));
  };
  /* 按住不动的这段时间里，只要这一栏自己滚了（原生选区去把内容拉回视线），立刻按回去 */
  log.addEventListener('scroll', () => {
    if (heldTop < 0) return;
    if (Math.abs(log.scrollTop - heldTop) <= 1) return;
    log.style.scrollBehavior = 'auto';
    log.scrollTop = heldTop;
    log.style.scrollBehavior = '';
  }, { passive: true });
  const arm = (row, x, y) => {
    stop();
    if (!row) return;
    seed = row; sx = x; sy = y;
    heldTop = log.scrollTop;
    timer = setTimeout(() => {
      timer = 0;
      if (!seed || S.hsSel) return;
      hsMenuOpen(seed);
      keepScroll(seed);
      swallow = Date.now() + 600;      // 长按之后紧跟的那次 click 不要当成勾选
      try { if (navigator.vibrate) navigator.vibrate(8); } catch (_) {}
    }, 460);
  };
  log.addEventListener('touchstart', (e) => {
    if (S.hsSel) return;
    const row = e.target.closest && e.target.closest('.hrow');
    if (!row || row.dataset.hi === undefined) return;
    const t = (e.touches && e.touches[0]) || {};
    arm(row, t.clientX || 0, t.clientY || 0);
  }, { passive: true });
  log.addEventListener('touchmove', (e) => {
    if (!timer) return;
    const t = (e.touches && e.touches[0]) || {};
    if (Math.abs((t.clientX || 0) - sx) > 10 || Math.abs((t.clientY || 0) - sy) > 10) { stop(); heldTop = -1; }
  }, { passive: true });
  ['touchend', 'touchcancel'].forEach((ev) => {
    log.addEventListener(ev, () => {
      stop();
      seed = null;
      /* 菜单还开着就继续钉住位置，免得抬手那一下又跳一次 */
      setTimeout(() => { const m = $('#hsMenu'); if (!m || m.hidden) heldTop = -1; }, 900);
    }, { passive: true });
  });
  /* 桌面端（浏览器调试）用鼠标长按，逻辑一样 */
  log.addEventListener('mousedown', (e) => {
    if (S.hsSel || e.button !== 0) return;
    const row = e.target.closest && e.target.closest('.hrow');
    if (!row || row.dataset.hi === undefined) return;
    arm(row, e.clientX, e.clientY);
  });
  log.addEventListener('mousemove', (e) => {
    if (!timer) return;
    if (Math.abs(e.clientX - sx) > 10 || Math.abs(e.clientY - sy) > 10) { stop(); heldTop = -1; }
  });
  log.addEventListener('mouseup', () => {
    stop();
    seed = null;
    setTimeout(() => { const m = $('#hsMenu'); if (!m || m.hidden) heldTop = -1; }, 900);
  });
  /* 选中态里点哪儿就是勾哪儿 */
  log.addEventListener('click', (e) => {
    if (!S.hsSel) return;
    if (Date.now() < swallow) { e.preventDefault(); e.stopPropagation(); return; }
    const row = e.target.closest && e.target.closest('.hrow');
    if (!row || row.dataset.hi === undefined) return;
    e.preventDefault();
    e.stopPropagation();
    const k = hsKey(row);
    if (S.hsSel.has(k)) S.hsSel.delete(k); else S.hsSel.add(k);
    hsPaint();
  }, true);
}

function applyHistoryChange(ch, hist) {
  const arr = hist || [];
  setHistOf(ch, arr);
  if (ch === 'offline') {
    showLastLine(arr);
  } else if (S.mode === 'online' && S.chatView === 'chat' && ch === curChannel()) {
    renderOnlineHistory(arr);
  }
  if (S.mode === 'online') renderChatList();
  if ((S.histView || 'offline') === ch) paintHistView(false);
  updateRetryBtn();
}

/* 本地也记一笔，抽屉才不会停在打开那一刻的旧内容 */
function pushHist(channel, role, content, extra) {
  const arr = histOf(channel);
  arr.push(Object.assign({ role, content }, extra || {}));
  if ($('#drawer').classList.contains('open') && (S.histView || 'offline') === channel) {
    paintHistView(true);
  }
}

/* ---------------- 历史抽屉：线下 / 线上两条线分开看，打开就重抓一次 ---------------- */
function drawerTabPaint() {
  document.querySelectorAll('.dtab').forEach((b) => {
    b.classList.toggle('on', b.dataset.ch === (S.histView || 'offline'));
  });
}
function scrollHistBottom() {
  const el = $('#histLog');
  if (!el) return;
  el.style.scrollBehavior = 'auto';
  el.scrollTop = el.scrollHeight;
  requestAnimationFrame(() => { el.style.scrollBehavior = ''; });
}
function paintHistView(keepBottom) {
  const ch = S.histView || 'offline';
  const arr = histOf(ch);
  renderHistory(arr, $('#histLog'), ch);
  if (keepBottom !== false) {
    scrollHistBottom();
    setTimeout(scrollHistBottom, 120);
  }
}
async function loadDrawer(ch) {
  if (S.hsSel) hsExit();          // 换一条历史就清掉上一轮的选中
  S.histView = ch;
  drawerTabPaint();
  const co = $('#btnClearOnline');
  if (co) co.hidden = ch !== 'online';
  paintHistView();
  $('#histLog').classList.add('loading');
  try {
    const r = await getJSON('/api/history?channel=' + ch + '&t=' + Date.now());
    const h = r.history || [];
    setHistOf(ch, h);
    if ((S.histView || 'offline') === ch && $('#drawer').classList.contains('open')) {
      paintHistView(true);
      requestAnimationFrame(scrollHistBottom);
      setTimeout(scrollHistBottom, 260);
    }
  } catch (e) { /* 抓失败就先用本地的 */ }
  finally {
    $('#histLog').classList.remove('loading');
    setTimeout(scrollHistBottom, 160);
  }
}
function openDrawer() {
  closePanel();
  closeMemory();
  closeDiary();
  $('#drawer').classList.add('open');
  syncScrim();
  loadDrawer(S.mode === 'online' ? 'online' : 'offline');
  requestAnimationFrame(scrollHistBottom);
}
document.querySelectorAll('.dtab').forEach((b) => {
  b.onclick = () => loadDrawer(b.dataset.ch);
});

function setSpeed(ms) {
  S.cfg.ui.typing_speed = Number(ms);
  $('#fSpeed').value = ms;
  $('#speedHint').textContent = ms + 'ms / 字';
}
function setFont(px) {
  S.cfg.ui.font_size = Number(px);
  sayEl().style.fontSize = px + 'px';
  $('#fFont').value = px;
  $('#fontHint').textContent = px + 'px';
}

/* 一句一句打出来；点框内任意处 = 立刻显示完 */
function typeText(text, cls) {
  return new Promise((resolve) => {
    const el = sayEl();
    el.className = 'say ' + (cls || '') + (text.length > 55 ? ' long' : '');
    el.textContent = '';
    S.typing = true;
    S.skip = false;
    nextDot().classList.remove('on');
    const ms = Math.max(5, Number(S.cfg.ui.typing_speed || 30));
    const chars = Array.from(text);
    const total = chars.length;
    let i = 0, acc = 0, last = performance.now(), raf = 0;
    const finish = () => {
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      el.textContent = text;
      S.typing = false;
      nextDot().classList.add('on');
      resolve();
    };
    // 一帧只写一次 DOM（最多 30 字）；原来是每 5ms 写一次，长句会把主线程排死
    const step = (now) => {
      if (S.skip) { finish(); return; }
      const dt = Math.min(500, Math.max(0, now - last));
      last = now;
      acc += dt;
      const due = Math.floor(acc / ms);
      if (due > 0) {
        acc -= due * ms;
        i = Math.min(total, i + Math.min(due, 30));
        el.textContent = chars.slice(0, i).join('');
      }
      if (i >= total) { finish(); return; }
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
  });
}

/* 对话框分页：按当前框的实际可用高度切，手机窄屏/电脑宽屏都自适应。
   长台词不再硬塞进一个框里被底部切掉，而是切成几页，点一下/自动翻下一页。 */
function ensureSayProbe() {
  let probe = document.getElementById('__sayProbe');
  if (!probe) {
    probe = document.createElement('div');
    probe.id = '__sayProbe';
    probe.setAttribute('aria-hidden', 'true');
    probe.style.cssText = 'position:absolute;left:0;top:0;height:auto;max-height:none;overflow:visible;visibility:hidden;pointer-events:none;z-index:-1;';
    stage.appendChild(probe);
  }
  return probe;
}
function splitTextToPages(text, cls) {
  text = String(text || '');
  const chars = Array.from(text);
  if (!chars.length) return [''];
  const say = sayEl();
  const dlg = $('#dialog');
  if (!dlg.clientWidth || !dlg.clientHeight) return [text];
  const dlgCS = getComputedStyle(dlg);
  const avail = Math.max(32, dlg.clientHeight - say.offsetTop - (parseFloat(dlgCS.paddingBottom) || 0) - 12);
  const long = text.length > 55;
  const probe = ensureSayProbe();
  probe.className = 'say ' + (cls || '') + (long ? ' long' : '');
  probe.style.width = say.offsetWidth + 'px';
  probe.style.fontSize = say.style.fontSize || '';
  probe.style.lineHeight = say.style.lineHeight || '';
  const fits = (t) => { probe.textContent = t; return probe.scrollHeight <= avail; };
  if (fits(text)) return [text];
  const pages = [];
  let rest = chars, guard = 0;
  while (rest.length && guard++ < 40) {
    if (fits(rest.join(''))) { pages.push(rest.join('').replace(/\s+$/, '')); break; }
    let lo = 1, hi = rest.length - 1;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if (fits(rest.slice(0, mid).join(''))) lo = mid; else hi = mid - 1;
    }
    let cut = Math.max(1, lo);
    // 只回头看最近的一小段，找一个标点收尾；不在离得太远的地方硬切，避免整页空掉一半。
    const back = Math.max(8, Math.floor(cut * 0.22));
    for (let i = cut; i >= Math.max(1, cut - back); i--) {
      if (/[。！？!?…、，,．.」』）)】]/.test(rest[i - 1])) { cut = i; break; }
    }
    if (cut >= rest.length) cut = rest.length - 1;
    const piece = rest.slice(0, cut).join('').replace(/\s+$/, '');
    if (piece) pages.push(piece);
    rest = rest.slice(cut);
  }
  return pages.length ? pages : [text];
}
function showNextHistoryPage() {
  const q = S.histPageQueue;
  if (!q || !q.pages.length) return false;
  const next = q.pages.shift();
  typeText(next, q.cls + (q.long ? ' long' : ''));
  if (!q.pages.length) S.histPageQueue = null;
  return true;
}

/* 停顿：到点自己继续；他说话时点一下也能提前翻下一句 */
function pause(ms) {
  return new Promise((resolve) => {
    const t = setTimeout(() => { S.waitFn = null; resolve(); }, ms);
    S.waitFn = () => { clearTimeout(t); S.waitFn = null; resolve(); };
  });
}

/* 一行是什么类型：他说出口的「」／心声（括号）／其他（当成心声处理） */
function lineKind(s) {
  if (/^[「『]/.test(s)) return 'say';
  if (/^[（(]/.test(s)) return 'inner';
  if (/^[＊*]/.test(s)) return 'inner'; // 旧格式兜底：＊动作 也当心声
  return 'inner';
}

/* 自动 / 手动播放 */
function manualMode() {
  const v = (S.cfg && S.cfg.ui) ? S.cfg.ui.autoplay : 1;
  return Number(v === undefined ? 1 : v) === 0;
}
function waitClick(ms) {
  return new Promise((resolve) => {
    S.waitFn = () => { S.waitFn = null; resolve(); };
    if (ms) setTimeout(() => { if (S.waitFn) { const f = S.waitFn; S.waitFn = null; f(); } }, ms);
  });
}

/* ---------------- 语音（MiniMax T2A） ---------------- */
const TTS_Q = { list: [], busy: false, cur: null };
/* 生成过的音频留在内存里：同一句、同一个声线、同一个语速再点，直接放这一份，不再请求。 */
const TTS_CACHE = new Map();
const TTS_CACHE_MAX = 40;
function ttsKey(text, voice, emo) {
  return [String(text || ''), String(voice || ''), String(ttsSpeed()), String((ttsCfg().model || '')), String(emo || ''), String(ttsLang())].join('|');
}
let LAST_LINE = null;

/* ── 对话框回看（build 321）────────────────────────────────
   点太快会整页跳过去。这里把显示过的每一页按顺序记下来，
   对话框右下角的「‹」退回上一页重看，再点对话框就一页页往前翻回现在。 */
const PAGE_LOG = [];
let PAGE_AT = -1;
let REVIEW_ON = false;
function logPage(text, cls, who) {
  PAGE_LOG.push({ text: text, cls: cls || '', who: who || '' });
  if (PAGE_LOG.length > 240) PAGE_LOG.splice(0, PAGE_LOG.length - 240);
  PAGE_AT = PAGE_LOG.length - 1;
  REVIEW_ON = false;
  syncBackBtn();
}
function renderLoggedPage(k) {
  const it = PAGE_LOG[k];
  if (!it) return;
  const el = sayEl();
  el.className = 'say ' + (it.cls || '') + (it.text.length > 55 ? ' long' : '');
  el.textContent = it.text;
  setSpeaker(it.who || '');
  nextDot().classList.remove('on');
}
function syncBackBtn() {
  const b = $('#btnBack');
  if (!b) return;
  const can = PAGE_LOG.length > 0 && (PAGE_AT > 0 || REVIEW_ON);
  b.disabled = !can;
}
function backPage() {
  if (S.histPageQueue && S.histPageQueue.pages && S.histPageQueue.pages.length) return;
  if (S.typing) { S.skip = true; return; }   // 先让这一页打完，再退
  if (PAGE_AT <= 0) return;
  PAGE_AT -= 1;
  REVIEW_ON = true;
  renderLoggedPage(PAGE_AT);
  syncBackBtn();
}
function clearPageLog() {
  PAGE_LOG.length = 0;
  PAGE_AT = -1;
  REVIEW_ON = false;
  syncBackBtn();
}
function ttsCfg() { return (S.cfg && S.cfg.tts) || {}; }
function ttsVoices() {
  const v = (ttsCfg().voices || {});
  const fallback = String(ttsCfg().voice || '').trim();
  return {
    chou: String(v.chou || fallback || '').trim(),
    kagami: String(v.kagami || v.chou || fallback || '').trim(),
    kyoko: String(v.kyoko || v.chou || fallback || '').trim(),
    sayuri: String(v.sayuri || v.chou || fallback || '').trim(),
  };
}
function ttsSpeed() {
  const v = Number(ttsCfg().speed);
  if (!Number.isFinite(v) || v <= 0) return 1;
  return Math.max(0.5, Math.min(2, v));
}
function ttsReady() {
  const t = ttsCfg();
  const v = ttsVoices();
  return Number(t.on) === 1 && !!String(t.key || '').trim() && !!String(t.group || '').trim()
    && !!(v.chou || v.kagami || v.kyoko || v.sayuri);
}
/* 这句是谁说的：帳／平井 鏡太郎／京子，其余（同学、店员）不读。 */
function ttsWho(who) {
  const s = String(who || '');
  if (/京子/.test(s)) return 'kyoko';
  if (/小百合/.test(s)) return 'sayuri';
  if (/平井|鏡太郎|镜太郎/.test(s)) return 'kagami';
  if (/帳|帐|雅[樂乐楽]代/.test(s)) return 'chou';
  return '';
}
function ttsBase() {
  const t = ttsCfg();
  return String(t.base || 'https://api.minimax.io').replace(/\/+$/, '');
}
/* 读日语原文：抓「」里的那句，括号里的中文翻译不读。 */
/* 名字里的汉字按日语音读硬念容易串成中文读音，读之前先换成假名。
   手帳・蚊帳这类词不换。 */
const TTS_KANA = [
  [/雅楽代/g, 'うたしろ'],
  [/実雪/g, 'みゆき'],
  [/鏡太郎/g, 'きょうたろう'],
  [/平井/g, 'ひらい'],
  [/(?<![手蚊日通台裏預貯])帳/g, 'とばり'],
  [/九重/g, 'ここのえ'],
  [/香穗留/g, 'かほる'],
  [/(?<![赤卯])暁/g, 'あかつき'],
  [/待宵亭/g, 'まよいてい'],
  [/(?<!女)京子/g, 'きょうこ'],
  [/小百合/g, 'さゆり'],
];
/* 设置里自己加的读音：実雪=みゆき；香穗=かほ */
function ttsReadPairs() {
  const raw = String(ttsCfg().read || '');
  if (!raw.trim()) return [];
  return raw.split(/[;；,，、\n]+/).map((one) => {
    const m = one.split(/[=＝]/);
    const k = (m[0] || '').trim();
    const v = (m[1] || '').trim();
    return k && v ? [k, v] : null;
  }).filter(Boolean);
}
function ttsKana(s) {
  if (ttsLang() !== 'Japanese') return s;
  let out = TTS_KANA.reduce((acc, [re, kana]) => acc.replace(re, kana), String(s || ''));
  ttsReadPairs().forEach(([k, v]) => { out = out.split(k).join(v); });
  return out;
}
/* 取出最外层一句台词。里面还可能套着『』（比如『帅（かっこいい）』），
   以前用正则一到里面的』就把句子截断了，读到这里就没声了。 */
function ttsOuterQuote(s) {
  /* 先找「」，没有「」才退而用「』」包的那一段；里面的『』不算边界 */
  const pick = (o, c) => {
    const i = s.indexOf(o);
    if (i < 0) return '';
    let depth = 0;
    for (let j = i; j < s.length; j++) {
      if (s[j] === o) depth++;
      else if (s[j] === c) { depth--; if (!depth) return s.slice(i + 1, j); }
    }
    return '';
  };
  const a = pick('「', '」');
  if (a) return a;
  /* 只有整句就是『…』时才拿它，句中出现『词』不要切 */
  const t = s.trim();
  if (t.charAt(0) === '『' && t.charAt(t.length - 1) === '』') return pick('『', '』');
  return '';
}
function ttsText(raw) {
  let s = String(raw || '');
  const inner = ttsOuterQuote(s);
  if (inner) s = inner;
  /* 汉字后面的假名注音（帅（かっこいい）／雅楽代（うたしろ））直接按假名读 */
  s = s.replace(/([\u4e00-\u9fff]+)\s*[（(]([\u3040-\u30ff]{2,})[）)]/g, '$2');
  /* 剩下的括号是中文翻译，去掉 */
  s = s.replace(/（[^）]*）/g, ' ').replace(/\([^)]*\)/g, ' ');
  s = s.replace(/[「」『』]/g, ' ');
  return ttsScript(ttsKana(s.replace(/\s+/g, ' ').trim()).slice(0, 400));
}
/* 这一句读成什么语气：先看立绘表情，再看字面上的情绪词，都没有就平常读。 */
const TTS_EMO_FACE = {
  normal: 'neutral',
  grin: 'fearful', grin_blush: 'happy', closed_smile: 'happy', laugh: 'happy', laugh_blush: 'happy',
  awkward: 'surprised', surprised: 'surprised',
  angry: 'sad', down: 'sad', sulk: 'disgusted', threat: 'angry', silhouette: 'angry',
};
/* 不动音高：抬 pitch 会让本来就清亮的音色发尖。
   另外 emotion 里的 happy / surprised 会把整句音区往上带，短句加感叹号时最明显，
   所以按档位决定要不要发——默认只发"往下压"的那几种。 */
function ttsMood() {
  const v = Number(ttsCfg().mood);
  return Number.isFinite(v) ? Math.max(0, Math.min(2, v)) : 1;
}
const TTS_MOOD_LOWER = { sad: 1, fearful: 1, angry: 1, disgusted: 1 };
function ttsEmoAllowed(emotion) {
  const e = String(emotion || '');
  if (!e || e === 'neutral') return false;
  const mood = ttsMood();
  if (mood === 0) return false;
  if (mood === 2) return true;
  return !!TTS_MOOD_LOWER[e];
}
/* 演绎强度：0 原文直读 / 1 每句前换气 / 2 再加省略号短停与笑声叹气 */
function ttsLevel() {
  const v = Number(ttsCfg().expr);
  return Number.isFinite(v) ? Math.max(0, Math.min(2, v)) : 2;
}
function ttsScript(s) {
  const lv = ttsLevel();
  let x = String(s || '').replace(/[「」『』]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!x) return '';
  if (lv >= 2) {
    /* 拟声词换成声音事件标签；屏幕上的字不动 */
    x = x.replace(/哈{2,}|呵{2,}|嘿{2,}|はは+|ふふ+|くすくす/g, ' (laughs) ');
    x = x.replace(/咳[、,]?\s*咳|げほげほ|ごほっ|ゴホッ/g, ' (clear-throat) ');
    x = x.replace(/[唉哎](?=[，。…！？]|$)|ふぅ(?=[。、…]|$)|はぁ(?=[。、…]|$)/g, ' (sighs) ');
    /* 省略号改成短停；后面紧跟「っ」这种吞音时不改，首尾和连续的不留 */
    x = x.replace(/…{2,}|\.{3,}/g, (m, off, all) => (/^[っッー]/.test(all.slice(off + m.length)) ? m : '<#0.4#>'));
    /* 标签后面紧跟的顿号逗号是多余的，删掉 */
    x = x.replace(/(\((?:laughs|chuckle|sighs|clear-throat|coughs|emm|breath|sniffs|gasps)\))\s*[、，,]\s*/g, '$1 ');
    x = x.replace(/(<#[\d.]+#>)(\s*<#[\d.]+#>)+/g, '$1');
    x = x.replace(/^(<#[\d.]+#>\s*)+/, '').replace(/(\s*<#[\d.]+#>)+$/, '');
  }
  if (lv >= 1) {
    /* 按句号分句，每句开头一次换气；句首原有的停顿挪到换气之后 */
    const parts = x.split('。');
    const out = [];
    parts.forEach((raw, i) => {
      const tail = i < parts.length - 1 ? '。' : '';
      let p = String(raw || '').trim();
      if (!p) { if (tail && out.length) out[out.length - 1] += tail; return; }
      /* 只剩标签或停顿的空句（比如整句就是「咳、咳。」）不要留一个孤零零的句号 */
      if (/^(?:<#[\d.]+#>|\([a-z-]+\)|[\s、，,])+$/.test(p)) return;
      let pause = '';
      const m = p.match(/^(<#[\d.]+#>\s*)+/);
      if (m) { pause = m[0].trim(); p = p.slice(m[0].length); }
      if (!/^\(breath\)/.test(p)) p = '(breath)' + pause + p;
      out.push(p + tail);
    });
    x = out.join('');
  }
  return x.replace(/\s+/g, ' ').trim().slice(0, 600);
}
/* 剧场里说的是日语，汉字要按日语音读，不能让它拿中文读音硬念。 */
function ttsLang() {
  const v = String(ttsCfg().lang || '').trim();
  return v || 'Japanese';
}
function ttsEmoOf(text, face) {
  const f = String(face || '');
  if (f && TTS_EMO_FACE[f] && TTS_EMO_FACE[f] !== 'neutral') return TTS_EMO_FACE[f];
  const s = String(text || '');
  if (/呜|哭|泪|泣|悲|难过|寂寞|さびし|悲し/.test(s)) return 'sad';
  if (/可恶|混账|混蛋|够了|闭嘴|别碰|滚|畜生|ふざけ|畜生|怒/.test(s)) return 'angry';
  if (/怕|怖|害怕|疼|痛|别过来|不要过来|やめろ|こわい/.test(s)) return 'fearful';
  if (/咦|诶|欸|怎么会|不会吧|真的吗|！？|？！|えっ|まさか/.test(s)) return 'surprised';
  if (/哈哈|笑|嘻嘻|开心|太好了|嬉し|たのし/.test(s)) return 'happy';
  if (/哼|无聊|讨厌|烦|嫌|つまらな/.test(s)) return 'disgusted';
  if (f && TTS_EMO_FACE[f]) return TTS_EMO_FACE[f];
  return 'neutral';
}
function ttsBlob(audio) {
  const s = String(audio || '');
  if (!s) throw new Error('没有音频');
  if (/^[0-9a-f\s]+$/i.test(s.slice(0, 200))) {
    const hex = s.replace(/\s+/g, '');
    const u = new Uint8Array(hex.length / 2);
    for (let i = 0; i < u.length; i++) u[i] = parseInt(hex.substr(i * 2, 2), 16);
    return new Blob([u], { type: 'audio/mpeg' });
  }
  const bin = atob(s);
  const u = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  return new Blob([u], { type: 'audio/mpeg' });
}
/* 同一句合过的音频存在 Cache Storage 里：刷新页面、隔天再点同一句都不再计费。
   内存缓存只管当前这一页，一刷新就没了，这是重复花钱的主因之一。 */
const TTS_DISK = 'tobari-tts-v1';
function ttsDiskUrl(key) {
  return location.origin + '/__tts__/' + encodeURIComponent(key) + '.mp3';
}
async function ttsDiskGet(key) {
  try {
    if (!window.caches) return null;
    const c = await caches.open(TTS_DISK);
    const r = await c.match(ttsDiskUrl(key));
    if (!r) return null;
    const blob = await r.blob();
    if (!blob || !blob.size) return null;
    return { blob, url: URL.createObjectURL(blob) };
  } catch (e) { return null; }
}
async function ttsDiskPut(key, blob) {
  try {
    if (!window.caches || !blob || !blob.size) return;
    const c = await caches.open(TTS_DISK);
    await c.put(ttsDiskUrl(key), new Response(blob, { headers: { 'Content-Type': 'audio/mpeg' } }));
    const keys = await c.keys();
    for (let i = 0; i < keys.length - 240; i++) { try { await c.delete(keys[i]); } catch (e) {} }
  } catch (e) {}
}

/* 这个模型/账号要是不认 emotion，每句都会先失败再重发一次，等于双倍扣字。
   试到一次不支持就记下来，以后不再带情绪。 */
const TTS_EMO_KEY = 'tobari_tts_emo_ok_v1';
function ttsEmoTag() { return String(ttsCfg().model || '') + '|' + String(ttsCfg().group || ''); }
function ttsEmoBlocked() {
  try {
    const j = JSON.parse(localStorage.getItem(TTS_EMO_KEY) || '{}');
    return !!j && Number(j.ok) === 0 && String(j.tag || '') === ttsEmoTag();
  } catch (e) { return false; }
}
function ttsEmoRemember(ok) {
  try { localStorage.setItem(TTS_EMO_KEY, JSON.stringify({ ok: ok ? 1 : 0, tag: ttsEmoTag() })); } catch (e) {}
}

async function ttsFetch(text, voiceId, emo) {
  const t = ttsCfg();
  let emotion = ttsEmoAllowed(emo) ? String(emo || '') : '';
  if (emotion && ttsEmoBlocked()) emotion = '';
  const key = ttsKey(text, voiceId || ttsVoices().chou, emotion);
  const hit = TTS_CACHE.get(key);
  if (hit) { TTS_CACHE.delete(key); TTS_CACHE.set(key, hit); return hit; }
  const disk = await ttsDiskGet(key);
  if (disk) { TTS_CACHE.set(key, disk); return disk; }
  const url = ttsBase() + '/v1/t2a_v2?GroupId=' + encodeURIComponent(String(t.group || ''));
  const vs = { voice_id: String(voiceId || ttsVoices().chou || ''), speed: ttsSpeed(), vol: 1, pitch: 0 };
  const ask = async (withEmo) => {
    const body = {
      model: t.model || 'speech-2.8-hd',
      text: text,
      stream: false,
      language_boost: ttsLang(),
      voice_setting: (withEmo && emotion) ? Object.assign({}, vs, { emotion }) : vs,
      audio_setting: { sample_rate: 32000, bitrate: 128000, format: 'mp3', channel: 1 },
    };
    const r = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + String(t.key || '') },
      body: JSON.stringify(body),
    });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const j = await r.json();
    const audio = (j && j.data && (j.data.audio || j.data.audio_file)) || '';
    if (!audio) {
      const msg = (j && j.base_resp && (j.base_resp.status_msg || j.base_resp.status_code)) || '没有音频';
      const err = new Error(String(msg));
      err.noAudio = true;
      throw err;
    }
    return audio;
  };
  let audio = '';
  try {
    audio = await ask(!!emotion);
    if (emotion) ttsEmoRemember(true);
  } catch (e) {
    /* 这个模型/账号不认 emotion 就退回平读，别整个哑掉；
       同时把「不支持」记下来，下一句不再白打一次 */
    if (emotion && e && e.noAudio) { ttsEmoRemember(false); audio = await ask(false); }
    else throw e;
  }
  const blob = ttsBlob(audio);
  const item = { blob, url: URL.createObjectURL(blob) };
  TTS_CACHE.set(key, item);
  ttsDiskPut(key, blob);
  while (TTS_CACHE.size > TTS_CACHE_MAX) {
    const first = TTS_CACHE.keys().next().value;
    const old = TTS_CACHE.get(first);
    TTS_CACHE.delete(first);
    if (old && old.url) { try { URL.revokeObjectURL(old.url); } catch (e) {} }
  }
  return item;
}
function ttsMark(on) {
  const b = $('#lineVoice');
  if (b) b.classList.toggle('playing', !!on);
}
function ttsStop() {
  TTS_Q.list.length = 0;
  if (TTS_Q.cur) { try { TTS_Q.cur.pause(); } catch (e) {} TTS_Q.cur = null; }
  if (typeof TTS_Q.fin === 'function') { const f = TTS_Q.fin; TTS_Q.fin = null; f(); }
  ttsMark(false);
}
function ttsSay(text, who, face) {
  if (!ttsReady()) return;
  const key = ttsWho(who);
  if (!key) return;
  const voice = ttsVoices()[key];
  if (!voice) return;
  const t = ttsText(text);
  if (!t || t.length < 2) return;
  TTS_Q.list.push({ text: t, voice, emo: ttsEmoOf(text, face) });
  ttsPump();
}
async function ttsPump() {
  if (TTS_Q.busy) return;
  const next = TTS_Q.list.shift();
  if (!next) return;
  TTS_Q.busy = true;
  try {
    const item = await ttsFetch(next.text, next.voice, next.emo);
    const audio = new Audio(item.url);
    TTS_Q.cur = audio;
    ttsMark(true);
    await audio.play().catch(() => {});
    await new Promise((res) => {
      let done = false;
      const fin = () => { if (!done) { done = true; TTS_Q.fin = null; res(); } };
      TTS_Q.fin = fin;
      audio.onended = fin; audio.onerror = fin;
      setTimeout(fin, Math.max(6000, next.text.length * 400));
    });
  } catch (e) {
    toast('语音失败：' + (e.message || e));
  } finally {
    ttsMark(false);
    TTS_Q.busy = false;
    TTS_Q.cur = null;
    if (TTS_Q.list.length) ttsPump();
  }
}
/* 输入框边上的小喇叭：只读当前这一句，不点就不生成 */
if ($('#lineVoice')) {
  /* 喇叭在对话框里面，点它会冒到对话框的翻页监听上，
     所以按下就先掐住事件，别让它翻页 */
  ['pointerdown', 'touchstart', 'mousedown'].forEach((ev) => {
    $('#lineVoice').addEventListener(ev, (e) => { e.stopPropagation(); }, { passive: true });
  });
  $('#lineVoice').onclick = (e) => {
    if (e) { e.stopPropagation(); e.preventDefault(); }
    if (TTS_Q.busy || TTS_Q.cur) { ttsStop(); toast('停了'); return; }
    if (!ttsReady()) { toast('先去设置里填语音的 Key、Group 和音色'); return; }
    /* 以屏幕上现在这句为准。翻过历史、删过上下文之后，LAST_LINE 可能已经过期，
       拿它去读就会读出别处的文字。 */
    const shown = String((sayEl() && sayEl().textContent) || '').trim();
    const spkName = String((($('#speaker') || {}).textContent) || '').trim();
    const sameAsLast = !!(LAST_LINE && shown && String(LAST_LINE.text || '').trim() === shown);
    const text = shown || String((LAST_LINE && LAST_LINE.text) || '');
    const who = spkName || (sameAsLast ? String(LAST_LINE.who || '') : '') || NAME_HIM;
    if (!ttsText(text)) { toast('这句没什么可读的'); return; }
    LAST_LINE = { text, who };
    ttsSay(text, who);
  };
}

/* 语音设置：切换自定义地址、试听 */
if ($('#fTtsEp')) {
  $('#fTtsEp').onchange = () => { $('#ttsEpWrap').hidden = $('#fTtsEp').value !== 'custom'; };
}
/* 从设置表单里凑出一份语音配置（不落盘，只为试听） */
function ttsFormCfg() {
  const base = $('#fTtsEp').value === 'custom'
    ? String($('#fTtsEpCustom').value || '').trim().replace(/\/+$/, '')
    : $('#fTtsEp').value;
  return {
    on: 1, auto: 1,
    key: String($('#fTtsKey').value || '').trim(),
    group: String($('#fTtsGroup').value || '').trim(),
    voices: {
      chou: String($('#fTtsVoiceChou').value || '').trim(),
      kagami: String($('#fTtsVoiceKagami').value || '').trim(),
      kyoko: String($('#fTtsVoiceKyoko').value || '').trim(),
      sayuri: String(($('#fTtsVoiceSayuri') || {}).value || '').trim(),
    },
    lang: ($('#fTtsLang') || {}).value || 'Japanese',
    expr: Number(($('#fTtsExpr') || {}).value || 2),
    mood: (() => { const m = Number(($('#fTtsMood') || {}).value); return m >= 0 && m <= 2 ? m : 1; })(),
    model: $('#fTtsModel').value || 'speech-2.8-hd',
    speed: Math.max(0.5, Math.min(2, Number($('#fTtsSpeed').value) || 1)),
    base: base || 'https://api.minimax.io',
  };
}
/* 直接照表单取值（试听那份会强行把 on/auto 打开，不能拿来存） */
function ttsCfgFromForm() {
  const base = $('#fTtsEp') && $('#fTtsEp').value === 'custom'
    ? String(($('#fTtsEpCustom') || {}).value || '').trim().replace(/\/+$/, '')
    : (($('#fTtsEp') || {}).value || 'https://api.minimax.io');
  return {
    on: ($('#fTtsOn') && $('#fTtsOn').value === '1') ? 1 : 0,
    auto: ($('#fTtsAuto') && $('#fTtsAuto').value === '1') ? 1 : 0,
    group: String(($('#fTtsGroup') || {}).value || '').trim(),
    key: String(($('#fTtsKey') || {}).value || '').trim(),
    voices: {
      chou: String(($('#fTtsVoiceChou') || {}).value || '').trim(),
      kagami: String(($('#fTtsVoiceKagami') || {}).value || '').trim(),
      kyoko: String(($('#fTtsVoiceKyoko') || {}).value || '').trim(),
      sayuri: String(($('#fTtsVoiceSayuri') || {}).value || '').trim(),
    },
    lang: ($('#fTtsLang') || {}).value || 'Japanese',
    expr: Number(($('#fTtsExpr') || {}).value || 2),
    mood: (() => { const m = Number(($('#fTtsMood') || {}).value); return m >= 0 && m <= 2 ? m : 1; })(),
    read: String(($('#fTtsRead') || {}).value || '').trim(),
    model: ($('#fTtsModel') || {}).value || 'speech-2.8-hd',
    speed: $('#fTtsSpeed') ? Math.max(0.5, Math.min(2, Number($('#fTtsSpeed').value) || 1)) : 1,
    base: base || 'https://api.minimax.io',
  };
}
/* 语音这些格子改完就存，别等点「保存」——不然导出备份里会是空的 */
let ttsSaveTimer = 0;
function ttsAutoSave() {
  clearTimeout(ttsSaveTimer);
  ttsSaveTimer = setTimeout(async () => {
    const tts = ttsCfgFromForm();
    if (S.cfg) S.cfg.tts = Object.assign({}, (S.cfg && S.cfg.tts) || {}, tts);
    try {
      const r = await getJSON('/api/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ config: { tts } }),
      });
      if (r && r.ok) {
        S.cfg = r.config;
        const st = $('#saveStatus');
        if (st) { st.textContent = '语音设置已存'; setTimeout(() => { if (st.textContent === '语音设置已存') st.textContent = ''; }, 1500); }
      }
    } catch (e) {}
  }, 400);
}
['#fTtsOn', '#fTtsAuto', '#fTtsGroup', '#fTtsKey', '#fTtsVoiceChou', '#fTtsVoiceKagami', '#fTtsVoiceKyoko', '#fTtsVoiceSayuri',
 '#fTtsSpeed', '#fTtsLang', '#fTtsExpr', '#fTtsMood', '#fTtsRead', '#fTtsModel', '#fTtsEp', '#fTtsEpCustom']
  .forEach((sel) => {
    const el = $(sel);
    if (!el) return;
    el.addEventListener('change', ttsAutoSave);
    if (el.tagName === 'INPUT') el.addEventListener('input', ttsAutoSave);
  });

/* 每个音色后面的试听：用这一行填的那个 voice_id 说同一句，方便对比 */
async function ttsPreview(key) {
  const label = { chou: '帳', kagami: '平井 鏡太郎', kyoko: '京子', sayuri: '小百合' }[key] || key;
  const before = JSON.parse(JSON.stringify((S.cfg && S.cfg.tts) || {}));
  const cfg = ttsFormCfg();
  S.cfg.tts = cfg;
  try {
    if (!cfg.group || !cfg.key) { toast('先填 Group ID 和 API Key'); return; }
    const voice = String(cfg.voices[key] || cfg.voices.chou || '').trim();
    if (!voice) { toast('这一行还没填音色 ID'); return; }
    ttsStop();
    const line = '「……名前を呼ぶな。」';
    const item = await ttsFetch(ttsText(line), voice, ttsEmoOf(line, ''));
    const audio = new Audio(item.url);
    TTS_Q.cur = audio;
    ttsMark(true);
    audio.onended = () => { ttsMark(false); TTS_Q.cur = null; };
    audio.onerror = () => { ttsMark(false); TTS_Q.cur = null; };
    await audio.play().catch(() => {});
    toast('试听 · ' + label);
  } catch (e) {
    toast('试听失败：' + (e.message || e) + '（直连被拦时把接口地址换成中转）');
  } finally {
    S.cfg.tts = before;
  }
}
document.querySelectorAll('[data-tts]').forEach((b) => { b.onclick = () => ttsPreview(b.getAttribute('data-tts')); });

async function playLines(lines, speaker, gap) {
  setSpeaker(speaker);
  const manual = manualMode();
  for (let i = 0; i < lines.length; i++) {
    logPage(lines[i], lineKind(lines[i]), speaker);
    await typeText(lines[i], lineKind(lines[i]));
    if (i < lines.length - 1) {
      if (manual) await waitClick();          // 手动：等点对话框
      else await pause(gap === undefined ? 900 : gap);
    }
  }
  if (!manual) nextDot().classList.remove('on');
}

async function playReply(reply) {
  // 实时播放也必须先过显示层纠错：之前这里直接 parseLine 原始回复，
  // 模型把「香穗留」名字挂在镜太郎的台词上，就会真的拉出妈妈的立绘。
  const fixedAll = fixGuestDisplay(reply);
  const items = fixedAll.replace(/\r/g, '').split('\n').map((s) => s.trim()).filter(Boolean).map(parseLine);
  /* 旁白动作兜底：这一轮没有「名字：」台词行，但旁白写着平井在做动作、
     或用他的固定称呼（九重さん／実雪さん），就把错位的妈妈/爸爸立绘换成镜太郎。 */
  const kagamiAction = /(平井|鏡太郎|镜太郎)[\s\S]{0,24}(拿起|抿|皱|抱怨|坐下|站|脸红|低头|笑|看|抬|伸手|开口|拉起|揽|递|转头|坐)/.test(String(fixedAll))
    || /(九重さん|実雪さん)/.test(String(fixedAll));
  if (kagamiAction && !HOME_BG_IDS.has(String(S.state.background))
      && (S.state.guest === 'mother' || S.state.guest === 'father' || !S.state.guest)) {
    S.state.guest = 'kagami';
    S.guestFace = 'calm';
    setGuest('kagami', 'calm');
  }
  if (GUEST_LEAVE_RE.test(String(fixedAll)) && S.state.guest) {
    // 旁白说他走了：guest 立绘立刻退场。
    S.state.guest = '';
    S.guestFace = '';
    setGuest('');
  }
  const manual = manualMode();
  S.histPageQueue = null;
  /* 这一轮开口的全是没名字的同学/店员，通篇也没提平井：画面里站着的是那个人，不是配角。
     不收回的话，上一轮留下的鏡太郎会一直杵在旁边。 */
  if (items.some((it) => it.ambient && it.kind === 'say' && it.who)
      && !items.some((it) => it.guest)
      && !/(平井|鏡太郎|镜太郎)/.test(String(fixedAll))) {
    S.state.guest = '';
    S.guestFace = '';
    setGuest('');
  }
  /* 这一轮会用到的脸先解码好：解码放在播放前，播放中换脸就只剩 opacity 过渡 */
  try {
    const bust = activeSpriteGroup().bust || {};
    const faces = new Set(items.map((x) => x.face).filter(Boolean));
    faces.forEach((f) => { if (bust[f]) sprPrep(assetUrl(bust[f].file)); });
  } catch (e) {}
  let hitDone = '';
  let lastNpc = '';
  let recentNar = '';
  for (let i = 0; i < items.length; i++) {
    if (items[i].ambient && items[i].who) lastNpc = items[i].who;
    else { const h = npcHeadName(items[i].text); if (h) lastNpc = h; }
    let it = fixKyokoSpeaker(items[i], recentNar);
    it = fixSelfThirdSpeaker(it, lastNpc);
    if (it.kind === 'nar' || it.ambient) {
      recentNar = (recentNar + '\n' + it.text).split('\n').slice(-4).join('\n');
    } else if (HIM_SELF_RE.test(String(it.text || ''))) recentNar = '';
    healSprite(false);   // 每一句开播前校正一次：不该消失的人别消失
    /* 这一句旁白写着配角离场（「京子转身走进后厨」「他的背影消失在门口」）：立绘当场收。
       逐句判，不放在整轮开头——一整段里前半段她还在说话，整轮判会把人从第一句就收掉。 */
    if (S.state.guest && !it.guest && (it.kind === 'nar' || it.ambient) && GUEST_LEAVE_RE.test(String(it.text || ''))) {
      S.state.guest = '';
      S.guestFace = '';
      setGuest('');
    }
    if (it.guest) {
      S.state.guest = it.guest;
      S.guestFace = it.face;
      setGuest(it.guest, it.face);
      setSpeaker(it.who);
    } else if (it.ambient) {
      setSpeaker(it.who);
    } else {
      /* 京子这一句没开口，人还站在那儿。以前这里无条件把她清掉（every 旁白、帳的台词都清一次），
         于是她每说完一句立绘就滑出画面、下一句又滑回来，整段对话画面一直在动。
         真正离场由旁白（GUEST_LEAVE_RE）和 engine 的 guest='' 负责，这里只保留。 */
      if (S.state.guest) setGuest(S.state.guest, S.guestFace || 'calm');
      if (it.face) {
        S.state.expression = it.face;
        setSprite(it.face);
        setNear(S.state.dist || 'far', it.face);
      }
      setSpeaker(it.who || (it.kind === 'say' || it.kind === 'inner' ? NAME_HIM : ''));
    }
    const cls = it.ambient ? 'env' : (it.kind === 'say' ? 'say' : (it.kind === 'nar' ? 'nar' : 'inner'));
    /* 这一句里有动手的动静就抖一下，抖的是立绘不是字；一轮只抖一次，取最重的 */
    if (!hitDone) {
      const lv = impactLevelOf(it.text);
      if (lv) { hitDone = lv; stageImpact(lv); }
    }
    LAST_LINE = { text: it.text, who: it.who || (it.kind === 'say' || it.kind === 'inner' ? NAME_HIM : '') };
    if (ttsReady() && Number(ttsCfg().auto) === 1 && (it.kind === 'say' || it.kind === 'inner')) ttsSay(it.text, it.who);
    const long = it.text.length > 55;
    const pages = splitTextToPages(it.text, cls);
    for (let p = 0; p < pages.length; p++) {
      logPage(pages[p], cls + (long ? ' long' : ''), speakerEl().textContent || '');
      await typeText(pages[p], cls + (long ? ' long' : ''));
      const morePage = p < pages.length - 1;
      const moreLine = i < items.length - 1;
      if (morePage) {
        if (manual) await waitClick();
        else await pause(Math.min(2600, Math.max(1200, pages[p].length * 10)));
      } else if (moreLine) {
        if (manual) await waitClick();
        else await pause(900);
      }
    }
  }
  if (!manual) nextDot().classList.remove('on');
}

/* ---------------- 点他一下：摸摸头 / 碰脸 / 拍肩膀 ---------------- */
const TOUCH_ACT = {
  head: '摸了摸帐的头',
  face: '碰了碰帐的脸',
  arm: '拍了拍帐的肩膀',
};

/* 点击落在立绘的哪一块：头（最上）/ 脸 / 衣角肩膀 */
function hitZone(e, el, kind) {
  const r = el.getBoundingClientRect();
  const x = (e.clientX - r.left) / r.width;
  const y = (e.clientY - r.top) / r.height;
  if (x < 0.14 || x > 0.86) return null;
  if (kind === 'near') return y < 0.62 ? 'head' : 'face';
  if (y < 0.30) return 'head';
  if (y < 0.46) return 'face';
  return 'arm';
}

/* 点他 = 记一个动作，不立刻叫他回复。
   她可以接着把话说完，再按「回复」让他一次回应；一个人点他两下也不会白烧一次请求。 */
async function pat(zone) {
  if (currentPov() === 'char' || S.busy || S.typing || S.waitFn || !zone) return;
  const now = Date.now();
  if (now - patLastAt < 1200 && patLastZone === zone) return;
  patLastAt = now; patLastZone = zone;
  const act = '我' + TOUCH_ACT[zone];
  const bust = $('#sprite');
  bust.classList.remove('pat');
  void bust.offsetWidth;
  bust.classList.add('pat');

  // 先把“我的动作”放进对话框；不挂名字，因为这是実雪自己的视角
  setSpeaker('');
  const el = sayEl();
  el.className = 'say me';
  el.textContent = act;
  el.dataset.mine = '1';
  delete el.dataset.hi;

  // 只排队，不发请求：等她自己按「回复」再一起交给他
  S.queue.push({ text: act, notes: [], pov: currentPov(), touch: zone });
  queueLabel();
}
let patLastAt = 0, patLastZone = '';

/* 配角也能拍：立绘在右边那位（平井／京子／他父母）点一下，记一个“我碰了他”的动作，
   和拍帳一样只排队不立刻发请求，等她按「回复」再一起给他。 */
const GUEST_CALL = { kagami: '鏡太郎', kyoko: '京子', father: '暁先生', mother: '香穗留' };
let patGuestAt = 0, patGuestZone = '';
function patGuest(zone) {
  if (S.busy || S.typing || S.waitFn || !zone) return;
  const g = (S.state && S.state.guest) || '';
  const name = GUEST_CALL[g];
  if (!name) return;
  const now = Date.now();
  if (now - patGuestAt < 1200 && patGuestZone === zone) return;
  patGuestAt = now; patGuestZone = zone;
  const act = '我' + String(TOUCH_ACT[zone] || '').replace('帐', name);
  const el2 = document.getElementById('sprite2');
  if (el2) { el2.classList.remove('pat'); void el2.offsetWidth; el2.classList.add('pat'); }
  setSpeaker('');
  const el = sayEl();
  el.className = 'say me';
  el.textContent = act;
  el.dataset.mine = '1';
  delete el.dataset.hi;
  S.queue.push({ text: act, notes: [], pov: currentPov(), touch: zone });
  queueLabel();
}
(function () {
  const g2 = document.getElementById('sprite2');
  if (g2) bindPat(g2, 'bust', (z) => patGuest(z));
})();

/* 碰他之前的防误触：轻扫、滑屏、点错位置都不该算“我碰了他”。
   press＝按住 320ms 才算（默认），tap＝松手就算（旧手感），off＝彻底关掉。 */
function tapPatMode() {
  const m = (S.cfg && S.cfg.ui && S.cfg.ui.tap_pat) || 'press';
  return (m === 'tap' || m === 'off') ? m : 'press';
}
function bindPat(el, kind, fire) {
  if (!el) return;
  let zone = null, t0 = 0, sx = 0, sy = 0, timer = 0, done = false;
  const clear = () => { if (timer) { clearTimeout(timer); timer = 0; } };
  el.addEventListener('pointerdown', (e) => {
    const mode = tapPatMode();
    if (mode === 'off' || (e.pointerType === 'mouse' && e.button !== 0)) return;
    done = false;
    zone = hitZone(e, el, kind);
    if (!zone) return;
    t0 = Date.now(); sx = e.clientX; sy = e.clientY;
    if (mode === 'press') {
      clear();
      timer = setTimeout(() => { timer = 0; done = true; fire(zone); }, 320);
    }
  }, { passive: true });
  el.addEventListener('pointermove', (e) => {
    if (!zone || done) return;
    if (Math.abs(e.clientX - sx) > 14 || Math.abs(e.clientY - sy) > 14) { clear(); zone = null; }
  }, { passive: true });
  const end = (e) => {
    clear();
    if (!zone || done) { zone = null; return; }
    if (tapPatMode() === 'tap' && Date.now() - t0 < 700) fire(zone);
    zone = null;
  };
  el.addEventListener('pointerup', end, { passive: true });
  el.addEventListener('pointercancel', () => { clear(); zone = null; }, { passive: true });
}
bindPat($('#sprite'), 'bust', (z) => pat(z));
bindPat($('#near'), 'near', (z) => { if ($('#near').classList.contains('show')) pat(z); });
syncBackBtn();

/* 线下对话框长按改字的状态（单击要留给翻页，不能被抢） */
var sayHold = { timer: 0, fired: false, firedAt: 0, x: 0, y: 0 };

/* 回上一页：自己处理，别让它冒泡成「翻下一页」 */
const backBtnEl = $('#btnBack');
if (backBtnEl) {
  backBtnEl.addEventListener('pointerdown', (e) => { e.stopPropagation(); });
  backBtnEl.addEventListener('click', (e) => { e.stopPropagation(); e.preventDefault(); backPage(); });
}

/* 点对话框 = 跳过打字 / 直接下一句 */
$('#dialog').addEventListener('click', (e) => {
  /* 点的是右上角小喇叭：只放语音，不翻页 */
  if (e.target && e.target.closest && e.target.closest('#lineVoice')) return;
  if (e.target && e.target.closest && e.target.closest('#btnBack')) return;
  /* 回看中：先一页页翻回最新，回到最新那一下才继续正常翻页 */
  if (REVIEW_ON) {
    if (PAGE_AT < PAGE_LOG.length - 1) {
      PAGE_AT += 1;
      renderLoggedPage(PAGE_AT);
      syncBackBtn();
      return;
    }
    REVIEW_ON = false;
    syncBackBtn();
    if (S.typing) { S.skip = true; return; }
    if (S.waitFn) { S.waitFn(); return; }
  }
  // 刚长按改过字，抬手那一下别顺带翻一页
  if (sayHold.fired && Date.now() - sayHold.firedAt < 1500) { sayHold.fired = false; return; }
  sayHold.fired = false;
  if (S.typing) { S.skip = true; return; }
  if (S.waitFn) { S.waitFn(); return; }
  if (S.histPageQueue && S.histPageQueue.pages.length) showNextHistoryPage();
});
document.addEventListener('keydown', (e) => {
  if (e.key === ' ' && S.waitFn) { e.preventDefault(); S.waitFn(); }
});

/* ---------------- 对话（支持连发：先攒几条，再让他一次回） ---------------- */
const flushBtn = $('#btnFlush');

function queueLabel() {
  const n = S.queue.length;
  flushBtn.classList.toggle('show', n > 0);
  flushBtn.textContent = n > 0 ? '回复（' + n + '）' : '回复';
  updateRetryBtn();
  // 线上不再弹「已排队 N 条」的横条：改成＋号亮起，点它就是立刻回复
  const hint = $('#lineHint');
  if (hint) { hint.classList.remove('on'); hint.textContent = ''; }
  const plus = $('#linePlus');
  if (plus) plus.classList.toggle('queued', n > 0);
}

function enqueue(force) {
  if (S.busy && !force) return;
  const text = inputEl.value.trim();
  const notes = S.attachNotes.slice();
  if (!text && !notes.length) return;

  inputEl.value = '';
  clearAttach();
  const pov = currentPov();
  S.queue.push({ text, notes, pov });

  const imgNotes = notes.filter((n) => n && n.image);
  const shown = text || (imgNotes.length ? '' : '（发来一个文件）');
  if (S.mode === 'online') {
    if (shown) addBubble('me', shown, '', { t: Date.now() });
    imgNotes.forEach((n) => addBubble('me', '', null, null, n.thum || n.data));
  }
  else if (pov === 'char') {
    setSpeaker('');
    const el = sayEl();
    el.className = 'say nar';
    el.textContent = shown;
  } else {
    setSpeaker(NAME_ME);
    const el = sayEl();
    el.className = 'say me';
    el.textContent = shown;
    el.dataset.mine = '1';
    delete el.dataset.hi;      // 还没落进历史，保存时按最后一条算
  }
  queueLabel();

  const delay = Number((S.cfg.ui || {}).multi_send_delay ?? 8) * 1000;
  if (delay <= 0) { flushQueue(); return; }
  clearTimeout(S.queueTimer);
  S.queueTimer = setTimeout(flushQueue, delay);
}

const retryBtn = $('#btnRetry');
const lineRetry = null;
function updateRetryBtn() {
  const arr = histOf(curChannel());
  const last = arr && arr.length ? arr[arr.length - 1] : null;
  const canRegen = !S.busy && !S.queue.length && last && last.role === 'assistant';
  if (S.retry) {
    if (retryBtn) { retryBtn.textContent = '重试'; retryBtn.classList.add('show'); }
  } else if (canRegen) {
    if (retryBtn) { retryBtn.textContent = '重来'; retryBtn.classList.add('show'); }
  } else if (retryBtn) {
    retryBtn.classList.remove('show');
  }
  // 线上：只有输入了文字才显示送信键，空着就收起（和参考图一致，空输入只有五个图标）
  const s = $('#lineSend');
  if (!s) return;
  const hasText = ($('#lineInput').value || '').trim().length > 0;
  s.classList.remove('retry-on');
  s.classList.toggle('hidden', !hasText);
  s.textContent = '送信';
  // 重来的入口挪到＋号：可重来时把＋号点亮，方便直接点
  const plus = $('#linePlus');
  if (plus) plus.classList.toggle('retry-on', (!!S.retry || canRegen) && !hasText && !S.busy);
}

/* 自动重试次数：0 = 不重试，失败就等你点；N = 失败后自己再发 N 次 */
function autoRetryLimit() {
  const n = Number((S.cfg && S.cfg.ui ? S.cfg.ui.auto_retry : 0) || 0);
  return Math.max(0, Math.min(5, n));
}

async function sendChat(payload) {
  S.pendingText = String(payload && payload.text || '');
  // 贴图库要先读完，引擎那边才拿得到贴图目录（不然第一轮发不出去）
  if (window.Stk && Stk.ready) { try { await Stk.ready; } catch (e) {} }
  const channel = payload.channel || S.mode;
  // 记一下发消息之前焦点在哪：回复回来后只把焦点还给「本来就拿着焦点」的那个输入框。
  // 不这样的话，她切去别的模式了，回复一到还会把键盘顶出来。
  const returnFocus = document.activeElement;
  if (S.waitFn) S.waitFn();          // 手动模式卡在等点击时，新消息直接放行
  S.retry = null;
  S.busy = true;
  clearChoices();
  btnSend.disabled = true;
  btnSend.textContent = '…';
  if (isOnlineCh(channel)) typingBubble(true);
  updateRetryBtn();

  const limit = autoRetryLimit();
  let tried = 0;          // 已经自动重试了几次
  let res = null;

  try {
    while (true) {
      res = null;
      try {
        res = await getJSON('/api/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text: payload.text, attach_note: payload.notes, channel, pov: payload.pov || currentPov(), regen: payload.regen === true, continue: payload.continue === true, sticker: payload.sticker || null }),
        });
      } catch (e) {
        res = { ok: false, error: e.message || String(e) };
      }
      if (res && res.ok) break;
      // 接口没填这种是配置问题，重发一百次也不会好，直接交给你
      if (res && res.need_key) break;
      if (tried >= limit) break;
      tried += 1;
      const left = limit - tried;
      toast('请求失败，自动重试 ' + tried + '/' + limit + (left ? '…' : '（这是最后一次）'));
      if (isOnlineCh(channel)) {
        clearSysBubbles();
        typingBubble(true);
        sysBubble('网络开了会儿小差，正在自动重试（' + tried + '/' + limit + '）');
      }
      await new Promise((r) => setTimeout(r, 800 * tried));
    }

    typingBubble(false);
    if (!res || !res.ok) {
      if (isOnlineCh(channel)) clearSysBubbles();
      if (payload.regen) await refreshAfterRegen(channel);
      S.retry = payload;              // 留着，点「重试」原样再发一次
      updateRetryBtn();
      const tail = tried ? '（已自动重试 ' + tried + ' 次）' : '';
      if (res && res.need_key) {
        toast('接口还没填。右上角「设置」→ 填 Base URL / Key / 模型名');
        if (isOnlineCh(channel)) sysBubble('接口还没接上 · 去设置里填 Base URL / Key / 模型名');
        else { setSpeaker(''); await typeText('（接口还没接上。去设置里填 Base URL / Key / 模型名，我才能开口。）', 'inner'); }
      } else {
        const raw = (res && res.error) || '出错了';
        let plain = /10061|10060|actively refused|Connection|timed out|timeout/i.test(raw)
          ? '连不上接口（检查 Base URL / 网络 / 代理）'
          : String(raw).replace(/\s+/g, ' ').trim();
        if (plain.length > 70) plain = plain.slice(0, 70) + '…';
        toast(plain + tail + '　·点「重试」再发一次');
        if (channel === 'online') sysBubble(plain + tail + ' · 点「重试」再发一次');
        else { setSpeaker(''); await typeText('（' + plain + tail + '）', 'inner'); }
      }
      return;
    }

    if (channel === 'online') clearSysBubbles();
    S.retry = null;
    // 梦里他换了个样子（狗／影子／又变回人），画面跟着收放立绘
    if (res.dream_form !== undefined) { S.state.dream_form = res.dream_form || ''; syncFormUI(); }
    // 梦：进 / 出都要让人一眼看见状态变了，不然会以为在现实里聊天。
    if (res.dream_changed === 'enter') {
      S.state.dream = true;
      S.state.dream_timeline = res.dream_timeline || '';
      toast(res.dream_timeline === 'E' ? '进入梦境 · 回到了小时候' : '进入梦境');
    } else if (res.dream_changed === 'exit') {
      S.state.dream = false;
      S.state.dream_timeline = '';
      toast('醒了，回到现实');
    } else if (res.dream_changed === 'child') {
      S.state.dream = true;
      S.state.dream_timeline = 'E';
      toast('梦里的他变小了 · 回到了小时候');
    }
    // 回忆：只有想起小时候才切幼年立绘
    if (res.flash_changed === 'enter') {
      if (S.state.dream) {
        S.state.dream_timeline = res.flash_child ? 'E' : S.state.dream_timeline;
      } else {
        S.state.flashback = true;
        S.state.flashback_timeline = res.flash_child ? 'E' : '';
      }
      toast(res.flash_child ? '切到小时候' : '进入回忆');
    } else if (res.flash_changed === 'exit') {
      S.state.flashback = false;
      S.state.flashback_timeline = '';
      if (res.dream_changed !== 'exit') toast('回到现在');
    }
    // 重来不动你那一条（本地没删它），再记一次会出现两条一模一样的话。
    if (payload.regen !== true) {
      // 贴图：正文留空，只在 extra 里记 stk，气泡靠它画图；history 里存成 @@STICKER=名字
      // 这一行，重进聊天页从后端拿回历史时也还认得出来。
      pushHist(channel, 'user', payload.sticker ? '@@STICKER=' + (payload.sticker.id || '') + '::' + payload.sticker.name : (payload.text || '（发来一个文件）'),
        Object.assign({ pov: payload.pov || currentPov() }, (S.state && S.state.dream) ? { dream: true } : {},
          payload.sticker ? { stk: payload.sticker } : {}));
      // 发出去之前她改过这一句：现在记录里有了，补上改动
      if (S.pendingEdit) {
        const t = S.pendingEdit; S.pendingEdit = null;
        await applyPendingEdit(t);
        const el0 = sayEl();
        if (el0 && el0.dataset.mine === '1') el0.textContent = t;
      }
    }
    if (res.state && channel === 'offline') await applyState(res.state, false);
    // 梦境切换后立绘组是不同的（小时候那套），状态落定后重画一次。
    if ((res.dream_changed || res.flash_changed) && channel === 'offline') {
      // 后端进梦时把 apart 按成 false、醒来再还原；前端要把这个关系同步过来，否则立绘还按旧状态藏着。
      const stNow = await getJSON('/api/state').catch(() => null);
      if (stNow && stNow.state) {
        S.state.dream_form = stNow.state.dream_form || '';
        // 后端可能已经退出梦境（她说「回到现实」），前端这边要跟着同步，
        // 不然 effectiveTimeline 还挂在 dream_timeline='E'，立绘永远是幼年。
        S.state.dream = !!stNow.state.dream;
        S.state.dream_timeline = stNow.state.dream_timeline || '';
        S.state.flashback = !!stNow.state.flashback;
        S.state.flashback_timeline = stNow.state.flashback_timeline || '';
        S.state.apart = !!stNow.state.apart;
        S.state.background = stNow.state.background || S.state.background;
        S.state.dist = stNow.state.dist || S.state.dist;
        S.state.guest = stNow.state.guest || '';
        S.state.cg = stNow.state.cg || '';
      }
      syncPovUi(currentPov());
      const f = (S.state && S.state.expression) || 'normal';
      setSprite(f, true);
      setNear((S.state && S.state.dist) || 'far', f, true);
    }
    pushHist(channel, 'assistant', res.reply || '',
      Object.assign({ pov: payload.pov || currentPov() }, res.dream ? { dream: true } : {}));
    if (payload.regen === true) {
      // 兜底：万一哪一步把「你那条」弄丢了，这里补回去并重画，绝不让它凭空消失。
      const arr2 = histOf(channel);
      const prev = arr2.length >= 2 ? arr2[arr2.length - 2] : null;
      if (!prev || prev.role !== 'user') {
        arr2.splice(Math.max(0, arr2.length - 1), 0, {
          role: 'user', content: payload.text, pov: payload.pov || currentPov(),
        });
        if (isOnlineCh(channel)) {
          if (channel === curChannel()) renderOnlineHistory(arr2);
        } else showLastLine(arr2);
      }
    }
    // 线上按气泡逐条通知（在 playOnlineReply 里发），这里只处理线下
    if (!isOnlineCh(channel)) showReplyNotification(res.reply || '');
    if (res.aff) { S.state.aff = res.aff; renderAff(); }
    if (res.relations) { S.state.relations = res.relations; renderAff(); }
    if (isOnlineCh(channel)) {
      if (S.chatView === 'chat' && channel === curChannel()) await playOnlineReply(res.reply || '');
      else renderChatList();
    }
    else {
      await playReply(res.reply || '');
      showChoices(res.choices);
      if (res.aff) { S.state.aff = res.aff; renderAff(); }
    if (res.relations) { S.state.relations = res.relations; renderAff(); }
    }
  } catch (e) {
    typingBubble(false);
    if (payload.regen) await refreshAfterRegen(channel);
    S.retry = payload;
    updateRetryBtn();
    toast('请求失败：' + e.message + '　·点「重试」再发一次');
  } finally {
    S.busy = false;
    btnSend.disabled = false;
    btnSend.textContent = '发送';
    updateRetryBtn();
    updateRetryBtn();
    if (returnFocus && returnFocus.focus && document.contains(returnFocus) && returnFocus.offsetParent) {
      try { returnFocus.focus(); } catch (e) {}
    }
    // 忙的时候塞进队列的东西（比如线上模式刚选的图），这一轮结束就该发出去，
    // 不然它会一直躺在队列里没人管。上一轮失败、还挂着「重试」时不抢跑。
    if (S.queue.length && !S.retry) S.queueTimer = setTimeout(flushQueue, 300);
  }
}

async function flushQueue() {
  clearTimeout(S.queueTimer);
  S.queueTimer = null;
  if (S.busy || !S.queue.length) return;

  const items = S.queue.slice();
  S.queue = [];
  queueLabel();
  /* 点他记下的那几下：直接写进这一条消息里（「我摸了摸帐的头」），
     不另走身体接触的注入——否则模型同一件事会收到两遍。 */
  const actText = items.filter((x) => x.touch).map((x) => x.text).filter(Boolean).join('\n');
  const sayText = items.filter((x) => !x.touch).map((x) => x.text).filter(Boolean).join('\n');
  const text = [actText, sayText].filter(Boolean).join('\n');
  // 保持数组：图片 note 是对象，join 字符串会变成 [object Object]，模型就收不到图。
  const notes = items.reduce((a, x) => a.concat(x.notes), []);
  await sendChat({ text, notes, channel: curChannel() });
}

async function regenerateLast() {
  if (S.busy) return;
  const channel = curChannel();
  const arr = histOf(channel);
  const last = arr && arr.length ? arr[arr.length - 1] : null;
  if (!last || last.role !== 'assistant') { toast('没有可以重来的回复'); return; }
  let start = arr.length - 1;
  while (start > 0 && arr[start - 1].role === 'assistant') start -= 1;
  let u = start - 1;
  while (u >= 0 && arr[u].role !== 'user') u -= 1;
  if (u < 0) { toast('找不到对应的你的消息，无法重来'); return; }
  const payload = {
    text: String(arr[u].text != null ? arr[u].text : arr[u].content || '').trim(),
    notes: '',
    channel,
    pov: arr[u].pov || currentPov(),
    regen: true,
  };
  if (!payload.text) { toast('上一条消息是空的，无法重来'); return; }
  // 只摘掉旧回复，你自己那条要继续留在屏幕上（以前连你也一起摘掉，看起来就像被吞了）。
  arr.splice(u + 1, arr.length - (u + 1));
  if (channel === 'online') renderOnlineHistory(arr); else showLastLine(arr);
  if ($('#drawer').classList.contains('open') && (S.histView || 'offline') === channel) paintHistView(false);
  updateRetryBtn();
  await sendChat(payload);
}

function onRetryClick() {
  if (S.busy) return;
  if (S.retry) {
    const p = S.retry;
    S.retry = null;
    updateRetryBtn();
    S.mode = p.channel || S.mode;
    sendChat(p);
    return;
  }
  regenerateLast();
}
retryBtn.onclick = onRetryClick;
if (lineRetry) lineRetry.onclick = onRetryClick;

/* ── 发呆 / 挂机（build 266）──────────────────────────
   她在页面上长时间不动，或者关掉页面很久才回来：他去问一句，剧情里的时间不往前走。
   时间由「发呆多久」那个设置控制，填 0 就关。 */
const IDLE_SEEN_KEY = 'birdcage_last_seen_v1';
let idleLastAct = Date.now();
let idleAsked = false;
function idleMarkAct() { idleLastAct = Date.now(); idleAsked = false; }
function idleMinutes() {
  const v = Number(((S.cfg || {}).prompt || {}).idle_min);
  return Number.isFinite(v) ? Math.max(0, Math.min(600, v)) : 10;
}
function idleCanRun() {
  return idleMinutes() > 0 && !S.busy && !document.hidden && S.mode === 'offline'
    && !!((S.cfg || {}).api || {}).has_key;
}
function idleNote(mins) {
  const m = Math.max(0, Math.round(mins));
  const freeze = '剧情里的时间没有前进：还停在刚才那一刻，最多过去一两分钟。不要写时间流逝、不要换天色、不要问她去哪儿了、也不要写「好久不见」。';
  return m >= 1
    ? '（现实里她大约离开了 ' + m + ' 分钟才回到这里。' + freeze + '你一直在旁边等着，先注意到她在发呆，问一句她怎么一直不动。）'
    : '（她好一会儿没有出声，只是坐在那里发呆，一个字也没说。' + freeze + '先注意到她在发呆，问一句她怎么一直不动。）';
}
async function idleAsk(mins) {
  if (!idleCanRun()) return;
  S.busy = true;
  btnSend.disabled = true;
  try {
    const res = await getJSON('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text: idleNote(mins),
        idle: true,
        channel: 'offline',
        pov: currentPov(),
      }),
    });
    if (res && res.ok) {
      if (res.state) await applyState(res.state, false);
      await playReply(res.reply || '');
    }
  } catch (e) { /* 静默，不打扰 */ }
  finally {
    S.busy = false;
    btnSend.disabled = false;
    btnSend.textContent = '发送';
  }
}
function idleTick() {
  if (!idleCanRun() || idleAsked) return;
  const lim = idleMinutes() * 60000;
  if (Date.now() - idleLastAct < lim) return;
  idleAsked = true;
  idleAsk(0);
}
function idleBoot() {
  let last = 0;
  try { last = Number(localStorage.getItem(IDLE_SEEN_KEY) || 0) || 0; } catch (e) { last = 0; }
  const gapMin = last ? (Date.now() - last) / 60000 : 0;
  try { localStorage.setItem(IDLE_SEEN_KEY, String(Date.now())); } catch (e) {}
  if (gapMin > idleMinutes() && idleMinutes() > 0 && (S.histOffline || []).length) {
    setTimeout(() => idleAsk(gapMin), 900);
  }
}
['pointerdown', 'keydown', 'touchstart', 'wheel'].forEach((ev) => {
  document.addEventListener(ev, idleMarkAct, { passive: true });
});
setInterval(idleTick, 30000);
setInterval(() => {
  if (document.hidden) return;
  try { localStorage.setItem(IDLE_SEEN_KEY, String(Date.now())); } catch (e) {}
}, 20000);
// 她把页面切到后台很久再切回来：同样算「挂机」，回来时问一句。
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  let last = 0;
  try { last = Number(localStorage.getItem(IDLE_SEEN_KEY) || 0) || 0; } catch (e) { last = 0; }
  const gapMin = last ? (Date.now() - last) / 60000 : 0;
  idleMarkAct();
  if (gapMin > idleMinutes() && idleMinutes() > 0) idleAsk(gapMin);
});
window.addEventListener('pagehide', () => {
  try { localStorage.setItem(IDLE_SEEN_KEY, String(Date.now())); } catch (e) {}
});

/* ── 选项（build 268）：他问完话，底下给两三个按钮，点一下就算说出口 ── */
const choicesEl = $('#choices');
function clearChoices() {
  if (!choicesEl) return;
  choicesEl.hidden = true;
  choicesEl.innerHTML = '';
}
function placeChoices() {
  if (!choicesEl) return;
  const dlg = $('#dialog');
  if (!dlg) return;
  // 舞台整体有缩放，竖屏时对话框还会变高：先按基准放，再按实际渲染结果校正一次。
  choicesEl.style.bottom = '276px';
  const dr = dlg.getBoundingClientRect();
  const cr = choicesEl.getBoundingClientRect();
  const scale = dr.height / (dlg.offsetHeight || 1) || 1;
  const cur = 276;
  const next = cur + (cr.bottom - (dr.top - 14)) / scale;
  choicesEl.style.bottom = Math.max(20, Math.round(next)) + 'px';
}
function showChoices(list) {
  if (!choicesEl) return;
  clearChoices();
  const arr = (Array.isArray(list) ? list : []).map((t) => String(t || '').trim()).filter(Boolean).slice(0, 3);
  if (arr.length < 2) return;
  arr.forEach((t) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'choice';
    b.textContent = t;
    b.onclick = () => {
      clearChoices();
      inputEl.value = t;
      enqueue();
      clearTimeout(S.queueTimer);
      flushQueue();
    };
    choicesEl.appendChild(b);
  });
  choicesEl.hidden = false;
  placeChoices();
}
window.addEventListener('resize', () => { if (choicesEl && !choicesEl.hidden) placeChoices(); });

/* 首次打开：让模型演一个开场（只在没历史且已配置接口时） */
async function opening() {
  try {
    const res = await getJSON('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text: '（她没有说话，只是推门进来了。你想先开口。）',
        extra_system: '这是程序第一次打开。不要写任何欢迎语或说明，直接演一个他在待宵亭等你、看到你进来的一瞬间。一两句就好。',
      }),
    });
    if (res.ok) {
      if (res.state) await applyState(res.state, false);
      await playReply(res.reply || '');
    }
  } catch (e) { /* 静默 */ }
}

/* ---------------- 附件 ---------------- */
function clearAttach() {
  S.attachNotes = [];
  const chip = $('#chip');
  chip.classList.remove('on');
  chip.innerHTML = '';
}

// 线下左下角＋：不再打开文件选择，改成「续写」——她不想打字时点一下，让他接着往下演。
// 按钮外观和文字保持＋不变。
function continueStory() {
  if (S.busy) { toast('等这一轮写完再继续'); return; }
  sendChat({ text: '', channel: 'offline', pov: currentPov(), continue: true });
}
$('#btnAttach').title = '续写（不用打字，点一下让他继续）';
$('#btnAttach').onclick = () => continueStory();
async function handlePickedFile(f) {
  if (f.size > 26 * 1024 * 1024) { toast('文件太大（上限 26MB）：' + f.name); return; }
  const looksImg = /^image\//.test(f.type || '') || /\.(jpe?g|png|gif|webp|bmp)$/i.test(f.name || '');
  let b64 = '';
  let sendSize = f.size;
  if (looksImg) {
    // 手机截图动不动好几 MB，base64 一膨胀整条请求体就大到接口读不进去（400 failed to read request body）。
    // 发之前先缩到长边 1280、JPEG 0.82，一般只剩一两百 KB，截图里的字也还看得清。
    try {
      b64 = await readImageFile(f, 1280, 0.82);
      sendSize = Math.round(b64.length * 0.75);
    } catch (e) { b64 = ''; }
  }
  if (!b64) {
    b64 = await new Promise((res) => {
      const fr = new FileReader();
      fr.onload = () => res(String(fr.result));
      fr.readAsDataURL(f);
    });
  }
  const r = await getJSON('/api/upload', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: f.name, data: b64, size: sendSize }),
  });
  if (r.ok) {
    // 另存一张压过的缩略图跟着历史走，重开页面时气泡里还能看到图（原图太大，存不进 localStorage）
    try {
      if (/^image\//.test(f.type || '')) {
        r.note.thum = await readImageFile(f, 560, 0.72);
        r.note.thumbName = f.name;
      }
    } catch (e) { /* 缩略图失败不影响发送 */ }
    S.attachNotes.push(r.note);
    // 线上模式和 LINE 一样：选完图就直接发出去，不再走线下那条「📎 待发送」的回形针
    if (S.mode === 'online') {
      inputEl.value = '';    // 别把线下没发出去的草稿带进来
      enqueue(true);
      return;
    }
    const chip = $('#chip');
    chip.classList.add('on');
    chip.textContent = '📎 ' + f.name;
    const x = document.createElement('span');
    x.textContent = ' ×';
    x.onclick = (e) => { e.stopPropagation(); clearAttach(); };
    chip.appendChild(x);
  } else {
    toast(r.error || '上传失败');
  }
}
$('#file').onchange = async (ev) => {
  const files = [...(ev.target.files || [])];
  ev.target.value = '';
  for (const f of files) await handlePickedFile(f);
};

/* ---------------- 发送 / 键盘 ---------------- */
btnSend.onclick = enqueue;
flushBtn.onclick = flushQueue;
inputEl.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); enqueue(); }
});

/* ---------------- 线上模式（LINE 风格的聊天页） ---------------- */
function bustUrl(face) {
  const bust = activeSpriteGroup().bust || {};
  const item = bust[face] || bust.normal;
  return item ? assetUrl(item.file) : '';
}

function paintAvatar() {
  const head = $('#lineAva');
  if (!head) return;
  const c = curContact();
  paintAvaEl(head, c.id);
}
/* 头像是「半身立绘裁一块」还是「她自己换的方图」，铺法不一样：
   立绘要放大到脸，方图只要 cover 居中。 */
function paintAvaEl(el, id) {
  const url = lookAva(id);
  if (!url) { el.style.backgroundImage = ''; return; }
  const custom = (S.look && S.look.avas && S.look.avas[id]) || (id === 'chou' && S.look && S.look.ava) || '';
  el.style.backgroundImage = 'url("' + url + '")';
  if (custom) {
    el.style.backgroundSize = 'cover';
    el.style.backgroundPosition = 'center';
  } else if (id === 'kyoko') {
    /* 她那张半身是 960×1020（头到腰），脸在正中偏上 */
    el.style.backgroundSize = '330%';
    el.style.backgroundPosition = '50% 1%';
  } else {
    /* 半身立绘的脸在偏上位置：放大三倍左右，把头顶对到框顶，脸才不会缩成一颗豆 */
    el.style.backgroundSize = id === 'kagami' ? '320%' : '310%';
    el.style.backgroundPosition = id === 'kagami' ? '38% 2%' : '52% 2%';
  }
}

/* ---------------- 线上联系人：先出消息列表，点某个人再进聊天 ---------------- */
const CHAT_CONTACTS = [
  { id: 'chou', ch: 'online', name: '雅楽代 帳', sub: 'オンライン' },
  { id: 'kagami', ch: 'online2', name: '平井 鏡太郎', sub: 'オンライン' },
  { id: 'kyoko', ch: 'online3', name: '京子', sub: 'オンライン' },
];
function contactById(id) {
  return CHAT_CONTACTS.filter((c) => c.id === id)[0] || CHAT_CONTACTS[0];
}
function curContact() { return contactById(S.chatWith); }
function chOfContact(id) { return contactById(id).ch; }
function histOf(ch) {
  if (ch === 'online2') return S.histKagami || (S.histKagami = []);
  if (ch === 'online3') return S.histKyoko || (S.histKyoko = []);
  if (ch === 'online') return S.histOnline || (S.histOnline = []);
  return S.histOffline || (S.histOffline = []);
}
function setHistOf(ch, arr) {
  const v = Array.isArray(arr) ? arr : [];
  if (ch === 'online2') S.histKagami = v;
  else if (ch === 'online3') S.histKyoko = v;
  else if (ch === 'online') S.histOnline = v;
  else S.histOffline = v;
}
function curChannel() { return S.mode === 'online' ? chOfContact(S.chatWith) : 'offline'; }
function isOnlineCh(ch) { return ch === 'online' || ch === 'online2' || ch === 'online3'; }
function kagamiBustUrl(face) {
  const g = (S.manifest && S.manifest.guests && S.manifest.guests.kagami) || {};
  const bust = g.bust || {};
  const it = bust[face] || bust.calm || bust.smile || bust.awkward;
  return it ? assetUrl(it.file) : '';
}
function lookName(id) {
  const n = (S.look && S.look.names && S.look.names[id]) || '';
  if (n) return n;
  if (id === 'chou' && S.look && S.look.name) return S.look.name;   // 老存档：只有一个备注名，归帳
  return contactById(id).name;
}
function lookAva(id) {
  const a = (S.look && S.look.avas && S.look.avas[id]) || '';
  if (a) return a;
  if (id === 'chou' && S.look && S.look.ava) return S.look.ava;      // 老存档
  if (id === 'kagami') return kagamiBustUrl('calm');
  if (id === 'kyoko') {
    const g = (S.manifest && S.manifest.guests && S.manifest.guests.kyoko) || {};
    const it = (g.bust || {}).calm || null;
    return it ? assetUrl(it.file) : '';
  }
  return bustUrl((S.state && S.state.expression) || 'normal');
}
function escHtml(s) {
  return String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}
function listTime(t) {
  const m = String(t || '').match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/);
  if (!m) return '';
  const now = new Date();
  const d = new Date(+m[1], +m[2] - 1, +m[3]);
  const same = d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
  if (same) return m[4] + ':' + m[5];
  const yst = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  if (d.getTime() === yst.getTime()) return '昨天';
  return (+m[2]) + '/' + (+m[3]);
}
/* 列表里那行灰字：谁的线就取谁的最后一句话，图片就写「[图片]」 */
function previewOf(ch) {
  const arr = histOf(ch) || [];
  for (let i = arr.length - 1; i >= 0; i--) {
    const m = arr[i] || {};
    if (m.stk) return '[貼圖] ' + (m.stk.name || '');
    const txt = String(m.content || '').trim();
    if (!txt) { if (Array.isArray(m.img) && m.img.length) return '[图片]'; continue; }
    // 一条里既有话又有贴图：预览显示话；只有贴图才显示 [貼圖]
    const all = txt.split('\n').map((s) => s.trim()).filter(Boolean);
    const spoken = all.filter((l) => !stkNameOf(l));
    if (!spoken.length) {
      const only = stkNameOf(all[all.length - 1]);
      if (only) return '[貼圖] ' + only;
    }
    const line = spoken.length ? spoken[spoken.length - 1] : (all.pop() || '');
    if (/^（她发了一张图片/.test(line)) return '[图片]';
    return String(line).replace(LINE_SPEAKER_RE, '').replace(/（她发了一张图片[^）]*）/g, '[图片]')
      .replace(/[」』]（/g, '（').replace(/^[「『]+/, '').replace(/[」』]+$/, '').slice(0, 42);
  }
  return '';
}
function renderChatList() {
  const box = $('#clScroll');
  if (!box) return;
  const q = String(($('#clSearch') || {}).value || '').trim();
  const stranger = S.clTab === 'stranger';
  document.querySelectorAll('.cl-tab').forEach((b) => {
    b.classList.toggle('on', (b.dataset.tab || 'in') === (stranger ? 'stranger' : 'in'));
  });
  if (stranger) {
    box.innerHTML = '<div class="cl-empty">陌生人发来的消息会出现在这里</div>';
    return;
  }
  const rows = CHAT_CONTACTS.filter((c) => {
    if (!q) return true;
    return lookName(c.id).indexOf(q) >= 0 || previewOf(c.ch).indexOf(q) >= 0;
  });
  if (!rows.length) {
    box.innerHTML = '<div class="cl-empty">没有找到「' + escHtml(q) + '」</div>';
    return;
  }
  box.innerHTML = rows.map((c) => {
    const arr = histOf(c.ch) || [];
    const last = arr.length ? arr[arr.length - 1] : null;
    const pv = previewOf(c.ch) || '还没有消息。发一句试试。';
    const ava = lookAva(c.id);
    return '<div class="cl-row" data-id="' + c.id + '">' +
      '<div class="cl-ava' + (c.id === 'kagami' ? ' ka' : '') + '" style="background-image:url(\'' + ava + '\')"></div>' +
      '<div class="cl-main">' +
        '<div class="cl-name">' + escHtml(lookName(c.id)) + '</div>' +
        '<div class="cl-prev">' + escHtml(pv) + '</div>' +
      '</div>' +
      '<div class="cl-side"><div class="cl-time">' + escHtml(last ? (listTime(last.t) || '刚刚') : '') + '</div></div>' +
    '</div>';
  }).join('');
  box.querySelectorAll('.cl-row').forEach((el) => {
    el.onclick = () => openChat(el.dataset.id);
    const av = el.querySelector('.cl-ava');
    if (av) paintAvaEl(av, el.dataset.id);
  });
  const on = $('#online');
  if (on) on.classList.toggle('show-list', S.chatView === 'list');
  if (S.chatView === 'list') {
    syncListViewport();
    // iOS 上第一帧量到的底边常常还没稳，下一帧再补一次
    requestAnimationFrame(() => syncListViewport());
  }
}
/* 药丸要贴死可视区最下沿。以前只在「差 1~24px」时才补，可手机上那条白边
   常常有三四十甚至六十像素（安全区 + 浏览器自己让出来的高度），于是药丸悬在
   半空、下面露出一条白带。现在每次都实测量到的差多少就往下推多少，上限放大到
   160，并且放在可视区（visualViewport）坐标系里算，键盘弹出时也不会算错。 */
function listViewBottom() {
  return appBoxSize().h;
}
/* 线上页要铺的「整块画布」到底有多大。
   普通浏览器里就是视口；但「添加到主屏幕」的 standalone 模式下，iOS/安卓报给页面的
   视口只等于安全区那块（要减掉状态栏 59、Home 指示条 34 之类），fixed/inset:0 的
   元素都只铺到中间这段，屏幕上下两条没人画 → 线上白底就露出白条（线下是深色背景，
   看不出来，所以只有线上模式才觉得「铺不满」）。standalone 下改用物理屏幕尺寸兜底。 */
function appBoxSize() {
  const vv = window.visualViewport;
  const inner = window.innerHeight || document.documentElement.clientHeight || 0;
  const iw = window.innerWidth || document.documentElement.clientWidth || 0;
  /* 一律以「眼睛看得见的那块」为准（visualViewport）。
     iOS 的 layout viewport（innerHeight）常常比可见区域高一截：底部还留着
     浏览器浮条 / 主屏里的那条系统区，用 innerHeight 当画布高度就会把输入栏、
     四键药丸推到看不见的地方——用户看到的就是「下面被一块白色截掉」。
     build 151 之前拿 screen.height 兜底，反而把它推得更低，所以这个问题反而
     更明显；现在改成：看得见多高，画布就多高，再按 visualViewport 的偏移对齐。 */
  let h = vv && vv.height > 200 ? vv.height : inner;
  let w = vv && vv.width > 200 ? vv.width : iw;
  let top = vv && vv.height > 200 ? (vv.offsetTop || 0) : 0;
  if (!h || h < 200) { h = inner || 640; top = 0; }
  if (!w || w < 200) { w = iw || 360; }
  return { w: Math.round(w), h: Math.round(h), top: Math.round(top) };
}
/* 把尺寸写进 CSS 变量，线上层（.online / .chat-list）直接用它铺满 */
function syncAppBox() {
  try {
    const b = appBoxSize();
    const root = document.documentElement.style;
    root.setProperty('--app-w', b.w + 'px');
    root.setProperty('--app-h', b.h + 'px');
    root.setProperty('--app-top', (b.top || 0) + 'px');
  } catch (e) { /* 量不到就让 CSS 退回 100% */ }
}
/* 设置面板最底下那行小字：出问题时报这几个数就能定位（屏幕/视口/画布对不上是哪一层的事） */
function updateLayoutTag() {
  const el = document.getElementById('layoutTag');
  if (!el) return;
  /* 这行是排查用的，界面上不显示 */
  el.textContent = '';
  return;
  try {
    const b = appBoxSize();
    const vv = window.visualViewport || {};
    const sc = window.screen || {};
    let standalone = '否';
    try {
      if (navigator.standalone === true || matchMedia('(display-mode: standalone)').matches) standalone = '是';
    } catch (e) { /* ignore */ }
    const gutter = Math.max(0, Math.round((sc.height || 0) - (window.innerHeight || 0)));
    const cs = getComputedStyle(document.documentElement);
    const st = (cs.getPropertyValue('--safe-top') || '0').trim() || '0';
    const sb = (cs.getPropertyValue('--safe-bottom') || '0').trim() || '0';
    el.textContent = '画布 ' + b.w + '×' + b.h + '（top ' + (b.top || 0) + '）· 可视 ' +
      Math.round(vv.height || 0) + '/' + Math.round(vv.width || 0) + ' · 视口 ' +
      Math.round(window.innerHeight || 0) + ' · 屏 ' + Math.round(sc.height || 0) + '×' +
      Math.round(sc.width || 0) + ' · 独立 ' + standalone + ' · 底余 ' + gutter +
      ' · 让位 ' + st + '/' + sb + ' · 背景 ' + (S.bgNow || '无') + ' · 状态 ' + stateTag();
  } catch (e) { el.textContent = ''; }
}
/* 设置面板里那行状态：立绘不见了的时候，看这几项就知道是谁把它藏了 */
function stateTag() {
  const s = S.state || {};
  const sp = $('#sprite');
  const nearOn = $('#near') && $('#near').classList.contains('show');
  return (s.apart ? '分开' : '同处') + '／' + (s.dist === 'near' ? '近景' : '远景') +
    (nearOn ? '（特写中）' : '') + '／配角 ' + (s.guest || '无') +
    '／立绘 ' + (sp && getComputedStyle(sp).visibility === 'hidden' ? '隐藏' : '在位') +
    '／视角 ' + (s.pov === 'char' ? '帳' : '我');
}
function syncListViewport() {
  try {
    syncAppBox();
    updateLayoutTag();
    const bar = document.querySelector('.cl-tabbar');
    if (!bar) return;
    bar.style.transform = '';
    const r = bar.getBoundingClientRect();
    if (!r.height) return;
    const gap = Math.round(listViewBottom() - 6 - r.bottom);
    // 往下补（画布比视口高）或往上提（画布比 layout viewport 矮，比如底部有浏览器浮条）
    if (gap !== 0 && Math.abs(gap) <= 200) bar.style.transform = 'translateY(' + gap + 'px)';
  } catch (e) { /* 量不到就按 CSS 的 bottom:6px 兜底 */ }
}
window.addEventListener('resize', syncListViewport);
window.addEventListener('orientationchange', () => setTimeout(syncListViewport, 250));
window.addEventListener('load', () => { syncListViewport(); setTimeout(syncListViewport, 350); setTimeout(syncListViewport, 1200); });
if (window.visualViewport) {
  window.visualViewport.addEventListener('resize', syncListViewport);
  window.visualViewport.addEventListener('scroll', syncListViewport);
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) syncListViewport(); });
/* 备注名改的是当前这个人，别人的名字不受影响 */
function setLookName(id, v) {
  S.look.names = Object.assign({}, S.look.names || {});
  S.look.names[id] = String(v || '').trim();
  if (id === 'chou') S.look.name = S.look.names[id];   // 兼容旧字段
}
function openChat(id) {
  S.chatWith = contactById(id).id;
  S.chatView = 'chat';
  const on = $('#online');
  if (on) on.classList.remove('show-list');
  applyOnlineLook();
  loadChannel(curChannel());
  // 进聊天页也不自动抢焦点（不然一进就弹键盘），点了输入框才弹
}
function backToList() {
  S.chatView = 'list';
  const on = $('#online');
  if (on) on.classList.add('show-list');
  applyOnlineLook();
  renderChatList();
}

/* ---------------- 线上聊天外观：壁纸 / 对方头像（只存本机，不上传） ---------------- */
const LOOK_KEY = 'birdcage_online_look_v1';
function loadLook() {
  try {
    const d = JSON.parse(localStorage.getItem(LOOK_KEY) || '{}');
    S.look = {
      bg: d.bg || '',
      ava: d.ava || '',
      name: d.name || '',
      avas: Object.assign({}, d.avas || {}),
      names: Object.assign({}, d.names || {}, d.name ? { chou: d.name } : {}),
    };
  } catch (e) {
    S.look = { bg: '', ava: '', name: '', avas: {}, names: {} };
  }
}
function saveLook() {
  try {
    localStorage.setItem(LOOK_KEY, JSON.stringify(S.look));
    return true;
  } catch (e) {
    toast('这两张图加起来太大了，浏览器存不下；换小一点的图');
    return false;
  }
}
function paintLineAvatars() {
  const id = curContact().id;
  document.querySelectorAll('#lineBody .bava').forEach((el) => paintAvaEl(el, id));
}
function updateLookPreview() {
  const b = $('#lookBgPrev'), a = $('#lookAvaPrev');
  const id = (S.chatWith || 'chou');
  if (b) b.style.backgroundImage = S.look.bg ? 'url("' + S.look.bg + '")' : '';
  const av = (S.look.avas && S.look.avas[id]) || (id === 'chou' ? S.look.ava : '') || '';
  if (a) a.style.backgroundImage = av ? 'url("' + av + '")' : '';
  const bc = $('#btnLookBgClear'), ac = $('#btnLookAvaClear');
  if (bc) bc.hidden = !S.look.bg;
  if (ac) ac.hidden = !av;
}
/* 壁纸是亮是暗，决定顶栏/气泡用浅色还是深色；不然亮壁纸上压一整条黑框，就像暗黑模式 */
function measureWall(url, done) {
  if (!url) { done(null); return; }
  const img = new Image();
  img.onload = () => {
    try {
      const c = document.createElement('canvas'); c.width = 16; c.height = 16;
      const g = c.getContext('2d'); g.drawImage(img, 0, 0, 16, 16);
      const d = g.getImageData(0, 0, 16, 16).data;
      let sum = 0;
      for (let i = 0; i < d.length; i += 4) sum += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      done(sum / (d.length / 4) / 255);
    } catch (e) { done(null); }
  };
  img.onerror = () => done(null);
  img.src = url;
}
function applyOnlineLook() {
  const wall = $('#lineWall');
  const online = $('#online');
  const nm = document.querySelector('.line-name');
  const sb = document.querySelector('.line-sub');
  const c = curContact();
  if (nm) nm.textContent = S.chatView === 'list' ? '消息' : lookName(c.id);
  if (sb) sb.textContent = c.sub;
  if (wall) wall.style.backgroundImage = S.look.bg ? 'url("' + S.look.bg + '")' : '';
  if (online) {
    online.classList.toggle('has-wall', !!S.look.bg);
    if (S.look.bg) {
      const url = S.look.bg;
      measureWall(url, (lum) => {
        if (S.look.bg !== url) return;
        online.classList.toggle('wall-light', lum !== null && lum > 0.62);
      });
    } else {
      // 没设壁纸：默认就走浅色聊天纸，别再默认压成黑底
      online.classList.add('wall-light');
    }
  }
  paintAvatar();
  paintLineAvatars();
  updateLookPreview();
}
/* 读一张图，压到 maxSide 以内再转 dataURL；手机直接拍的原图几 MB，不压存不下 */
function readImageFile(file, maxSide, quality) {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onerror = () => reject(new Error('读不到这个文件'));
    fr.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('这不是一张能打开的图片'));
      img.onload = () => {
        const w0 = img.naturalWidth || img.width;
        const h0 = img.naturalHeight || img.height;
        const k = Math.min(1, maxSide / Math.max(w0, h0));
        const w = Math.max(1, Math.round(w0 * k));
        const h = Math.max(1, Math.round(h0 * k));
        const cv = document.createElement('canvas');
        cv.width = w; cv.height = h;
        cv.getContext('2d').drawImage(img, 0, 0, w, h);
        try { resolve(cv.toDataURL('image/jpeg', quality || 0.85)); }
        catch (e) { reject(e); }
      };
      img.src = String(fr.result || '');
    };
    fr.readAsDataURL(file);
  });
}

/* 框里只留最近一句：有历史就接着上一次他的话 */
function showLastLine(hist) {
  const sayLock = sayEl();
  sayLock.dataset.mine = '0';
  const cleanHist = (hist || []).map((x) => x.role === 'assistant' ? Object.assign({}, x, { content: cleanAssistantText(x.content) }) : x)
    .filter((x) => x.role !== 'assistant' || x.content);
  const lastMsg = cleanHist.length ? cleanHist[cleanHist.length - 1] : null;
  // 最后一句是我说的：框里留我的这句话，左上角挂上名字（以前这里被清空了）
  if (lastMsg && lastMsg.role === 'user') {
    setSpeaker(lastMsg.pov === 'char' ? NAME_HIM : NAME_ME);
    const el0 = sayEl();
    el0.className = 'say ' + (lastMsg.pov === 'char' ? 'nar' : 'me');
    const full = String(lastMsg.content || '');
    const myLines = full.split('\n').map((x) => x.trim()).filter(Boolean);
    el0.textContent = myLines.length ? myLines[myLines.length - 1] : full;   // 只留最后一句
    /* 帳视角下这句也是她自己打进来的旁白（只是念成了他的第一人称），一样要能长按改；
       他写回来的东西从来不走这个分支（那是 assistant），所以这里一律给改。 */
    el0.dataset.mine = '1';
    el0.dataset.hi = String((hist || []).length - 1);
    S.histPageQueue = null;
    nextDot().classList.remove('on');
    return;
  }
  const lastAssistant = [...cleanHist].reverse().find((x) => x.role === 'assistant');
  if (!lastAssistant) {
    setSpeaker('');
    sayEl().className = 'say';
    sayEl().textContent = '';
    S.histPageQueue = null;
    nextDot().classList.remove('on');
    return;
  }
  const lines = String(lastAssistant.content).split('\n').map((s) => s.trim()).filter(Boolean);
  const last = parseLine(lines[lines.length - 1] || '');
  setSpeaker(last.who);
  const leftScene = GUEST_LEAVE_RE.test(String(lastAssistant.content));
  if (leftScene) {
    // 最后一条是离场旁白：刷新/重开时也别把 guest 立绘拉回来。
    S.state.guest = '';
    S.guestFace = '';
    setGuest('');
  }
  if (last.guest && !leftScene) {
    S.state.guest = last.guest;
    S.guestFace = last.face;
    setGuest(last.guest, last.face);
  } else if (last.face) {
    S.state.expression = last.face;
    setSprite(last.face);
    setNear(S.state.dist || 'far', last.face);
  }
  const el = sayEl();
  const cls = last.ambient ? 'env' : (last.kind === 'say' ? 'say' : (last.kind === 'nar' ? 'nar' : 'inner'));
  const long = String(last.text || '').length > 55;
  el.className = 'say ' + cls + (long ? ' long' : '');
  const pages = splitTextToPages(last.text || '', cls);
  el.textContent = pages[0] || '';
  S.histPageQueue = pages.length > 1 ? { pages: pages.slice(1), cls, long } : null;
  if (pages.length > 1) nextDot().classList.add('on');
  else nextDot().classList.remove('on');
}

/* 切模式时把那条线自己的记录摆出来：线下的话不会出现在线上，反之亦然 */
async function loadChannel(m) {
  try {
    const ch = (m === 'online2' || m === 'online3' || m === 'online') ? m : 'offline';
    document.body.classList.toggle('in-online', ch !== 'offline');
    document.documentElement.classList.toggle('in-online', ch !== 'offline');
    const r = await getJSON('/api/history?channel=' + ch);
    const hist = r.history || [];
    setHistOf(ch, hist);
    if (ch === 'offline') {
      showLastLine(hist);
    } else if (S.mode === 'online' && S.chatView === 'chat' && curChannel() === ch) {
      renderOnlineHistory(hist);
    }
    if (S.mode === 'online') renderChatList();
    updateRetryBtn();
  } catch (e) { /* 静默 */ }
}

async function refreshAfterRegen(channel) {
  await loadChannel(channel);
  if ($('#drawer').classList.contains('open') && (S.histView || 'offline') === channel) paintHistView(false);
}

function setMode(m) {
  S.mode = m;
  $('#online').classList.toggle('show', m === 'online');
  // 线上模式把整页底色也换成 LINE 的蓝，避免底部安全区/回弹时露出黑色底
  document.body.classList.toggle('in-online', m === 'online');
  document.documentElement.classList.toggle('in-online', m === 'online');
  $('#btnMode').textContent = m === 'online' ? '线下' : '线上';
  const pb = $('#btnPov'); if (pb) pb.classList.toggle('hide', m === 'online');
  const pf = $('#povFlag'); if (pf) pf.classList.toggle('show', m !== 'online' && currentPov() === 'char');
  if (m === 'online') {
    // 线上先停在「消息」列表：要跟谁说话，点谁。
    S.chatView = 'list';
    const on = $('#online');
    if (on) on.classList.add('show-list');
    applyOnlineLook();
    renderChatList();
    loadChannel('online');
    loadChannel('online2');
    loadChannel('online3');
  } else {
    // 她在消息里叫他来、他答应过：切回面对面时人已到场，立刻解除分开状态。
    let join = null;
    try { join = JSON.parse(localStorage.getItem('tobari_pure_join_v1') || 'null'); } catch (e) { join = null; }
    if (join) {
      S.state = Object.assign({}, S.state, { apart: false });
      applyState({ apart: false });
      pushState({ apart: false });
    }
    loadChannel('offline');
    // 回线下不抢焦点：手机上一 focus 就会把键盘顶出来。要打字时点输入框即可。
    const li = $('#lineInput');
    if (li) li.blur();
    if (inputEl && document.activeElement === inputEl) inputEl.blur();
  }
}


/* 把「日文（中文）」拆成原文和译文；括号里含假名、太短、或者本来就在原文里的（笑）都不算译文 */
function splitJaZh(text) {
  const s = String(text || '').trim();
  const m = s.match(/^([\s\S]*?)[（(]([^（）()]*)[）)]\s*$/);
  if (m) {
    // 原文两头的「」在气泡里不显示（LINE 的翻译条也只留话本身）
    const orig = m[1].trim().replace(/^[「『]+/, '').replace(/[」』]+$/, '');
    const trans = m[2].trim();
    const hasKana = /[\u3040-\u30ff]/.test(trans);
    if (orig && trans.length >= 2 && !hasKana) return { orig, trans };
  }
  return { orig: s, trans: '' };
}
/* 历史里的时间是 2026-12-12 21:50:33 这种，取时分 */
function stampHHMM(t) {
  if (typeof t === 'number' && t > 0) {
    const d = new Date(t);
    if (!isNaN(d.getTime())) return pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }
  const m = String(t || '').match(/(\d{1,2}):(\d{2})/);
  if (m) return (m[1].length === 1 ? '0' + m[1] : m[1]) + ':' + m[2];
  const d = new Date();
  return pad2(d.getHours()) + ':' + pad2(d.getMinutes());
}
function pad2(n) { return String(n).padStart(2, '0'); }

function addBubble(who, text, kind, meta, imageUrl, stkId) {
  const body = $('#lineBody');
  const empty = body.querySelector('.chat-empty');
  if (empty) empty.remove();
  const row = document.createElement('div');
  row.className = 'brow ' + who;
  if (meta && Number.isInteger(meta.hi)) {
    row.dataset.hi = String(meta.hi);
    if (meta.raw) row.dataset.raw = meta.raw;
    row.dataset.kind = meta.kind || 'line';
  }
  // 连续消息：上一行也是对方且属于同一条历史记录（同一轮），不再重复显示头像
  const prev = body.lastElementChild;
  const sameHi = meta && Number.isInteger(meta.hi) && prev && prev.dataset && prev.dataset.hi === String(meta.hi);
  const fallbackCont = !meta && prev && prev.classList && prev.classList.contains(who);
  if (sameHi || fallbackCont) row.classList.add('cont');
  if (who === 'him') {
    const av = document.createElement('div');
    av.className = 'bava';
    paintAvaEl(av, curContact().id);
    row.appendChild(av);
  }
  const b = document.createElement('div');
  b.className = 'bubble ' + (kind || '');
  if (imageUrl) {
    // 图片气泡：放缩略图，data URL 就是原图，点开放大也清晰。
    const im = document.createElement('img');
    im.className = 'bubble-img';
    im.src = imageUrl;
    b.appendChild(im);
    b.classList.add('has-img');
  } else if (stkId === '!') {
    // 知道这里有一张贴图，但图取不到了（包被删 / 旧记录没 id）：画占位，别留空气泡
    b.classList.add('has-stk', 'stk-fail');
    const tip = document.createElement('span');
    tip.className = 'stk-fail-tip';
    tip.textContent = '貼圖';
    b.appendChild(tip);
  } else if (stkId) {
    // 贴图气泡：只有图，没有白底也没有尖角（LINE 的贴图就是这样飘在墙上）
    const im = document.createElement('img');
    im.className = 'bubble-stk';
    im.alt = '';
    const fail = () => {
      // 图取不到时别留一个空气泡，给个能看懂的方块，至少知道「这里有一张贴图」
      b.classList.add('stk-fail');
      im.remove();
      if (!b.querySelector('.stk-fail-tip')) {
        const tip = document.createElement('span');
        tip.className = 'stk-fail-tip';
        tip.textContent = '貼圖';
        b.appendChild(tip);
      }
    };
    im.onerror = fail;
    const cached = (window.Stk && Stk.urls && Stk.urls[stkId]) || '';
    if (cached) im.src = cached;
    else if (window.Stk) Stk.srcOf(stkId).then((u) => { if (u) im.src = u; else fail(); }).catch(fail);
    else fail();
    b.appendChild(im);
    b.classList.add('has-stk');
  } else {
    const pair = splitJaZh(text);
    if (who === 'him' && pair.trans) {
      // 参考 LINE 的翻译条：上面原文，虚线，下面绿色译文，底下来源小字
      const o = document.createElement('div');
      o.className = 'b-orig';
      o.textContent = pair.orig;
      const sep = document.createElement('div');
      sep.className = 'b-sep';
      const tr = document.createElement('div');
      tr.className = 'b-trans';
      tr.textContent = pair.trans;
      const br = document.createElement('div');
      br.className = 'b-brand';
      br.textContent = 'LINE 中国語通訳';
      b.appendChild(o); b.appendChild(sep); b.appendChild(tr); b.appendChild(br);
      b.classList.add('has-trans');
    } else {
      b.textContent = text;
    }
  }
  row.appendChild(b);
  // 我方连发：尖角只画在最新那一条上，前面的自动收回
  if (who === 'me') {
    const olds = body.querySelectorAll('.brow.me.tail');
    olds.forEach((el) => el.classList.remove('tail'));
    row.classList.add('tail');
  }
  // 我方消息左侧带时间（连发的后几条不重复带，LINE 里对方那条也不显示）
  const prevMe = prev && prev.classList && prev.classList.contains('me');
  if (who === 'me' && !row.classList.contains('cont') && !prevMe) {
    const st = document.createElement('div');
    st.className = 'b-stamp';
    st.textContent = stampHHMM(meta && meta.t) + ' 既読';
    row.appendChild(st);
  }
  if (who === 'me' && !imageUrl && !stkId) {
    row.addEventListener('click', () => {
      openEdit(String(b.textContent || ''), (next) => saveBubbleText(row, next));
    });
  }
  body.appendChild(row);
  body.scrollTop = body.scrollHeight;
  return row;
}

/* ---------- 长按气泡：只删选中的这一条（对方的多句里删一句，自己的删一整条） ---------- */
let delTarget = null, lpTimer = null, lpStart = null;

/* 只有「最后一条自己发的」能改：改完重发会把它和它后面那条回复一起撤掉，
   中间的消息动了会让后面的上下文对不上。 */
function lastUserIdx() {
  const arr = histOf(curChannel());
  for (let i = arr.length - 1; i >= 0; i--) if (arr[i] && arr[i].role === 'user') return i;
  return -1;
}

function isMyRow(row) {
  return !!row && !!row.dataset && row.dataset.kind === 'record';
}

/* 自己的气泡一直是可编辑的，点进去就出光标——iOS 独立模式里，
   临时把 div 改成 contenteditable 再 focus 是弹不出键盘的，必须让它一开始就是。 */
/* iOS 独立模式里，div 就算设成 contenteditable 也不弹键盘。
   所以点一下改用真输入框：底部浮出一个小卡片，聚焦就一定有键盘。 */
let editSaveCb = null;

function ensureEditLayer() {
  const layer = $('#editLayer');
  if (!layer || layer.dataset.bound) return layer;
  layer.dataset.bound = '1';
  $('#editCancel').onclick = closeEdit;
  $('#editOk').onclick = () => {
    const t = String($('#editInput').value || '').trim();
    const cb = editSaveCb;
    closeEdit();
    if (cb && t) cb(t);
  };
  $('#editInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('#editOk').click(); }
    else if (e.key === 'Escape') { e.preventDefault(); closeEdit(); }
  });
  layer.addEventListener('click', (e) => { if (e.target === layer) closeEdit(); });
  return layer;
}

function openEdit(text, cb) {
  const layer = ensureEditLayer();
  const inp = $('#editInput');
  if (!layer || !inp) return;
  editSaveCb = cb;
  inp.value = String(text || '');
  layer.classList.add('on');
  inp.focus();
  setTimeout(() => {
    try {
      const n = inp.value.length;
      inp.setSelectionRange(n, n);
      inp.focus();
    } catch (_) {}
  }, 60);
}

function closeEdit() {
  const layer = $('#editLayer');
  if (layer) layer.classList.remove('on');
  editSaveCb = null;
}

async function saveBubbleText(row, next) {
  const b = row.querySelector('.bubble');
  const hi = Number(row.dataset.hi);
  if (!b || !next) return;
  if (!Number.isInteger(hi) || hi < 0) { toast('这条还没存进记录，改不了'); return; }
  const orig = String((histOf(curChannel())[hi] || {}).content || b.textContent || '');
  if (next === orig.trim()) return;
  try {
    const r = await getJSON('/api/history/edit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ channel: curChannel(), index: hi, text: next }),
    });
    if (!r.ok) { toast(r.error || '没改上'); return; }
    setHistOf(curChannel(), r.history || histOf(curChannel()));
    b.textContent = next;
    row.dataset.raw = next;
  } catch (e) {
    toast('没改上：' + e.message);
  }
}

/* 还没落进历史的那一句（排队中／正在等回复）也能改：
   排队里改队列，正在发的记一笔待补，等回复回来再补到记录上。 */
function patchUnstoredSay(next) {
  for (let i = S.queue.length - 1; i >= 0; i--) {
    const q = S.queue[i];
    if (!q || !q.text) continue;
    const rows = String(q.text).split('\n');
    rows[rows.length - 1] = next;
    q.text = rows.join('\n');
    return 'queue';
  }
  if (S.pendingText) {
    const rows = String(S.pendingText).split('\n');
    rows[rows.length - 1] = next;
    S.pendingText = rows.join('\n');
    S.pendingEdit = next;      // 回复回来、真的存下以后，再把这一句覆盖上去
    return 'pending';
  }
  return '';
}
async function applyPendingEdit(next) {
  const arr = S.histOffline || [];
  let hi = -1;
  for (let i = arr.length - 1; i >= 0; i--) { if (arr[i] && arr[i].role === 'user') { hi = i; break; } }
  if (hi < 0) return false;
  const full = String(arr[hi].content || '');
  const rows = full.split('\n').map((x) => x.trim()).filter(Boolean);
  if (rows.length > 1) { rows[rows.length - 1] = next; }
  const merged = rows.length > 1 ? rows.join('\n') : next;
  try {
    const r = await getJSON('/api/history/edit', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ channel: 'offline', index: hi, text: merged }),
    });
    if (r.ok && r.history) S.histOffline = r.history;
  } catch (e) { /* 静默 */ }
  return true;
}

async function saveSayText(next) {
  const el = sayEl();
  if (!el || !next) return;
  let hi = Number(el.dataset.hi);
  const arr = S.histOffline || [];
  if (!Number.isInteger(hi) || hi < 0) hi = arr.length - 1;
  if (!arr[hi] || arr[hi].role !== 'user') {
    const where = patchUnstoredSay(next);
    if (where) { el.textContent = next; return; }
    toast('这条还没存进记录，改不了');
    return;
  }
  const full = String(arr[hi].content || '');
  const rows = full.split('\n').map((x) => x.trim()).filter(Boolean);
  let merged = next;
  if (rows.length > 1) {
    rows[rows.length - 1] = next;
    merged = rows.join('\n');
  }
  if (merged === full.trim()) return;
  try {
    const r = await getJSON('/api/history/edit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ channel: 'offline', index: hi, text: merged }),
    });
    if (!r.ok) { toast(r.error || '没改上'); return; }
    S.histOffline = r.history || S.histOffline;
    el.textContent = next;
    el.dataset.hi = String(hi);
  } catch (e) {
    toast('没改上：' + e.message);
  }
}

function openDelSheet(row) {
  delTarget = row;
  document.querySelectorAll('#lineBody .brow.sel').forEach((n) => n.classList.remove('sel'));
  row.classList.add('sel');
  const delBtn = $('#dsDel');
  // 他的气泡也能删：文字气泡只删那一句，不会把整段带走
  if (delBtn) delBtn.style.display = '';
  const raw = (row.dataset.raw || row.textContent || '').trim();
  $('#dsText').textContent = raw.length > 28 ? raw.slice(0, 28) + '…' : raw;
  const sheet = $('#delSheet');
  const comp = document.querySelector('.line-composer');
  if (comp) {
    const sc = parseFloat(getComputedStyle(stage).getPropertyValue('--scale')) || 1;
    const gap = (stage.getBoundingClientRect().bottom - comp.getBoundingClientRect().top) / sc;
    sheet.style.bottom = Math.round(gap + 10) + 'px';
  }
  sheet.classList.add('on');
}

function closeDelSheet() {
  if (delTarget) delTarget.classList.remove('sel');
  delTarget = null;
  $('#delSheet').classList.remove('on');
}

async function deleteOneBubble(row) {
  if (S.busy) { toast('等这一轮回复完再删'); return; }
  const hi = Number(row.dataset.hi);
  const raw = String(row.dataset.raw || '');
  if (!Number.isInteger(hi) || hi < 0) { toast('这条找不到出处，删不掉'); return; }
  // 只有图片气泡删整条记录；文字气泡只删这一句，别把同一次回复的其它几条也带走
  const isImg = !!row.querySelector('.bubble.has-img, img.bubble-img');
  const payload = isImg
    ? { channel: curChannel(), index: hi, count: 1 }
    : { channel: curChannel(), index: hi, line: 0, text: raw };
  try {
    const r = await getJSON('/api/history/delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!r.ok) { toast(r.error || '删不掉这一条'); return; }
    setHistOf(curChannel(), r.history || []);
    if (S.chatView === 'chat') renderOnlineHistory(histOf(curChannel()));
    renderChatList();
    updateRetryBtn();
    if ($('#drawer').classList.contains('open') && (S.histView || 'offline') === 'online') paintHistView(false);
  } catch (e) {
    toast('删除失败：' + e.message);
  }
}

/* ── 多选删除 ────────────────────────────────────────── */
/* 选中的是「气泡」不是「整次回复」：同一条回复被拆成好几个气泡时，
   勾哪一条就只删哪一条，别把整段一起带走。 */
function msPaint() {
  const body = $('#lineBody');
  if (!body || !S.msSel) return;
  body.querySelectorAll('.brow').forEach((row) => {
    if (row.dataset.sel === undefined || row.classList.contains('sys')) { row.classList.remove('picked'); return; }
    row.classList.toggle('picked', S.msSel.has(row.dataset.sel));
  });
  const n = S.msSel.size;
  const c = $('#msBarCount');
  if (c) c.textContent = n ? '已选 ' + n + ' 条' : '选几条要删的';
  const d = $('#msBarDel');
  if (d) d.disabled = n === 0;
}

function msEnter(seedRow) {
  const body = $('#lineBody');
  if (!body) return;
  closeDelSheet();
  try { inputEl.blur(); } catch (_) {}
  S.msSel = new Set();
  body.classList.add('ms-on');
  const layer = $('#online');
  if (layer) layer.classList.add('ms-mode');
  let n = 0;
  body.querySelectorAll('.brow').forEach((row) => {
    if (!row.dataset.hi || row.classList.contains('sys')) return;
    const id = 's' + (n++);
    row.dataset.sel = id;
    if (!row.querySelector('.ms-check')) {
      const c = document.createElement('span');
      c.className = 'ms-check';
      row.appendChild(c);
    }
    if (seedRow && row === seedRow) S.msSel.add(id);
  });
  const bar = $('#msBar');
  if (bar) bar.classList.add('on');
  syncChatPad();
  msPaint();
}

function msExit() {
  S.msSel = null;
  const body = $('#lineBody');
  if (body) {
    body.classList.remove('ms-on');
    body.querySelectorAll('.ms-check').forEach((n) => n.remove());
    body.querySelectorAll('.brow.picked').forEach((n) => n.classList.remove('picked'));
    body.querySelectorAll('[data-sel]').forEach((n) => { delete n.dataset.sel; });
  }
  const layer = $('#online');
  if (layer) layer.classList.remove('ms-mode');
  const bar = $('#msBar');
  if (bar) bar.classList.remove('on');
  syncChatPad();
}

async function msDelete() {
  if (!S.msSel || !S.msSel.size) return;
  if (S.busy) { toast('等这一轮回复完再删'); return; }
  const ch = curChannel();
  const rows = [...document.querySelectorAll('#lineBody .brow.picked')];
  const want = rows.length;
  /* 每条变成一次独立删除：图片气泡删整条记录，文字气泡只删这一句。
     倒序处理，索引往前移就不会串到别的记录上。 */
  const jobs = rows.map((row) => ({
    hi: Number(row.dataset.hi),
    raw: String(row.dataset.raw || ''),
    img: !!row.querySelector('.bubble.has-img, img.bubble-img'),
  })).filter((j) => Number.isInteger(j.hi) && j.hi >= 0)
    .sort((a, b) => b.hi - a.hi);
  msExit();
  let removed = 0;
  const done = new Set();
  try {
    for (const j of jobs) {
      if (done.has(j.hi)) continue;            // 同一条记录已经被整条删掉了
      const payload = j.img
        ? { channel: ch, index: j.hi, count: 1 }
        : { channel: ch, index: j.hi, line: 0, text: j.raw };
      const r = await getJSON('/api/history/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (r && r.ok) {
        removed += 1;
        if (j.img) done.add(j.hi);
        if (r.history) setHistOf(ch, r.history);
      }
    }
  } catch (e) {
    toast('删除失败：' + e.message);
  }
  if (S.chatView === 'chat') renderOnlineHistory(histOf(ch));
  renderChatList();
  updateRetryBtn();
  if (removed) toast('删掉 ' + removed + ' 条' + (removed < want ? '，另有几条没找到' : ''));
}

function bindLongPress() {
  const body = $('#lineBody');
  if (!body || body.dataset.lp) return;
  body.dataset.lp = '1';
  let fired = false;
  body.addEventListener('pointerdown', (e) => {
    const row = e.target && e.target.closest ? e.target.closest('.brow') : null;
    if (!row || !row.dataset.hi || row.classList.contains('sys')) return;
    lpStart = { x: e.clientX, y: e.clientY, t: Date.now(), row };
    fired = false;
    clearTimeout(lpTimer);
    lpTimer = setTimeout(() => {
      fired = true;
      try { window.getSelection().removeAllRanges(); } catch (_) {}   // 长按别顺手选中半句
      if (navigator.vibrate) { try { navigator.vibrate(12); } catch (_) {} }
      openDelSheet(row);
    }, 460);
  });
  body.addEventListener('pointerup', () => {
    clearTimeout(lpTimer);
    lpStart = null;
  });
  ['pointercancel', 'pointerleave'].forEach((t) => {
    body.addEventListener(t, () => { clearTimeout(lpTimer); lpStart = null; });
  });
  body.addEventListener('pointermove', (e) => {
    if (!lpStart) return;
    if (Math.abs(e.clientX - lpStart.x) > 12 || Math.abs(e.clientY - lpStart.y) > 12) {
      clearTimeout(lpTimer);
      lpStart = null;
    }
  });
  body.addEventListener('contextmenu', (e) => { e.preventDefault(); });
}

function sysBubble(text) {
  const body = $('#lineBody');
  const row = document.createElement('div');
  row.className = 'brow sys';
  const b = document.createElement('div');
  b.className = 'bubble sys';
  b.textContent = text;
  row.appendChild(b);
  body.appendChild(row);
  body.scrollTop = body.scrollHeight;
  return row;
}
function clearSysBubbles() {
  document.querySelectorAll('#lineBody .brow.sys').forEach((n) => n.remove());
}

let typingRow = null;
function typingBubble(on) {
  if (on) {
    if (typingRow) return;
    typingRow = addBubble('him', '···');
    typingRow.classList.add('typing');
  } else if (typingRow) {
    typingRow.remove();
    typingRow = null;
  }
}

/* 线上是聊天软件：动作/心声一律不出现，书名号也去掉 */
const LINE_SPEAKER_RE = /^\s*(?:雅楽代\s*帳|雅樂代\s*帳|帳|平井\s*鏡太郎|平井\s*镜太郎|鏡太郎|镜太郎|京子|九重\s*実雪|実雪|爱子|愛子|暁|老爹|店长|店長)\s*[：:]\s*/;
function onlineText(ln) {
  let t = String(ln || '');
  if (/^[（(]/.test(t)) return '';
  t = t.replace(LINE_SPEAKER_RE, '');
  t = t.replace(/^[「『]+/, '').replace(/[」』]+$/, '').trim();
  // 名字后面跟着整句括号旁白（京子：（笑）…）也去掉
  return t.replace(/^[（(][^）)]{0,12}[）)]\s*/, '').trim();
}

/* 贴图在历史/回复里是一行控制行：@@STICKER=無聊 */
function stkNameOf(ln) {
  const m = String(ln || '').match(/^\s*@@STICKER\s*[=:：]\s*(.+?)\s*$/);
  if (!m) return '';
  // 新写法 @@STICKER=<id>::<名字>，旧记录只有名字
  const raw = m[1];
  const i = raw.indexOf('::');
  return i >= 0 ? raw.slice(i + 2) : raw;
}
/* 历史里那一行贴图带的 id（新记录才有），没有就返回空 */
function stkIdInLine(ln) {
  const m = String(ln || '').match(/^\s*@@STICKER\s*[=:：]\s*([^\s:：]+)::/);
  return m ? m[1] : '';
}
function stkIdByName(name) {
  return (window.Stk && name) ? Stk.pick(name) : '';
}
/* 一行贴图 → 能画的贴图 id：优先行内 id，其次按名字找 */
function stkResolveId(ln, m) {
  const inline = stkIdInLine(ln) || ((m && m.stk && m.stk.id) || '');
  if (inline && window.Stk) {
    const has = (Stk.metas || []).some((x) => x.id === inline);
    if (has) return inline;
  }
  return stkIdByName(stkNameOf(ln));
}

async function playOnlineReply(reply) {
  reply = fixGuestDisplay(reply);
  const lines = String(reply).replace(/\r/g, '').split('\n').map((s) => s.trim()).filter(Boolean);
  let shown = 0;
  const turn = Date.now();
  const notices = [];
  for (const ln of lines) {
    const stkName = stkNameOf(ln);
    if (stkName || stkIdInLine(ln)) {
      const sid = stkResolveId(ln);
      addBubble('him', '', 'say', { hi: (histOf(curChannel()) || []).length - 1, raw: ln, kind: 'line', t: Date.now() }, null, sid || '!');
      shown += 1;
      notices.push({ t: '（发来一张贴图）', tag: 'birdcage-bubble-' + turn + '-' + shown });
      await new Promise((r) => setTimeout(r, 420));
      continue;
    }
    const t = onlineText(ln);
    if (!t) continue;
    addBubble('him', t, 'say', { hi: (histOf(curChannel()) || []).length - 1, raw: ln, kind: 'line', t: Date.now() });
    shown += 1;
    notices.push({ t, tag: 'birdcage-bubble-' + turn + '-' + shown });
    await new Promise((r) => setTimeout(r, 420));
  }
  // 一条气泡一条通知：各自的 tag，且错开 0.9 秒，免得系统把它们并成一条/吞掉
  notices.forEach((n, i) => {
    setTimeout(() => showReplyNotification(n.t, false, { tag: n.tag }), 500 + i * 900);
  });
  if (!shown) addBubble('him', '……', '');
  $('#lineBody').scrollTop = $('#lineBody').scrollHeight;
}

function renderOnlineHistory(hist) {
  const body = $('#lineBody');
  if (S.msSel) msExit();
  body.innerHTML = '';
  typingRow = null;
  if (!hist.length) {
    // 空聊天页给一句轻提示，不然只有一屏蓝底，看不出能做什么
    const tip = document.createElement('div');
    tip.className = 'chat-empty';
    tip.textContent = '还没有消息。发一句，' + (S.chatWith === 'chou' ? '他会回你。' : '她会回你。');
    body.appendChild(tip);
    body.scrollTop = 0;
    return;
  }
  hist.forEach((m, i) => {
    if (m.role === 'user') {
      const sName = (m.stk && m.stk.name) || stkNameOf(m.content);
      const sInId = stkIdInLine(m.content) || (m.stk && m.stk.id) || '';
      if (sName || sInId) {
        const sid = stkResolveId(m.content, m);
        addBubble('me', '', '', { hi: i, kind: 'record', t: m.t }, null, sid || '!');
        return;
      }
      const imgs = Array.isArray(m.img) ? m.img.filter(Boolean) : [];
      // 有缩略图就把图放回气泡里，那行「（她发了一张图片：…）」的文字占位不再显示
      imgs.forEach((u) => addBubble('me', '', '', { hi: i, kind: 'record', t: m.t }, u));
      // 队列合并的多条消息用 \n 连在一起，这里拆回独立气泡（共享同一历史索引，编辑删除仍定位到同一条）
      String(m.content).split('\n').map((s) => s.trim()).filter(Boolean)
        .filter((ln) => !(imgs.length && /^（她发了一张图片/.test(ln)))
        // 早先发的图没留下来缩略图，别让那行括号占位当正文显示
        .map((ln) => (/^（她发了一张图片/.test(ln) ? '📷 图片（这条旧记录没存下来）' : ln))
        .forEach((ln) => addBubble('me', ln, '', { hi: i, raw: String(m.content || ''), kind: 'record', t: m.t }));
    } else {
      String(m.content).split('\n').map((s) => s.trim()).filter(Boolean)
        .forEach((ln) => {
          const sName = stkNameOf(ln);
          if (sName || stkIdInLine(ln)) {
            const sid = stkResolveId(ln);
            addBubble('him', '', 'say', { hi: i, raw: ln, kind: 'line', t: m.t }, null, sid || '!');
            return;
          }
          const t = onlineText(ln);
          if (t) addBubble('him', t, 'say', { hi: i, raw: ln, kind: 'line', t: m.t });
        });
    }
  });
  body.scrollTop = body.scrollHeight;
}

$('#btnPov').onclick = () => setPov(currentPov() === 'char' ? 'user' : 'char');
$('#btnMode').onclick = () => setMode(S.mode === 'online' ? 'offline' : 'online');
$('#lineBack').onclick = () => backToList();
$('#clSearch') && $('#clSearch').addEventListener('input', () => renderChatList());
document.querySelectorAll('.cl-tab').forEach((b) => {
  b.onclick = () => { S.clTab = b.dataset.tab === 'stranger' ? 'stranger' : 'in'; renderChatList(); };
});
$('#clHome') && ($('#clHome').onclick = () => setMode('offline'));
$('#clNew') && ($('#clNew').onclick = () => toast('新的对话等他们来找你——先点开一个人'));
$('#clMail') && ($('#clMail').onclick = () => { S.chatView = 'list'; renderChatList(); });
$('#clFav') && ($('#clFav').onclick = () => toast('这个还没做'));
$('#clMe') && ($('#clMe').onclick = () => { if (S.chatView === 'chat') openChatSet(); else toast('先点开一个人，再改备注和头像'); });
$('#lineSend').onclick = () => {
  const t = $('#lineInput').value.trim();
  if (!t && !S.attachNotes.length) {
    // 输入框空着、按钮正显示「重来/重试」时，点它就是重来，不用再去够下面的小按钮。
    if (!S.busy && $('#lineSend').classList.contains('retry-on')) onRetryClick();
    return;
  }
  inputEl.value = t;          // 复用同一套连发逻辑（只有图片时这里就是空串）
  $('#lineInput').value = '';
  enqueue();
};
$('#linePlus').onclick = () => {
  // ＋号三用，按优先级：有排队没发出去的 → 立刻回复；上一轮是对方 → 重来；都没有 → 附件
  const n = S.queue.length;
  if (n > 0) { flushQueue(); return; }
  const empty = !($('#lineInput').value || '').trim();
  const last = histOf(curChannel()).length ? histOf(curChannel())[histOf(curChannel()).length - 1] : null;
  const canRegen = !S.busy && last && last.role === 'assistant';
  if (empty && (S.retry || canRegen)) onRetryClick();
  else $('#file').click();
};
/* ---------------- 聊天设置（右上角 ☰）---------------- */
function csPainting() {
  const ava = $('#csAvaPrev'), bg = $('#csBgPrev'), nm = $('#csName');
  const whoId = curContact().id;
  const av = (S.look.avas && S.look.avas[whoId]) || (whoId === 'chou' ? (S.look.ava || '') : '') || '';
  if (ava) ava.style.backgroundImage = av ? 'url("' + av + '")' : '';
  if (bg) bg.style.backgroundImage = S.look && S.look.bg ? 'url("' + S.look.bg + '")' : '';
  if (nm) nm.value = (S.look.names && S.look.names[whoId]) || '';
  const p = (S.cfg && S.cfg.prompt) || {};
  const ht = Number(p.history_turns ?? 12) || 12;
  const mn = Number(p.memory_top_n ?? 12);
  $('#csHistNum').textContent = ht;
  $('#csMemNum').textContent = Number.isFinite(mn) ? mn : 12;
}
function openChatSet() {
  csPainting();
  $('#chatSet').classList.add('show');
}
function closeChatSet() {
  $('#chatSet').classList.remove('show');
}
async function csSavePrompt(patch) {
  try {
    const r = await getJSON('/api/config', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ config: { prompt: patch } }),
    });
    if (r && r.config) S.cfg = r.config;
    csPainting();
  } catch (e) { toast('保存失败：' + e.message); }
}
function csStep(kind, dir) {
  const p = (S.cfg && S.cfg.prompt) || {};
  if (kind === 'hist') {
    const cur = Number(p.history_turns ?? 12) || 12;
    const v = Math.max(2, Math.min(200, cur + dir * 2));
    if (v !== cur) csSavePrompt({ history_turns: v });
  } else {
    const cur = Number(p.memory_top_n ?? 12);
    const v = Math.max(0, Math.min(20, (Number.isFinite(cur) ? cur : 12) + dir * 2));
    csSavePrompt({ memory_top_n: v });
  }
}
$('#lineMenu').onclick = () => openChatSet();   // 线上模式右上角 ☰ = 聊天设置
if ($('#csClose')) $('#csClose').onclick = closeChatSet;
if ($('#csMask')) $('#csMask').onclick = closeChatSet;
if ($('#csHistUp')) $('#csHistUp').onclick = () => csStep('hist', 1);
if ($('#csHistDown')) $('#csHistDown').onclick = () => csStep('hist', -1);
if ($('#csMemUp')) $('#csMemUp').onclick = () => csStep('mem', 1);
if ($('#csMemDown')) $('#csMemDown').onclick = () => csStep('mem', -1);
if ($('#csMore')) $('#csMore').onclick = () => { closeChatSet(); openPanel(); };
/* 外观：头像 / 壁纸直接复用原来的选图流程，换完要回刷一下抽屉里的预览 */
if ($('#csAvaPick')) $('#csAvaPick').onclick = () => { const f = $('#lookAvaFile'); if (f) f.click(); };
if ($('#csBgPick')) $('#csBgPick').onclick = () => { const f = $('#lookBgFile'); if (f) f.click(); };
const _pickLook = pickLook;
pickLook = async function (kind, file) {
  await _pickLook(kind, file);
  csPainting();
};
if ($('#csName')) {
  const commitName = () => {
    const v = ($('#csName').value || '').trim().slice(0, 12);
    setLookName(curContact().id, v);
    if (saveLook()) applyOnlineLook();
  };
  $('#csName').addEventListener('change', commitName);
  $('#csName').addEventListener('blur', commitName);
}
if ($('#csClearOnline')) $('#csClearOnline').onclick = async () => {
  const who = curContact();
  if (!confirm('清空和「' + lookName(who.id) + '」的聊天记录？他之后不会再看到这些消息（长期记忆保留）。')) return;
  try {
    const r = await getJSON('/api/history/clear?channel=' + who.ch, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
    });
    if (!r.ok) { toast(r.error || '清空失败'); return; }
    setHistOf(who.ch, []);
    S.retry = null;
    renderOnlineHistory([]);
    renderChatList();
    updateRetryBtn();
    closeChatSet();
    toast('聊天记录已清空');
  } catch (e) { toast('清空失败：' + e.message); }
};
if ($('#csClearCtx')) $('#csClearCtx').onclick = async () => {
  if (!confirm('删除全部对话上下文（线上和线下都不再记得刚才聊过什么），长期记忆保留。继续？')) return;
  try {
    const r = await getJSON('/api/history/clear', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
    });
    if (!r.ok) { toast(r.error || '删除失败'); return; }
    S.histOnline = [];
    S.histKagami = [];
    S.histKyoko = [];
    S.histOffline = [];
    S.retry = null;
    renderOnlineHistory([]);
    renderChatList();
    updateRetryBtn();
    closeChatSet();
    toast('上下文已删除（记忆还在）');
  } catch (e) { toast('删除失败：' + e.message); }
};
if ($('#csClearMem')) $('#csClearMem').onclick = async () => {
  if (!confirm('清空帳的记忆与全部对话流水？日记里的条目会留着（要删日记，去「日记」里单独清）。')) return;
  try {
    const r = await getJSON('/api/memory/clear', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ keep_diary: true }),
    });
    if (r && r.ok === false) { toast(r.error || '清空失败'); return; }
    S.histOnline = [];
    S.histKagami = [];
    S.histKyoko = [];
    S.histOffline = [];
    S.retry = null;
    renderOnlineHistory([]);
    renderChatList();
    updateRetryBtn();
    closeChatSet();
    loadMemory();   // 记忆清掉了，日记里那本还在，界面两边都刷一下
    toast('已清空记忆和上下文（日记保留）');
  } catch (e) { toast('清空失败：' + e.message); }
};

/* 相机：调起系统相机拍照（capture 让手机直接开相机而非选图） */
$('#lineCam').onclick = () => {
  const inp = document.createElement('input');
  inp.type = 'file'; inp.accept = 'image/*'; inp.capture = 'environment';
  inp.onchange = () => { if (inp.files && inp.files[0]) handlePickedFile(inp.files[0]); };
  inp.click();
};
/* 相册：只选图片，走和附件同一套上传/识图流程 */
$('#lineAlbum').onclick = () => {
  const inp = document.createElement('input');
  inp.type = 'file'; inp.accept = 'image/*';
  inp.onchange = () => { if (inp.files && inp.files[0]) handlePickedFile(inp.files[0]); };
  inp.click();
};
/* 表情 + 貼圖：同一个入口（输入框右边那个笑脸）。
   上面一排是常用表情，直接插进输入框；下面是导入的貼圖，点一下就直接发出去。 */
const EMOJIS = ['😀','😄','🥰','😘','😢','😡','🤔','😴','🥺','😎','💗','✨','🌸','🍓','🐹'];
const emojiPop = $('#emojiPop');
const stkPop = $('#stkPop');
const stkEmos = $('#stkEmos');
if (stkEmos) {
  stkEmos.innerHTML = EMOJIS.map((e) => '<span class="ep-item">' + e + '</span>').join('');
  stkEmos.addEventListener('click', (e) => {
    const it = e.target.closest('.ep-item');
    if (!it) return;
    const inp = $('#lineInput');
    inp.value += it.textContent;
    inp.focus();
    closeStkPop();
  });
}
function closeStkPop() {
  if (stkPop) stkPop.classList.remove('show');
  if (emojiPop) emojiPop.classList.remove('show');
}
/* 贴图网格：图片是懒加载的（IndexedDB 里存的是原图，直接塞进 DOM 太重） */
function paintStkGrid() {
  const grid = $('#stkGrid');
  if (!grid) return;
  const list = (window.Stk && Stk.metas) || [];
  const cnt = $('#stkCount');
  const empty = $('#stkEmpty');
  if (cnt) cnt.textContent = list.length ? list.length + ' 张' : '';
  if (empty) empty.style.display = list.length ? 'none' : 'block';
  grid.innerHTML = '';
  list.forEach((m) => {
    const cell = document.createElement('button');
    cell.className = 'stk-cell';
    cell.type = 'button';
    cell.title = m.meaning || '';
    cell.dataset.id = m.id;
    const im = document.createElement('img');
    im.alt = m.meaning || '';
    cell.appendChild(im);
    grid.appendChild(cell);
    Stk.srcOf(m.id).then((u) => { if (u) im.src = u; });
  });
}
if (window.Stk) Stk.onChange(paintStkGrid);
if (window.Stk) Stk.ready.then(paintStkGrid);

$('#stkGrid') && $('#stkGrid').addEventListener('click', (e) => {
  const cell = e.target.closest('.stk-cell');
  if (!cell) return;
  sendSticker(cell.dataset.id);
});

$('#lineEmoji').onclick = (e) => {
  e.stopPropagation();
  const open = stkPop && stkPop.classList.contains('show');
  closeStkPop();
  if (!open && stkPop) { paintStkGrid(); stkPop.classList.add('show'); }
};
document.addEventListener('click', (e) => {
  if (!e.target.closest('#stkPop') && !e.target.closest('#lineEmoji') &&
      !e.target.closest('#emojiPop') && !e.target.closest('#stkSheet')) {
    closeStkPop();
  }
});

/* ---------------- 贴图：发送 / 导入 / 删除 ---------------- */
async function sendSticker(id) {
  if (!window.Stk) return;
  const m = Stk.meta(id);
  if (!m) { toast('这张贴图找不到了，重新导入一次贴图包'); return; }
  closeStkPop();
  if (S.busy) { toast('等他回完这一句再发贴图'); return; }
  // 先把图取出来（IndexedDB → objectURL），取不到就直接画占位，
  // 不然气泡会是空的，看着像「发出去了但没显示」。
  let src = (Stk.urls && Stk.urls[m.id]) || '';
  if (!src) { try { src = await Stk.srcOf(m.id) || ''; } catch (e) { src = ''; } }
  // 先把自己这条画出来（贴图不走 enqueue 的合并队列，直接发）
  addBubble('me', '', '', { t: Date.now() }, null, src ? m.id : '!');
  sendChat({ text: '', channel: curChannel(), sticker: { id: m.id, name: m.meaning } });
}
function stkSheetPaint() {
  const box = $('#stkPacks');
  if (!box || !window.Stk) return;
  const packs = Stk.packs();
  box.innerHTML = packs.length ? '' : '<div class="stk-pack"><span>还没有导入过贴图包</span></div>';
  packs.forEach((p) => {
    const row = document.createElement('div');
    row.className = 'stk-pack';
    const nm = document.createElement('span');
    nm.textContent = p.cat + ' · ' + p.n + ' 张';
    const del = document.createElement('button');
    del.type = 'button';
    del.textContent = '删除';
    del.onclick = async () => {
      const n = await Stk.removePack(p.cat);
      stkSheetPaint();
      paintStkGrid();
      toast('已删除 ' + p.cat + '（' + n + ' 张）');
    };
    row.appendChild(nm); row.appendChild(del);
    box.appendChild(row);
  });
}
function openStkSheet() {
  stkSheetPaint();
  const sh = $('#stkSheet');
  if (sh) sh.classList.add('show');
  closeStkPop();
}
function closeStkSheet() {
  const sh = $('#stkSheet');
  if (sh) sh.classList.remove('show');
}
if ($('#stkAdd')) $('#stkAdd').onclick = (e) => { e.stopPropagation(); openStkSheet(); };
if ($('#stkSheetClose')) $('#stkSheetClose').onclick = closeStkSheet;
if ($('#stkSheet')) $('#stkSheet').addEventListener('click', (e) => { if (e.target.id === 'stkSheet') closeStkSheet(); });
/* 贴图模块没加载（老缓存 / 脚本 404）时别静默失败，给一句人话 */
function stkOk() {
  if (window.Stk) return true;
  toast('贴图模块没加载出来，把页面刷新一下（或清掉缓存重开）');
  return false;
}
if ($('#stkUrlGo')) $('#stkUrlGo').onclick = async () => {
  if (!stkOk()) return;
  const box = $('#stkUrl');
  const btn = $('#stkUrlGo');
  const u = String((box && box.value) || '').trim();
  if (!u) { toast('先把贴图包链接贴进来'); return; }
  if (!/^https?:\/\//i.test(u) && !/^data:/i.test(u)) { toast('要 http(s) 开头的链接'); return; }
  if (btn) { btn.disabled = true; btn.textContent = '导入中…'; }
  toast('正在导入…（包大的话要等十几秒）');
  try {
    const r = await Stk.importURL(u);
    if (!r.ok) { toast(r.error || '导入失败'); return; }
    toast('导入 ' + r.added + ' 张' + (r.skipped ? '（跳过 ' + r.skipped + '，同名已在库里）' : ''));
    if (box) box.value = '';
    stkSheetPaint();
    paintStkGrid();
  } catch (e) {
    toast('导入失败：' + (e && e.message ? e.message : e));
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = '导入'; }
  }
};
if ($('#stkFileGo')) $('#stkFileGo').onclick = () => {
  if (!stkOk()) return;
  const f = $('#stkFile'); if (f) f.click();
};
if ($('#stkFile')) $('#stkFile').onchange = async (e) => {
  const f = e.target.files && e.target.files[0];
  if (!f) return;
  if (!stkOk()) return;
  toast('正在读取 ' + f.name + '…');
  try {
    const txt = await f.text();
    const r = await Stk.importText(txt);
    e.target.value = '';
    if (!r.ok) { toast(r.error || '导入失败'); return; }
    toast('导入 ' + r.added + ' 张' + (r.skipped ? '（跳过 ' + r.skipped + '）' : ''));
    stkSheetPaint();
    paintStkGrid();
  } catch (err) {
    e.target.value = '';
    toast('读不了这个文件：' + (err && err.message ? err.message : err));
  }
};
/* 麦克风：支持语音识别就转文字，不支持就提示用键盘 */
$('#lineMic').onclick = () => {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) { toast('这个浏览器不支持语音输入，直接打字吧'); return; }
  const rec = new SR();
  rec.lang = 'zh-CN'; rec.interimResults = false;
  rec.onresult = (ev) => {
    const t = ev.results[0][0].transcript;
    const inp = $('#lineInput');
    inp.value += t; inp.focus();
  };
  rec.onerror = () => toast('没听清，再试一次或直接打字');
  rec.start();
  toast('正在听…');
};
/* 线下大对话框：最后一句是自己说的那会儿，点一下弹输入框改 */
/* 线下大对话框：长按 0.55 秒才改自己那句。
   以前是单击就开编辑，正常翻页十次有八次误触，所以挪成长按。 */
(function bindSayEdit() {
  const el = sayEl();
  if (!el || el.dataset.editBound) return;
  el.dataset.editBound = '1';
  const canEdit = () => S.mode === 'offline' && el.dataset.mine === '1';
  el.addEventListener('pointerdown', (e) => {
    if (!canEdit()) return;
    sayHold.fired = false;
    sayHold.x = e.clientX; sayHold.y = e.clientY;
    clearTimeout(sayHold.timer);
    sayHold.timer = setTimeout(() => {
      sayHold.fired = true;
      sayHold.firedAt = Date.now();
      try { window.getSelection().removeAllRanges(); } catch (_) {}
      if (navigator.vibrate) { try { navigator.vibrate(12); } catch (_) {} }
      openEdit(String(el.textContent || ''), (next) => saveSayText(next));
    }, 550);
  });
  el.addEventListener('pointerup', () => { clearTimeout(sayHold.timer); });
  el.addEventListener('pointercancel', () => { clearTimeout(sayHold.timer); });
  el.addEventListener('pointermove', (e) => {
    if (!sayHold.timer) return;
    if (Math.abs(e.clientX - sayHold.x) > 12 || Math.abs(e.clientY - sayHold.y) > 12) clearTimeout(sayHold.timer);
  });
  el.addEventListener('contextmenu', (e) => { e.preventDefault(); });
})();
bindLongPress();
$('#dsCancel').onclick = () => closeDelSheet();
$('#dsDel').onclick = async () => {
  const row = delTarget;
  closeDelSheet();
  if (row) await deleteOneBubble(row);
};
$('#dsMore').onclick = () => {
  const row = delTarget;
  msEnter(row);
};
$('#msBarCancel').onclick = () => msExit();
$('#msBarDel').onclick = () => msDelete();
$('#lineBody').addEventListener('click', (e) => {
  if (!S.msSel) return;
  const row = e.target && e.target.closest ? e.target.closest('.brow') : null;
  if (!row) return;
  e.preventDefault();
  e.stopPropagation();
  const id = row.dataset.sel;
  if (id === undefined) return;
  if (S.msSel.has(id)) S.msSel.delete(id); else S.msSel.add(id);
  msPaint();
}, true);
$('#lineBody').addEventListener('scroll', () => { if (delTarget) closeDelSheet(); }, { passive: true });
$('#lineInput').addEventListener('input', updateRetryBtn);
$('#lineHint').onclick = () => flushQueue();
$('#lineInput').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('#lineSend').click(); }
});

/* 重置：只修镜头和画面层（特写、表情、事件图），人还在原地站着 */
$('#btnReset').onclick = async () => {
  // 顶栏挨着「线上」，手指点偏就会拨画面，所以先问一句
  if (!confirm('重置画面？特写、表情、事件图会复位（谁在场、记忆、历史都不动）。')) return;
  const r = await getJSON('/api/reset', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
  });
  if (!r.ok) { toast('重置失败'); return; }
  S.state = r.state;
  await applyState(r.state, true);
  clearPageLog();
  toast('画面已复位');
};
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    closePanel(); closeDrawer(); closeMemory(); closeDiary();
    if ($('#letterStage') && !$('#letterStage').hidden) ltClose();
  }
});

/* ---------------- 信：写信 / 收件箱 ---------------- */
const LETTER_KEY = 'tobari_letters_v1';
const WHO_FROM = { tobari: '帳 より', kagami: '鏡太郎 より' };
const WHO_TO = { tobari: '帳 へ', kagami: '鏡太郎 へ' };
const WHO_NAME = { tobari: '帳', kagami: '鏡太郎' };

function lettersLoad() {
  try {
    const a = JSON.parse(localStorage.getItem(LETTER_KEY) || '[]');
    return Array.isArray(a) ? a : [];
  } catch (e) { return []; }
}
function lettersSave(list) {
  try { localStorage.setItem(LETTER_KEY, JSON.stringify(list.slice(-80))); } catch (e) {}
}
function letterStamp(t) {
  const d = new Date(t || Date.now());
  return d.getFullYear() + '.' + pad2(d.getMonth() + 1) + '.' + pad2(d.getDate()) +
    '　' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
}
function ltWho() { return S.letterWho === 'kagami' ? 'kagami' : 'tobari'; }
function ltShow(view) {
  S.letterView = view;
  ['write', 'box', 'read'].forEach((k) => {
    const el = $('#lt' + k.charAt(0).toUpperCase() + k.slice(1));
    if (el) el.hidden = k !== view;
  });
  $('#ltTabWrite').classList.toggle('on', view === 'write');
  $('#ltTabBox').classList.toggle('on', view !== 'write');
}
function ltPaintWrite() {
  const who = ltWho();
  $('#ltToName').textContent = WHO_TO[who];
  $('#ltDate').textContent = letterStamp(Date.now());
  Array.prototype.forEach.call(document.querySelectorAll('.lt-who'), (b) => {
    b.classList.toggle('on', b.getAttribute('data-who') === who);
  });
}
function ltPaintBox() {
  const box = $('#ltList');
  if (!box) return;
  const list = lettersLoad().slice().sort((a, b) => (b.ts || 0) - (a.ts || 0));
  box.innerHTML = '';
  const unread = list.filter((x) => !x.read).length;
  const dot = $('#ltDot');
  if (dot) dot.hidden = !unread;
  const tab = $('#ltTabBox');
  if (tab) tab.setAttribute('data-unread', unread ? String(unread) : '');
  if (!list.length) {
    const d = document.createElement('div');
    d.className = 'hempty';
    d.textContent = '（还没有信。先写一封，他会回。）';
    box.appendChild(d);
    return;
  }
  list.forEach((it) => box.appendChild(ltEnvEl(it)));
}
function ltEnvEl(it) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'lt-env' + (it.read ? '' : ' unread');
  const top = document.createElement('div');
  top.className = 'lt-env-top';
  const from = document.createElement('span');
  from.className = 'lt-env-from';
  from.textContent = WHO_FROM[it.who] || WHO_FROM.tobari;
  const date = document.createElement('span');
  date.className = 'lt-env-date';
  date.textContent = letterStamp(it.ts);
  top.appendChild(from);
  top.appendChild(date);
  const prev = document.createElement('div');
  prev.className = 'lt-env-prev';
  /* 预览只留正文：去掉开头的称呼行和结尾的落款 */
  let lines = String(it.his || '').split('\n').map((x) => x.trim()).filter(Boolean);
  if (lines.length > 2 && /へ$/.test(lines[0])) lines = lines.slice(1);
  if (lines.length > 1) lines = lines.slice(0, -1);
  prev.textContent = lines.join(' ').slice(0, 90);
  b.appendChild(top);
  b.appendChild(prev);
  if (!it.read) {
    const dot = document.createElement('i');
    dot.className = 'lt-env-dot';
    b.appendChild(dot);
  }
  b.onclick = () => {
    const l = lettersLoad();
    const t = l.find((x) => x.id === it.id);
    if (t) { t.read = true; lettersSave(l); }
    it.read = true;
    ltRenderRead(it);
    ltShow('read');
    ltPaintBox();
  };
  return b;
}
function ltRenderRead(it) {
  const box = $('#ltRead');
  if (!box) return;
  box.innerHTML = '';
  const paper = document.createElement('div');
  paper.className = 'lt-paperr';
  const head = document.createElement('div');
  head.className = 'lt-paperr-head';
  const nm = document.createElement('span');
  nm.textContent = WHO_FROM[it.who] || WHO_FROM.tobari;
  const dt = document.createElement('span');
  dt.className = 'lt-paper-date';
  dt.textContent = letterStamp(it.ts);
  head.appendChild(nm);
  head.appendChild(dt);
  const body = document.createElement('div');
  body.className = 'lt-paperr-body';
  body.textContent = it.his || '（这封信是空的）';
  paper.appendChild(head);
  paper.appendChild(body);
  if (it.mine) {
    const mine = document.createElement('div');
    mine.className = 'lt-paperr-mine';
    const tag = document.createElement('b');
    tag.textContent = '你写的';
    mine.appendChild(tag);
    mine.appendChild(document.createTextNode(it.mine));
    paper.appendChild(mine);
  }
  const foot = document.createElement('div');
  foot.className = 'lt-paperr-foot';
  const bDel = document.createElement('button');
  bDel.className = 'warn';
  bDel.textContent = '撕掉';
  bDel.onclick = () => {
    if (!confirm('把这封信撕掉？')) return;
    lettersSave(lettersLoad().filter((x) => x.id !== it.id));
    ltPaintBox();
    ltShow('box');
  };
  const bNew = document.createElement('button');
  bNew.textContent = '再写一封';
  bNew.onclick = () => {
    S.letterWho = it.who;
    ltPaintWrite();
    ltShow('write');
    const t = $('#ltText');
    if (t) { t.value = ''; t.focus(); }
  };
  const bBack = document.createElement('button');
  bBack.textContent = '收件箱';
  bBack.onclick = () => { ltPaintBox(); ltShow('box'); };
  foot.appendChild(bDel);
  foot.appendChild(bNew);
  foot.appendChild(bBack);
  paper.appendChild(foot);
  box.appendChild(paper);
}
function ltOpen() {
  closePanel();
  closeDrawer();
  closeMemory();
  closeDiary();
  const st = $('#letterStage');
  if (!st) return;
  /* 线上那层是挂在 body 上、z-index 30 的，会盖住信；打开信的时候先把它藏起来 */
  const on = $('#online');
  if (on) on.style.visibility = 'hidden';
  st.hidden = false;
  ltPaintWrite();
  ltPaintBox();
  ltShow(lettersLoad().length ? 'box' : 'write');
  syncScrim();
}
function ltClose() {
  const st = $('#letterStage');
  if (st) st.hidden = true;
  const on = $('#online');
  if (on) on.style.visibility = '';
  syncScrim();
}
async function ltSend() {
  const tEl = $('#ltText');
  const text = String(tEl && tEl.value || '').trim();
  if (!text) { toast('还没写呢'); return; }
  const btn = $('#ltSend');
  if (!btn || btn.disabled) return;
  btn.disabled = true;
  btn.classList.add('busy');
  const note = $('#ltNote');
  if (note) note.textContent = '封好了，在等他回信…';
  const who = ltWho();
  let res = null;
  try {
    res = await getJSON('/api/letter', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ who, text }),
    });
  } catch (e) {
    res = { ok: false, error: e.message || String(e) };
  }
  btn.disabled = false;
  btn.classList.remove('busy');
  if (!res || !res.ok) {
    const msg = res && res.need_key
      ? '接口还没填（设置 → Base URL / Key / 模型名）'
      : String((res && res.error) || '没寄出去').slice(0, 60);
    toast(msg);
    if (note) note.textContent = '这封没寄出去，字还留在纸上，等会儿再按一次封蜡。';
    return;
  }
  const item = { id: 'L' + Date.now(), who, ts: Date.now(), mine: text, his: String(res.letter || ''), read: true };
  const list = lettersLoad();
  list.push(item);
  lettersSave(list);
  if (tEl) tEl.value = '';
  if (note) note.textContent = '封好寄出，回信会进「收件箱」。';
  ltRenderRead(item);
  ltPaintBox();
  ltShow('read');
}
if ($('#btnLetter')) $('#btnLetter').onclick = ltOpen;
if ($('#ltClose')) $('#ltClose').onclick = ltClose;
if ($('#ltTabWrite')) $('#ltTabWrite').onclick = () => { ltPaintWrite(); ltShow('write'); };
if ($('#ltTabBox')) $('#ltTabBox').onclick = () => { ltPaintBox(); ltShow('box'); };
if ($('#ltSend')) $('#ltSend').onclick = ltSend;
Array.prototype.forEach.call(document.querySelectorAll('.lt-who'), (b) => {
  b.onclick = () => { S.letterWho = b.getAttribute('data-who'); ltPaintWrite(); };
});

/* ---------------- 面板 / 抽屉 ---------------- */
function syncScrim() {
  const any = $('#panel').classList.contains('open')
    || $('#drawer').classList.contains('open')
    || $('#memDrawer').classList.contains('open')
    || ($('#diaryDrawer') && $('#diaryDrawer').classList.contains('open'))
    || ($('#affDrawer') && $('#affDrawer').classList.contains('open'))
    || ($('#letterStage') && !$('#letterStage').hidden);
  $('#scrim').classList.toggle('on', any);
}
function openPanel() {
  closeDrawer();
  closeMemory();
  closeDiary();
  closeAff();
  fillPanel();
  $('#panel').classList.add('open');
  syncScrim();
}
function closePanel() {
  $('#panel').classList.remove('open');
  syncScrim();
}
function closeDrawer() {
  if (S.hsSel) hsExit();          // 关抽屉就退出多选，别把选中态带到下一次打开
  $('#drawer').classList.remove('open');
  syncScrim();
}
$('#btnSettings').onclick = openPanel;
$('#btnPanelClose').onclick = closePanel;
$('#btnHistory').onclick = openDrawer;
$('#drawerClose').onclick = closeDrawer;
$('#scrim').onclick = () => { closePanel(); closeDrawer(); closeMemory(); closeDiary(); };
if ($('#hsDel')) $('#hsDel').onclick = hsDelete;
if ($('#hsCancel')) $('#hsCancel').onclick = () => hsExit();
bindHistLongPress();

/* ---------------- 记忆抽屉：看得见、能改、能单条删 ---------------- */
const MEM_KIND = { fact: '事实', event: '事件', prefer: '偏好', promise: '约定', mood: '心情', dream: '梦里', recollect: '回忆', user: '她' };
function closeMemory() {
  if (S.memSel) memMsExit();
  $('#memDrawer').classList.remove('open');
  syncScrim();
}
function openMemory() {
  closePanel();
  closeDrawer();
  closeDiary();
  closeAff();
  $('#memDrawer').classList.add('open');
  syncScrim();
  loadMemory();
  mergeState();
}

/* ---------------- 日记抽屉：只放実雪自己的喜好与信息 ---------------- */
function closeDiary() {
  const d = $('#diaryDrawer');
  if (d) d.classList.remove('open');
  syncScrim();
}
function openDiary() {
  closePanel();
  closeDrawer();
  closeMemory();
  $('#diaryDrawer').classList.add('open');
  syncScrim();
  loadMemory();
}
function diaryItems() {
  return (S.memory || []).filter((x) => x.kind === 'user')
    .sort((a, b) => String(b.t || '').localeCompare(String(a.t || '')));
}
function renderDiary() {
  const box = $('#diaryLog');
  if (!box) return;
  const list = diaryItems();
  const cnt = $('#diaryCount');
  if (cnt) cnt.textContent = list.length ? list.length + ' 条' : '';
  box.innerHTML = '';
  if (!list.length) {
    const d = document.createElement('div');
    d.className = 'hempty';
    d.textContent = '';   // 空着就好，不写说明
    box.appendChild(d);
    return;
  }
  list.forEach((it) => box.appendChild(memoryRow(it)));
  if (S.memSel) memMsPaint();
}
async function loadMemory() {
  const box = $('#memLog');
  box.classList.add('loading');
  try {
    const r = await getJSON('/api/memory?t=' + Date.now());
    S.memory = r.memory || [];
    renderAff();
    renderMemory();
    renderDiary();
  } catch (e) {
    box.innerHTML = '<div class="hempty">记忆读取失败</div>';
  } finally {
    box.classList.remove('loading');
  }
}
/* 好感度：三个人。没存过的按初始值算（帳 100、平井 50、京子 50）。 */
const AFF_LIST = [
  { k: 'chou', name: '帳', init: 100 },
  { k: 'kagami', name: '平井 鏡太郎', init: 50 },
  { k: 'kyoko', name: '京子', init: 50 },
];
function affNow() {
  const a = (S.state && S.state.aff) || {};
  const out = {};
  AFF_LIST.forEach((it) => {
    const v = a[it.k];
    const n = (v === undefined || v === null || v === '') ? it.init : Number(v);
    out[it.k] = Math.max(0, Math.min(100, Number.isFinite(n) ? n : it.init));
  });
  return out;
}
function renderAff() {
  const aff = affNow();
  const foot = $('#affOut');
  if (foot) foot.textContent = '好感 · ' + AFF_LIST.map((it) => it.name.replace(' ', '') + ' ' + Math.round(aff[it.k])).join(' · ');
  const box = $('#affLog');
  if (box) {
    box.innerHTML = '';
    AFF_LIST.forEach((it) => {
      const v = Math.round(aff[it.k]);
      const row = document.createElement('div');
      row.className = 'aff-row';
      row.innerHTML = '<div class="aff-name"></div>'
        + '<div class="aff-bar"><i class="aff-fill" style="width:' + v + '%"></i></div>'
        + '<div class="aff-val">' + v + '</div>'
        + '<div class="aff-step"><button class="aff-btn" data-aff="' + it.k + '" data-d="-5">−</button>'
        + '<button class="aff-btn" data-aff="' + it.k + '" data-d="5">＋</button></div>';
      row.querySelector('.aff-name').textContent = it.name;
      box.appendChild(row);
    });
    box.querySelectorAll('.aff-btn').forEach((b) => {
      b.onclick = () => affBump(b.getAttribute('data-aff'), Number(b.getAttribute('data-d')));
    });
  }
  const cnt = $('#affCount');
  if (cnt) cnt.textContent = '0 – 100';
  renderAffRel();
}

/* 关系：三个人各一条，谁和谁交往分开记 */
function relMap() {
  const src = (S.state && S.state.relations) || {};
  const out = {};
  AFF_LIST.forEach((it) => {
    const v = src[it.k];
    const st = String((v && v.s) || (typeof v === 'string' ? v : '') || '').trim();
    if (st) out[it.k] = { s: st, d: String((v && v.d) || '').trim() };
  });
  /* 老存档只有一个总 relation（那时还分不清是谁），算帳的 */
  const legacy = String((S.state && S.state.relation) || '').trim();
  if (legacy && !out.chou) out.chou = { s: legacy, d: String((S.state && S.state.relation_day) || '').trim() };
  return out;
}
function renderAffRel() {
  const box = $('#affRelList');
  if (!box) return;
  const map = relMap();
  box.innerHTML = '';
  AFF_LIST.forEach((it) => {
    const cur = map[it.k];
    const row = document.createElement('div');
    row.className = 'aff-rel-row';
    const k = document.createElement('span');
    k.className = 'aff-rel-k';
    k.textContent = it.name.replace(' ', '');
    const v = document.createElement('span');
    v.className = 'aff-rel-v';
    v.textContent = cur ? (cur.s + (cur.d ? '（' + cur.d + ' 起）' : '')) : '未确定';
    const b = document.createElement('button');
    b.className = 'mini-btn';
    b.textContent = '改';
    b.onclick = () => editRelation(it);
    row.append(k, v, b);
    box.appendChild(row);
  });
}
async function editRelation(item) {
  const map = relMap();
  const cur = map[item.k] ? map[item.k].s : '';
  const v = prompt('実雪 和 ' + item.name + ' 现在是什么关系？留空就是不写\n（例：交往中 / 同居 / 只是朋友）', cur);
  if (v === null) return;
  const stage = v.trim().slice(0, 12);
  let day = map[item.k] ? map[item.k].d : '';
  if (stage && !day) {
    const dt = new Date();
    day = dt.getFullYear() + '-' + String(dt.getMonth() + 1).padStart(2, '0') + '-' + String(dt.getDate()).padStart(2, '0');
  }
  if (!stage) day = '';
  const next = Object.assign({}, (S.state && S.state.relations) || {});
  next[item.k] = stage ? { s: stage, d: day } : null;
  S.state = Object.assign({}, S.state, { relations: next, relation: '', relation_day: '' });
  renderAff();
  await pushState({ relations: next, relation: '', relation_day: '' });
  toast(stage ? item.name + '：' + stage : item.name + '的关系已清空');
}
async function affBump(key, d) {
  if (!key || !d) return;
  const cur = affNow();
  cur[key] = Math.max(0, Math.min(100, Math.round((cur[key] + d) * 10) / 10));
  S.state = Object.assign({}, S.state, { aff: cur });
  renderAff();
  await pushState({ aff: cur });
}
async function openAff() {
  closePanel();
  closeDrawer();
  closeMemory();
  closeDiary();
  const d = $('#affDrawer');
  if (!d) return;
  d.classList.add('open');
  renderAff();
  syncScrim();
  /* 关系可能是在剧情里改的，也可能是在另一台设备上改的：打开面板时对齐一次后端状态 */
  try {
    const st = await getJSON('/api/state?t=' + Date.now());
    if (st && st.state) {
      if (st.state.aff) S.state.aff = st.state.aff;
      if (st.state.relations) S.state.relations = st.state.relations;
      if (st.state.relation !== undefined) {
        S.state.relation = st.state.relation;
        S.state.relation_day = st.state.relation_day || '';
      }
      renderAff();
    }
  } catch (e) {}
}
function closeAff() {
  const d = $('#affDrawer');
  if (d) d.classList.remove('open');
  if (typeof syncScrim === 'function') syncScrim();
}
if ($('#affClose')) $('#affClose').onclick = closeAff;
if ($('#affOut')) { $('#affOut').style.cursor = 'pointer'; $('#affOut').onclick = openAff; }
if ($('#memAff')) $('#memAff').onclick = openAff;
if ($('#affReset')) {
  $('#affReset').onclick = async () => {
    const init = {};
    AFF_LIST.forEach((it) => { init[it.k] = it.init; });
    S.state = Object.assign({}, S.state, { aff: init });
    renderAff();
    await pushState({ aff: init });
    toast('好感度已重置');
  };
}

function renderMemory() {
  const box = $('#memLog');
  // 「关于她」的条目归日记那边，这里只放帳自己的记忆，避免同一件事两处重复。
  const list = (S.memory || []).filter((x) => x.kind !== 'user')
    .sort((a, b) => (b.pin ? 1 : 0) - (a.pin ? 1 : 0) || String(b.t || '').localeCompare(String(a.t || '')));
  $('#memCount').textContent = list.length ? list.length + ' 条' : '';
  box.innerHTML = '';
  if (!list.length) {
    const d = document.createElement('div');
    d.className = 'hempty';
    d.textContent = '（还没有长期记忆。聊够设定条数后会自动总结。）';
    box.appendChild(d);
    return;
  }
  list.forEach((it) => box.appendChild(memoryRow(it)));
}
function memoryTime(t) {
  const m = String(t || '').match(/^(\d{4})-(\d{2})-(\d{2})\s+(\d{2}):(\d{2})/);
  if (!m) return t || '';
  return m[1] + '年' + Number(m[2]) + '月' + Number(m[3]) + '日 ' + m[4] + ':' + m[5];
}

function memoryRow(it) {
  const row = document.createElement('div');
  row.className = 'mrow';
  row.dataset.mid = String(it.id || '');
  const head = document.createElement('div');
  head.className = 'mhead';
  const kind = document.createElement('span');
  kind.className = 'mkind';
  const isDream = !!(it.dream || it.kind === 'dream');
  const isRec = !isDream && it.kind === 'recollect';
  const tag = String(it.tag || '').trim();
  kind.textContent = isDream ? '梦里' : (isRec ? '回忆'
    : (it.kind === 'user' ? (tag || MEM_KIND.user) : (MEM_KIND[it.kind] || '事实')));
  if (isDream) { kind.classList.add('dream'); row.classList.add('dream'); }
  if (isRec) { kind.classList.add('rec'); row.classList.add('rec'); }
  if (it.kind === 'user') kind.classList.add('user');
  const time = document.createElement('span');
  time.className = 'mtime';
  time.textContent = it.big ? '长期' : memoryTime(it.t);
  const weight = document.createElement('span');
  weight.className = 'mweight';
  weight.textContent = '★'.repeat(Math.max(1, Math.min(5, Number(it.weight) || 3)));
  head.append(kind, time, weight);
  if (it.pin) {
    const pb = document.createElement('span');
    pb.className = 'mbadge pin';
    pb.textContent = '重要';
    head.appendChild(pb);
  }
  if (it.big) {
    const bg = document.createElement('span');
    bg.className = 'mbadge';
    bg.textContent = '大';
    head.appendChild(bg);
  }
  const text = document.createElement('div');
  text.className = 'mtext';
  text.textContent = it.text || '';
  const acts = document.createElement('div');
  acts.className = 'mactions';
  const edit = document.createElement('button');
  edit.className = 'mini-btn';
  edit.textContent = '编辑';
  edit.onclick = () => editMemoryRow(it, row);
  const tagBtn = document.createElement('button');
  tagBtn.className = 'mini-btn';
  tagBtn.textContent = '现实→梦里→回忆';
  tagBtn.title = '点一下换一种：现实 / 梦里 / 回忆';
  tagBtn.onclick = () => cycleMemoryTag(it);
  const pin = document.createElement('button');
  pin.className = 'mini-btn';
  pin.textContent = it.pin ? '取消置顶' : '置顶';
  pin.onclick = () => toggleMemoryPin(it);
  const del = document.createElement('button');
  del.className = 'mini-btn danger';
  del.textContent = '删除';
  del.onclick = () => removeMemoryItem(it);
  acts.append(pin, tagBtn, edit, del);
  row.append(head, text, acts);
  return row;
}
function editMemoryRow(it, row) {
  row.innerHTML = '';
  const ta = document.createElement('textarea');
  ta.className = 'medit';
  ta.value = it.text || '';
  const acts = document.createElement('div');
  acts.className = 'mactions';
  const save = document.createElement('button');
  save.className = 'mini-btn';
  save.textContent = '保存';
  const cancel = document.createElement('button');
  cancel.className = 'mini-btn';
  cancel.textContent = '取消';
  cancel.onclick = () => { renderMemory(); renderDiary(); };
  save.onclick = async () => {
    const text = ta.value.trim();
    if (!text) { toast('记忆不能为空'); return; }
    save.disabled = true;
    const r = await getJSON('/api/memory/update', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: it.id, text }),
    });
    if (!r.ok) { toast(r.error || '保存失败'); save.disabled = false; return; }
    S.memory = r.memory || [];
    renderMemory();
    renderDiary();
    toast('这条记忆已改好');
  };
  acts.append(save, cancel);
  row.append(ta, acts);
  ta.focus();
}
async function cycleMemoryTag(it) {
  const cur = (it.dream || it.kind === 'dream') ? 'dream' : (it.kind === 'recollect' ? 'recollect' : 'real');
  const next = cur === 'real' ? 'dream' : (cur === 'dream' ? 'recollect' : 'real');
  const r = await getJSON('/api/memory/tag', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: it.id, tag: next }),
  });
  if (!r.ok) { toast(r.error || '没改成'); return; }
  S.memory = r.memory || [];
  renderMemory();
  renderDiary();
  toast(next === 'dream' ? '已标成梦里的事' : (next === 'recollect' ? '已标成回忆里的过去' : '已标成现实里的事'));
}
/* 置顶：这条永远排在长期记忆最前面，超量裁剪和「合并成大记忆」都不会动它 */
async function toggleMemoryPin(it) {
  const want = !it.pin;
  const r = await getJSON('/api/memory/pin', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: it.id, pin: want }),
  });
  if (!r.ok) { toast(r.error || '没改成'); return; }
  S.memory = r.memory || [];
  renderMemory();
  renderDiary();
  toast(want ? '已置顶，这条不会再被挤掉' : '已取消置顶');
}
async function removeMemoryItem(it) {
  if (!confirm('删掉这条记忆？\n\n' + (it.text || ''))) return;
  const r = await getJSON('/api/memory/delete', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: it.id }),
  });
  if (!r.ok) { toast(r.error || '删除失败'); return; }
  S.memory = r.memory || [];
  renderMemory();
  renderDiary();
  toast('已删掉这条记忆');
}
/* ── 记忆抽屉：长按多选删除（build 256）──────────────────
   长按一条进选中态，之后点哪条勾哪条；底部一条把「已选 N 条」和删除摆出来。 */
function memMsPaint() {
  const log = $('#memLog');
  if (!log || !S.memSel) return;
  log.querySelectorAll('.mrow').forEach((r) => {
    r.classList.toggle('picked', S.memSel.has(String(r.dataset.mid || '')));
  });
  const n = S.memSel.size;
  const c = $('#msCount');
  if (c) c.textContent = n ? '已选 ' + n + ' 条' : '选几条要删的';
  const d = $('#msDel');
  if (d) d.disabled = n === 0;
}
function memMsEnter(seedId) {
  const log = $('#memLog');
  if (!log) return;
  S.memSel = new Set();
  log.classList.add('ms-on');
  const dr = $('#memDrawer');
  if (dr) dr.classList.add('hs-mode');
  const bar = $('#memBar');
  if (bar) bar.classList.add('on');
  if (seedId) S.memSel.add(String(seedId));
  memMsPaint();
}
function memMsExit() {
  S.memSel = null;
  const log = $('#memLog');
  if (log) {
    log.classList.remove('ms-on');
    log.querySelectorAll('.mrow.picked').forEach((r) => r.classList.remove('picked'));
  }
  const dr = $('#memDrawer');
  if (dr) dr.classList.remove('hs-mode');
  const bar = $('#memBar');
  if (bar) bar.classList.remove('on');
}
async function memMsDelete() {
  if (!S.memSel || !S.memSel.size) return;
  const ids = [...S.memSel];
  if (!confirm('删掉选中的 ' + ids.length + ' 条记忆？删了就找不回来了。')) return;
  const btn = $('#msDel');
  if (btn) btn.disabled = true;
  try {
    const r = await getJSON('/api/memory/delete_many', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids }),
    });
    if (!r.ok) { toast(r.error || '删除失败'); return; }
    S.memory = r.memory || [];
    memMsExit();
    renderMemory();
    renderDiary();
    toast('删掉了 ' + (r.removed || ids.length) + ' 条');
  } catch (e) {
    toast('删除失败：' + e.message);
  } finally {
    const b = $('#msDel');
    if (b && S.memSel) b.disabled = false;
  }
}
function setupMemoryMultiSelect() {
  const log = $('#memLog');
  if (!log) return;
  let timer = 0, sx = 0, sy = 0, seed = null, swallow = 0;
  const stop = () => { clearTimeout(timer); timer = 0; };
  const arm = (row, x, y) => {
    stop();
    sx = x; sy = y; seed = row;
    timer = setTimeout(() => {
      timer = 0;
      if (!seed) return;
      memMsEnter(seed.dataset.mid);
      swallow = Date.now() + 600;
      try { if (navigator.vibrate) navigator.vibrate(8); } catch (_) {}
    }, 460);
  };
  log.addEventListener('touchstart', (e) => {
    if (S.memSel) return;
    const row = e.target.closest && e.target.closest('.mrow');
    if (!row || row.dataset.mid === undefined) return;
    const t = (e.touches && e.touches[0]) || {};
    arm(row, t.clientX || 0, t.clientY || 0);
  }, { passive: true });
  log.addEventListener('touchmove', (e) => {
    if (!timer) return;
    const t = (e.touches && e.touches[0]) || {};
    if (Math.abs((t.clientX || 0) - sx) > 10 || Math.abs((t.clientY || 0) - sy) > 10) { stop(); heldTop = -1; }
  }, { passive: true });
  ['touchend', 'touchcancel'].forEach((ev) => {
    log.addEventListener(ev, () => {
      stop();
      seed = null;
      /* 菜单还开着就继续钉住位置，免得抬手那一下又跳一次 */
      setTimeout(() => { const m = $('#hsMenu'); if (!m || m.hidden) heldTop = -1; }, 900);
    }, { passive: true });
  });
  /* 桌面端用鼠标长按，逻辑一样 */
  log.addEventListener('mousedown', (e) => {
    if (S.memSel || e.button !== 0) return;
    const row = e.target.closest && e.target.closest('.mrow');
    if (!row || row.dataset.mid === undefined) return;
    arm(row, e.clientX, e.clientY);
  });
  log.addEventListener('mousemove', (e) => {
    if (!timer) return;
    if (Math.abs(e.clientX - sx) > 10 || Math.abs(e.clientY - sy) > 10) { stop(); heldTop = -1; }
  });
  log.addEventListener('mouseup', () => {
    stop();
    seed = null;
    setTimeout(() => { const m = $('#hsMenu'); if (!m || m.hidden) heldTop = -1; }, 900);
  });
  /* 选中态里点哪儿就勾哪儿 */
  log.addEventListener('click', (e) => {
    if (!S.memSel) return;
    if (Date.now() < swallow) { e.preventDefault(); e.stopPropagation(); return; }
    const row = e.target.closest && e.target.closest('.mrow');
    if (!row || row.dataset.mid === undefined) return;
    e.preventDefault();
    e.stopPropagation();
    const id = String(row.dataset.mid || '');
    if (S.memSel.has(id)) S.memSel.delete(id); else S.memSel.add(id);
    memMsPaint();
  }, true);
  const del = $('#msDel');
  if (del) del.onclick = memMsDelete;
  const cancel = $('#msCancel');
  if (cancel) cancel.onclick = memMsExit;
}
function syncDreamUI() {
  const btn = $('#btnDream'), out = $('#dreamOut');
  if (!btn) return;
  const inDream = !!(S.state && S.state.dream);
  btn.textContent = inDream ? '从梦里醒来' : '进到梦里';
  if (inDream) {
    out.textContent = (S.state.dream_timeline === 'E' ? '现在在梦里 · 回到了小时候。' : '现在在梦里。')
      + '梦里的人不知道自己在做梦；想出来就说「我醒了」，或点上面这个按钮。';
  } else {
    out.textContent = '平时不用点：你说「我睡过去了……在梦里我……」就会自己进梦，说「我醒了」就回来。梦里的人不知道自己在做梦。';
  }
}

/* 手动切立绘：正则没认出来的时候，这两个按钮能直接把画面切过去 */
async function setChildSprite(child) {
  const r = await getJSON('/api/timeline', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ child: !!child }),
  }).catch(() => null);
  if (!r || !r.ok) { toast('切换失败'); return; }
  if (r.state) {
    S.state.flashback = !!r.state.flashback;
    S.state.flashback_timeline = r.state.flashback_timeline || '';
    S.state.dream_timeline = r.state.dream_timeline || S.state.dream_timeline;
  }
  if (S.state.dream) {
    const f = (S.state && S.state.expression) || 'normal';
    setSprite(f, true);
  } else {
    const f = (S.state && S.state.expression) || 'normal';
    setSprite(f, true);
  }
  toast(child ? '切到小时候的立绘' : '切回大人的立绘');
}
if ($('#btnChildSprite')) $('#btnChildSprite').onclick = () => setChildSprite(true);
if ($('#btnAdultSprite')) $('#btnAdultSprite').onclick = () => setChildSprite(false);
if ($('#fDreamForm')) {
  const inp = $('#fDreamForm');
  const push = async () => {
    const v = (inp.value || '').trim();
    S.state.dream_form = v;
    syncFormUI();
    await getJSON('/api/state', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ state: { dream_form: v }, silent: true }),
    }).catch(() => null);
  };
  inp.addEventListener('change', push);
  inp.addEventListener('blur', push);
}
if ($('#btnDream')) {
  $('#btnDream').onclick = async () => {
    const btn = $('#btnDream'), out = $('#dreamOut');
    const inDream = !!(S.state && S.state.dream);
    btn.disabled = true;
    try {
      const r = await getJSON('/api/dream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(inDream ? { action: 'exit' } : { action: 'enter' }),
      });
      S.state = Object.assign({}, S.state, {
        dream: !!r.dream, dream_timeline: r.dream_timeline || '',
      });
      if (r.state) S.state = Object.assign({}, S.state, r.state);
      btn.textContent = r.dream ? '从梦里醒来' : '进到梦里';
      out.textContent = r.dream
        ? '现在在梦里。梦里的人不知道自己在做梦；想出来就说「我醒了」，或再点一次这个按钮。'
        : '已回到现实。';
      if (!r.dream && r.state && r.state.background) await applyState({ background: r.state.background, bg_user: r.state.bg_user, bg_char: r.state.bg_char }, false);
      syncDreamUI();
    } catch (e) {
      out.textContent = '切换失败：' + e.message;
    } finally {
      btn.disabled = false;
    }
  };
}

$('#btnMemory').onclick = openMemory;
if ($('#btnDiary')) $('#btnDiary').onclick = openDiary;
if ($('#diaryClose')) $('#diaryClose').onclick = closeDiary;
if ($('#btnDiaryAdd')) {
  const addDiary = async () => {
    const inp = $('#diaryInput');
    const text = (inp.value || '').trim();
    if (!text) { inp.focus(); return; }
    $('#btnDiaryAdd').disabled = true;
    try {
      const r = await getJSON('/api/memory/add', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, tag: ($('#diaryTag') && $('#diaryTag').value) || '' }),
      });
      if (!r.ok) { toast(r.error || '没记上'); return; }
      S.memory = r.memory || [];
      inp.value = '';
      renderMemory();
      renderDiary();
      toast('已记下');
    } finally {
      $('#btnDiaryAdd').disabled = false;
    }
  };
  $('#btnDiaryAdd').onclick = addDiary;
  $('#diaryInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); addDiary(); }
  });
}
/* 清空日记：只清「关于她」这一本，帳的记忆和对话流水一条都不动。 */
if ($('#diaryClearAll')) {
  $('#diaryClearAll').onclick = async () => {
    const n = diaryItems().length;
    if (!n) { toast('日记本来就是空的'); return; }
    if (!confirm('清空日记里的 ' + n + ' 条？帳的记忆和聊过的对话都留着。')) return;
    const btn = $('#diaryClearAll');
    btn.disabled = true;
    try {
      const r = await getJSON('/api/memory/clear_diary', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
      });
      if (r && r.ok === false) { toast(r.error || '清空失败'); return; }
      S.memory = r.memory || (S.memory || []).filter((x) => x.kind !== 'user');
      renderMemory();
      renderDiary();
      toast('日记已清空');
    } catch (e) {
      toast('清空失败：' + e.message);
    } finally {
      btn.disabled = false;
    }
  };
}
$('#memClose').onclick = closeMemory;

/* ---------------- 记忆合并成大记忆 ---------------- */
async function mergeState() {
  const btn = $('#memRestore');
  if (!btn) return;
  try {
    const r = await getJSON('/api/memory/merge_state?t=' + Date.now());
    const has = !!(r && r.ok && r.has);
    btn.hidden = !has;
    if (has) btn.textContent = '撤回合并';
  } catch (e) { btn.hidden = true; }
}
if ($('#memMerge')) {
  $('#memMerge').onclick = async () => {
    const btn = $('#memMerge');
    if (btn.disabled) return;
    const n = (S.memory || []).filter((x) => x.kind !== 'user' && !x.pin && String(x.text || '').trim()).length;
    if (n < 3) { toast('记忆还太少，至少攒到 3 条（不算置顶的）再合'); return; }
    if (!confirm('把这 ' + n + ' 条记忆合并成几条大记忆？\n原来的会留一份备份，合完可以撤回。')) return;
    btn.disabled = true;
    const old = btn.textContent;
    btn.textContent = '合并中…';
    const out = $('#sumOut');
    if (out) out.textContent = '正在把 ' + n + ' 条压成几条，可能要几十秒。';
    try {
      const r = await getJSON('/api/memory/merge', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ limit: 6 }),
      });
      if (!r.ok) { toast(r.error || '合并失败'); if (out) out.textContent = r.error || '合并失败'; return; }
      S.memory = r.memory || [];
      renderMemory();
      renderDiary();
      if (out) out.textContent = '把 ' + (r.folded || n) + ' 条合成了 ' + r.added + ' 条大记忆。';
      toast('合并完成：' + r.added + ' 条大记忆');
      mergeState();
    } catch (e) {
      toast('合并失败：' + e.message);
      if (out) out.textContent = '合并失败：' + e.message;
    } finally {
      btn.disabled = false;
      btn.textContent = old;
    }
  };
}
if ($('#memRestore')) {
  $('#memRestore').onclick = async () => {
    if (!confirm('撤回上一次合并，把合并前的记忆恢复回来？')) return;
    const btn = $('#memRestore');
    btn.disabled = true;
    try {
      const r = await getJSON('/api/memory/merge_restore', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      if (!r.ok) { toast(r.error || '撤回失败'); return; }
      S.memory = r.memory || [];
      renderMemory();
      renderDiary();
      toast('已恢复 ' + (r.n || 0) + ' 条');
      mergeState();
    } catch (e) {
      toast('撤回失败：' + e.message);
    } finally {
      btn.disabled = false;
    }
  };
}
setupMemoryMultiSelect();

if ($('#btnSumNow')) {
  $('#btnSumNow').onclick = async () => {
    const btn = $('#btnSumNow'), out = $('#sumOut');
    if (btn.disabled) return;
    btn.disabled = true;
    const old = btn.textContent;
    btn.textContent = '整理中…';
    out.textContent = '正在读最近一段对话，可能要十几秒。';
    try {
      const r = await getJSON('/api/memory/summarize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ channel: S.mode === 'online' ? 'online' : 'offline' }),
      });
      S.memory = r.memory || [];
      renderMemory();
      out.textContent = r.added ? '补进了 ' + r.added + ' 条。' : '这段对话里没找到还能补的事（或者接口没返回内容）。';
    } catch (e) {
      out.textContent = '整理失败：' + e.message;
    } finally {
      btn.disabled = false;
      btn.textContent = old;
    }
  };
}


/* ---------------- API 预设：几套地址/密钥/模型，一键换 ---------------- */
const PRESET_KEY = 'tobari_api_presets_v1';
function loadPresets() {
  try {
    const a = JSON.parse(localStorage.getItem(PRESET_KEY) || '[]');
    return Array.isArray(a) ? a.filter((x) => x && typeof x === 'object') : [];
  } catch (e) { return []; }
}
function savePresets(list) {
  try { localStorage.setItem(PRESET_KEY, JSON.stringify(list)); return true; }
  catch (e) { toast('浏览器存不下，预设没保存'); return false; }
}
function renderPresetSelect(keepId) {
  const sel = $('#fPreset');
  if (!sel) return;
  const list = loadPresets();
  const cur = keepId === undefined ? sel.value : keepId;
  sel.innerHTML = '';
  const o0 = document.createElement('option');
  o0.value = '';
  o0.textContent = '手动输入（不用预设）';
  sel.appendChild(o0);
  list.forEach((p, i) => {
    const o = document.createElement('option');
    o.value = String(i);
    o.textContent = (p.name || '未命名') + (p.model ? '　·　' + p.model : '');
    sel.appendChild(o);
  });
  sel.value = cur !== '' && cur !== null && list[Number(cur)] ? String(cur) : '';
  const del = $('#btnPresetDel');
  if (del) del.hidden = !sel.value;
}
function applyPreset(p) {
  if (!p) return;
  $('#fBase').value = p.base || '';
  $('#fKey').value = p.key || '';
  $('#fKey').placeholder = p.key ? '' : (S.cfg.api.has_key ? '已保存（留空则不修改）' : 'sk-...');
  $('#fModel').value = p.model || '';
  $('#fPresetName').value = p.name || '';
  $('#testOut').textContent = '';
}
$('#fPreset').onchange = () => {
  const v = $('#fPreset').value;
  const list = loadPresets();
  if (v === '' || !list[Number(v)]) {
    $('#btnPresetDel').hidden = true;
    $('#fPresetName').value = '';
    return;
  }
  applyPreset(list[Number(v)]);
  $('#btnPresetDel').hidden = false;
};
$('#btnPresetSave').onclick = () => {
  const name = $('#fPresetName').value.trim();
  if (!name) { toast('先给这套预设起个名字'); $('#fPresetName').focus(); return; }
  const base = $('#fBase').value.trim();
  if (!base) { toast('接口地址还是空的'); return; }
  const model = $('#fModel').value.trim();
  const key = $('#fKey').value.trim();
  const list = loadPresets();
  const old = list.findIndex((p) => (p.name || '') === name);
  const rec = { name, base, model, key: key || (old >= 0 ? list[old].key || '' : '') };
  if (old >= 0) list[old] = rec; else list.push(rec);
  if (!savePresets(list)) return;
  renderPresetSelect(String(old >= 0 ? old : list.length - 1));
  toast(old >= 0 ? '这个预设已更新' : '已存成预设');
};
$('#btnPresetDel').onclick = () => {
  const i = Number($('#fPreset').value);
  const list = loadPresets();
  if (!list[i]) return;
  if (!confirm('删掉预设「' + (list[i].name || '') + '」？\n地址和密钥一起删，当前正在用的设置不受影响。')) return;
  list.splice(i, 1);
  if (!savePresets(list)) return;
  renderPresetSelect('');
  $('#fPresetName').value = '';
  toast('预设已删掉');
};

function fillPanel() {
  const c = S.cfg;
  $('#fBase').value = c.api.base_url || '';
  $('#fKey').value = '';
  $('#fKey').placeholder = c.api.has_key ? '已保存（留空则不修改）' : 'sk-...';
  /* 不再往界面里塞说明文字：留空就不显示（CSS 对空元素隐藏） */
  $('#fModel').value = c.api.model || '';
  $('#fMaxTok').value = c.api.max_tokens || 1200;
  $('#fTemp').value = c.api.temperature == null ? 0.85 : c.api.temperature;
  $('#fSweet').value = String(Number((c.prompt || {}).sweetness ?? 1));
  if ($('#fLang')) $('#fLang').value = (c.prompt || {}).lang === 'zh' ? 'zh' : 'bi';
  if ($('#fDreamForm')) $('#fDreamForm').value = (S.state && S.state.dream_form) || '';
  $('#fTimeline').value = c.timeline || 'A';
  $('#fTimelineCustom').value = c.timeline_custom || '';
  $('#fVol').value = Math.round((c.ui.bgm_volume ?? 0.6) * 100);
  $('#volHint').textContent = $('#fVol').value + '%';
  $('#fSpeed').value = c.ui.typing_speed ?? 30;
  $('#fFont').value = c.ui.font_size ?? 24;
  $('#fDelay').value = c.ui.multi_send_delay ?? 8;
  if ($('#fRetry')) $('#fRetry').value = String(Math.max(0, Math.min(5, Number(c.ui.auto_retry ?? 0) || 0)));
  $('#fAuto').value = String(Number(c.ui.autoplay === undefined ? 1 : c.ui.autoplay));
  $('#fBg').value = c.ui.background || 'bg_010';
  syncBgSelectWithScene((S.state && S.state.background) || c.ui.background || 'bg_010');
  // 表情／距离也跟着当前画面走：保存时不要把它们打回配置里的默认值
  $('#fFace').value = (S.state && S.state.expression) || c.ui.expression || 'normal';
  $('#fDist').value = ((S.state && S.state.dist) || c.ui.dist) === 'near' ? 'near' : 'far';
  $('#fBgm').value = c.ui.bgm || 'auto';
  if ($('#fTapPat')) {
    const tm = c.ui.tap_pat === 'tap' || c.ui.tap_pat === 'off' ? c.ui.tap_pat : 'press';
    $('#fTapPat').value = tm;
    $('#fTapPat').onchange = async () => {
      const v = $('#fTapPat').value;
      if (!S.cfg.ui) S.cfg.ui = {};
      S.cfg.ui.tap_pat = v;
      try {
        const r = await getJSON('/api/config', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ config: { ui: Object.assign({}, S.cfg.ui, { tap_pat: v }) } }),
        });
        if (r && r.ok) {
          S.cfg = r.config;
          const st = $('#saveStatus');
          if (st) { st.textContent = '已保存'; setTimeout(() => { if (st.textContent === '已保存') st.textContent = ''; }, 1500); }
        }
      } catch (e) {}
    };
  }
  const pr = c.prompt || {};
  if ($('#fTimeMode')) $('#fTimeMode').value = pr.time_mode === 'fiction' ? 'fiction' : 'sync';
  if ($('#fIdleMin')) $('#fIdleMin').value = Number.isFinite(Number(pr.idle_min)) ? Number(pr.idle_min) : 10;
  const tt = (S.cfg && S.cfg.tts) || {};
  if ($('#fTtsOn')) $('#fTtsOn').value = Number(tt.on) === 1 ? '1' : '0';
  if ($('#fTtsAuto')) $('#fTtsAuto').value = Number(tt.auto) === 1 ? '1' : '0';
  if ($('#fTtsGroup')) $('#fTtsGroup').value = String(tt.group || '');
  if ($('#fTtsKey')) $('#fTtsKey').value = String(tt.key || '');
  const tv = tt.voices || {};
  if ($('#fTtsVoiceChou')) $('#fTtsVoiceChou').value = String(tv.chou || tt.voice || '');
  if ($('#fTtsVoiceKagami')) $('#fTtsVoiceKagami').value = String(tv.kagami || '');
  if ($('#fTtsVoiceKyoko')) $('#fTtsVoiceKyoko').value = String(tv.kyoko || '');
  if ($('#fTtsVoiceSayuri')) $('#fTtsVoiceSayuri').value = String(tv.sayuri || '');
  if ($('#fTtsLang')) $('#fTtsLang').value = String(tt.lang || 'Japanese');
  if ($('#fTtsRead')) $('#fTtsRead').value = String(tt.read || '');
  if ($('#fTtsMood')) { const mv = Number(tt.mood); $('#fTtsMood').value = String(Number.isFinite(mv) && mv >= 0 && mv <= 2 ? mv : 1); }
  if ($('#fTtsExpr')) $('#fTtsExpr').value = String([0, 1, 2].indexOf(Number(tt.expr)) >= 0 ? Number(tt.expr) : 2);
  if ($('#fTtsModel')) $('#fTtsModel').value = String(tt.model || 'speech-2.8-hd');
  if ($('#fTtsSpeed')) $('#fTtsSpeed').value = String(Number.isFinite(Number(tt.speed)) && Number(tt.speed) > 0 ? Number(tt.speed) : 1);
  if ($('#fTtsEp') && $('#fTtsEpCustom')) {
    const base = String(tt.base || 'https://api.minimax.io');
    const known = ['https://api.minimax.io', 'https://api.minimaxi.com'];
    if (known.indexOf(base) >= 0) { $('#fTtsEp').value = base; $('#ttsEpWrap').hidden = true; }
    else { $('#fTtsEp').value = 'custom'; $('#fTtsEpCustom').value = base; $('#ttsEpWrap').hidden = false; }
  }
  if ($('#fStoryTime')) $('#fStoryTime').value = String((S.state && S.state.story_time) || '');
  if ($('#fHeroName')) $('#fHeroName').value = pr.hero_name || '';
  if ($('#fHeroNote')) $('#fHeroNote').value = pr.hero_note || '';
  $('#fHist').value = pr.history_turns ?? 12;
  $('#fSummary').value = pr.summary_every ?? 30;
  syncDreamUI();
  $('#memOut').textContent = '';
  $('#testOut').textContent = '';
  $('#fPresetName').value = '';
  renderPresetSelect('');
  $('#saveStatus').textContent = '';
}

$('#fVol').oninput = () => {
  $('#volHint').textContent = $('#fVol').value + '%';
  applyBgmVolume(Number($('#fVol').value) / 100);
};
$('#fSpeed').oninput = () => setSpeed(Number($('#fSpeed').value));
$('#fFont').oninput = () => setFont(Number($('#fFont').value));
$('#fBg').onchange = () => {
  const id = $('#fBg').value;
  if (!bgItem(id)) return;
  const changed = id !== String((S.state && S.state.background) || '');
  setBackground(id);
  const patch = Object.assign(bgPatchForCurrent(id), clearBgCovers(changed));
  S.state = Object.assign({}, S.state, patch);
  pushState(patch);
};
$('#fFace').onchange = () => {
  const k = $('#fFace').value;
  S.state.expression = k;
  setSprite(k);
  setNear(S.state.dist || 'far', k);
};
$('#fDist').onchange = () => {
  const d = $('#fDist').value === 'near' ? 'near' : 'far';
  S.state.dist = d;
  S.cfg.ui.dist = d;
  setNear(d, S.state.expression || $('#fFace').value || 'normal');
};
$('#fBgm').onchange = () => { setBgm($('#fBgm').value); startAudio(); };

let modelChoices = [];

function renderModelChoices() {
  const box = $('#modelList');
  if (!box) return;
  box.innerHTML = '';
  if (!modelChoices.length) { box.hidden = true; return; }
  const cur = $('#fModel').value.trim();
  modelChoices.forEach((m) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'model-choice' + (m === cur ? ' on' : '');
    b.textContent = m;
    b.addEventListener('click', () => {
      $('#fModel').value = m;
      $('#modelsOut').textContent = m;
      closeModelChoices();
    });
    box.appendChild(b);
  });
}

function openModelChoices() {
  if (!modelChoices.length) return;
  renderModelChoices();
  $('#modelList').hidden = false;
}

function closeModelChoices() {
  const box = $('#modelList');
  if (box) box.hidden = true;
}

$('#btnModelToggle').onclick = (e) => {
  e.stopPropagation();
  if ($('#modelList').hidden) openModelChoices(); else closeModelChoices();
};
$('#fModel').addEventListener('click', (e) => { e.stopPropagation(); openModelChoices(); });
$('#fModel').addEventListener('focus', openModelChoices);
document.addEventListener('pointerdown', (e) => {
  if (e.target && e.target.closest && !e.target.closest('.model-picker')) closeModelChoices();
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeModelChoices(); });

$('#btnModels').onclick = async () => {
  const out = $('#modelsOut');
  out.textContent = '拉取中…';
  const api = { base_url: $('#fBase').value.trim() };
  const key = $('#fKey').value.trim();
  if (key) api.key = key;
  const r = await getJSON('/api/models', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ config: { api: api } }),
  });
  if (!r.ok) { out.textContent = r.error || '拉取失败'; return; }
  modelChoices = (r.models || []).map(String);
  renderModelChoices();
  if (!modelChoices.length) { out.textContent = '接口没返回模型'; return; }
  out.textContent = modelChoices.length + ' 个（点 ▾ 展开）';
  openModelChoices();
};

$('#btnTest').onclick = async () => {  const out = $('#testOut');
  out.textContent = '测试中…';
  const api = { base_url: $('#fBase').value.trim(), model: $('#fModel').value.trim() };
  const key = $('#fKey').value.trim();
  if (key) api.key = key;
  const r = await getJSON('/api/config/test', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ config: { api: api } }),
  });
  out.textContent = r.ok ? '通了：' + (r.sample || '') : '失败：' + (r.error || '');
};

$('#fTimeline').addEventListener('change', () => {
  fillFaceSelect('', $('#fTimeline').value);
});

const notifyBtn = $('#btnNotify');
if (notifyBtn) notifyBtn.onclick = toggleReplyNotify;
const notifyTestBtn = $('#btnNotifyTest');
if (notifyTestBtn) notifyTestBtn.onclick = testReplyNotify;

/* 手动检查更新：用于「明明推了新版，打开还是旧版」被系统缓存卡住的情况。
   先看一眼线上是哪个 build，再清掉 CacheStorage、换个带随机参数的地址硬重开。 */
const btnCheckUpdate = $('#btnCheckUpdate');
if (btnCheckUpdate) btnCheckUpdate.onclick = async () => {
  btnCheckUpdate.disabled = true;
  const old = btnCheckUpdate.textContent;
  btnCheckUpdate.textContent = '检查中…';
  let next = '';
  try {
    const r = await fetch('index.html?t=' + Date.now(), { cache: 'reload' });
    const t = await r.text();
    const m = t.match(/data-build="(\d+)"/);
    next = m ? m[1] : '';
  } catch (e) { /* 拉不到就照样重开，交给页面里的自动检查 */ }
  try {
    if (window.caches) {
      const keys = await caches.keys();
      await Promise.all(keys.map((k) => caches.delete(k)));
    }
  } catch (e) { /* ignore */ }
  const u = new URL(location.href);
  if (next) u.searchParams.set('b', next);
  u.searchParams.set('r', String(Date.now()));
  btnCheckUpdate.textContent = next ? '更新到 ' + next + '…' : '重新载入…';
  location.replace(u.toString());
};

$('#btnSave').onclick = async () => {
  const tv = $('#fTemp').value.trim();
  const sv = $('#fSweet').value.trim();
  const api = {
    base_url: $('#fBase').value.trim(),
    model: $('#fModel').value.trim(),
    max_tokens: Math.max(200, Number($('#fMaxTok').value) || 1200),
    temperature: tv === '' ? 0.85 : Math.max(0, Math.min(1.5, Number(tv))),
  };
  const key = $('#fKey').value.trim();
  if (key) api.key = key;
  /* 剧情时间是存档字段，不进 config：改了就在这里写回 state（走 pushState，不能直接叫引擎里的 saveState） */
  /* 面板里换了场景背景：先把盖住画面的 CG／近景收掉，否则背景换了也看不出来 */
  if ($('#fBg')) {
    const wantBg = $('#fBg').value;
    if (wantBg && bgItem(wantBg) && wantBg !== String((S.state && S.state.background) || '')) {
      const coverPatch = clearBgCovers(true);
      if (Object.keys(coverPatch).length) {
        S.state = Object.assign({}, S.state, coverPatch);
        pushState(coverPatch);
      }
    }
  }
  if ($('#fStoryTime')) {
    const stv = String($('#fStoryTime').value || '').trim().slice(0, 40);
    if (stv !== String((S.state && S.state.story_time) || '')) {
      S.state = Object.assign({}, S.state, { story_time: stv });
      pushState({ story_time: stv });
    }
  }
  const body = {
    config: {
      api: api,
      timeline: $('#fTimeline').value,
      timeline_custom: $('#fTimelineCustom').value.trim(),
      ui: {
        background: $('#fBg').value,
        expression: $('#fFace').value,
        dist: $('#fDist').value === 'near' ? 'near' : 'far',
        bgm: $('#fBgm').value,
        bgm_volume: Number($('#fVol').value) / 100,
        typing_speed: Number($('#fSpeed').value),
        font_size: Number($('#fFont').value),
        multi_send_delay: Math.max(0, Number($('#fDelay').value) || 0),
        autoplay: Number($('#fAuto').value) === 0 ? 0 : 1,
        auto_retry: Math.max(0, Math.min(5, Number($('#fRetry').value) || 0)),
        tap_pat: ($('#fTapPat') && ['tap','off'].indexOf($('#fTapPat').value) >= 0) ? $('#fTapPat').value : 'press',
      },
      tts: {
        on: ($('#fTtsOn') && $('#fTtsOn').value === '1') ? 1 : 0,
        auto: ($('#fTtsAuto') && $('#fTtsAuto').value === '1') ? 1 : 0,
        group: ($('#fTtsGroup') || {}).value ? $('#fTtsGroup').value.trim() : '',
        key: ($('#fTtsKey') || {}).value ? $('#fTtsKey').value.trim() : '',
        voices: {
          chou: ($('#fTtsVoiceChou') || {}).value ? $('#fTtsVoiceChou').value.trim() : '',
          kagami: ($('#fTtsVoiceKagami') || {}).value ? $('#fTtsVoiceKagami').value.trim() : '',
          kyoko: ($('#fTtsVoiceKyoko') || {}).value ? $('#fTtsVoiceKyoko').value.trim() : '',
          sayuri: ($('#fTtsVoiceSayuri') || {}).value ? $('#fTtsVoiceSayuri').value.trim() : '',
        },
        lang: ($('#fTtsLang') || {}).value || 'Japanese',
        expr: Number(($('#fTtsExpr') || {}).value || 2),
        mood: (() => { const m = Number(($('#fTtsMood') || {}).value); return m >= 0 && m <= 2 ? m : 1; })(),
        read: String(($('#fTtsRead') || {}).value || '').trim(),
        model: ($('#fTtsModel') || {}).value || 'speech-2.8-hd',
        speed: $('#fTtsSpeed') ? Math.max(0.5, Math.min(2, Number($('#fTtsSpeed').value) || 1)) : 1,
        base: ($('#fTtsEp') && $('#fTtsEp').value === 'custom')
          ? (($('#fTtsEpCustom') || {}).value || '').trim().replace(/\/+$/, '')
          : (($('#fTtsEp') || {}).value || 'https://api.minimax.io'),
      },
      prompt: {
        history_turns: Math.max(2, Number($('#fHist').value) || 12),
        summary_every: Math.max(0, Number($('#fSummary').value) || 0),
        sweetness: sv === '' ? 1 : Math.max(0, Math.min(2, Number(sv))),
        lang: ($('#fLang') && $('#fLang').value === 'zh') ? 'zh' : 'bi',
        time_mode: ($('#fTimeMode') && $('#fTimeMode').value === 'fiction') ? 'fiction' : 'sync',
        idle_min: $('#fIdleMin') ? Math.max(0, Math.min(600, Number($('#fIdleMin').value) || 0)) : 10,
        hero_name: ($('#fHeroName') && $('#fHeroName').value.trim()) || '',
        hero_note: ($('#fHeroNote') && $('#fHeroNote').value.trim()) || '',
      },
    },
  };
  const r = await getJSON('/api/config', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (r.ok) {
    S.cfg = r.config;
    fillFaceSelect($('#fFace').value);
    const bg = $('#fBg').value;
    const face = $('#fFace').value;
    const dist = $('#fDist').value === 'near' ? 'near' : 'far';
    const bgm = $('#fBgm').value;
    S.state.background = bg;
    S.state.expression = face;
    S.state.dist = dist;
    S.state.bgm = bgm;
    syncPovUi(currentPov());
    $('#saveStatus').textContent = '已保存';
    setBackground(bg);
    Object.assign(S.state, bgPatchForCurrent(bg));
    setSprite(face);
    setNear(dist, face);
    if (bgm === 'auto') autoBgm(); else setBgm(bgm);
    startAudio();
    // 多次改背景时，以这次保存的最后一个值为准；服务端只记最后一次
    await pushState(Object.assign(bgPatchForCurrent(bg), { expression: face, dist, bgm, apart: S.state.apart }));
    setTimeout(() => { $('#saveStatus').textContent = ''; }, 1800);
  } else {
    $('#saveStatus').textContent = '保存失败';
  }
};

/* 一键清空接口与密钥：换设备、或者加了桌面图标想重新填的时候用 */
if ($('#btnClearApi')) {
  $('#btnClearApi').onclick = async () => {
    if (!confirm('把 Base URL、API Key、模型名、全部预设、语音的 Key 都清掉？清完要重新填才能说话。')) return;
    const cfg = JSON.parse(JSON.stringify(S.cfg || {}));
    cfg.api = { base_url: '', model: '', key: '', has_key: false };
    cfg.tts = Object.assign({}, cfg.tts || {}, { key: '', on: 0 });
    const r = await getJSON('/api/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ config: cfg }),
    });
    if (!r || !r.ok) { toast('清空失败，稍后再试'); return; }
    S.cfg = r.config;
    try { localStorage.removeItem(PRESET_KEY); } catch (e) {}
    ['#fBase', '#fKey', '#fModel', '#fTtsKey'].forEach((sel) => { const el = $(sel); if (el) el.value = ''; });
    if ($('#fTtsOn')) $('#fTtsOn').value = '0';
    if ($('#fPreset')) { renderPresetSelect(''); }
    toast('已清空接口与密钥');
  };
}

$('#btnClearHist').onclick = async () => {
  if (!confirm('只删掉对话上下文（他不再记得刚才聊过什么），长期记忆保留。继续？')) return;
  const r = await getJSON('/api/history/clear', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  if (!r.ok) { toast('删除失败'); return; }
  sayEl().textContent = '';
  $('#histLog').innerHTML = '';
  toast('上下文已删除（记忆还在）');
};

$('#btnClearMem').onclick = async () => {
  if (!confirm('清空帳的记忆与全部对话流水？日记里的条目会留着（要删日记，去「日记」里单独清）。')) return;
  await getJSON('/api/memory/clear', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ keep_diary: true }) });
  sayEl().textContent = '';
  $('#histLog').innerHTML = '';
  loadMemory();
  toast('已清空（日记保留）');
};

/* ---------------- 线上聊天外观：选图 / 清除 ---------------- */
async function pickLook(kind, file) {
  if (!file) return;
  if (!/^image\//.test(file.type || '')) { toast('请选图片文件'); return; }
  if (kind === 'ava') { openCropper(file); return; }   // 头像先裁成方形，免得人脸被圆框切掉
  try {
    const data = await readImageFile(file, kind === 'bg' ? 1600 : 480, kind === 'bg' ? 0.82 : 0.9);
    const test = Object.assign({}, S.look);
    test[kind] = data;
    const old = S.look;
    S.look = test;
    if (!saveLook()) { S.look = old; return; }
    applyOnlineLook();
    toast(kind === 'bg' ? '聊天背景已换' : '头像已换');
  } catch (e) {
    toast('这张图读不了：' + (e.message || e));
  }
}
if ($('#btnLookBg')) $('#btnLookBg').onclick = () => $('#lookBgFile').click();
if ($('#lookBgFile')) $('#lookBgFile').onchange = (ev) => {
  const f = (ev.target.files || [])[0];
  ev.target.value = '';
  pickLook('bg', f);
};
if ($('#btnLookAva')) $('#btnLookAva').onclick = () => $('#lookAvaFile').click();
if ($('#lookAvaFile')) $('#lookAvaFile').onchange = (ev) => {
  const f = (ev.target.files || [])[0];
  ev.target.value = '';
  pickLook('ava', f);
};
if ($('#btnLookBgClear')) $('#btnLookBgClear').onclick = () => {
  S.look.bg = '';
  if (saveLook()) applyOnlineLook();
};
if ($('#btnLookAvaClear')) $('#btnLookAvaClear').onclick = () => {
  const who = curContact().id;
  S.look.avas = Object.assign({}, S.look.avas || {});
  delete S.look.avas[who];
  if (who === 'chou') S.look.ava = '';
  if (saveLook()) applyOnlineLook();
};

/* 线上这条线：清空对话与上下文（记忆保留，和线下互不影响） */
if ($('#btnClearOnline')) $('#btnClearOnline').onclick = async () => {
  if (!confirm('清空线上这条线的对话？他之后不会再看到这些消息（长期记忆保留）。')) return;
  try {
    const r = await getJSON('/api/history/clear?channel=online', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
    });
    if (!r.ok) { toast(r.error || '清空失败'); return; }
    S.histOnline = [];
    renderOnlineHistory([]);
    if ((S.histView || 'offline') === 'online') paintHistView(false);
    updateRetryBtn();
    toast('线上对话已清空，不再进入上下文');
  } catch (e) { toast('清空失败：' + e.message); }
};

/* ---------------- 导出 / 导入（纯前端：本机备份） ---------------- */
$('#btnExport').onclick = async () => {
  const r = await getJSON('/api/export');
  if (!r.ok) { toast(r.error || '导出失败'); return; }
  const text = JSON.stringify(r.data, null, 2);
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const name = '鸟笼备份-' + d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + '-' +
    pad(d.getHours()) + pad(d.getMinutes()) + '.json';
  const blob = new Blob([text], { type: 'application/json;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1200);
  $('#backupOut').textContent = '已导出：' + name + '（含 API Key、语音配置与预设，别外传）';
  toast('已导出数据');
};

$('#btnImport').onclick = () => $('#importFile').click();
$('#importFile').onchange = async (ev) => {
  const f = (ev.target.files || [])[0];
  ev.target.value = '';
  if (!f) return;
  let data;
  try { data = JSON.parse(await f.text()); }
  catch (e) { toast('这个文件不是有效的 JSON'); return; }
  if (!confirm('导入会覆盖当前设置、记忆、历史和场景，并用备份里的 API Key 与预设替换本机这些。继续？')) return;
  const r = await getJSON('/api/import', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ data }),
  });
  if (!r.ok) { toast(r.error || '导入失败'); return; }
  $('#backupOut').textContent = '已导入，正在重新打开…';
  toast('已导入');
  setTimeout(() => location.reload(), 800);
};

/* ---------------- 静音 / 首次播放 ---------------- */
$('#btnMute').onclick = () => {
  const m = !audio.muted;
  setMuted(m);
  if (!m) startAudio();
  else syncKeepAlive(); // 关 BGM 的瞬间就接管保活，不等下一次定时器
  getJSON('/api/state', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ state: { muted: m } }),
  });
};

/* 页面在后台时也保持一个极轻的播放流。
   keepAlive 是独立循环，不跟 BGM 开关走：BGM 关掉或静音后它照常播，
   这样浏览器不会把后台页面当成“无声页”冻结。 */
const KA_SRC = 'assets/ui/silence.wav?v=2';
/* 真正把音频会话还给系统：只 pause 不够——iOS 会把「这页还在播放」一直挂在锁屏上。
   清掉 src 再 load()，媒体信息才会被摘掉。 */
function releaseKeepAlive() {
  if (!keepAlive) return;
  try { if (!keepAlive.paused) keepAlive.pause(); } catch (e) { /* 忽略 */ }
  try {
    if (keepAlive.getAttribute('src')) {
      keepAlive.removeAttribute('src');
      keepAlive.load();
    }
  } catch (e) { /* 忽略 */ }
  try {
    if ('mediaSession' in navigator) {
      navigator.mediaSession.metadata = null;
      navigator.mediaSession.playbackState = 'none';
    }
  } catch (e) { /* 忽略 */ }
}
function syncKeepAlive() {
  if (!keepAlive) return;
  const mode = kaMode();
  const wantAudio = mode === 'audio' || (mode === 'pip' && !pipActive());
  if (!wantAudio) { releaseKeepAlive(); return; }
  keepAlive.muted = false;
  keepAlive.volume = 1; // 文件本身是次声波，听不见，但音频管线有信号
  if (!keepAlive.getAttribute('src')) {
    keepAlive.setAttribute('src', KA_SRC);
    try { keepAlive.load(); } catch (e) { /* 忽略 */ }
  }
  if (keepAlive.paused) {
    const p = keepAlive.play();
    if (p && p.catch) p.catch(() => { /* 等第一次点击解锁 */ });
  }
}
/* 真·一键停：保活关掉 + 画中画退出 + BGM 停 + 媒体会话清空。
   她已经在锁屏上看到播放条时，这是网页这边唯一能做的收尾。 */
async function stopAllSound() {
  setKaMode('off');
  updateKaUI();
  await exitPip();
  releaseKeepAlive();
  try {
    if (!audio.paused) audio.pause();
    audio.removeAttribute('src');
    audio.load();
  } catch (e) { /* 忽略 */ }
  audio.dataset.src = '';
  S.bgmStarted = false;
  try {
    if ('mediaSession' in navigator) { navigator.mediaSession.metadata = null; navigator.mediaSession.playbackState = 'none'; }
  } catch (e) { /* 忽略 */ }
}
function startAudio() {
  S.bgmStarted = true;
  ensureBgmGain();
  if (!audio.src && S.state && S.state.bgm) setBgm(S.state.bgm);
  if (!audio.muted) audio.play().catch(() => {});
  syncKeepAlive();
}
setInterval(syncKeepAlive, 5000);
/* 页面真要走了（划掉、关标签）就先把声音交还系统，别留一条幽灵播放条。 */
window.addEventListener('pagehide', () => { releaseKeepAlive(); });
document.addEventListener('visibilitychange', syncKeepAlive);
document.addEventListener('pointerdown', () => { if (!S.bgmStarted) startAudio(); syncKeepAlive(); }, { passive: true });
audio.addEventListener('playing', syncKeepAlive);
audio.addEventListener('pause', syncKeepAlive);
keepAlive.addEventListener('pause', () => setTimeout(syncKeepAlive, 0));

/* ---------------- 保活方式：音频 / 画中画 / 关闭（三选一，不同时跑） ---------------- */
const KA_KEY = 'birdcage_keepalive_mode';       // 'audio' | 'pip' | 'off'
const PIP_KEY = 'birdcage_pip_keep';            // 旧版开关，读到就迁移成 pip
const pipVideo = $('#pipKeep');

function kaMode() {
  try {
    const m = localStorage.getItem(KA_KEY);
    if (m === 'pip' || m === 'off' || m === 'audio') return m;
    if (localStorage.getItem(PIP_KEY) === '1') return 'pip';
  } catch (e) { /* 忽略 */ }
  return 'audio';
}
function setKaMode(m) {
  try {
    localStorage.setItem(KA_KEY, m);
    localStorage.removeItem(PIP_KEY);
  } catch (e) { /* 忽略 */ }
}

function pipActive() {
  if (!pipVideo) return false;
  if (document.pictureInPictureElement === pipVideo) return true;
  return pipVideo.webkitPresentationMode === 'picture-in-picture';
}
/* iPhone 的 Safari 其实是能给网页开画中画（iOS 15 起），用的是 webkitSetPresentationMode；
   但「添加到主屏幕」的独立模式（display: standalone / navigator.standalone）里，
   WebKit 不把这个能力放出来，连视频自带的小窗按钮都不显示（WebKit bug 303885）。
   所以只拦独立模式，Safari 标签页里照常尝试。 */
function isIPhone() {
  return /iPhone|iPod/i.test(navigator.userAgent || '');
}
function isStandaloneApp() {
  try {
    if (navigator.standalone === true) return true;
    return matchMedia('(display-mode: standalone)').matches ||
           matchMedia('(display-mode: fullscreen)').matches;
  } catch (e) { return false; }
}
function pipUnsupportedReason() {
  if (!pipVideo) return 'no-video';
  if (isIPhone() && isStandaloneApp()) return 'standalone';
  return '';
}
function pipSupported() {
  if (!pipVideo) return false;
  if (isIPhone() && isStandaloneApp()) return false;
  if (typeof pipVideo.requestPictureInPicture === 'function' && document.pictureInPictureEnabled) return true;
  if (typeof pipVideo.webkitSupportsPresentationMode === 'function') {
    try { return pipVideo.webkitSupportsPresentationMode('picture-in-picture'); } catch (e) { return false; }
  }
  return false;
}

/* iOS 只给“带音轨的视频”开画中画，所以黑屏视频里塞了一条静音音轨。
   万一 muted 也被拦，就退一步用 volume=0 再试一次。 */
/* 关键：画中画请求必须在点击的同一个任务里发出。
   之前先 await play() 再请求，用户手势已经被 await 消耗掉，Safari 会直接拒。 */
async function enterPip() {
  if (!pipVideo || !pipSupported()) return false;
  const attempt = (mute) => {
    try { pipVideo.muted = mute; pipVideo.volume = 1; pipVideo.loop = true; } catch (e) { /* 忽略 */ }
    const playing = pipVideo.play();          // 不 await，先让视频进入播放态
    if (playing && playing.catch) playing.catch(() => {});
    if (pipActive()) return Promise.resolve(true);
    try {
      if (typeof pipVideo.requestPictureInPicture === 'function') {
        return pipVideo.requestPictureInPicture().then(() => true, () => false);
      }
      if (typeof pipVideo.webkitSetPresentationMode === 'function') {
        pipVideo.webkitSetPresentationMode('picture-in-picture');
        return new Promise((r) => setTimeout(() => r(pipActive()), 400));
      }
    } catch (e) { return Promise.resolve(false); }
    return Promise.resolve(pipActive());
  };
  if (await attempt(true)) return true;
  if (await attempt(false)) return true;      // 第二次：不静音、音量为 0
  return false;
}

async function exitPip() {
  try {
    if (document.pictureInPictureElement === pipVideo && document.exitPictureInPicture) {
      await document.exitPictureInPicture();
    } else if (pipVideo && pipVideo.webkitPresentationMode === 'picture-in-picture') {
      pipVideo.webkitSetPresentationMode('inline');
    }
  } catch (e) { /* 忽略 */ }
  if (pipVideo) { try { pipVideo.pause(); } catch (e) { /* 忽略 */ } }
}

function updateKaUI() {
  const seg = $('#kaSeg'), out = $('#pipOut');
  if (!seg || !out) return;
  const mode = kaMode();
  seg.querySelectorAll('.seg-btn').forEach((b) => b.classList.toggle('on', b.dataset.mode === mode));
  if (mode === 'pip') {
    if (!pipSupported()) {
      var why = pipUnsupportedReason();
      out.textContent = why === 'standalone'
        ? 'iPhone 从桌面图标进来（独立模式）开不了画中画，苹果没给这种模式开放这个能力；想用画中画就在 Safari 里打开网址，这里先退回音频保活。'
        : why === 'iphone'
        ? '这台 iPhone 的浏览器没开放画中画，先用音频保活。'
        : '这台浏览器不支持画中画，先退回音频保活。';
    } else if (pipActive()) {
      out.textContent = '画中画小窗开着，切后台、锁屏都能继续跑；关掉小窗就停用。';
    } else {
      out.textContent = '画中画还没真正开起来，暂时由音频顶着；点一下「画中画保活」再试。';
    }
  } else if (mode === 'off') {
    out.textContent = '保活已关：切到后台久了，页面可能被系统冻住，回复会停。';
  } else {
    out.textContent = '音频保活中：最省电，切后台能撑住大多数情况。';
  }
}

function applyKaMode(m) {
  const mode = m === 'pip' || m === 'off' ? m : 'audio';
  setKaMode(mode);
  updateKaUI();
  if (mode === 'pip') {
    if (!pipSupported()) {
      toast(pipUnsupportedReason() === 'standalone'
        ? '桌面图标模式开不了画中画，改用 Safari 打开网址；这里先音频保活'
        : '这台浏览器不支持画中画，先用音频保活');
      setKaMode('audio'); updateKaUI(); syncKeepAlive();
      return;
    }
    syncKeepAlive();   // 先让音频顶着，画中画真开起来后会自动把它停掉
    enterPip().then((ok) => {
      updateKaUI();
      syncKeepAlive();
      if (!ok) toast('画中画没开成，暂时还是音频保活');
    });
    return;
  }
  exitPip();
  syncKeepAlive();
}

if ($('#kaSeg')) {
  $('#kaSeg').querySelectorAll('.seg-btn').forEach((b) => {
    b.onclick = () => applyKaMode(b.dataset.mode);
  });
}
if ($('#btnStopAll')) {
  $('#btnStopAll').onclick = async () => {
    await stopAllSound();
    toast('已经停掉了；锁屏上还有播放条的话，点它一下暂停');
  };
}
if (pipVideo) {
  ['leavepictureinpicture', 'webkitpresentationmodechanged', 'pause', 'playing']
    .forEach((ev) => pipVideo.addEventListener(ev, () => setTimeout(() => { updateKaUI(); syncKeepAlive(); }, 30)));
  pipVideo.addEventListener('leavepictureinpicture', () => {
    setTimeout(() => {
      if (!pipActive()) {
        try { pipVideo.pause(); } catch (e) { /* 忽略 */ }
        syncKeepAlive();   // 小窗关了 → 画中画模式自动退回音频顶着
      }
    }, 200);
  });
  document.addEventListener('visibilitychange', () => {
    updateKaUI();
    if (document.hidden && kaMode() === 'pip' && !pipActive()) enterPip().then(updateKaUI);
  });
}
updateKaUI();

/* ---------------- 回复通知（PWA） ---------------- */
const NOTIFY_KEY = 'birdcage_notify_reply';

function notifyFlag() {
  try { return localStorage.getItem(NOTIFY_KEY) === '1'; } catch (e) { return false; }
}
function setNotifyFlag(on) {
  try { localStorage.setItem(NOTIFY_KEY, on ? '1' : '0'); } catch (e) { /* 忽略 */ }
}
function notifySupported() {
  return typeof window !== 'undefined' && ('Notification' in window) && ('serviceWorker' in navigator) && /^https?:/.test(location.protocol);
}
function registerNotifyWorker() {
  if (!('serviceWorker' in navigator)) return Promise.resolve(null);
  return navigator.serviceWorker.register('sw.js').catch(() => null);
}
function requestNotifyPermission() {
  if (!notifySupported()) return Promise.resolve('unsupported');
  if (Notification.permission === 'granted') return Promise.resolve('granted');
  if (Notification.permission === 'denied') return Promise.resolve('denied');
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (!done) { done = true; resolve(v); } };
    try {
      const p = Notification.requestPermission(finish);
      if (p && typeof p.then === 'function') p.then(finish).catch(() => finish('denied'));
    } catch (e) { finish('denied'); }
    setTimeout(() => finish('denied'), 10000);
  });
}
function updateNotifyUI() {
  const btn = $('#btnNotify'), out = $('#notifyOut'), test = $('#btnNotifyTest');
  if (!btn) return;
  if (!notifySupported()) {
    btn.disabled = true;
    btn.textContent = '通知不可用';
    const ios = /iPad|iPhone|iPod/.test(navigator.userAgent);
    if (out) out.textContent = ios ? 'iPhone 请先“添加到主屏幕”，再从桌面打开；Safari 标签页里不能开通知。' : '这个浏览器不支持网页通知。';
    if (test) test.hidden = true;
    return;
  }
  btn.disabled = false;
  const enabled = notifyFlag() && Notification.permission === 'granted';
  btn.textContent = enabled ? '已开启（点一下关闭）' : '开启回复通知';
  if (out) {
    out.textContent = Notification.permission === 'denied'
      ? '系统已经拒绝通知权限；去浏览器/系统设置里允许后再点。'
      : (enabled ? '切到后台时，回复写好会提醒你。' : '只在回复生成好时提醒；前台不会打扰。');
  }
  if (test) test.hidden = !enabled;
}
async function activeNotifyRegistration() {
  if (!('serviceWorker' in navigator)) return null;
  const existing = await navigator.serviceWorker.getRegistration();
  if (existing && existing.active) return existing;
  await registerNotifyWorker();
  return Promise.race([
    navigator.serviceWorker.ready,
    new Promise((resolve) => setTimeout(() => resolve(null), 3000)),
  ]);
}
function notificationPreview(text) {
  const cleaned = typeof cleanAssistantText === 'function' ? cleanAssistantText(text) : String(text || '');
  const lines = cleaned.replace(/@@[^\n]*/g, '').split('\n')
    .map((line) => line.trim().replace(/[「」]/g, ''))
    .filter(Boolean);
  const first = lines.find((line) => !/^（.*）$/.test(line)) || lines[0] || '';
  return first.replace(/[*_`#]/g, '').slice(0, 90);
}
async function showReplyNotification(text, force, opts) {
  if (!notifyFlag() || !notifySupported() || Notification.permission !== 'granted') return;
  if (!force && !document.hidden && document.hasFocus()) return;
  const o = opts || {};
  const preview = notificationPreview(text);
  const body = preview ? preview + (preview.length >= 90 ? '…' : '') : '他写好了，回来看。';
  const icon = new URL('icon-192.png?v=22', location.href).href;
  const tag = o.tag || 'birdcage-reply';
  try {
    const reg = await activeNotifyRegistration();
    if (reg && reg.showNotification) {
      await reg.showNotification('帳', {
        body,
        icon,
        badge: icon,
        tag,
        renotify: true,
        silent: false,
        data: { url: './' },
      });
    } else {
      new Notification('帳', { body, icon, tag });
    }
  } catch (e) { /* 通知失败不打断对话 */ }
}
async function testReplyNotify() {
  if (!notifySupported()) { updateNotifyUI(); toast('这个浏览器不支持网页通知'); return; }
  const state = await requestNotifyPermission();
  if (state === 'granted') {
    setNotifyFlag(true);
    await registerNotifyWorker();
    updateNotifyUI();
    showReplyNotification('（这是测试通知。切到后台，回复生成好时我会再叫你。）', true);
  } else if (state === 'denied') {
    updateNotifyUI();
    toast('通知权限被拒绝；去系统设置里允许后再试');
  } else {
    updateNotifyUI();
    toast('这个浏览器不支持网页通知');
  }
}

async function toggleReplyNotify() {
  if (!notifySupported()) { updateNotifyUI(); toast('这个浏览器不支持网页通知'); return; }
  if (notifyFlag() && Notification.permission === 'granted') {
    setNotifyFlag(false);
    updateNotifyUI();
    toast('回复通知已关闭');
    return;
  }
  const state = await requestNotifyPermission();
  if (state === 'granted') {
    setNotifyFlag(true);
    await registerNotifyWorker();
    updateNotifyUI();
    toast('回复通知已开启');
    showReplyNotification('（通知已开启。切到后台，回复生成好会提醒你。）', true);
  } else if (state === 'denied') {
    setNotifyFlag(false);
    updateNotifyUI();
    toast('通知权限被拒绝；去系统设置里允许后再开');
  } else {
    updateNotifyUI();
    toast('这个浏览器不支持网页通知');
  }
}

/* ---------------- 提示 ---------------- */
let toastTimer = null;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('on');
  clearTimeout(toastTimer);
  // 报错类文案长，给够时间读（也方便截图）
  const ms = Math.min(12000, Math.max(3600, String(msg).length * 90));
  toastTimer = setTimeout(() => t.classList.remove('on'), ms);
}





/* ---------------- 头像裁剪：拖动 + 滑块缩放，输出 480 方图 ---------------- */
const CP = { img: null, size: 260, scale: 1, min: 1, x: 0, y: 0, bound: false };

function cpClamp() {
  const halfW = (CP.img.width * CP.scale) / 2;
  const halfH = (CP.img.height * CP.scale) / 2;
  const limX = Math.max(0, halfW - CP.size / 2);
  const limY = Math.max(0, halfH - CP.size / 2);
  CP.x = Math.max(-limX, Math.min(limX, CP.x));
  CP.y = Math.max(-limY, Math.min(limY, CP.y));
}

function cpDraw() {
  const c = document.getElementById('cpCanvas');
  if (!c || !CP.img) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 3);
  const S0 = CP.size;
  c.width = Math.round(S0 * dpr);
  c.height = Math.round(S0 * dpr);
  c.style.width = S0 + 'px';
  c.style.height = S0 + 'px';
  const g = c.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, S0, S0);
  g.save();
  g.translate(S0 / 2 + CP.x, S0 / 2 + CP.y);
  g.scale(CP.scale, CP.scale);
  g.drawImage(CP.img, -CP.img.width / 2, -CP.img.height / 2);
  g.restore();
}

function cpExport() {
  const out = 480;
  const c = document.createElement('canvas');
  c.width = out; c.height = out;
  const g = c.getContext('2d');
  const k = out / CP.size;
  g.fillStyle = '#FFFFFF';
  g.fillRect(0, 0, out, out);
  g.save();
  g.translate(out / 2 + CP.x * k, out / 2 + CP.y * k);
  g.scale(CP.scale * k, CP.scale * k);
  g.drawImage(CP.img, -CP.img.width / 2, -CP.img.height / 2);
  g.restore();
  return c.toDataURL('image/jpeg', 0.9);
}

function closeCropper() {
  const el = document.getElementById('cropper');
  if (el) el.classList.remove('show');
  CP.img = null;
}

function openCropper(file) {
  const el = document.getElementById('cropper');
  if (!el) return;
  const fr = new FileReader();
  fr.onerror = () => toast('读不到这个文件');
  fr.onload = () => {
    const img = new Image();
    img.onerror = () => toast('这不是一张能打开的图片');
    img.onload = () => {
      CP.img = img;
      CP.min = Math.max(CP.size / img.width, CP.size / img.height);
      CP.scale = CP.min;
      CP.x = 0; CP.y = 0;
      const z = document.getElementById('cpZoom');
      if (z) z.value = 100;
      cpDraw();
      el.classList.add('show');
    };
    img.src = String(fr.result);
  };
  fr.readAsDataURL(file);
  if (CP.bound) return;
  CP.bound = true;

  const stage = document.getElementById('cpStage');
  let dragging = false, sx = 0, sy = 0, ox = 0, oy = 0;
  stage.addEventListener('pointerdown', (e) => {
    if (!CP.img) return;
    dragging = true; sx = e.clientX; sy = e.clientY; ox = CP.x; oy = CP.y;
    stage.setPointerCapture && stage.setPointerCapture(e.pointerId);
  });
  stage.addEventListener('pointermove', (e) => {
    if (!dragging || !CP.img) return;
    CP.x = ox + (e.clientX - sx);
    CP.y = oy + (e.clientY - sy);
    cpClamp(); cpDraw();
  });
  const up = () => { dragging = false; };
  stage.addEventListener('pointerup', up);
  stage.addEventListener('pointercancel', up);
  stage.addEventListener('pointerleave', up);

  const z = document.getElementById('cpZoom');
  if (z) z.addEventListener('input', () => {
    if (!CP.img) return;
    CP.scale = CP.min * (Math.max(100, Number(z.value) || 100) / 100);
    cpClamp(); cpDraw();
  });

  document.getElementById('cpCancel').onclick = closeCropper;
  document.getElementById('cpOk').onclick = () => {
    if (!CP.img) { closeCropper(); return; }
    const data = cpExport();
    const who = curContact().id;
    const old = S.look;
    const avas = Object.assign({}, S.look.avas || {});
    avas[who] = data;
    S.look = Object.assign({}, S.look, { avas }, who === 'chou' ? { ava: data } : {});
    if (!saveLook()) { S.look = old; return; }
    applyOnlineLook();
    renderChatList();
    closeCropper();
    if (typeof csPainting === 'function') csPainting();
    toast('头像已换');
  };
}


/* ── 设置面板：把每个分组收成可折叠的一块（build 247） ───── */
(function setupPanelAccordion() {
  const panel = document.querySelector('#panel');
  if (!panel) return;
  const KEY = 'birdcage_panel_open_v1';
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch (e) { saved = {}; }
  const groups = Array.prototype.slice.call(panel.querySelectorAll('.group'));
  groups.forEach((g, i) => {
    const h = g.querySelector('h4');
    if (!h || g.querySelector('.acc-body')) return;
    const title = (h.textContent || '').trim();
    const body = document.createElement('div');
    body.className = 'acc-body';
    while (h.nextSibling) body.appendChild(h.nextSibling);
    g.appendChild(body);
    h.classList.add('acc-h');
    const open = saved[title] === undefined ? i === 0 : !!saved[title];
    g.classList.toggle('closed', !open);
    h.addEventListener('click', () => {
      g.classList.toggle('closed');
      saved[title] = !g.classList.contains('closed');
      try { localStorage.setItem(KEY, JSON.stringify(saved)); } catch (e) {}
    });
  });
})();
