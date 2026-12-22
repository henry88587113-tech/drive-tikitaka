/* 운전 티키타카 — 경량 방문·설치·활동 비콘 (playon-academy Firestore REST, Firebase SDK 없음)
 *
 * 기존 5대 사이트(siteVisitCounter · appInstallCounter · liveActivityTracker)와 같은 스키마를 쓴다.
 *  · site_visits/{site}          { today, todayDate, total, updated_at, from? } — 같은 기기 하루 1번
 *  · live_activity/{day}_{sid}_{site}_{event}_{routeHash} — 세션당 최대 20건 (이벤트: visit · start_click · install_click · share_click · leave)
 *  · app_installs/{site}_{deviceId} + app_stats/{site} 카운트 +1 — 같은 기기 1번 (method: appinstalled | standalone)
 *  · URL ?from= 유입 꼬리표(90일 기억)를 방문·활동·설치 문서에 from 필드로 함께 남긴다
 *
 * 안전장치 (기존 4개 사이트와 동일)
 *  · localhost · 127.0.0.1 에서는 안 보냄
 *  · QA 로봇 · 헤드리스 · 자동화(navigator.webdriver, HeadlessChrome/Playwright/Puppeteer UA) 제외
 *  · 주소에 qa=1·e2e=1·robot=1·exclude=1·me=1 이 있으면 제외 (me=1·exclude=1 은 이 기기를 계속 제외: localStorage bmn_exclude_visit=1)
 *  · 실패해도 조용히 무시 — 앱 동작·콘솔 오류 0
 */
