/* =====================================================================
   貼圖（表情包）仓库 · 存放在 IndexedDB，不进 localStorage
   ---------------------------------------------------------------------
   为什么不用 localStorage：一个贴图包十几二十张 GIF，base64 就有 10MB，
   远超 localStorage 的 5MB 上限，写进去会直接抛 QuotaExceeded 把整个存档搞坏。
   所以图片本体放 IndexedDB，页面上只缓存 objectURL，用完不 decode。

   包的格式（用户给的 yurang倉鼠1.json 就是这种）：
     [ { "category": "yurang倉鼠1", "meaning": "無聊", "url": "data:image/gif;base64,..." }, ... ]
   url 也可以是 http(s) 链接，导入时照原样存，渲染时直接当 src 用。
   ===================================================================== */
(function () {
  const DB_NAME = 'birdcage_stickers';
  const DB_VER = 1;
  const ST_META = 'meta';     // {id, cat, meaning, t}
  const ST_IMG = 'img';       // {id, url}

  let dbp = null;
  function openDB() {
    if (dbp) return dbp;
    dbp = new Promise((res, rej) => {
      let r;
      try { r = indexedDB.open(DB_NAME, DB_VER); } catch (e) { rej(e); return; }
      r.onupgradeneeded = () => {
        const d = r.result;
        if (!d.objectStoreNames.contains(ST_META)) d.createObjectStore(ST_META, { keyPath: 'id' });
        if (!d.objectStoreNames.contains(ST_IMG)) d.createObjectStore(ST_IMG, { keyPath: 'id' });
      };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error || new Error('IndexedDB 打不开'));
    });
    return dbp;
  }
  function reqP(r) {
    return new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  }
  async function store(name, mode) {
    const db = await openDB();
    return db.transaction(name, mode).objectStore(name);
  }

  const S = {
    metas: [],          // 只放 id/cat/meaning，图片不进来
    urls: {},           // id -> src（objectURL 或原始 http 链接）
    ready: null,
    onChange: null,
  };

  function isDataURL(u) { return /^data:image\/[a-z+]+;base64,/i.test(String(u || '')); }

  /* base64 → Blob：data URL 直接塞给 <img> 会一直占着那份字符串，
     换成 objectURL 之后浏览器可以按需解码、GC 也拿得回去。 */
  function dataURLtoBlob(u) {
    const m = String(u).match(/^data:([^;]+);base64,(.*)$/);
    if (!m) return null;
    const bin = atob(m[2]);
    const len = bin.length;
    const buf = new Uint8Array(len);
    for (let i = 0; i < len; i++) buf[i] = bin.charCodeAt(i);
    return new Blob([buf], { type: m[1] });
  }

  async function loadAll() {
    try {
      const st = await store(ST_META, 'readonly');
      const rows = await reqP(st.getAll());
      S.metas = rows.sort((a, b) => String(a.cat).localeCompare(String(b.cat)) ||
        String(a.t || '').localeCompare(String(b.t || '')));
    } catch (e) {
      S.metas = [];
    }
    return S.metas;
  }

  /* 取一张贴图的 src。data URL 的走 objectURL 缓存，http 的直接返回。 */
  const pending = {};
  function srcOf(id) {
    if (S.urls[id]) return Promise.resolve(S.urls[id]);
    if (pending[id]) return pending[id];
    pending[id] = (async () => {
      try {
        const st = await store(ST_IMG, 'readonly');
        const row = await reqP(st.get(id));
        if (!row) return '';
        let src = String(row.url || '');
        if (/^https?:/i.test(src)) { S.urls[id] = src; return src; }
        if (isDataURL(src)) {
          const blob = dataURLtoBlob(src);
          if (!blob) return '';
          src = URL.createObjectURL(blob);
        }
        S.urls[id] = src;
        return src;
      } catch (e) {
        return '';
      } finally {
        delete pending[id];
      }
    })();
    return pending[id];
  }

  function meta(id) { return S.metas.filter((m) => m.id === id)[0] || null; }
  /* 名字 → 贴图：模型只会写名字（無聊），这里按名字找，找不到就按包含关系找 */
  function pick(name) {
    const q = String(name || '').trim();
    if (!q) return '';
    const exact = S.metas.filter((m) => m.meaning === q);
    if (exact.length) return exact[0].id;
    const loose = S.metas.filter((m) => m.meaning && (m.meaning.indexOf(q) >= 0 || q.indexOf(m.meaning) >= 0));
    return loose.length ? loose[0].id : '';
  }
  function meanings() {
    const seen = {}, out = [];
    S.metas.forEach((m) => { if (m.meaning && !seen[m.meaning]) { seen[m.meaning] = 1; out.push(m.meaning); } });
    return out;
  }
  function packs() {
    const map = {};
    S.metas.forEach((m) => { map[m.cat] = (map[m.cat] || 0) + 1; });
    return Object.keys(map).map((cat) => ({ cat, n: map[cat] }));
  }

  /* 导入：接受上面那种数组，也接受 {stickers:[...]} / {list:[...]} 这种包一层的。
   注意：IndexedDB 的事务一旦跨 await 就会自动提交，之后再 put 会抛 TransactionInactiveError。
   所以这里不在循环里逐条 await，而是一次性把 put 全排进同一个事务，再等 tx.oncomplete。 */
async function importArray(input) {
    let arr = input;
    if (arr && !Array.isArray(arr)) arr = arr.stickers || arr.list || arr.data || null;
    if (!Array.isArray(arr)) return { ok: false, error: '格式不认识：需要 [{category, meaning, url}] 这样的数组' };
    const rows = [];
    let skipped = 0;
    const t = new Date().toISOString().slice(0, 16).replace('T', ' ');
    for (let i = 0; i < arr.length; i++) {
      const it = arr[i] || {};
      const url = String(it.url || it.src || it.data || '').trim();
      const meaning = String(it.meaning || it.name || it.label || '').trim();
      const cat = String(it.category || it.pack || '貼圖').trim() || '貼圖';
      if (!url || !meaning) { skipped++; continue; }
      if (!/^(data:image\/|https?:)/i.test(url)) { skipped++; continue; }
      const id = cat + '::' + meaning;
      if (meta(id)) { skipped++; continue; }
      rows.push({ meta: { id, cat, meaning, t, n: i }, img: { id, url } });
    }
    if (!rows.length) { await loadAll(); emit(); return { ok: true, added: 0, skipped, total: S.metas.length }; }
    const db = await openDB();
    const added = await new Promise((res, rej) => {
      let tx;
      try { tx = db.transaction([ST_META, ST_IMG], 'readwrite'); } catch (e) { rej(e); return; }
      const ms = tx.objectStore(ST_META);
      const is = tx.objectStore(ST_IMG);
      rows.forEach((r) => { ms.put(r.meta); is.put(r.img); });
      tx.oncomplete = () => res(rows.length);
      tx.onerror = () => rej(tx.error || new Error('写入失败'));
      tx.onabort = () => rej(tx.error || new Error('写入被中止'));
    }).catch(() => 0);
    await loadAll();
    emit();
    return { ok: true, added: added || 0, skipped: skipped + (rows.length - (added || 0)), total: S.metas.length };
  }

  async function importText(txt) {
    let data;
    try { data = JSON.parse(String(txt || '')); }
    catch (e) { return { ok: false, error: '这不是一个 JSON 文件' }; }
    return importArray(data);
  }

  async function importURL(url) {
    const u = String(url || '').trim();
    if (!/^https?:\/\//i.test(u)) return { ok: false, error: '要 http(s) 链接' };
    let r;
    try {
      r = await fetch(u, { cache: 'no-store' });
    } catch (e) {
      return { ok: false, error: '拿不到这个链接（多半是那个站不允许跨域）——换成下载文件再导入' };
    }
    if (!r.ok) return { ok: false, error: '链接返回 ' + r.status };
    const txt = await r.text();
    return importText(txt);
  }

  async function removePack(cat) {
    const ids = S.metas.filter((m) => m.cat === cat).map((m) => m.id);
    if (ids.length) {
      const db = await openDB();
      await new Promise((res) => {
        const tx = db.transaction([ST_META, ST_IMG], 'readwrite');
        const ms = tx.objectStore(ST_META);
        const is = tx.objectStore(ST_IMG);
        ids.forEach((id) => { ms.delete(id); is.delete(id); });
        tx.oncomplete = () => res(1);
        tx.onerror = () => res(0);
        tx.onabort = () => res(0);
      });
    }
    ids.forEach((id) => { if (S.urls[id]) { try { URL.revokeObjectURL(S.urls[id]); } catch (e) {} delete S.urls[id]; } });
    await loadAll();
    emit();
    return ids.length;
  }

  function emit() { try { if (S.onChange) S.onChange(); } catch (e) {} }

  S.ready = loadAll();
  window.Stk = {
    get metas() { return S.metas; },
    ready: S.ready,
    onChange: (fn) => { S.onChange = fn; },
    meta, srcOf, pick, meanings, packs,
    importArray, importText, importURL, removePack,
    count: () => S.metas.length,
    /* 给提示词用的一行小目录：只列名字，模型按名字挑 */
    catalogText: () => meanings().join('、'),
  };
})();