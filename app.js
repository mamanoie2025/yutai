/* ママの家 ご優待店 — 画面（LINEミニアプリ）
 * 判定と記録はすべてGASが行う。画面は表示だけを担う。
 * 設定は index.html / dev.html の window.YUTAI で渡す（liffId, api, env）。
 */
(function () {
  'use strict';

  var CFG = window.YUTAI || {};
  var OA_URL = 'https://line.me/R/ti/p/@375vblkk';
  var PRIVACY_URL = 'https://mamanoie.com/legal/privacy';
  var WEEK = ['日', '月', '火', '水', '木', '金', '土'];

  var state = {
    data: null,          // list の結果
    offset: 0,           // サーバー時刻 − 端末時刻（ミリ秒）
    pending: null,       // 送信中・再送用 { storeId, requestId }
    clockTimer: null
  };

  var root = document.getElementById('app');

  /* ---------- 小さな道具 ---------- */

  function el(tag, attrs, children) {
    var e = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        if (k === 'class') e.className = attrs[k];
        else if (k === 'text') e.textContent = attrs[k];
        else if (k.indexOf('on') === 0) e.addEventListener(k.substring(2), attrs[k]);
        else e.setAttribute(k, attrs[k]);
      });
    }
    (children || []).forEach(function (c) {
      if (c == null || c === false) return;
      e.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
    });
    return e;
  }

  function now() { return new Date(Date.now() + state.offset); }

  function hms(d) {
    return pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
  }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function mdw(d) { return (d.getMonth() + 1) + '/' + d.getDate() + '（' + WEEK[d.getDay()] + '）'; }

  function newRequestId() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    var a = new Uint8Array(16);
    crypto.getRandomValues(a);
    return Array.prototype.map.call(a, function (b) { return ('0' + b.toString(16)).slice(-2); }).join('');
  }

  function stopClock() {
    if (state.clockTimer) { clearInterval(state.clockTimer); state.clockTimer = null; }
  }

  function closeDialogs() {
    Array.prototype.slice.call(document.querySelectorAll('.dialog-back')).forEach(function (d) {
      if (d.parentNode) d.parentNode.removeChild(d);
    });
  }

  function render(title, body, bottom, onBack) {
    stopClock();
    closeDialogs();
    root.textContent = '';
    var isTest = CFG.env === 'dev' || (state.data && state.data.test);
    var top = el('header', { class: 'top' }, [
      onBack ? el('button', { class: 'back', type: 'button', onclick: onBack, 'aria-label': '一覧にもどる' }, ['‹ 一覧']) : logo(),
      el('h1', { text: title })
    ]);
    var main = el('main', null, body);
    var foot = el('footer', null, [
      state.data && state.data.contact ? el('div', { text: 'お問い合わせ：' + state.data.contact }) : null,
      el('a', { href: '#', onclick: function (ev) { ev.preventDefault(); openUrl(PRIVACY_URL); } }, ['プライバシーポリシー']),
      el('div', { text: '子育て学校 ママの家' })
    ]);
    root.appendChild(el('div', { class: 'app' }, [
      isTest ? el('div', { class: 'testbar', text: 'テスト用（記録は「利用履歴_テスト」に入ります）' }) : null,
      top, main, foot]));
    if (bottom) root.appendChild(el('div', { class: 'bottom' }, [el('div', { class: 'inner' }, bottom)]));
    window.scrollTo(0, 0);
  }

  // ママの家のロゴ（img/logo.png）。置いていない・読めないときは出さない
  function logo() {
    var img = el('img', { class: 'logo', src: 'img/logo.png', alt: '子育て学校 ママの家', width: '40', height: '40' });
    img.addEventListener('error', function () { if (img.parentNode) img.parentNode.removeChild(img); });
    return img;
  }

  // お店の写真。読めないときは枠ごと消す
  function photo(src, cls) {
    if (!src) return null;
    var img = el('img', { class: 'photo ' + (cls || ''), src: src, alt: '', loading: 'lazy', decoding: 'async' });
    img.addEventListener('error', function () { if (img.parentNode) img.parentNode.removeChild(img); });
    return img;
  }

  function showLoading(text) {
    render('ママの家 ご優待店', [el('div', { class: 'msg' }, [el('div', { class: 'spinner' }), el('div', { text: text || '読み込んでいます…' })])]);
  }

  function showMessage(big, small, button) {
    render('ママの家 ご優待店', [el('div', { class: 'msg' }, [
      el('div', { class: 'big', text: big }),
      small ? el('div', { class: 'note', text: small }) : null
    ])], button ? [button] : null);
  }

  function openUrl(url) {
    try { liff.openWindow({ url: url, external: true }); } catch (e) { location.href = url; }
  }

  /* ---------- GASとのやりとり ---------- */

  function api(body) {
    body.accessToken = liff.getAccessToken();
    var ctrl = window.AbortController ? new AbortController() : null;
    var timer = setTimeout(function () { if (ctrl) ctrl.abort(); }, 20000);
    return fetch(CFG.api, {
      method: 'POST',
      // text/plain にすると、ブラウザの事前確認（CORSのプリフライト）が起きない
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(body),
      redirect: 'follow',
      signal: ctrl ? ctrl.signal : undefined
    }).then(function (res) {
      clearTimeout(timer);
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return res.json();
    }, function (err) {
      clearTimeout(timer);
      throw err;
    }).then(function (j) {
      if (j && j.serverTime) state.offset = new Date(j.serverTime).getTime() - Date.now();
      return j;
    });
  }

  function handleCommonError(j) {
    var code = j && j.code;
    if (code === 'reopen') { showMessage('もう一度開いてください', 'LINEのトーク画面のメニュー「ご優待店」から、開き直してください。'); return true; }
    if (code === 'too_many') { showMessage('少し時間をおいてください', '短い時間に何度も操作されたため、いったん止めています。1分ほどたってから開き直してください。'); return true; }
    if (code === 'stopped') { showMessage('ご利用を止めています', 'くわしくはママの家までお問い合わせください。'); return true; }
    if (code === 'busy') { showMessage('混み合っています', '少し時間をおいてから、もう一度お試しください。', reloadButton()); return true; }
    if (code === 'limit_today') { showMessage('今日はここまでです', '今日はこれ以上の操作を受け付けられません。明日またお試しください。'); return true; }
    return false;
  }

  /* ---------- 一覧 ---------- */

  function loadList() {
    showLoading();
    return api({ action: 'list' }).then(function (j) {
      if (!j.ok) {
        if (!handleCommonError(j)) showMessage('読み込めませんでした', '電波のよいところで、開き直してください。', reloadButton());
        return;
      }
      state.data = j;
      if (j.stopped) { handleCommonError({ code: 'stopped' }); return; }
      if (!j.friend) { showFriend(); return; }
      showList();
    }).catch(function () {
      showMessage('読み込めませんでした', '電波のよいところで、もう一度お試しください。', reloadButton());
    });
  }

  function reloadButton() {
    return el('button', { class: 'btn', type: 'button', onclick: loadList }, ['もう一度読み込む']);
  }

  function showFriend() {
    var add = el('button', { class: 'btn', type: 'button', onclick: function () {
      // LINEアプリの中で友だち追加の画面を出す（LIFF v2.28以降）。使えないときはLINE公式アカウントのページを開く
      if (typeof liff.requestFriendship === 'function') {
        try {
          liff.requestFriendship().then(loadList, function () { openUrl(OA_URL); });
          return;
        } catch (e) { /* 下へ */ }
      }
      openUrl(OA_URL);
    } }, ['友だち追加する']);
    var again = el('button', { class: 'btn sub', type: 'button', onclick: loadList }, ['追加したので、もう一度読み込む']);
    render('ママの家 ご優待店', [el('div', { class: 'msg' }, [
      el('div', { class: 'big', text: 'ご優待は、友だち限定です' }),
      el('div', { class: 'note', text: '子育て学校 ママの家のLINE公式アカウントを友だち追加すると、ご優待店を使えます。ブロック中の場合は、ブロックを解除してください。' })
    ])], [add, again]);
  }

  function showList() {
    var d = state.data;
    var cards = d.stores.map(function (s) {
      var used = s.used;
      return el('button', { class: 'card' + (s.photo ? ' with-photo' : ''), type: 'button', onclick: function () { showStore(s.id); } }, [
        photo(s.photo, 'card-photo'),
        el('div', { class: 'card-body' }, [
          el('div', { class: 'name', text: s.name }),
          s.area ? el('div', { class: 'area', text: s.area + (s.hours ? '　' + s.hours : '') }) : null,
          el('div', { class: 'benefit', text: s.benefit }),
          used
            ? el('span', { class: 'badge done', text: '本日利用済み（' + used.time + '）' })
            : el('span', { class: 'badge ok', text: 'きょう使えます' })
        ])
      ]);
    });
    var body = [el('p', { class: 'lead', text: 'お店を選んで、レジで画面を見せてください。各店舗1日1回まで使えます。' })];
    if (!cards.length) body.push(el('div', { class: 'msg' }, [el('div', { class: 'big', text: 'いま使えるご優待店はありません' }), el('div', { class: 'note', text: '新しいお店が決まったら、LINEでお知らせします。' })]));
    render('ママの家 ご優待店', body.concat(cards));
  }

  function findStore(id) {
    var list = (state.data && state.data.stores) || [];
    for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
    return null;
  }

  /* ---------- 優待券 ---------- */

  function showStore(id) {
    var s = findStore(id);
    if (!s) { showList(); return; }
    if (s.used) { showUsed(s, s.used); return; }

    var rows = [];
    if (s.condition) rows.push(el('dt', { text: '利用条件' }), el('dd', { text: s.condition }));
    rows.push(el('dt', { text: '回数' }), el('dd', { text: '1日1回' + (s.rule ? '・' + s.rule : '') }));
    if (s.end) rows.push(el('dt', { text: '有効期限' }), el('dd', { text: s.end + ' まで' }));
    if (s.hours) rows.push(el('dt', { text: '営業時間・定休日' }), el('dd', { text: s.hours }));

    var links = [];
    if (s.mapUrl) links.push(el('button', { class: 'link', type: 'button', onclick: function () { openUrl(s.mapUrl); } }, ['地図を見る']));
    if (s.instagramUrl) links.push(el('button', { class: 'link', type: 'button', onclick: function () { openUrl(s.instagramUrl); } }, ['お店のInstagram']));

    var body = [el('div', { class: 'coupon' }, [
      photo(s.photo, 'coupon-photo'),
      el('div', { class: 'store', text: s.name }),
      el('div', { class: 'benefit', text: s.benefit }),
      el('dl', null, rows),
      s.note ? el('p', { class: 'note', text: s.note }) : null,
      links.length ? el('div', { class: 'links' }, links) : null,
      el('p', { class: 'staff', text: 'お店の方へ：「利用済み」の緑の画面を確認してから、お渡しください。' })
    ])];
    var use = el('button', { class: 'btn', type: 'button', onclick: function () { confirmUse(s); } }, ['利用する']);
    render(s.name, body, [use], showList);
  }

  function greenMinutes() { return (state.data && state.data.greenMinutes) || 5; }

  function confirmUse(s) {
    closeDialogs();
    var back = el('div', { class: 'dialog-back', role: 'dialog', 'aria-modal': 'true' });
    var yes = el('button', { class: 'btn', type: 'button', onclick: function () { document.body.removeChild(back); redeem(s); } }, ['はい、使います']);
    var no = el('button', { class: 'btn sub', type: 'button', onclick: function () { document.body.removeChild(back); } }, ['やめる']);
    back.appendChild(el('div', { class: 'dialog' }, [
      el('div', { class: 'q', text: 'いま、レジの前ですか？' }),
      el('p', { class: 'valid', text: '押すと「利用済み」の緑の画面が' + greenMinutes() + '分間出ます。\nその間にお店の方へ見せてください。' }),
      el('p', { class: 'subtext', text: '使うと、今日はこのお店では\nもう使えません。' }),
      yes, no
    ]));
    document.body.appendChild(back);
    yes.focus();
  }

  function redeem(s) {
    if (!state.pending || state.pending.storeId !== s.id) state.pending = { storeId: s.id, requestId: newRequestId() };
    showLoading('確認しています…');
    api({ action: 'redeem', storeId: s.id, requestId: state.pending.requestId }).then(function (j) {
      if (j.ok || j.code === 'already_used') {
        state.pending = null;
        s.used = j.used;
        showUsed(s, j.used);
        return;
      }
      // 混雑・一時的な失敗は、受付キーをそのままにして送り直せるようにする（二重には記録されない）
      if (j.code === 'busy') { retryScreen(s, '混み合っています'); return; }
      if (!j.code || j.code === 'error') { retryScreen(s, 'うまく記録できませんでした'); return; }
      state.pending = null;
      if (handleCommonError(j)) return;
      if (j.code === 'not_friend') { showFriend(); return; }
      if (j.code === 'closed') { showMessage('このお店のご優待は終了しました', '一覧を開き直してください。', reloadButton()); return; }
      if (j.code === 'canceled') { showMessage('この利用は取り消されています', '一覧を開き直すと、もう一度使えます。', reloadButton()); return; }
      showMessage('うまく記録できませんでした', '一覧を開き直してください。', reloadButton());
    }).catch(function () {
      // 通信が切れたとき：同じ受付キーのまま送り直す（二重には記録されない）
      retryScreen(s, '通信できませんでした');
    });
  }

  function retryScreen(s, big) {
    var again = el('button', { class: 'btn', type: 'button', onclick: function () { redeem(s); } }, ['もう一度押す']);
    var cancel = el('button', { class: 'btn sub', type: 'button', onclick: function () { state.pending = null; loadList(); } }, ['一覧にもどる']);
    render(s.name, [el('div', { class: 'msg' }, [
      el('div', { class: 'big', text: big }),
      el('div', { class: 'note', text: 'もう一度押しても、二重に使ったことにはなりません。' })
    ])], [again, cancel]);
  }

  /* ---------- 利用済み ---------- */

  function showUsed(s, used) {
    var at = new Date(used.at);
    var greenUntil = at.getTime() + greenMinutes() * 60000;
    var isGreen = used.green && now().getTime() < greenUntil;

    if (!isGreen) {
      render(s.name, [el('div', { class: 'used gray' }, [
        el('div', { class: 'title', text: '本日は利用済みです' }),
        el('div', { class: 'store', text: s.name }),
        el('div', { class: 'when', text: mdw(at) + ' ' + used.time + ' に利用' }),
        el('div', { class: 'note', text: '受付 No.' + used.receipt }),
        el('p', { class: 'note', text: 'この画面では、ご優待は受け取れません。明日また使えます。' })
      ])], null, showList);
      return;
    }

    var clock = el('div', { class: 'clock', 'aria-live': 'off', text: hms(now()) });
    render(s.name, [el('div', { class: 'used green' }, [
      el('div', { class: 'check', 'aria-hidden': 'true', text: '✓' }),
      el('div', { class: 'title', text: '利用済み' }),
      el('div', { class: 'store', text: s.name }),
      el('div', { class: 'benefit', text: s.benefit }),
      el('div', { class: 'when', text: mdw(at) + ' ' + used.time + ' に利用' }),
      clock,
      el('div', { class: 'clocknote', text: 'いまの時刻（秒まで動きます）' }),
      el('div', { class: 'receipt', text: '受付 No.' + used.receipt }),
      el('p', { class: 'staff', text: 'お店の方へ：時計が動いていること、今日の日付と利用時刻を確認して、お渡しください。' })
    ])], null, showList);

    state.clockTimer = setInterval(function () {
      var n = now();
      clock.textContent = hms(n);
      if (n.getTime() >= greenUntil) {
        stopClock();
        used.green = false;
        showUsed(s, used);
      }
    }, 1000);
  }

  /* ---------- はじめ ---------- */

  // 「チャネル同意の簡略化」で、プロフィール（表示名）の許可が後回しになっているときは、許可の画面を1回だけ出す
  // （この画面には、LINE公式アカウントの友だち追加の選択肢も出る）。断られても、使えなくても先へ進む。
  // 本人確認とユーザーIDは、この許可がなくてもGASが行える
  function askProfilePermission() {
    var KEY = 'yutai_asked_profile';
    var asked = false;
    try { asked = sessionStorage.getItem(KEY) === '1'; } catch (e) { /* 使えない環境 */ }
    if (asked || !liff.permission || typeof liff.permission.query !== 'function') return Promise.resolve();
    try { sessionStorage.setItem(KEY, '1'); } catch (e) { /* 使えない環境 */ }
    var ask = new Promise(function (resolve) {
      try {
        liff.permission.query('profile').then(function (st) {
          if (st && st.state === 'prompt' && typeof liff.permission.requestAll === 'function') {
            return liff.permission.requestAll();
          }
        }).then(resolve, resolve);
      } catch (e) { resolve(); }
    });
    // 許可の画面が閉じられないままでも、30秒たったら先へ進む
    var limit = new Promise(function (resolve) { setTimeout(resolve, 30000); });
    return Promise.race([ask, limit]);
  }

  function start() {
    if (!CFG.liffId || CFG.liffId === '__LIFF_ID__' || !/^https:\/\//.test(String(CFG.api || ''))) { showMessage('準備中です', '設定が終わっていません。'); return; }
    showLoading();
    liff.init({ liffId: CFG.liffId }).then(function () {
      if (!liff.isInClient()) {
        showMessage('LINEアプリから開いてください', '子育て学校 ママの家のLINE公式アカウントのトーク画面で、メニューの「ご優待店」を押してください。',
          el('button', { class: 'btn', type: 'button', onclick: function () { location.href = 'https://miniapp.line.me/' + encodeURIComponent(CFG.liffId); } }, ['LINEで開く']));
        return;
      }
      if (!liff.isLoggedIn()) { liff.login(); return; }
      askProfilePermission().then(loadList);
    }).catch(function () {
      showMessage('開けませんでした', 'LINEのトーク画面のメニュー「ご優待店」から、開き直してください。');
    });
  }

  document.addEventListener('visibilitychange', function () {
    // しばらく閉じていた後は、最新の状態に読み直す（利用済み画面は除く）
    if (document.visibilityState === 'visible' && state.data && !state.clockTimer && !state.pending) {
      var age = Date.now() + state.offset - new Date(state.data.serverTime).getTime();
      if (age > 10 * 60000) loadList();
    }
  });

  start();
})();