(() => {
  'use strict';

  const FB = {
    projectId: 'playon-academy',
    apiKey: 'AIzaSyC9HzfiqS21HlJfK31lkr7YpIV4HLUTMqQ',
  };
  const SITE = 'drive_tikitaka';
  const VISIT_COLLECTION = 'site_visits';
  const ACTIVITY_COLLECTION = 'live_activity';
  const INSTALL_COLLECTION = 'app_installs';
  const STATS_COLLECTION = 'app_stats';
  const TOKEN_KEY = 'bmn_install_token_v1';        // 5대 사이트와 같은 익명 세션 키
  const VISIT_KEY = 'bmn_site_visit_day_v1_' + SITE;
  const DEVICE_KEY = 'bmn_device_id_v1';
  const COUNTED_KEY = 'bmn_install_counted_v1_' + SITE;
  const SID_KEY = 'bmn_act_sid_v1';
  const DONE_KEY = 'bmn_act_done_v1';
  const COUNT_KEY = 'bmn_act_count_v1';
  const FROM_KEY = 'dt_from_v1';
  const FROM_KEEP_MS = 90 * 24 * 60 * 60 * 1000;
  const EXCLUDE_KEY = 'bmn_exclude_visit';
  const EXCLUDE_UA_RE = /HeadlessChrome|Playwright|Puppeteer|bot|crawler|spider/i;
  const EXCLUDE_URL_RE = /(?:^|[?&#])(?:qa|e2e|robot|exclude|me)=1(?:&|$)/i;
  const OPT_OUT_URL_RE = /(?:^|[?&#])(?:exclude|me)=1(?:&|$)/i;
  const EVENTS = ['visit', 'start_click', 'install_click', 'share_click', 'leave'];
  const MAX_EVENTS_PER_SESSION = 20;
  const BASE = `projects/${FB.projectId}/databases/(default)/documents`;

  let tokenCache = null;
  let tokenExpiry = 0;
  let tokenPromise = null;
  let memoryDeviceId = '';
  let inFlightVisit = null;
  let inFlightInstall = null;

  function isLocal() {
    const h = typeof location !== 'undefined' ? location.hostname : '';
    return h === 'localhost' || h === '127.0.0.1' || h === '' || h.endsWith('.local');
  }

  function isAutomatedOrExcluded() {
    if (typeof location !== 'undefined') {
      try {
        const url = `${location.search || ''}&${location.hash || ''}`;
        if (EXCLUDE_URL_RE.test(url)) {
          if (OPT_OUT_URL_RE.test(url)) {
            try { localStorage.setItem(EXCLUDE_KEY, '1'); } catch (e) { /* 무시 */ }
          }
          return true;
        }
        if (isLocal()) return true;
      } catch (e) { /* 무시 */ }
    }
    if (typeof navigator !== 'undefined') {
      try {
        if (navigator.webdriver === true) return true;
        if (EXCLUDE_UA_RE.test(navigator.userAgent || '')) return true;
      } catch (e) { /* 무시 */ }
    }
    try {
      if (typeof localStorage !== 'undefined' && localStorage.getItem(EXCLUDE_KEY) === '1') return true;
    } catch (e) { /* 무시 */ }
    return false;
  }

  /* ── KST 날짜 ── */
  function kstDay(ms = Date.now()) {
    const d = new Date(ms + 9 * 60 * 60 * 1000);
    const p = (n) => (n < 10 ? '0' : '') + n;
    return d.getUTCFullYear() + '-' + p(d.getUTCMonth() + 1) + '-' + p(d.getUTCDate());
  }

  /* ── ?from= 유입 꼬리표 ── */
  function sanitizeFrom(v) {
    return String(v || '').trim().toLowerCase().replace(/[^a-z0-9._\-가-힣]/g, '').slice(0, 40);
  }
  function readFromUrl() {
    try {
      const sp = new URLSearchParams(location.search || '');
      let v = sp.get('from') || sp.get('ref') || '';
      const hash = location.hash || '';
      const qi = hash.indexOf('?');
      if (!v && qi >= 0) {
        const hs = new URLSearchParams(hash.slice(qi + 1));
        v = hs.get('from') || hs.get('ref') || '';
      }
      return sanitizeFrom(v);
    } catch (e) { return ''; }
  }
  function captureFrom() {
    const v = readFromUrl();
    if (!v) return getFrom();
    try { localStorage.setItem(FROM_KEY, JSON.stringify({ v, at: Date.now() })); } catch (e) { /* 무시 */ }
    return v;
  }
  function getFrom() {
    try {
      const saved = JSON.parse(localStorage.getItem(FROM_KEY) || 'null');
      if (saved && saved.v && Date.now() - Number(saved.at || 0) < FROM_KEEP_MS) return sanitizeFrom(saved.v);
    } catch (e) { /* 무시 */ }
    return '';
  }

  /* ── 기기 · 세션 ID ── */
  function randHex(n) {
    try {
      const buf = new Uint8Array(n);
      (window.crypto || window.msCrypto).getRandomValues(buf);
      return Array.prototype.map.call(buf, (b) => ('0' + b.toString(16)).slice(-2)).join('');
    } catch (e) {
      return String(Date.now().toString(16)) + Math.random().toString(16).slice(2, 2 + n * 2);
    }
  }
  function getDeviceId() {
    if (memoryDeviceId) return memoryDeviceId;
    try {
      let id = localStorage.getItem(DEVICE_KEY);
      if (!id) { id = 'd' + randHex(12); localStorage.setItem(DEVICE_KEY, id); }
      memoryDeviceId = id;
      return id;
    } catch (e) {
      memoryDeviceId = 'd' + randHex(12);
      return memoryDeviceId;
    }
  }
  function getSid() {
    try {
      const saved = sessionStorage.getItem(SID_KEY);
      if (saved && /^[a-z0-9]{6,32}$/.test(saved)) return saved;
    } catch (e) { /* 무시 */ }
    const sid = 's' + randHex(10);
    try { sessionStorage.setItem(SID_KEY, sid); } catch (e) { /* 무시 */ }
    return sid;
  }
  function deviceOf() {
    try {
      const ua = navigator.userAgent || '';
      if (/Android|iPhone|iPad|iPod|Windows Phone|Mobile/i.test(ua)) return 'mobile';
      if (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1) return 'mobile';
    } catch (e) { /* 무시 */ }
    return 'desktop';
  }
  function platformOf() {
    try {
      const ua = navigator.userAgent || '';
      const iOS = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
      if (iOS) return 'ios';
      if (/Android/i.test(ua)) return 'android';
      return 'desktop';
    } catch (e) { return 'desktop'; }
  }
  function isStandalone() {
    try {
      if (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) return true;
      if (window.matchMedia && window.matchMedia('(display-mode: fullscreen)').matches) return true;
      if (navigator.standalone === true) return true;
    } catch (e) { /* 무시 */ }
    return false;
  }

  /* ── Firestore REST ── */
  async function getIdToken() {
    if (tokenCache && Date.now() < tokenExpiry) return tokenCache;
    if (tokenPromise) return tokenPromise; // 동시에 여러 비콘이 불러도 익명 세션은 1번만 만든다
    tokenPromise = (async () => {
      try {
        const saved = JSON.parse(sessionStorage.getItem(TOKEN_KEY) || 'null');
        if (saved && saved.token && Date.now() < saved.exp) {
          tokenCache = saved.token; tokenExpiry = saved.exp; return tokenCache;
        }
      } catch (e) { /* 무시 */ }
      try {
        const res = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=${FB.apiKey}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ returnSecureToken: true }),
        });
        if (!res.ok) return '';
        const json = await res.json().catch(() => ({}));
        const token = json.idToken || '';
        if (token) {
          tokenCache = token;
          tokenExpiry = Date.now() + 50 * 60 * 1000;
          try { sessionStorage.setItem(TOKEN_KEY, JSON.stringify({ token, exp: tokenExpiry })); } catch (e) { /* 무시 */ }
        }
        return token;
      } catch (e) { return ''; }
    })().then((t) => { tokenPromise = null; return t; }, () => { tokenPromise = null; return ''; });
    return tokenPromise;
  }

  async function commit(writes) {
    const token = await getIdToken();
    if (!token) return { ok: false, error: 'no-session' };
    try {
      const res = await fetch(`https://firestore.googleapis.com/v1/${BASE}:commit?key=${FB.apiKey}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ writes }),
        keepalive: true,
      });
      if (res.ok) return { ok: true };
      if (res.status === 401 || res.status === 403) {
        tokenCache = null; tokenExpiry = 0;
        try { sessionStorage.removeItem(TOKEN_KEY); } catch (e) { /* 무시 */ }
      }
      return { ok: false, status: res.status, error: `HTTP ${res.status}` };
    } catch (e) {
      return { ok: false, error: 'network' };
    }
  }

  /* ── 방문 (site_visits/{site}) — 하루 1번 ── */
  function readNum(field) {
    return Number((field && (field.integerValue || field.doubleValue)) || 0) || 0;
  }
  function visitAlreadyToday(day) {
    try { return localStorage.getItem(VISIT_KEY) === day; } catch (e) { return false; }
  }
  function markVisitToday(day) {
    try { localStorage.setItem(VISIT_KEY, day); } catch (e) { /* 무시 */ }
  }
  async function sendVisit(day) {
    const token = await getIdToken();
    if (!token) return { ok: false, error: 'no-session' };
    const docName = `${BASE}/${VISIT_COLLECTION}/${SITE}`;
    const docUrl = `https://firestore.googleapis.com/v1/${docName}?key=${FB.apiKey}`;
    const from = captureFrom();
    for (let attempt = 0; attempt < 3; attempt += 1) {
      let doc = null;
      try {
        const cur = await fetch(docUrl + (attempt ? `&_=${Date.now()}` : ''), { cache: 'no-store' });
        if (cur.ok) doc = await cur.json().catch(() => null);
        else if (cur.status !== 404) return { ok: false, error: `read HTTP ${cur.status}` };
      } catch (e) { return { ok: false, error: 'network' }; }

      let write;
      if (!doc || !doc.fields) {
        const fields = {
          today: { integerValue: '1' },
          todayDate: { stringValue: day },
          total: { integerValue: '1' },
          updated_at: { timestampValue: new Date().toISOString() },
        };
        if (from) fields.from = { stringValue: from };
        write = { update: { name: docName, fields }, currentDocument: { exists: false } };
      } else {
        const f = doc.fields;
        const sameDay = (f.todayDate && f.todayDate.stringValue) === day;
        const fields = {
          today: { integerValue: String(sameDay ? readNum(f.today) + 1 : 1) },
          todayDate: { stringValue: day },
          total: { integerValue: String(readNum(f.total) + 1) },
          updated_at: { timestampValue: new Date().toISOString() },
        };
        const mask = ['today', 'todayDate', 'total', 'updated_at'];
        if (from) { fields.from = { stringValue: from }; mask.push('from'); }
        write = {
          update: { name: docName, fields },
          updateMask: { fieldPaths: mask },
          currentDocument: doc.updateTime ? { updateTime: doc.updateTime } : { exists: true },
        };
      }
      const out = await commit([write]);
      if (out.ok) return { ok: true };
      if (out.status === 409 || out.status === 400) continue;
      return out;
    }
    return { ok: false, error: 'conflict' };
  }
  async function countSiteVisit({ force = false } = {}) {
    if (typeof window === 'undefined' || isLocal()) return { ok: false, skipped: 'local' };
    if (isAutomatedOrExcluded()) return { ok: false, skipped: 'automated' };
    const day = kstDay();
    if (!force && visitAlreadyToday(day)) return { ok: false, skipped: 'already' };
    if (inFlightVisit) return inFlightVisit;
    inFlightVisit = sendVisit(day).then((out) => {
      if (out && out.ok) markVisitToday(day);
      inFlightVisit = null;
      return out;
    }, (e) => { inFlightVisit = null; return { ok: false, error: String((e && e.message) || e) }; });
    return inFlightVisit;
  }

  /* ── 실제 설치 완료 · 설치 앱 실행 (app_installs + app_stats) ── */
  function installAlreadyCounted() {
    try { return localStorage.getItem(COUNTED_KEY) === '1'; } catch (e) { return false; }
  }
  function markInstallCounted() {
    try { localStorage.setItem(COUNTED_KEY, '1'); } catch (e) { /* 무시 */ }
  }
  async function countAppInstall({ method = 'standalone' } = {}) {
    if (typeof window === 'undefined' || isLocal()) return { ok: false, skipped: 'local' };
    if (isAutomatedOrExcluded()) return { ok: false, skipped: 'automated' };
    if (installAlreadyCounted()) return { ok: false, skipped: 'already' };
    if (inFlightInstall) return inFlightInstall;
    const deviceId = getDeviceId();
    const docId = `${SITE}_${deviceId}`;
    const platform = platformOf();
    const from = captureFrom();
    inFlightInstall = (async () => {
      const token = await getIdToken();
      if (!token) return { ok: false, error: 'no-session' };
      const docFields = {
        site: { stringValue: SITE },
        site_label: { stringValue: '운전 티키타카' },
        device_id: { stringValue: deviceId },
        platform: { stringValue: platform },
        method: { stringValue: method },
        standalone: { booleanValue: isStandalone() },
        created_at: { timestampValue: new Date().toISOString() },
        ua: { stringValue: String(navigator.userAgent || '').slice(0, 300) },
        lang: { stringValue: String(navigator.language || '').slice(0, 20) },
      };
      if (from) docFields.from = { stringValue: from };
      const writes = [
        {
          update: { name: `${BASE}/${INSTALL_COLLECTION}/${docId}`, fields: docFields },
          currentDocument: { exists: false },
        },
        {
          transform: {
            document: `${BASE}/${STATS_COLLECTION}/${SITE}`,
            fieldTransforms: [
              { fieldPath: 'count', increment: { integerValue: '1' } },
              { fieldPath: platform, increment: { integerValue: '1' } },
              { fieldPath: 'updated_at', setToServerValue: 'REQUEST_TIME' },
            ],
          },
        },
      ];
      const out = await commit(writes);
      if (out.ok) return { ok: true, id: docId };
      if (out.status === 409) return { ok: true, id: docId, duplicate: true };
      return out;
    })().then((out) => {
      if (out && out.ok) markInstallCounted();
      inFlightInstall = null;
      return out;
    }, (e) => { inFlightInstall = null; return { ok: false, error: String((e && e.message) || e) }; });
    return inFlightInstall;
  }

  /* ── 실시간 활동 (live_activity) ── */
  function hash36(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i += 1) {
      h ^= str.charCodeAt(i);
      h = (h + ((h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24))) >>> 0;
    }
    return h.toString(36);
  }
  function currentRoute() {
    try { return (location.pathname || '/drive-tikitaka/').slice(-64); } catch (e) { return '/'; }
  }
  function doneList() {
    try { const arr = JSON.parse(sessionStorage.getItem(DONE_KEY) || '[]'); return Array.isArray(arr) ? arr : []; } catch (e) { return []; }
  }
  function markDone(key) {
    try {
      const arr = doneList();
      if (arr.indexOf(key) === -1) arr.push(key);
      sessionStorage.setItem(DONE_KEY, JSON.stringify(arr.slice(-80)));
    } catch (e) { /* 무시 */ }
  }
  function sentCount() { try { return Number(sessionStorage.getItem(COUNT_KEY) || 0) || 0; } catch (e) { return 0; } }
  function bumpSentCount() { try { sessionStorage.setItem(COUNT_KEY, String(sentCount() + 1)); } catch (e) { /* 무시 */ } }

  async function sendActivity(event, route) {
    const token = await getIdToken();
    if (!token) return { ok: false, error: 'no-session' };
    const day = kstDay();
    const sid = getSid();
    const docId = `${day}_${sid}_${SITE}_${event}_${hash36(route)}`;
    const from = captureFrom();
    const fields = {
      site: { stringValue: SITE },
      event: { stringValue: event },
      route: { stringValue: route },
      device: { stringValue: deviceOf() },
      sid: { stringValue: sid },
      day: { stringValue: day },
      siteDay: { stringValue: `${SITE}|${day}` },
      bucket: { stringValue: `${SITE}|${day}|${event}` },
    };
    if (from) fields.from = { stringValue: from };
    const write = {
      update: { name: `${BASE}/${ACTIVITY_COLLECTION}/${docId}`, fields },
      updateMask: { fieldPaths: Object.keys(fields) },
      updateTransforms: [{ fieldPath: 'ts', setToServerValue: 'REQUEST_TIME' }],
    };
    return commit([write]);
  }

  function track(event) {
    if (EVENTS.indexOf(event) === -1) return Promise.resolve({ ok: false, error: 'bad-event' });
    if (typeof window === 'undefined' || isLocal()) return Promise.resolve({ ok: false, skipped: 'local' });
    if (isAutomatedOrExcluded()) return Promise.resolve({ ok: false, skipped: 'automated' });
    const done = doneList();
    if (done.indexOf(event) !== -1) return Promise.resolve({ ok: false, skipped: 'already' });
    if (sentCount() >= MAX_EVENTS_PER_SESSION) return Promise.resolve({ ok: false, skipped: 'cap' });
    markDone(event);
    bumpSentCount();
    return sendActivity(event, currentRoute());
  }

  /* ── 설치 ── */
  const excluded = isAutomatedOrExcluded();
  if (!excluded) {
    const onReady = (fn, delay) => {
      if (document.readyState === 'complete') window.setTimeout(fn, delay);
      else window.addEventListener('load', () => window.setTimeout(fn, delay), { once: true });
    };
    onReady(() => {
      countSiteVisit().catch(() => ({}));
      track('visit').catch(() => ({}));
    }, 1600);
    if (isStandalone()) window.setTimeout(() => countAppInstall({ method: 'standalone' }).catch(() => ({})), 1200);
    window.addEventListener('appinstalled', () => { countAppInstall({ method: 'appinstalled' }).catch(() => ({})); });

    let leaveSent = false;
    const sendLeave = () => {
      if (leaveSent) return;
      leaveSent = true;
      track('leave').catch(() => ({}));
    };
    window.addEventListener('pagehide', sendLeave);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') sendLeave(); });
  }

  window.DriveBeacon = {
    site: SITE,
    excluded,
    from: captureFrom(),
    track: (event) => track(event),
    countSiteVisit: (opts) => countSiteVisit(opts),
    countAppInstall: (opts) => countAppInstall(opts),
    getState: () => ({
      site: SITE,
      excluded: isAutomatedOrExcluded(),
      from: getFrom(),
      standalone: isStandalone(),
      deviceId: getDeviceId(),
      sid: getSid(),
      sent: sentCount(),
      done: doneList(),
      visitCountedToday: visitAlreadyToday(kstDay()),
      installCounted: installAlreadyCounted(),
    }),
  };
})();
