/* 한영 입트임 — Firebase(구글 로그인 · Firestore 텍스트 기록) 번들 진입점
 * korean-click-flow 프로젝트(무료 Spark)를 그대로 쓴다 → 말문클릭 관리자 화면이 같은 DB를 읽는다.
 * 빌드: korean-click-flow/node_modules/.bin/esbuild tools/koen-fb-entry.js --bundle --minify --format=iife --global-name=KoEnFBRaw --outfile=fb.js --target=es2019
 */
import { initializeApp, getApps } from 'firebase/app';
import {
  getAuth,
  setPersistence,
  browserLocalPersistence,
  onAuthStateChanged,
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  GoogleAuthProvider,
  signOut,
} from 'firebase/auth';
import {
  getFirestore,
  doc,
  setDoc,
  getDoc,
  addDoc,
  collection,
  query,
  where,
  limit,
  getDocs,
  serverTimestamp,
} from 'firebase/firestore';

let fbApp = null;
let fbAuth = null;
let fbDb = null;

function init(config) {
  fbApp = getApps().length ? getApps()[0] : initializeApp(config);
  fbAuth = getAuth(fbApp);
  fbDb = getFirestore(fbApp);
  try {
    setPersistence(fbAuth, browserLocalPersistence).catch(() => {});
  } catch (e) { /* noop */ }
  return true;
}

function onAuth(cb) {
  if (!fbAuth) return () => {};
  return onAuthStateChanged(fbAuth, (u) => {
    cb(u ? { uid: u.uid, email: u.email || '', displayName: u.displayName || '', photoURL: u.photoURL || '' } : null);
  });
}

async function signInGoogle() {
  if (!fbAuth) throw new Error('fb_not_init');
  const prov = new GoogleAuthProvider();
  prov.setCustomParameters({ prompt: 'select_account' });
  try {
    const cred = await signInWithPopup(fbAuth, prov);
    return { uid: cred.user.uid, email: cred.user.email || '' };
  } catch (e) {
    const code = (e && e.code) || '';
    if (code === 'auth/popup-blocked' || code === 'auth/operation-not-supported-in-this-environment' || code === 'auth/cancelled-popup-request') {
      await signInWithRedirect(fbAuth, prov);
      return { redirect: true };
    }
    throw e;
  }
}

async function settleRedirect() {
  try {
    if (!fbAuth) return null;
    const r = await getRedirectResult(fbAuth);
    return r && r.user ? { uid: r.user.uid, email: r.user.email || '' } : null;
  } catch (e) {
    return null;
  }
}

async function signOutNow() {
  if (!fbAuth) return true;
  await signOut(fbAuth);
  return true;
}

/** 사용자 프로필 문서 ko_en_speak_users/{uid} (이름·소속·이메일) */
async function saveProfile(uid, data) {
  if (!fbDb || !uid) throw new Error('fb_not_ready');
  const ref = doc(fbDb, 'ko_en_speak_users', uid);
  const payload = {
    owner_user_id: uid,
    name: String(data.name || '').slice(0, 40),
    org: String(data.org || '').slice(0, 40),
    email: String(data.email || '').slice(0, 120),
    updated_at: Date.now(),
  };
  if (!data.createdAt) payload.created_at = Date.now();
  await setDoc(ref, payload, { merge: true });
  return true;
}

async function getUser(uid) {
  if (!fbDb || !uid) return null;
  const snap = await getDoc(doc(fbDb, 'ko_en_speak_users', uid));
  return snap.exists() ? snap.data() : null;
}

/** 연습 기록 1건 저장 ko_en_speak_logs/{autoId} — 텍스트만 */
async function addLog(uid, log) {
  if (!fbDb || !uid) throw new Error('fb_not_ready');
  const ref = collection(fbDb, 'ko_en_speak_logs');
  const payload = {
    owner_user_id: uid,
    lid: String(log.lid || ''),
    date: String(log.date || ''),
    ts: Number(log.ts) || Date.now(),
    mode: String(log.mode || ''),
    original: String(log.original || '').slice(0, 500),
    corrected: String(log.corrected || '').slice(0, 500),
    diffParts: Array.isArray(log.diffParts) ? log.diffParts.slice(0, 80).map((p) => ({ text: String(p.text || '').slice(0, 120), err: !!p.err })) : [],
    hasError: !!log.hasError,
    tip: String(log.tip || '').slice(0, 200),
    source: String(log.source || ''),
  };
  const created = await addDoc(ref, payload);
  return created.id;
}

/** 내 기록 불러오기 (owner_user_id 동등 필터만 사용 — 복합 색인 불필요, 무료) */
async function loadLogs(uid, max) {
  if (!fbDb || !uid) return [];
  const q = query(collection(fbDb, 'ko_en_speak_logs'), where('owner_user_id', '==', uid), limit(Number(max) || 400));
  const snap = await getDocs(q);
  const out = [];
  snap.forEach((d) => out.push(Object.assign({ _id: d.id }, d.data())));
  out.sort((a, b) => (Number(a.ts) || 0) - (Number(b.ts) || 0));
  return out;
}

export const KoEnFB = {
  init, onAuth, signInGoogle, settleRedirect, signOutNow, saveProfile, getUser, addLog, loadLogs,
  serverTimestamp,
};
