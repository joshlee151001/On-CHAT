// 온챗 기능 전체 (원래 index.html 안에 있던 <script type="module">)
import { EMOTICONS } from "./emoticons.js?b=20261228a";
import { initializeApp } from "https://www.gstatic.com/firebasejs/13.1.0/firebase-app.js";
import {
  getAuth,
  signOut,
  onAuthStateChanged,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  sendEmailVerification,
  sendPasswordResetEmail,
  deleteUser,
  EmailAuthProvider,
  reauthenticateWithCredential,
  updatePassword,
  updateEmail,
} from "https://www.gstatic.com/firebasejs/13.1.0/firebase-auth.js";
import {
  getFirestore,
  doc,
  getDoc,
  setDoc,
  deleteDoc,
  collection,
  onSnapshot,
  serverTimestamp,
  updateDoc,
  query,
  where,
  orderBy,
  limitToLast,
  writeBatch,
  increment,
  getDocs,
  endBefore,
  startAfter,
  limit,
  arrayUnion,
  arrayRemove,
  disableNetwork,
  enableNetwork,
  deleteField,
  addDoc,
} from "https://www.gstatic.com/firebasejs/13.1.0/firebase-firestore.js";
import {
  getDatabase,
  ref as dbRef,
  onValue,
  set as dbSet,
  remove as dbRemove,
  push as dbPush,
  onDisconnect,
  serverTimestamp as rtdbNow,
  goOffline,
  goOnline,
} from "https://www.gstatic.com/firebasejs/13.1.0/firebase-database.js";

/* ================= Firebase 연결 ================= */
const firebaseConfig = {
  apiKey: "AIzaSyDtaB6Me_uGpgZaW6ca4p6NVk_TEbxO6IA",
  authDomain: "onchat-fc78e.firebaseapp.com",
  databaseURL: "https://onchat-fc78e-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "onchat-fc78e",
  storageBucket: "onchat-fc78e.firebasestorage.app",
  messagingSenderId: "939252436157",
  appId: "1:939252436157:web:d8a55283aa9c17fa6e3bd4",
  measurementId: "G-0B96XSHJK1",
};

// 👉 Cloudflare 알림 서버 주소 (예: "https://onchat-push.아이디.workers.dev"). 비어 있으면 앱 꺼진 알림은 꺼짐
const APP_VERSION = "2026.11.28a"; // 설정 맨 아래에 보임 (새 버전 받았는지 확인용)
// 사람들에게 보이는 버전: 코드를 업데이트할 때마다 여기 숫자를 올림 (작은 변경 = 끝자리, 새 기능 = 가운데)
// 제작자가 앱에서 정한 버전(official.appVersion)은 이것보다 높을 때만 보여요
const DEFAULT_SHOWN_VERSION = "V1.4.0";
function verNums(v) { return (String(v).match(/\d+/g) || []).slice(0, 4).map(Number); }
function pickVersion(saved) {
  const x = verNums(saved), y = verNums(DEFAULT_SHOWN_VERSION);
  for (let i = 0; i < 4; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0) ? saved : DEFAULT_SHOWN_VERSION;
  return DEFAULT_SHOWN_VERSION;
}
let shownVersion = DEFAULT_SHOWN_VERSION;
function renderShownVersion() {
  const v = document.getElementById("app-version");
  if (v) v.textContent = "OnChat " + shownVersion;
  const sub = document.getElementById("ver-row-sub");
  if (sub) sub.textContent = `지금: ${shownVersion} · 모든 사람 설정에 보여요`;
}
setTimeout(renderShownVersion, 0);
// 컴퓨터 "채팅방 여러 개 같이 보기": 옆 칸은 이 앱을 ?room=방&pane=1 로 한 번 더 띄운 창(iframe)이에요.
// 그 안에서는 채팅방 하나만 보여 주고, 알림·전화 받기·예약 보내기 같은 건 바깥 창만 해요 (두 번 울리거나 두 번 보내지 않게)
const PANE = new URLSearchParams(location.search).get("pane") === "1" && window.parent !== window;
if (PANE) document.documentElement.classList.add("pane-mode");
const PUSH_URL = "https://onchat.joshlee151001.workers.dev".replace(/\/$/, "");

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
// ⚠️ 폰 저장소(persistentLocalCache)는 쓰지 않아요: 2026-12-22 에 넣어 봤더니 어떤 폰(특히 아이폰)에서
// 저장소가 멈춰서 채팅방이 안 열리고(문자 안 옴·입력 안 됨) 컴퓨터 옆 칸도 안 떴음 → 예전처럼 메모리만
const db = getFirestore(app);
const rtdb = getDatabase(app); // 접속 중 / 입력 중 표시용

/* ================= 공통 도우미 ================= */
const $ = (id) => document.getElementById(id);

// 화면 상태
let myPhone = null;         // 내 번호
let me = null;              // 내 정보 { phone, nickname, ... }
let friends = [];           // 친구 목록 [{ phone, nickname, ... }]
let friendSet = new Set();  // 친구 번호 모음 (이미 친구인지 빠르게 확인)
let stopListeners = [];     // 로그아웃 때 실시간 감시 끄기용

// 채팅 상태
let rooms = [];             // 내 채팅방 목록
let currentRoom = null;     // 지금 열려 있는 채팅방 { id, type, members, lastRead, joinedAt, ... }
let roomMessages = [];      // 지금 방의 메시지들
let stopRoomListeners = []; // 방 나갈 때 실시간 감시 끄기용
const userCache = new Map(); // 번호 → 프로필 읽기 작업 (같은 사람 반복해서 안 읽게)
const userInfo = new Map();  // 번호 → 이미 읽어온 프로필 (화면 그릴 때 바로 꺼내 씀)

// 차단 / 알림 / 이전 대화 상태
let blocked = new Map();    // 지금 차단 중인 번호 → 차단한 시간
let blockRanges = new Map(); // 번호 → 차단했던 기간들 [{from, to}]
let allRooms = [];          // 차단한 1:1 방까지 포함한 전체 목록
let roomsLoaded = false;    // 처음 목록 불러올 땐 알림 안 띄움
let bdayChecked = false;    // 오늘 생일 확인을 했는지
const seenUnread = new Map(); // 방 → 마지막으로 본 안 읽음 수 (늘어나면 새 메시지)
const PAGE = 50;            // 한 번에 불러오는 메시지 수
let session = 0;           // 로그인할 때마다 +1 (로그아웃 뒤 늦게 도착한 응답 무시용)
let hasMore = false;
let loadingOlder = false;

function cacheUser(user) {
  userInfo.set(user.phone, user);
  userCache.set(user.phone, Promise.resolve(user));
}

function getUser(phone) {
  if (!userCache.has(phone)) {
    userCache.set(
      phone,
      getDoc(doc(db, "users", phone))
        .then((s) => {
          const user = s.exists() ? s.data() : { phone, nickname: "알 수 없음", photo: "" };
          userInfo.set(phone, user);
          return user;
        })
        .catch(() => {
          // 인터넷이 잠깐 끊겼을 때 등: 다음에 다시 읽어보게 기억 지우고 임시 이름으로
          userCache.delete(phone);
          return userInfo.get(phone) || { phone, nickname: formatPhone(phone), photo: "" };
        })
    );
  }
  return userCache.get(phone);
}

function userOf(phone) {
  if (phone === myPhone && me) return me;
  return withAlias(userInfo.get(phone) || { phone, nickname: formatPhone(phone), photo: "" });
}

// 내가 정한 친구 이름 (나한테만 보임)
let aliases = new Map(); // 번호 → 이름
function withAlias(user) {
  if (!user || user.phone === myPhone) return user;
  const alias = aliases.get(user.phone);
  return alias ? { ...user, nickname: alias, realNickname: user.realNickname || user.nickname } : user;
}

function nameOf(phone) {
  return userOf(phone).nickname;
}

function formatPhone(value) {
  const d = String(value).replace(/\D/g, "").slice(0, 11);
  if (d.length < 4) return d;
  if (d.length < 8) return `${d.slice(0, 3)}-${d.slice(3)}`;
  return `${d.slice(0, 3)}-${d.slice(3, 7)}-${d.slice(7)}`;
}

function onlyDigits(value) {
  return String(value).replace(/\D/g, "");
}

function isValidPhone(phone) {
  return /^01\d{8,9}$/.test(phone);
}

// 요소 만들기 (innerHTML 대신 써서 닉네임에 이상한 코드가 들어와도 안전)
// 폰(손가락 터치 화면)인지: 폰에선 Enter가 줄바꿈
function phoneKeyboard() {
  try {
    if (matchMedia("(hover: none) and (pointer: coarse)").matches) return true;
  } catch (e) { /* 옛 브라우저 */ }
  return /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

// 우리 앱이 만든 사진(data:image/... base64)만 허용 → 이상한 주소/스크립트 차단
const SAFE_IMAGE = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;
function safeImage(src) {
  return typeof src === "string" && SAFE_IMAGE.test(src) ? src : "";
}

// 프로필 테두리 (온코인으로 삼) [id, 이름, 가격, 테두리 색]
// 주의: 여기 목록 · css 의 .fr-○○ · firestore.rules 의 buy('f_○○', 가격) 와 frame 목록, 네 군데가 같아야 함
const FRAMES = [
  ["leaf", "새싹", 20],
  ["ice", "얼음", 25],
  ["rose", "장미", 25],
  ["xmas", "크리스마스", 30],
  ["gold", "황금", 35],
  ["rainbow", "무지개", 45],
];
const FRAME_IDS = new Set(FRAMES.map((f) => f[0]));
// 온코인으로 사는 배경 [id, 이름, 모양, 가격, 글씨 흰색?]  (id 는 coins.packs 의 키와 같음)
const SHOP_BGS = [
  ["b_candy", "사탕", "repeating-linear-gradient(135deg,#FFE3EC 0 18px,#FFF6D9 18px 36px,#DFF4FF 36px 54px)", 15, false],
  ["b_heart", "하트", "radial-gradient(circle at 30% 30%,#FF9DBB 0 3px,transparent 3.5px) 0 0/26px 26px,radial-gradient(circle at 70% 70%,#FFC2D4 0 2px,transparent 2.5px) 0 0/26px 26px,#FFF0F5", 20, false],
  ["b_snow", "눈 오는 밤", "radial-gradient(circle,#fff 0 1.6px,transparent 2px) 0 0/34px 34px,radial-gradient(circle,rgba(255,255,255,.7) 0 1.2px,transparent 1.6px) 17px 19px/34px 34px,linear-gradient(180deg,#152447,#3B5A8C)", 20, true],
  ["b_aurora", "오로라", "linear-gradient(160deg,#0B1D3A 0%,#145A6B 35%,#3BC9A0 55%,#7B5BD6 78%,#1A1140 100%)", 25, true],
  ["b_galaxy", "은하수", "radial-gradient(circle,#fff 0 1px,transparent 1.4px) 0 0/28px 28px,radial-gradient(circle,#FFE9A8 0 1.2px,transparent 1.6px) 13px 9px/44px 44px,linear-gradient(200deg,#2A0F4D,#12173F 55%,#3A1B5E)", 25, true],
];
function paintFrame(node, frame) {
  for (const c of [...node.classList]) if (c === "fr" || c.startsWith("fr-")) node.classList.remove(c);
  if (frame && FRAME_IDS.has(frame)) node.classList.add("fr", "fr-" + frame);
}
function paintAvatar(node, user) {
  paintFrame(node, user.frame);
  const photo = safeImage(user.photo);
  if (photo) {
    node.style.backgroundImage = `url("${photo}")`;
    node.textContent = "";
  } else {
    node.style.backgroundImage = "";
    node.textContent = (user.nickname || "?").charAt(0);
  }
}

function makeAvatar(user) {
  const a = el("div", "avatar");
  paintAvatar(a, user);
  return a;
}

function toast(text) {
  const t = el("div", "toast", text);
  $("app").appendChild(t);
  setTimeout(() => t.remove(), 1800);
}

// 전화번호 입력칸 자동 하이픈
for (const id of ["phone", "search-phone"]) {
  $(id).addEventListener("input", (e) => {
    e.target.value = formatPhone(e.target.value);
  });
}

/* ================= 사진 압축 ================= */
// 사진을 캔버스에 줄여 그린 뒤 JPEG 글자(data URL)로 바꿈
// Firestore 문서 하나는 1MB까지라서 maxBytes 아래로 맞춤
function compressImage(file, { maxSide, quality, maxBytes }) {
  return new Promise((resolve, reject) => {
    if (!file.type.startsWith("image/")) {
      reject(new Error("사진 파일이 아니에요"));
      return;
    }
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      let side = maxSide;
      let q = quality;
      for (let tries = 0; tries < 14; tries++) {
        const scale = Math.min(1, side / Math.max(img.width, img.height));
        const canvas = document.createElement("canvas");
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        const ctx = canvas.getContext("2d");
        ctx.fillStyle = "#fff"; // 투명 PNG 배경이 까맣게 되는 것 방지
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const data = canvas.toDataURL("image/jpeg", q);
        if (data.length <= maxBytes) {
          resolve(data);
          return;
        }
        // 너무 크면 화질/크기 줄여서 다시
        if (q > 0.5) q -= 0.1;
        else side = Math.round(side * 0.8);
      }
      reject(new Error("사진이 너무 커요"));
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("사진을 읽지 못했어요"));
    };
    img.src = url;
  });
}

/* ================= 다크모드 ================= */
const savedTheme = localStorage.getItem("onchat-theme");
if (savedTheme) document.documentElement.dataset.theme = savedTheme;

function isDark() {
  const t = document.documentElement.dataset.theme;
  if (t) return t === "dark";
  return window.matchMedia("(prefers-color-scheme: dark)").matches;
}

// 자동(아이폰 설정 따라가기) → 밝게 → 어둡게 → 자동…
function updateThemeSwitch() {
  const t = document.documentElement.dataset.theme || "auto";
  $("theme-value").textContent = { auto: "자동", light: "밝게", dark: "어둡게" }[t] + " ›";
  $("theme-sub").textContent = { auto: "아이폰 설정 따라가기 (밤엔 자동으로 어둡게)", light: "항상 밝은 화면", dark: "항상 어두운 화면" }[t];
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", isDark() ? "#1E1A16" : meta.dataset.light || meta.getAttribute("content"));
}

$("theme-row").addEventListener("click", () => {
  const cur = document.documentElement.dataset.theme || "auto";
  const next = { auto: "light", light: "dark", dark: "auto" }[cur];
  if (next === "auto") { delete document.documentElement.dataset.theme; localStorage.removeItem("onchat-theme"); }
  else { document.documentElement.dataset.theme = next; localStorage.setItem("onchat-theme", next); }
  updateThemeSwitch();
  toast({ auto: "🌗 자동: 아이폰 설정을 따라가요", light: "☀️ 항상 밝은 화면", dark: "🌙 항상 어두운 화면" }[next]);
});
(() => {
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.dataset.light = meta.getAttribute("content");
  window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", updateThemeSwitch);
})();
updateThemeSwitch();


/* ================= Face ID 잠금 (WebAuthn: 얼굴/지문은 폰 밖으로 안 나가요) ================= */
const LOCK_KEY = "onchat-lock";
const LOCK_DELAYS = [[0, "바로"], [60000, "1분 뒤"], [300000, "5분 뒤"], [1800000, "30분 뒤"]];
const b64u = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64u = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
function lockInfo() { try { return JSON.parse(localStorage.getItem(LOCK_KEY) || "null"); } catch (e) { return null; } }
let lockHiddenAt = 0;
let lockBusy = false;
function updateLockRows() {
  const info = lockInfo();
  $("lock-switch").classList.toggle("on", !!info);
  $("lock-time-row").classList.toggle("hidden", !info);
  if (info) $("lock-time").textContent = (LOCK_DELAYS.find((d) => d[0] === (info.delay || 0)) || LOCK_DELAYS[0])[1] + " ›";
}
async function faceCheck(info) {
  const cred = await navigator.credentials.get({
    publicKey: {
      challenge: crypto.getRandomValues(new Uint8Array(32)),
      allowCredentials: [{ type: "public-key", id: unb64u(info.id) }],
      userVerification: "required",
      timeout: 60000,
    },
  });
  return !!cred;
}
function showLock() {
  if (!lockInfo() || PANE) return; // 옆 칸은 바깥 창이 이미 잠금을 풀었으니 안 잠금
  $("lock-screen").classList.remove("hidden");
  $("lock-pw-form").classList.add("hidden");
  $("lock-pw-btn").classList.remove("hidden");
  $("lock-msg").textContent = "";
  setPresence();   // 잠겨 있는 동안엔 알림을 받아야 함
}
function hideLock() {
  $("lock-screen").classList.add("hidden");
  $("lock-pw").value = "";
  setPresence();
}
// 접속 정보 쓰는 함수가 아래쪽에 있어서, 아직 없을 때는 조용히 넘어감
function setPresence() {
  try { if (typeof setPresenceValue === "function") setPresenceValue(); } catch (e) { /* 괜찮음 */ }
}
async function tryFaceUnlock() {
  const info = lockInfo();
  if (!info) return hideLock();
  if (lockBusy) return;
  lockBusy = true;
  $("lock-msg").textContent = "";
  try {
    if (await faceCheck(info)) hideLock();
  } catch (e) {
    $("lock-msg").textContent = e && e.name === "NotAllowedError" ? "확인하지 못했어요. 다시 눌러 주세요" : "Face ID를 쓸 수 없어요. 비밀번호로 열어 주세요";
  } finally { lockBusy = false; }
}
$("lock-face").addEventListener("click", tryFaceUnlock);
$("lock-pw-btn").addEventListener("click", () => {
  $("lock-pw-form").classList.remove("hidden");
  $("lock-pw-btn").classList.add("hidden");
  setTimeout(() => $("lock-pw").focus(), 100);
});
$("lock-pw-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const user = auth.currentUser;
  const pw = $("lock-pw").value;
  if (!user || !user.email) { hideLock(); return; }
  try {
    await signInWithEmailAndPassword(auth, user.email, pw);
    hideLock();
  } catch (err) {
    $("lock-msg").textContent = "비밀번호가 맞지 않아요";
    $("lock-pw").value = "";
  }
});
$("lock-row").addEventListener("click", async () => {
  const info = lockInfo();
  if (info) {
    // 끌 때도 본인 확인 (동생이 몰래 못 끄게)
    try { if (!(await faceCheck(info))) return; } catch (e) { return toast("본인 확인을 하지 못했어요"); }
    localStorage.removeItem(LOCK_KEY);
    updateLockRows();
    return toast("🔓 Face ID 잠금을 껐어요");
  }
  try {
    if (!window.PublicKeyCredential || !(await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable())) {
      return toast("이 기기에서는 Face ID 잠금을 쓸 수 없어요");
    }
    const cred = await navigator.credentials.create({
      publicKey: {
        challenge: crypto.getRandomValues(new Uint8Array(32)),
        rp: { name: "OnChat" },
        user: { id: crypto.getRandomValues(new Uint8Array(16)), name: myPhone || "onchat", displayName: ((typeof userOf === "function" && userOf(myPhone)) || {}).nickname || "온챗" },
        pubKeyCredParams: [{ type: "public-key", alg: -7 }, { type: "public-key", alg: -257 }],
        authenticatorSelection: { authenticatorAttachment: "platform", userVerification: "required", residentKey: "discouraged" },
        timeout: 60000,
        attestation: "none",
      },
    });
    if (!cred) return;
    localStorage.setItem(LOCK_KEY, JSON.stringify({ id: b64u(cred.rawId), delay: 0, phone: myPhone }));
    updateLockRows();
    toast("🔒 Face ID 잠금을 켰어요. 다음에 열 때부터 확인해요");
  } catch (e) {
    toast(e && e.name === "NotAllowedError" ? "Face ID 등록을 취소했어요" : "Face ID를 켜지 못했어요");
  }
});
$("lock-time-row").addEventListener("click", () => {
  const info = lockInfo();
  if (!info) return;
  const i = LOCK_DELAYS.findIndex((d) => d[0] === (info.delay || 0));
  info.delay = LOCK_DELAYS[(i + 1) % LOCK_DELAYS.length][0];
  localStorage.setItem(LOCK_KEY, JSON.stringify(info));
  updateLockRows();
});
document.addEventListener("visibilitychange", () => {
  const info = lockInfo();
  if (!info) return;
  if (document.visibilityState === "hidden") lockHiddenAt = Date.now();
  else if (lockHiddenAt && Date.now() - lockHiddenAt >= (info.delay || 0) && !call) showLock();
});
updateLockRows();
if (lockInfo() && !PANE) { showLock(); setTimeout(tryFaceUnlock, 400); }
// 테스트·문제 확인용
window.__onchat = { get failedSends() { return failedSends; }, loadOutbox: () => loadOutbox(), flushOutbox: () => flushOutbox(), keepAwake: (on) => keepAwake(on), showLock: () => showLock() };


/* ================= 비밀번호 만들기 / 변경 ================= */
// 예전에 Gmail로 가입한 사람 → 전화번호 로그인용 비밀번호 만들기 (계정 주소를 전화번호 주소로 옮김)
// 전화번호로 가입한 사람 → 비밀번호 변경
const PHONE_DOMAIN = "@onchat-fc78e.firebaseapp.com";
function isGmailAccount() {
  const u = auth.currentUser;
  return !!(u && u.email && !u.email.endsWith(PHONE_DOMAIN));
}
function renderPwRow() {
  const g = isGmailAccount();
  $("pw-row-title").textContent = g ? "비밀번호 만들기" : "비밀번호 변경";
  $("pw-row-sub").textContent = g ? "Gmail 없이 전화번호로 로그인할 수 있어요" : "로그인할 때 쓰는 비밀번호";
}
function openPwModal() {
  const g = isGmailAccount();
  $("pw-form").reset();
  $("pw-msg").textContent = "";
  $("pw-title").textContent = g ? "비밀번호 만들기" : "비밀번호 변경";
  $("pw-desc").textContent = g
    ? "이제 Gmail 대신 전화번호 + 비밀번호로 로그인해요. 새 비밀번호를 만들면 다음부터는 전화번호로 들어오면 돼요. (친구·채팅은 그대로예요)"
    : "";
  $("pw-desc").classList.toggle("hidden", !g);
  $("pw-cur-label").textContent = g ? "지금 Gmail 로그인 비밀번호" : "지금 비밀번호";
  $("pw-save").textContent = g ? "비밀번호 만들기" : "바꾸기";
  $("pw-forgot").classList.toggle("hidden", !g);
  openModal("pw-modal");
  setTimeout(() => $("pw-cur").focus(), 100);
}
$("pw-row").addEventListener("click", openPwModal);

function pwError(err) {
  const code = err && err.code;
  if (["auth/invalid-credential", "auth/invalid-login-credentials", "auth/wrong-password"].includes(code)) return "지금 비밀번호가 맞지 않아요.";
  if (code === "auth/too-many-requests") return "너무 많이 시도했어요. 잠시 뒤에 다시 해 주세요.";
  if (code === "auth/weak-password") return "비밀번호를 6자 이상으로 해 주세요.";
  if (code === "auth/email-already-in-use") return "이 전화번호로 만든 계정이 따로 있어요. 그 계정으로 로그인해 주세요.";
  if (code === "auth/operation-not-allowed") return "관리자 설정이 필요해요. (Firebase → Authentication → 설정 → 이메일 열거 보호 끄기)";
  if (code === "auth/network-request-failed") return "인터넷 연결을 확인해 주세요.";
  return "바꾸지 못했어요. (" + (code || (err && err.message) || "오류") + ")";
}

$("pw-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const user = auth.currentUser;
  if (!user || !myPhone) return;
  const cur = $("pw-cur").value;
  const pw1 = $("pw-new").value;
  const pw2 = $("pw-new2").value;
  const msg = $("pw-msg");
  if (pw1.length < 6) { msg.textContent = "새 비밀번호는 6자 이상으로 해 주세요."; return $("pw-new").focus(); }
  if (pw1 !== pw2) { msg.textContent = "새 비밀번호가 서로 달라요."; return $("pw-new2").focus(); }
  const gmail = isGmailAccount();
  if (!gmail && pw1 === cur) { msg.textContent = "지금 비밀번호와 다르게 해 주세요."; return; }
  const btn = $("pw-save");
  const label = btn.textContent;
  btn.disabled = true;
  btn.textContent = "잠시만요...";
  msg.textContent = "";
  try {
    await reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email, cur));
    if (gmail) await updateEmail(user, phoneEmail(myPhone));
    await updatePassword(user, pw1);
    closeModal("pw-modal");
    renderPwRow();
    if (gmail) {
      alert("비밀번호를 만들었어요!\n\n다음부터는 '기존 프로필로 로그인'에서\n전화번호 " + formatPhone(myPhone) + " + 새 비밀번호로 들어오면 돼요.");
    } else {
      toast("🔑 비밀번호를 바꿨어요");
    }
  } catch (err) {
    console.warn(err);
    msg.textContent = pwError(err);
  } finally {
    btn.disabled = false;
    btn.textContent = label;
  }
});

$("pw-forgot").addEventListener("click", async () => {
  const user = auth.currentUser;
  if (!user || !isGmailAccount()) return;
  try {
    await sendPasswordResetEmail(auth, user.email, verifyUrl());
    $("pw-msg").textContent = "";
    toast("📧 " + user.email + "(으)로 비밀번호 재설정 메일을 보냈어요");
  } catch (err) {
    console.warn(err);
    $("pw-msg").textContent = pwError(err);
  }
});

// Gmail 계정이면 하루에 한 번 비밀번호 만들기 안내
function nudgeGmailPassword() {
  renderPwRow();
  if (!isGmailAccount()) return;
  const key = "onchat-pwnudge-" + auth.currentUser.uid;
  const today = new Date().toDateString();
  try { if (localStorage.getItem(key) === today) return; localStorage.setItem(key, today); } catch (e) { /* 괜찮음 */ }
  setTimeout(() => {
    if (!myPhone || document.querySelector(".overlay:not(.hidden)")) return;
    openPwModal();
  }, 1500);
}


/* ================= 제작자 ================= */
// 제작자 번호는 코드에 직접 쓰지 않고 SHA-256 값만 저장
const CREATOR_HASH = "36fb1385853887a7d2228a43a76194404e95794100bd21a8744623a034ac7702";
let creatorMode = false;
async function sha256Hex(text) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
async function checkCreator(phone) {
  let ok = false;
  try { ok = (await sha256Hex(phone)) === CREATOR_HASH; } catch (e) { ok = false; }
  if (phone !== myPhone) return;
  creatorMode = ok;
  $("creator-section").classList.toggle("hidden", !ok);
  if (ok) { startCreatorInbox(); startReports(); }
  renderOcRow();
  renderGiftTabs();
}

/* ================= 프로필 배경 공감 (스티커처럼 계속 쌓임) ================= */
// 누를 때마다 +1 → 친구 배경에 이모지 스티커가 쌓임 (무한)
// 많이 눌러도 저장은 잠깐 모았다가 한 번에 (Firestore 무료 쓰기 횟수 아끼기)
// 공감 이모지: 버튼은 하나 (기본 ❤️), 누르는 사람이 아래 중에서 골라 바꿀 수 있음
const LIKE_KINDS = [
  ["heart", "❤️"], ["like", "👍"], ["haha", "😆"], ["wow", "😮"], ["sad", "😢"],
  ["fire", "🔥"], ["star", "⭐"], ["clap", "👏"], ["party", "🎉"], ["ball", "⚾"],
  ["cool", "😎"], ["kiss", "😘"], ["crown", "👑"], ["flower", "🌸"], ["rainbow", "🌈"],
  ["hundred", "💯"], ["sparkle", "✨"], ["ghost", "👻"], ["cat", "🐱"], ["poop", "💩"],
];
const LIKE_KEY = "onchat-like-emo";
function myLikeKind() {
  let k = "heart";
  try { k = localStorage.getItem(LIKE_KEY) || "heart"; } catch (e) { /* 괜찮음 */ }
  return LIKE_EMOJI[k] ? k : "heart";
}
const LIKE_EMOJI = Object.fromEntries(LIKE_KINDS);
let likeTarget = null;   // 지금 보고 있는 프로필 번호
let likeDocs = [];       // [{ who, c: {heart: 3, ...}, at, nick }]
let likePending = {};    // 아직 저장 안 한 내 공감 {heart: 5}
let likePendingFor = null;
let likeFlushTimer = null;
let lastFly = 0;

function likeCountsOf(x) {
  if (x.c && typeof x.c === "object") return x.c;
  return x.e && LIKE_EMOJI[x.e] ? { [x.e]: 1 } : {}; // 예전 방식(한 개만) 호환
}
function likeTotals() {
  const t = {};
  for (const x of likeDocs) for (const [k, n] of Object.entries(likeCountsOf(x))) if (LIKE_EMOJI[k]) t[k] = (t[k] || 0) + (Number(n) || 0);
  return t;
}
function sumCounts(c) { return Object.values(c).reduce((a, b) => a + (Number(b) || 0), 0); }

async function flushLikes() {
  clearTimeout(likeFlushTimer);
  likeFlushTimer = null;
  const phone = likePendingFor;
  const add = likePending;
  likePending = {};
  if (!phone || !myPhone || !Object.keys(add).length) return;
  const c = {};
  for (const [k, n] of Object.entries(add)) c[k] = increment(n);
  try {
    await setDoc(doc(db, "users", phone, "likes", myPhone), { c, at: Date.now(), nick: ((me && me.nickname) || "").slice(0, 12) }, { merge: true });
  } catch (err) {
    console.warn(err);
    toast("공감을 저장하지 못했어요");
  }
}
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") flushLikes(); });

async function loadLikes(user, isMe) {
  if ($("like-picker")) $("like-picker").classList.add("hidden");
  if (likePendingFor && likePendingFor !== user.phone) await flushLikes();
  const phone = user.phone;
  likeTarget = phone;
  likeDocs = [];
  renderLikes(isMe);
  if (!phone || user.official) return;
  try {
    const snap = await getDocs(collection(db, "users", phone, "likes"));
    if (likeTarget !== phone) return;
    likeDocs = snap.docs.map((d) => ({ who: d.id, ...d.data() }));
    // 아직 저장 안 된 내 공감도 더해서 보여 줌
    if (likePendingFor === phone && Object.keys(likePending).length) {
      let mine = likeDocs.find((x) => x.who === myPhone);
      if (!mine) { mine = { who: myPhone, c: {} }; likeDocs.push(mine); }
      mine.c = { ...likeCountsOf(mine) };
      for (const [k, n] of Object.entries(likePending)) mine.c[k] = (mine.c[k] || 0) + n;
    }
    renderLikes(isMe);
  } catch (err) {
    console.warn(err);
  }
}

function renderLikes(isMe) {
  const user = profileShown;
  const official = !user || user.official;
  const totals = likeTotals();
  const total = sumCounts(totals);
  const chip = $("pv-likes");
  chip.replaceChildren();
  if (total > 0 && !official) {
    const top = LIKE_KINDS.filter(([k]) => totals[k]).sort((a, b) => totals[b[0]] - totals[a[0]]);
    for (const [k, e] of top.slice(0, 4)) chip.append(el("span", "", `${e} ${totals[k].toLocaleString()}`));
    if (top.length > 4) chip.append(el("span", "", `+${top.length - 4}`));
    if (isMe) chip.append(el("span", "", "›"));
  }
  chip.classList.toggle("hidden", official || total === 0);

  const bar = $("pv-react");
  const canReact = !official && !isMe && user && !blocked.has(user.phone);
  const mineBox = $("pv-mine");
  // 내 프로필: 받은 공감 + 누가 얼마나 눌렀는지 보기
  mineBox.classList.toggle("hidden", !(isMe && !official));
  if (isMe && !official) {
    mineBox.replaceChildren(el("span", "", total ? `받은 공감 ${total.toLocaleString()}번` : "아직 받은 공감이 없어요"));
    if (total) mineBox.append(el("b", "", "누가 눌렀는지 보기 ›"));
  }
  bar.classList.toggle("hidden", !canReact);
  if (!canReact) return;
  if (!$("like-main")) {
    const main = el("button", "like-main");
    main.id = "like-main";
    main.type = "button";
    main.append(el("span", "like-emo"), el("b"));
    main.addEventListener("click", () => addLike(main.dataset.k));
    const change = el("button", "like-change", "바꾸기 ▾");
    change.id = "like-change";
    change.type = "button";
    change.addEventListener("click", () => $("like-picker").classList.toggle("hidden"));
    const picker = el("div", "like-picker hidden");
    picker.id = "like-picker";
    picker.append(
      ...LIKE_KINDS.map(([k, e]) => {
        const b = el("button", "", e);
        b.type = "button";
        b.dataset.k = k;
        b.addEventListener("click", () => {
          try { localStorage.setItem(LIKE_KEY, k); } catch (err) { /* 괜찮음 */ }
          picker.classList.add("hidden");
          renderLikes(false);
        });
        return b;
      })
    );
    const mine = el("div", "like-mine");
    mine.id = "like-mine";
    bar.replaceChildren(main, change, mine, picker);
  }
  const myDoc = likeDocs.find((x) => x.who === myPhone);
  const myTotal = myDoc ? sumCounts(likeCountsOf(myDoc)) : 0;
  $("like-mine").textContent = `내가 누른 횟수 ${myTotal.toLocaleString()}번`;
  const k = myLikeKind();
  const main = $("like-main");
  main.dataset.k = k;
  main.setAttribute("aria-label", "공감 " + LIKE_EMOJI[k]);
  main.querySelector(".like-emo").textContent = LIKE_EMOJI[k];
  const n = totals[k] || 0;
  main.querySelector("b").textContent = n ? (n > 9999 ? Math.floor(n / 1000) + "k" : String(n)) : "";
  for (const b of $("like-picker").children) b.classList.toggle("on", b.dataset.k === k);
}

function flyLike(e) {
  const now = Date.now();
  if (now - lastFly < 90) return; // 너무 빨리 누르면 날아가는 건 조금만
  lastFly = now;
  const layer = $("pv-float");
  const s = el("span", "", e);
  s.style.left = 15 + Math.random() * 70 + "%";
  s.style.fontSize = 30 + Math.random() * 20 + "px";
  layer.append(s);
  setTimeout(() => s.remove(), 1500);
}

function addLike(kind) {
  const user = profileShown;
  if (!user || user.official || !myPhone || user.phone === myPhone || !LIKE_EMOJI[kind]) return;
  if (likePendingFor !== user.phone) { flushLikes(); likePendingFor = user.phone; }
  likePending[kind] = (likePending[kind] || 0) + 1;
  let mine = likeDocs.find((x) => x.who === myPhone);
  if (!mine) { mine = { who: myPhone, c: {}, nick: (me && me.nickname) || "" }; likeDocs.push(mine); }
  mine.c = { ...likeCountsOf(mine) };
  mine.c[kind] = (mine.c[kind] || 0) + 1;
  mine.at = Date.now();
  renderLikes(false);
  flyLike(LIKE_EMOJI[kind]);
  const btn = $("like-main");
  if (btn) { btn.classList.remove("pop"); void btn.offsetWidth; btn.classList.add("pop"); }
  if (!likeFlushTimer) likeFlushTimer = setTimeout(flushLikes, 1500);
}

function openLikesList() {
  if (!profileIsMe || likeDocs.length === 0) return;
  $("likes-title").textContent = "배경 공감";
  const list = $("likes-list");
  const sorted = [...likeDocs].sort((a, b) => sumCounts(likeCountsOf(b)) - sumCounts(likeCountsOf(a)));
  list.replaceChildren(
    ...sorted.map((x) => {
      const u = userInfo.has(x.who) ? userOf(x.who) : { phone: x.who, nickname: x.nick || formatPhone(x.who), photo: "" };
      const row = el("div", "pick-row");
      const c = likeCountsOf(x);
      const detail = LIKE_KINDS.filter(([k]) => c[k]).sort((a, b) => c[b[0]] - c[a[0]]).map(([k, e]) => `${e}${Number(c[k]).toLocaleString()}`).join(" ");
      const name = el("div", "name");
      name.append(u.nickname, el("div", "note", detail));
      row.append(makeAvatar(u), name, el("span", "likes-total", `${sumCounts(c).toLocaleString()}번`));
      return row;
    })
  );
  openModal("likes-modal");
}
$("pv-likes").addEventListener("click", openLikesList);
$("pv-mine").addEventListener("click", openLikesList);

/* ================= 온챗 공식 채팅 (010-onchat) ================= */
const OC_ID = "onchat";
const OC_DEFAULT = { nickname: "온챗", statusMessage: "온챗 공식 채팅이에요 💬", photo: "", bg: "preset:logo", youtube: "https://www.youtube.com/@On-CHAT" };
// 유튜브 주소만 허용 (이상한 링크 막기)
function safeYoutube(url) {
  const u = String(url || "").trim();
  return /^https:\/\/(www\.|m\.)?youtube\.com\/[^\s"'<>]+$|^https:\/\/youtu\.be\/[^\s"'<>]+$/.test(u) ? u : "";
}
function openYoutube() {
  const url = safeYoutube(ocUser().youtube) || OC_DEFAULT.youtube;
  window.open(url, "_blank", "noopener");
}
let ocProfile = { ...OC_DEFAULT };
let ocNotices = [];        // 공지 [{id, text, at}]
let ocMeta = null;         // support/{내번호} (안 읽은 답장 수 등)
let ocMsgs = [];           // 지금 열린 대화
let ocInbox = [];          // 제작자: 문의 목록
let ocMode = null;         // null(닫힘) | "user" | "inbox" | "thread" | "notice"
let ocThread = null;       // 제작자가 보고 있는 사람 번호
let ocStopMsgs = null;
let ocStopInbox = null;

function ocUser() {
  return { ...OC_DEFAULT, ...ocProfile, phone: OC_ID, official: true };
}
function ocSeenKey() { return "onchat-oc-seen-" + myPhone; }
function ocSeenAt() { try { return Number(localStorage.getItem(ocSeenKey()) || 0); } catch (e) { return 0; } }
function ocNewNotices() {
  const seen = ocSeenAt();
  return ocNotices.filter((n) => n.at > seen).length;
}
function ocUnread() {
  if (creatorMode) return ocInbox.reduce((s, t) => s + (t.creatorUnread || 0), 0);
  return ocNewNotices() + ((ocMeta && ocMeta.userUnread) || 0);
}

function startOfficial(phone) {
  const stops = [];
  stops.push(onSnapshot(doc(db, "official", OC_ID), (snap) => {
    ocProfile = snap.exists() ? { ...OC_DEFAULT, ...snap.data() } : { ...OC_DEFAULT };
    shownVersion = pickVersion(snap.exists() && typeof snap.data().appVersion === "string" ? snap.data().appVersion.trim().slice(0, 20) : "");
    renderShownVersion();
    renderOcRow();
    renderOcHead();
  }, (err) => console.warn(err)));
  stops.push(onSnapshot(query(collection(db, "notices"), orderBy("at"), limitToLast(30)), (snap) => {
    const before = ocNotices.length ? ocNotices[ocNotices.length - 1].at : 0;
    ocNotices = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    const last = ocNotices[ocNotices.length - 1];
    if (before && last && last.at > before && ocMode !== "user" && ocMode !== "notice") toast("📢 온챗 공지: " + String(last.text || "").slice(0, 30));
    if (ocMode === "user" || ocMode === "notice") { markOcSeen(); renderOcList(); }
    renderOcRow();
  }, (err) => console.warn(err)));
  let metaFirst = true;
  stops.push(onSnapshot(doc(db, "support", phone), (snap) => {
    const prev = metaFirst ? Infinity : (ocMeta && ocMeta.userUnread) || 0;
    metaFirst = false;
    ocMeta = snap.exists() ? snap.data() : null;
    const now = (ocMeta && ocMeta.userUnread) || 0;
    if (now > prev && ocMode !== "user" && ocMeta.lastFrom === OC_ID) toast("💬 온챗: " + String(ocMeta.lastText || "").slice(0, 30));
    if (ocMode === "user" && now > 0) clearOcUnread("userUnread", phone);
    renderOcRow();
  }, (err) => console.warn(err)));
  checkCreator(phone);
  return () => {
    stops.forEach((f) => f());
    if (ocStopInbox) ocStopInbox();
    if (reportsStop) { reportsStop(); reportsStop = null; reports = []; }
    flushStats();
    feedPosts = []; feedAt = 0; viewPost = null;
    ocStopInbox = null;
    closeOc();
    creatorMode = false;
    ocInbox = [];
    ocNotices = [];
    ocMeta = null;
    $("creator-section").classList.add("hidden");
    stopAutoClicker(true);
  };
}

function startCreatorInbox() {
  if (ocStopInbox) return;
  let first = true;
  ocStopInbox = onSnapshot(query(collection(db, "support"), orderBy("lastAt"), limitToLast(100)), (snap) => {
    const prev = first ? Infinity : ocInbox.reduce((s, t) => s + (t.creatorUnread || 0), 0);
    first = false;
    const fresh = snap.docs.map((d) => ({ phone: d.id, ...d.data() })).reverse();
    const temp = ocMode === "thread" && !fresh.some((t) => t.phone === ocThread) ? ocInbox.filter((t) => t.phone === ocThread) : [];
    ocInbox = [...temp, ...fresh];
    const now = ocInbox.reduce((s, t) => s + (t.creatorUnread || 0), 0);
    if (now > prev && ocMode !== "inbox" && ocMode !== "thread") toast("📮 온챗에 새 문의가 왔어요");
    // 보고 있는 대화에 새 문의가 오면 바로 읽음
    if (ocMode === "thread") {
      const open = ocInbox.find((t) => t.phone === ocThread);
      if (open && open.creatorUnread > 0) { open.creatorUnread = 0; clearOcUnread("creatorUnread", ocThread); }
    }
    if (ocMode === "inbox") renderOcList();
    renderOcRow();
  }, (err) => console.warn(err));
}

function renderOcRow() {
  const row = $("oc-row");
  if (!myPhone) { row.classList.add("hidden"); return; }
  const q = ($("room-search").value || "").trim().toLowerCase();
  const u = ocUser();
  row.classList.toggle("hidden", !!q && !(u.nickname + " 온챗 onchat").toLowerCase().includes(q));
  let lastText = u.statusMessage || "";
  let lastAt = 0;
  if (creatorMode) {
    const t = ocInbox[0];
    if (t) { lastText = `${t.nickname || formatPhone(t.phone)}: ${t.lastText || ""}`; lastAt = t.lastAt || 0; }
    else lastText = "아직 문의가 없어요";
  } else {
    const n = ocNotices[ocNotices.length - 1];
    if (n) { lastText = "📢 " + n.text; lastAt = n.at; }
    if (ocMeta && ocMeta.lastAt > lastAt) { lastText = ocMeta.lastText || ""; lastAt = ocMeta.lastAt; }
  }
  const info = el("div", "info");
  const name = el("div", "name");
  name.append(u.nickname, el("span", "oc-check", "✓"));
  info.append(name, el("div", "last", String(lastText).replace(/\s+/g, " ")));
  const side = el("div", "side");
  side.append(el("div", "time", lastAt ? formatListTime(lastAt) : ""));
  const unread = ocUnread();
  if (unread > 0) side.append(el("div", "badge", unread > 99 ? "99+" : String(unread)));
  const av = makeAvatar(u);
  av.addEventListener("click", (e) => { e.stopPropagation(); openProfile(ocUser(), false); });
  row.replaceChildren(av, info, side);
  row.onclick = () => openOc();
}
$("room-search").addEventListener("input", renderOcRow);

function renderOcHead() {
  const u = ocUser();
  paintAvatar($("oc-head-avatar"), u);
  if (!ocMode) return;
  let title = u.nickname, sub = "010-onchat · 공식 채팅";
  if (ocMode === "inbox") sub = "제작자 모드 · 문의함";
  if (ocMode === "notice") { title = "📢 공지 보내기"; sub = "모든 사람에게 보여요"; }
  if (ocMode === "thread") {
    const t = ocInbox.find((x) => x.phone === ocThread);
    title = (t && t.nickname) || formatPhone(ocThread);
    sub = formatPhone(ocThread) + " · 온챗으로 답장해요";
  }
  $("oc-title").textContent = title;
  $("oc-sub").textContent = sub;
  $("oc-form").classList.toggle("hidden", ocMode === "inbox");
  applyBan(); // 글쓰기 칸 안내문 + 정지 알림
}

function markOcSeen() {
  const last = ocNotices[ocNotices.length - 1];
  if (!last) return;
  try { localStorage.setItem(ocSeenKey(), String(Math.max(ocSeenAt(), last.at))); } catch (e) { /* 괜찮음 */ }
}
function clearOcUnread(field, phone) {
  setDoc(doc(db, "support", phone), { [field]: 0 }, { merge: true }).catch((e) => console.warn(e));
}

function openOc() {
  if (creatorMode) setOcMode("inbox");
  else setOcMode("user");
}
function setOcMode(mode, phone) {
  if (ocStopMsgs) { ocStopMsgs(); ocStopMsgs = null; }
  ocMode = mode;
  ocThread = phone || null;
  ocMsgs = [];
  $("oc-text").value = ""; // 다른 사람/공지로 잘못 보내지 않게 쓰던 글 비우기
  $("oc-text").style.height = "";
  $("oc-screen").classList.remove("hidden");
  renderOcHead();
  applyBan();
  renderOcList();
  const who = mode === "user" ? myPhone : mode === "thread" ? phone : null;
  if (mode === "user" || mode === "notice") markOcSeen();
  if (who) {
    ocStopMsgs = onSnapshot(query(collection(db, "support", who, "messages"), orderBy("at"), limitToLast(200)), (snap) => {
      ocMsgs = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      renderOcList(true);
    }, (err) => console.warn(err));
    if (mode === "user" && ocMeta && ocMeta.userUnread) clearOcUnread("userUnread", myPhone);
    if (mode === "thread") {
      const t = ocInbox.find((x) => x.phone === phone);
      if (t && t.creatorUnread) clearOcUnread("creatorUnread", phone);
    }
  }
  renderOcRow();
  if (mode !== "inbox") setTimeout(() => { const l = $("oc-list"); l.scrollTop = l.scrollHeight; }, 50);
}
function closeOc() {
  if (ocStopMsgs) { ocStopMsgs(); ocStopMsgs = null; }
  ocMode = null;
  ocThread = null;
  ocMsgs = [];
  $("oc-ban").classList.add("hidden");
  $("oc-screen").classList.add("hidden");
  $("oc-form").reset();
  renderOcRow();
}
$("oc-back").addEventListener("click", () => {
  ocInbox = ocInbox.filter((t) => t.lastAt); // 보내지 않고 나온 새 대화는 목록에서 빼기
  if (creatorMode && (ocMode === "thread" || ocMode === "notice")) setOcMode("inbox");
  else closeOc();
});
$("oc-head-avatar").addEventListener("click", () => openProfile(ocUser(), false));

function ocBubble(m, mine, opts = {}) {
  const row = el("div", "msg first " + (mine ? "mine" : "other") + (opts.notice ? " oc-notice" : ""));
  const body = el("div", "body");
  if (!mine) {
    const av = opts.avatarUser ? makeAvatar(opts.avatarUser) : makeAvatar(ocUser());
    row.append(av);
    body.append(el("div", "sender", opts.sender || ocUser().nickname));
  }
  const line = el("div", "line");
  const b = el("div", "bubble");
  if (opts.notice) b.append(el("span", "tag", "📢 공지"));
  b.append(String(m.text || ""));
  const meta = el("div", "meta");
  meta.append(el("span", "", formatTime(m.at)));
  line.append(b, meta);
  body.append(line);
  row.append(body);
  if (opts.onLong) {
    let t = null;
    b.addEventListener("contextmenu", (e) => { e.preventDefault(); opts.onLong(); });
    b.addEventListener("touchstart", () => { t = setTimeout(opts.onLong, 550); }, { passive: true });
    b.addEventListener("touchend", () => clearTimeout(t));
    b.addEventListener("touchmove", () => clearTimeout(t), { passive: true });
  }
  return row;
}

function renderOcList(keepBottom) {
  const list = $("oc-list");
  if (!ocMode) return;
  const atBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 80;
  const nodes = [];
  if (ocMode === "inbox") {
    const nr = el("div", "oc-inbox-row notice-row");
    const nav = el("div", "avatar", "✏️");
    const ni = el("div", "info");
    ni.append(el("div", "name", "메시지 보내기"), el("div", "last", "모두에게(공지) 또는 한 명에게만"));
    nr.append(nav, ni);
    nr.addEventListener("click", openOcSend);
    nodes.push(nr, el("div", "section-title", "받은 문의"));
    if (ocInbox.length === 0) nodes.push(el("p", "oc-empty", "아직 온 문의가 없어요."));
    for (const t of ocInbox) {
      const r = el("div", "oc-inbox-row");
      const u = userInfo.has(t.phone) ? userOf(t.phone) : { phone: t.phone, nickname: t.nickname || formatPhone(t.phone), photo: "" };
      const info = el("div", "info");
      info.append(el("div", "name", t.nickname || u.nickname), el("div", "last", (t.lastFrom === OC_ID ? "나: " : "") + (t.lastText || "")));
      const side = el("div", "side");
      side.append(el("div", "time", t.lastAt ? formatListTime(t.lastAt) : ""));
      if (t.creatorUnread > 0) side.append(el("div", "badge", String(t.creatorUnread)));
      r.append(makeAvatar(u), info, side);
      r.addEventListener("click", () => setOcMode("thread", t.phone));
      nodes.push(r);
    }
    list.replaceChildren(...nodes);
    return;
  }
  if (ocMode === "notice") {
    if (ocNotices.length === 0) nodes.push(el("p", "oc-empty", "아직 보낸 공지가 없어요.\n아래에 쓰면 모든 사람의 온챗 채팅에 보여요."));
    for (const n of ocNotices) nodes.push(ocBubble(n, true, { onLong: () => deleteNotice(n) }));
  } else if (ocMode === "user") {
    const items = [
      ...ocNotices.map((n) => ({ ...n, _notice: true })),
      ...ocMsgs,
    ].sort((a, b) => (a.at || 0) - (b.at || 0));
    if (banActive(myBan)) nodes.push(el("p", "oc-empty", "🚫 계정이 정지됐어요.\n" + (myBan.reason ? "사유: " + myBan.reason + "\n" : "") + (myBan.until === 0 ? "기간: 영구" : "풀리는 때: " + new Date(myBan.until).toLocaleString("ko-KR", { month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit" })) + "\n할 말이 있으면 아래에 써 주세요."));
    if (items.length === 0 && !banActive(myBan)) nodes.push(el("p", "oc-empty", "안녕하세요! 온챗 공식 채팅이에요 👋\n궁금한 점이나 바라는 기능을 보내 주세요."));
    for (const m of items) {
      if (m._notice) nodes.push(ocBubble(m, false, { notice: true }));
      else nodes.push(ocBubble(m, m.from !== OC_ID));
    }
  } else if (ocMode === "thread") {
    const t = ocInbox.find((x) => x.phone === ocThread);
    const u = userInfo.has(ocThread) ? userOf(ocThread) : { phone: ocThread, nickname: (t && t.nickname) || formatPhone(ocThread), photo: "" };
    if (ocMsgs.length === 0) nodes.push(el("p", "oc-empty", `${u.nickname}님에게만 보이는 메시지를 보내요.\n아래에 쓰면 온챗 이름으로 보내져요.`));
    for (const m of ocMsgs) {
      if (m.from === OC_ID) nodes.push(ocBubble(m, true));
      else nodes.push(ocBubble(m, false, { avatarUser: u, sender: u.nickname }));
    }
  }
  list.replaceChildren(...nodes);
  if (keepBottom || atBottom) list.scrollTop = list.scrollHeight;
}

async function deleteNotice(n) {
  if (!creatorMode || !confirm("이 공지를 지울까요?")) return;
  try { await deleteDoc(doc(db, "notices", n.id)); toast("공지를 지웠어요"); } catch (err) { console.warn(err); toast("지우지 못했어요"); }
}

$("oc-text").addEventListener("input", (e) => {
  const t = e.target;
  t.style.height = "";
  t.style.height = Math.min(t.scrollHeight, 110) + "px";
});
$("oc-text").addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing && e.keyCode !== 229 && !phoneKeyboard()) {
    e.preventDefault();
    $("oc-form").requestSubmit();
  }
});
$("oc-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const text = $("oc-text").value.trim().slice(0, 2000);
  if (!text || !myPhone || !ocMode) return;
  $("oc-text").value = "";
  $("oc-text").style.height = "";
  const at = Date.now();
  try {
    if (ocMode === "notice") {
      if (!creatorMode) return;
      await setDoc(doc(collection(db, "notices")), { text, at });
    } else if (ocMode === "user") {
      const batch = writeBatch(db);
      batch.set(doc(collection(db, "support", myPhone, "messages")), { from: myPhone, text, at });
      batch.set(doc(db, "support", myPhone), {
        phone: myPhone, nickname: ((me && me.nickname) || "").slice(0, 12),
        lastText: text.slice(0, 100), lastAt: at, lastFrom: myPhone, creatorUnread: increment(1),
      }, { merge: true });
      await batch.commit();
    } else if (ocMode === "thread" && creatorMode) {
      const batch = writeBatch(db);
      batch.set(doc(collection(db, "support", ocThread, "messages")), { from: OC_ID, text, at });
      const t = ocInbox.find((x) => x.phone === ocThread);
      const extra = { phone: ocThread };
      if (t && t.nickname) extra.nickname = String(t.nickname).slice(0, 12);
      batch.set(doc(db, "support", ocThread), {
        ...extra, lastText: text.slice(0, 100), lastAt: at, lastFrom: OC_ID, userUnread: increment(1), creatorUnread: 0,
      }, { merge: true });
      await batch.commit();
    }
  } catch (err) {
    console.warn(err);
    $("oc-text").value = text;
    toast(navigator.onLine === false ? "📶 인터넷이 없어서 못 보냈어요" : "보내지 못했어요");
  }
});


/* ---------- 온챗팀으로 보내기: 모두에게 / 한 명에게만 (제작자) ---------- */
function setOcsTab(one) {
  $("ocs-all").classList.toggle("on", !one);
  $("ocs-one").classList.toggle("on", one);
  $("ocs-all-box").classList.toggle("hidden", one);
  $("ocs-one-box").classList.toggle("hidden", !one);
  if (one) setTimeout(() => $("ocs-nick").focus(), 50);
}
function openOcSend() {
  if (!creatorMode) return;
  $("ocs-nick").value = "";
  $("ocs-results").replaceChildren();
  setOcsTab(false);
  openModal("oc-send-modal");
}
$("ocs-all").addEventListener("click", () => setOcsTab(false));
$("ocs-one").addEventListener("click", () => setOcsTab(true));
$("ocs-go-notice").addEventListener("click", () => { closeModal("oc-send-modal"); setOcMode("notice"); });
$("ocs-one-box").addEventListener("submit", async (e) => {
  e.preventDefault();
  const nick = $("ocs-nick").value.trim();
  const box = $("ocs-results");
  if (!nick) return $("ocs-nick").focus();
  box.replaceChildren(el("p", "oc-help", "찾는 중..."));
  try {
    const snap = await getDocs(query(collection(db, "users"), where("nickname", "==", nick), limit(20)));
    const found = snap.docs.map((d) => ({ phone: d.id, ...d.data() })).filter((u) => u.uid);
    if (found.length === 0) {
      box.replaceChildren(el("p", "oc-help", `'${nick}' 닉네임을 쓰는 사람이 없어요. (띄어쓰기·대소문자까지 똑같이)`));
      return;
    }
    box.replaceChildren(
      ...found.map((u) => {
        const row = el("div", "pick-row");
        const name = el("div", "name");
        name.append(u.nickname, el("div", "note", formatPhone(u.phone)));
        row.append(makeAvatar(u), name, el("span", "setting-value", "›"));
        row.addEventListener("click", async () => {
          closeModal("oc-send-modal");
          // 처음 보내는 사람이면 목록에 이름이 보이도록 기본 정보만 만들어 둠
          if (!ocInbox.some((t) => t.phone === u.phone)) {
            ocInbox = [{ phone: u.phone, nickname: u.nickname }, ...ocInbox];
          }
          setOcMode("thread", u.phone);
        });
        return row;
      })
    );
  } catch (err) {
    console.warn(err);
    box.replaceChildren(el("p", "oc-help", "찾지 못했어요. Firestore 규칙을 확인해 주세요."));
  }
});


/* ---------- 선물 이모티콘 ---------- */
// gifts/{번호} = { packs: { yagu: true } } — 제작자만 씀
let giftPacks = {};
function ownsPack(id) {
  // 제작자 선물(gifts) 또는 온코인으로 산 것(coins.packs)
  return !!(creatorMode || giftPacks[id] || (myCoins.packs && myCoins.packs[id]));
}
// 이모티콘 말고 선물할 수 있는 기능 (gifts/{번호}.packs 에 같이 들어가요)
const GIFT_TOOLS = { autoclick: { name: "🖱️ 오토클리커", emoji: "🖱️", desc: "정한 곳을 자동으로 계속 눌러요" } };
function canAutoClick() { return !!(creatorMode || giftPacks.autoclick); }
function giftName(id) { return (EMOTICONS[id] && EMOTICONS[id].name) || (GIFT_TOOLS[id] && GIFT_TOOLS[id].name) || id; }
function renderGiftTabs() {
  // 선물받은 오토클리커: 설정에 줄이 생기고, 선물을 거두면 바로 꺼져요
  const acRow = $("ac-user-row");
  if (acRow) acRow.classList.toggle("hidden", creatorMode || !giftPacks.autoclick);
  if (!canAutoClick() && $("ac-panel")) stopAutoClicker(true);
  for (const [id, pack] of Object.entries(EMOTICONS)) {
    if (!pack.gift) continue;
    const tab = $("emo-tab-" + id);
    if (tab) tab.classList.toggle("hidden", !ownsPack(id));
  }
  if (!$("emo-panel").classList.contains("hidden")) renderEmoGrid();
}
function startGifts(phone) {
  let first = true;
  const stop = onSnapshot(doc(db, "gifts", phone), (snap) => {
    const next = (snap.exists() && snap.data().packs) || {};
    if (!first) {
      for (const id of Object.keys(next)) {
        if (next[id] && !giftPacks[id] && EMOTICONS[id]) toast(`🎁 ${EMOTICONS[id].name} 이모티콘을 선물받았어요!`);
        if (next[id] && !giftPacks[id] && GIFT_TOOLS[id]) toast(`🎁 ${GIFT_TOOLS[id].name} 기능을 선물받았어요! 설정 → 앱에서 쓸 수 있어요`);
      }
    }
    first = false;
    giftPacks = next;
    renderGiftTabs();
  }, (err) => console.warn(err));
  return () => { stop(); giftPacks = {}; renderGiftTabs(); };
}

function giftPackId() { return $("gift-pack").value || "yagu"; }
function paintGiftPreview() {
  const id = giftPackId();
  const pack = EMOTICONS[id];
  if (GIFT_TOOLS[id]) {
    const big = el("div", "gift-tool", GIFT_TOOLS[id].emoji);
    $("gift-preview").replaceChildren(big, el("p", "oc-help", GIFT_TOOLS[id].desc));
    $("gift-results").replaceChildren();
    return;
  }
  if (!pack) return;
  $("gift-preview").replaceChildren(...Object.keys(pack.items).slice(0, 8).map((k) => emoticonImg(id + "/" + k)));
  $("gift-results").replaceChildren();
}
function openGift(preset) {
  if (!creatorMode) return;
  const sel = $("gift-pack");
  if (!sel.childElementCount) {
    for (const [id, pack] of Object.entries(EMOTICONS)) {
      if (!pack.gift) continue;
      const o = document.createElement("option");
      o.value = id;
      o.textContent = pack.name + (PACK_PRICE[id] ? ` (상점 🪙 ${PACK_PRICE[id]})` : "");
      sel.append(o);
    }
    for (const [id, t] of Object.entries(GIFT_TOOLS)) {
      const o = document.createElement("option");
      o.value = id;
      o.textContent = t.name + " (기능)";
      sel.append(o);
    }
    sel.addEventListener("change", paintGiftPreview);
  }
  // 설정의 "오토클리커 선물하기" 로 열면 오토클리커가 골라진 채로
  if (typeof preset === "string" && [...sel.options].some((o) => o.value === preset)) sel.value = preset;
  $("gift-title").textContent = typeof preset === "string" && GIFT_TOOLS[preset] ? `🎁 ${GIFT_TOOLS[preset].name} 선물하기` : "🎁 선물하기";
  paintGiftPreview();
  $("gift-nick").value = "";
  openModal("gift-modal");
  setTimeout(() => $("gift-nick").focus(), 80);
}
$("gift-row").addEventListener("click", () => openGift());
$("gift-ac-row").addEventListener("click", () => openGift("autoclick"));

async function setGift(u, on, row) {
  try {
    const at = Date.now();
    const id = giftPackId();
    const nm = giftName(id);
    const batch = writeBatch(db);
    batch.set(doc(db, "gifts", u.phone), { packs: { [id]: on }, at }, { merge: true });
    if (on) {
      const text = GIFT_TOOLS[id]
        ? `🎁 ${u.nickname}님에게 ${nm} 기능을 선물했어요! 설정 → 앱 → ${nm} 에서 쓸 수 있어요.`
        : `🎁 ${u.nickname}님에게 ${nm} 이모티콘을 선물했어요! 채팅에서 이모티콘 버튼을 눌러 보세요.`;
      batch.set(doc(collection(db, "support", u.phone, "messages")), { from: OC_ID, text, at });
      batch.set(doc(db, "support", u.phone), {
        phone: u.phone, nickname: String(u.nickname || "").slice(0, 12),
        lastText: text.slice(0, 100), lastAt: at, lastFrom: OC_ID, userUnread: increment(1),
      }, { merge: true });
    }
    await batch.commit();
    toast(on ? `🎁 ${u.nickname}님에게 선물했어요` : "선물을 취소했어요");
    renderGiftRow(row, u, on);
  } catch (err) {
    console.warn(err);
    toast("선물하지 못했어요 (Firestore 규칙 확인)");
  }
}
function renderGiftRow(row, u, has) {
  const name = el("div", "name");
  name.append(u.nickname, el("div", "note", formatPhone(u.phone)));
  const side = [];
  if (u.phone === myPhone) side.push(el("span", "gift-got", "제작자 (이미 있음)"));
  else if (has) {
    side.push(el("span", "gift-got", "받음 ✓"));
    const undo = el("button", "btn sm ghost", "취소");
    undo.type = "button";
    undo.addEventListener("click", () => { if (confirm(`${u.nickname}님의 선물을 취소할까요?`)) setGift(u, false, row); });
    side.push(undo);
  } else {
    const give = el("button", "btn sm", "🎁 선물하기");
    give.type = "button";
    give.addEventListener("click", () => setGift(u, true, row));
    side.push(give);
  }
  row.replaceChildren(makeAvatar(u), name, ...side);
}
$("gift-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const nick = $("gift-nick").value.trim();
  const box = $("gift-results");
  if (!nick) return $("gift-nick").focus();
  box.replaceChildren(el("p", "oc-help", "찾는 중..."));
  try {
    const snap = await getDocs(query(collection(db, "users"), where("nickname", "==", nick), limit(20)));
    const found = snap.docs.map((d) => ({ phone: d.id, ...d.data() })).filter((u) => u.uid);
    if (!found.length) {
      box.replaceChildren(el("p", "oc-help", `'${nick}' 닉네임을 쓰는 사람이 없어요. (띄어쓰기까지 똑같이)`));
      return;
    }
    const rows = await Promise.all(found.map(async (u) => {
      let has = false;
      try {
        const g = await getDoc(doc(db, "gifts", u.phone));
        has = !!(g.exists() && g.data().packs && g.data().packs[giftPackId()]);
      } catch (err) { console.warn(err); }
      const row = el("div", "pick-row");
      renderGiftRow(row, u, has);
      return row;
    }));
    box.replaceChildren(...rows);
  } catch (err) {
    console.warn(err);
    box.replaceChildren(el("p", "oc-help", "찾지 못했어요. Firestore 규칙을 확인해 주세요."));
  }
});


/* ---------- 온코인 ---------- */
// coins/{번호} = { n: 코인 개수, streak: 연속 출석, lastAt: 마지막 출석(서버 시각), packs: { yagu: true } }
const PACK_PRICE = { yagu: 55, xmas: 75, soccer: 120 };
const SPECIAL = { soccer: "✨ 특별" };   // 상점에서 금색으로 눈에 띄게 보여요
for (const [id, , price] of FRAMES) PACK_PRICE["f_" + id] = price;        // 프로필 테두리
for (const [id, , , price] of SHOP_BGS) PACK_PRICE[id] = price;            // 채팅방 배경
function shopItemName(id) {
  if (EMOTICONS[id]) return EMOTICONS[id].name + " 이모티콘";
  const f = FRAMES.find((x) => "f_" + x[0] === id);
  if (f) return f[1] + " 테두리";
  const b = SHOP_BGS.find((x) => x[0] === id);
  return b ? b[1] + " 배경" : id;
}
// 출석은 "날짜"가 바뀌면 다시 할 수 있어요 (한국 시간 기준, 밤 12시에 넘어가요)
// 빠뜨린 날의 코인은 나중에 못 받고, 하루라도 빠지면 연속은 1일부터 다시 시작해요
function kstDay(ms) {
  const d = new Date(ms + 9 * 3600000);
  return d.getUTCFullYear() * 10000 + (d.getUTCMonth() + 1) * 100 + d.getUTCDate();
}
let myCoins = { n: 0, streak: 0, lastAt: 0, packs: {} };

// 보너스: 3일마다 +2, 7일마다 +5, 30일마다 +20 (규칙 파일에도 똑같이 있어요)
function coinGain(streak) {
  return 1 + (streak % 3 === 0 ? 2 : 0) + (streak % 7 === 0 ? 15 : 0) + (streak % 30 === 0 ? 50 : 0);
}
function gainWhy(streak) {
  const w = [];
  if (streak % 30 === 0) w.push("🎁 30일 상자 +50");
  if (streak % 7 === 0) w.push("🎁 일주일 상자 +15");
  if (streak % 3 === 0) w.push("3일 +2");
  return w.length ? " (" + w.join(" · ") + ")" : "";
}
function coinRef(phone) { return doc(db, "coins", phone); }
function canCheckIn() { return !myCoins.lastAt || kstDay(myCoins.lastAt) !== kstDay(Date.now()); }
function nextStreak() {
  // 어제 출석했으면 연속 +1, 아니면 1일부터 다시
  return myCoins.lastAt && kstDay(myCoins.lastAt) === kstDay(Date.now() - 86400000) ? (myCoins.streak || 0) + 1 : 1;
}
function waitText() {
  const d = new Date(Date.now() + 9 * 3600000);
  const left = 86400000 - (d.getUTCHours() * 3600000 + d.getUTCMinutes() * 60000 + d.getUTCSeconds() * 1000);
  const h = Math.floor(left / 3600000), m = Math.ceil((left % 3600000) / 60000);
  return h ? `${h}시간 ${m}분 뒤` : `${m}분 뒤`;
}
function shopOpen() { return !$("tab-shop").classList.contains("hidden"); }
function paintCoin() {
  // 출석 안 했으면 상점 탭에 빨간 점
  $("shop-tab-badge").textContent = "!";
  $("shop-tab-badge").classList.toggle("hidden", !myPhone || !canCheckIn());
  if (shopOpen()) renderShop();
}
let shopFrameSeen = "";
setInterval(() => { // 테두리를 끼고 빼면 상점 버튼(끼기/빼기)도 바로 바뀌게
  const f = (me && me.frame) || "";
  if (f !== shopFrameSeen) { shopFrameSeen = f; if (shopOpen()) renderShop(); }
  checkFirstBonus();
}, 500);
function startCoins(phone) {
  const stop = onSnapshot(coinRef(phone), (snap) => {
    // estimate: 출석 직후 서버 시각이 아직 안 정해진 순간에도 "방금 출석함"으로 보이게
    const d = snap.exists() ? snap.data({ serverTimestamps: "estimate" }) : null;
    const before = myCoins.n;
    myCoins = {
      n: (d && d.n) || 0,
      streak: (d && d.streak) || 0,
      lastAt: tsMillis(d && d.lastAt),
      packs: (d && d.packs) || {},
      first: (d && d.first) || {},
      inviter: (d && d.inviter) || "",
      done: (d && d.done) || {},
      loaded: true,
    };
    // 친구가 코인을 보내 줬을 때
    if (d && d.got && d.got.from !== myPhone && myCoins.n > before && tsMillis(d.got.at) > Date.now() - 20000) {
      toast(`🪙 ${nameOf(d.got.from)}님이 ${d.got.amt}코인을 선물했어요!`);
    }
    paintCoin();
    renderGiftTabs();
  }, (err) => console.warn(err));
  return () => {
    stop();
    myCoins = { n: 0, streak: 0, lastAt: 0, packs: {} };
    paintCoin();
    renderGiftTabs();
  };
}

async function checkIn(btn) {
  if (!myPhone || !canCheckIn()) return;
  const streak = nextStreak();
  const got = coinGain(streak);
  btn.disabled = true;
  try {
    const ref = coinRef(myPhone);
    const snap = await getDoc(ref);
    if (!snap.exists()) await setDoc(ref, { n: 0, streak: 0, packs: {} });
    await updateDoc(ref, { n: increment(got), streak, lastAt: serverTimestamp() });
    toast(streak % 7 === 0 ? `🎁 ${streak}일 개근 상자를 열었어요! 🪙 +${got}` : `📅 ${streak}일 연속 출석! 🪙 +${got}${gainWhy(streak)}`);
    if (got >= 5) confetti();
  } catch (err) {
    console.warn(err);
    toast("출석하지 못했어요 (Firestore 규칙 확인)");
  }
  btn.disabled = false;
}

async function buyPack(id, btn) {
  const price = PACK_PRICE[id];
  const name = shopItemName(id);
  if (!price || ownsPack(id)) return;
  if ((myCoins.n || 0) < price) return toast(`🪙 ${price - (myCoins.n || 0)}코인이 더 필요해요`);
  if (!confirm(`${name}을(를) ${price}코인에 살까요?\n내 코인: ${myCoins.n} → ${myCoins.n - price}`)) return;
  btn.disabled = true;
  try {
    const ref = coinRef(myPhone);
    const snap = await getDoc(ref);
    if (!snap.exists()) await setDoc(ref, { n: 0, streak: 0, packs: {} });
    await updateDoc(ref, { n: increment(-price), ["packs." + id]: true });
    toast(`🎉 ${name}을(를) 샀어요!`);
    confetti();
  } catch (err) {
    console.warn(err);
    toast("사지 못했어요 (코인이 부족하거나 Firestore 규칙 확인)");
  }
  btn.disabled = false;
}
// 테두리 끼기 / 빼기 (프로필에 저장돼서 친구들에게도 보임)
async function setFrame(id) {
  if (!myPhone) return;
  if (id && !ownsPack("f_" + id)) return;
  try {
    await updateDoc(doc(db, "users", myPhone), { frame: id || "" });
    toast(id ? "✨ 테두리를 꼈어요" : "테두리를 뺐어요");
  } catch (err) {
    console.warn(err);
    toast("바꾸지 못했어요 (Firestore 규칙 확인)");
  }
}
function buyButton(id) {
  const price = PACK_PRICE[id];
  const b = el("button", "btn", (myCoins.n || 0) >= price ? "사기" : `${price - (myCoins.n || 0)}코인 부족`);
  b.type = "button";
  b.disabled = (myCoins.n || 0) < price;
  b.addEventListener("click", () => buyPack(id, b));
  return b;
}
function renderShop() {
  const box = $("coin-box");
  box.replaceChildren(el("div", "big", "🪙 " + (myCoins.n || 0)), el("div", "sub", "내 온코인"));
  if (canCheckIn()) {
    const s = nextStreak();
    const b = el("button", "btn", `📅 출석하기 🪙 +${coinGain(s)}${gainWhy(s)}`);
    b.type = "button";
    b.style.marginTop = "10px";
    b.addEventListener("click", () => checkIn(b));
    box.append(b);
  } else {
    box.append(el("div", "streak", `🔥 연속 ${myCoins.streak || 0}일 · 오늘 출석 끝! 내일 또 와요 (${waitText()})`));
  }

  const list = $("shop-list");
  const rows = [el("p", "oc-help", "출석은 하루에 한 번! 3일마다 +2, 🎁 일주일마다 +15, 🎁 30일마다 +50코인을 더 줘요. 하루라도 빠지면 연속은 1일부터 다시 시작하고, 빠뜨린 날 코인은 나중에 못 받아요.")];
  rows.push(el("h4", "shop-h", "💰 코인 모으는 법"));
  const earn = el("div", "earn-list");
  const line = (done, text, amt, note) => {
    const r = el("div", "earn" + (done ? " done" : ""));
    const t = el("span", "t");
    t.append((done ? "✅ " : "") + text, el("small", "", note));
    r.append(t, el("span", "a", done ? "받음" : "🪙 +" + amt));
    return r;
  };
  earn.append(line(false, "친구를 온챗에 데려오기", INVITE_COIN, "여러 번 받을 수 있어요 · 친구가 아래 칸에 내 닉네임을 쓰면 들어와요"));
  earn.append(line(invitedAlready(), "나를 데려온 친구 쓰기", INVITE_COIN, "한 번만 · 둘 다 받아요"));
  if (reviewOn) earn.append(line(gotFirst("review"), "⭐ 리뷰 쓰기 (별점 + 10글자 이상)", REVIEW_COIN, "한 번만 · 아래 이벤트에서"));
  for (const [k, [label, amt]] of Object.entries(FIRST)) earn.append(line(gotFirst(k), label, amt, "한 번만"));
  { const found = Object.keys(EGGS).filter((k) => gotFirst(k)).length;
    earn.append(line(found === Object.keys(EGGS).length, `🥚 숨은 업적 찾기 (${found}/${Object.keys(EGGS).length})`, "?", "온챗 어딘가에 숨어 있어요 · 무엇인지는 비밀! 찾을 때마다 코인")); }
  if (!invitedAlready()) {
    const b = el("button", "btn sm", "🎁 초대한 친구 쓰기");
    b.type = "button";
    b.addEventListener("click", openInvite);
    earn.append(b);
  }
  rows.push(earn);
  rows.push(el("h4", "shop-h", "🎉 이벤트"));
  const evBox = el("div", "event-list");
  evBox.id = "event-list";
  rows.push(evBox);
  rows.push(...ugcShopRows());
  ugcLoadLists().then((ok) => { if (ok && shopOpen()) renderShop(); });
  rows.push(el("h4", "shop-h", "😀 이모티콘"));
  // 특별 묶음을 맨 위로
  const packs = Object.entries(EMOTICONS).filter(([id, p]) => p.gift && PACK_PRICE[id]);
  packs.sort((a, b) => (SPECIAL[b[0]] ? 1 : 0) - (SPECIAL[a[0]] ? 1 : 0));
  for (const [id, pack] of packs) {
    const item = el("div", "shop-item" + (SPECIAL[id] ? " special" : ""));
    const head = el("div", "head");
    head.append(el("span", "nm", pack.name));
    if (SPECIAL[id]) head.append(el("span", "tag", SPECIAL[id]));
    head.append(el("span", "price", "🪙 " + PACK_PRICE[id]));
    const strip = el("div", "strip");
    strip.replaceChildren(...Object.keys(pack.items).slice(0, 4).map((k) => emoticonImg(id + "/" + k)));
    item.append(head, strip);
    if (ownsPack(id)) {
      item.append(el("div", "have", creatorMode ? "제작자는 다 쓸 수 있어요 ✓" : "이미 가지고 있어요 ✓"));
    } else {
      item.append(buyButton(id));
    }
    rows.push(item);
  }

  // 프로필 테두리: 사면 "끼기", 낀 것은 "빼기"
  rows.push(el("h4", "shop-h", "✨ 프로필 테두리"), el("p", "oc-help", "내 프로필 사진에 테두리가 생겨요. 친구들에게도 보여요."));
  const grid = el("div", "shop-grid");
  const mine = (me && me.frame) || "";
  for (const [id, name, price] of FRAMES) {
    const cell = el("div", "shop-cell");
    const av = makeAvatar({ ...(me || { nickname: "나" }), frame: id });
    cell.append(av, el("div", "nm", name));
    if (ownsPack("f_" + id)) {
      const b = el("button", "btn sm" + (mine === id ? " ghost" : ""), mine === id ? "빼기" : "끼기");
      b.type = "button";
      b.addEventListener("click", () => setFrame(mine === id ? "" : id));
      cell.append(b);
    } else {
      cell.append(el("div", "price", "🪙 " + price), buyButton("f_" + id));
    }
    grid.append(cell);
  }
  rows.push(grid);

  // 채팅방 배경: 사면 채팅방 메뉴 → 배경에서 고름
  rows.push(el("h4", "shop-h", "🎨 채팅방 배경"), el("p", "oc-help", "산 배경은 채팅방 메뉴 → 배경에서 고를 수 있어요. 나에게만 보여요."));
  const grid2 = el("div", "shop-grid");
  for (const [id, name, css, price, white] of SHOP_BGS) {
    const cell = el("div", "shop-cell");
    const tile = el("div", "bg-tile", "안녕!");
    tile.style.background = css;
    if (white) tile.style.color = "#fff";
    cell.append(tile, el("div", "nm", name));
    if (ownsPack(id)) cell.append(el("div", "have", "가짐 ✓"));
    else cell.append(el("div", "price", "🪙 " + price), buyButton(id));
    grid2.append(cell);
  }
  rows.push(grid2);
  list.replaceChildren(...rows);
}
setInterval(() => { if (myPhone) paintCoin(); }, 60000); // "다음 출석 ○시간 뒤" 글씨를 1분마다 새로

/* 친구에게 코인 선물 (내 코인이 그만큼 깎여요) */
let coinGiftTo = null;
function openCoinGift(user) {
  if (!myPhone || !user || !user.phone || user.phone === myPhone) return;
  coinGiftTo = user;
  $("coin-gift-who").textContent = creatorMode
    ? `${user.nickname}님에게 줘요 · 제작자는 무한대로 줄 수 있어요. 마이너스(예: -50)를 넣으면 뺏어요`
    : `${user.nickname}님에게 보내요 · 내 코인 🪙 ${myCoins.n || 0} (보낸 만큼 내 코인이 줄어요)`;
  $("coin-amount").max = creatorMode ? "1000000" : "50";
  $("coin-amount").min = creatorMode ? "-1000000" : "1";
  $("coin-amount").value = creatorMode ? "100" : String(Math.max(1, Math.min(5, myCoins.n || 1)));
  $("coin-gift-msg").textContent = "";
  openModal("coin-gift-modal");
}
$("coin-gift-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const msg = $("coin-gift-msg");
  const amt = Math.floor(Number($("coin-amount").value) || 0);
  if (!coinGiftTo) return;
  if (creatorMode && amt === 0) return void (msg.textContent = "0은 넣을 수 없어요.");
  if (!creatorMode && amt < 1) return void (msg.textContent = "1코인부터 보낼 수 있어요.");
  if (creatorMode) {
    msg.textContent = "주는 중...";
    await giveCoins(coinGiftTo, amt, null);
    closeModal("coin-gift-modal");
    return;
  }
  if (amt > 50) return void (msg.textContent = "한 번에 1~50코인만 보낼 수 있어요.");
  if ((myCoins.n || 0) < amt) return void (msg.textContent = `내 코인이 ${amt - (myCoins.n || 0)}개 부족해요.`);
  msg.textContent = "보내는 중...";
  try {
    const to = coinGiftTo.phone;
    const batch = writeBatch(db);
    const mine = coinRef(myPhone);
    if (!(await getDoc(mine)).exists()) await setDoc(mine, { n: 0, streak: 0, packs: {} });
    batch.update(mine, { n: increment(-amt), gave: { to, amt, at: serverTimestamp() } });
    batch.set(coinRef(to), { n: increment(amt), got: { from: myPhone, amt, at: serverTimestamp() } }, { merge: true });
    await batch.commit();
    closeModal("coin-gift-modal");
    toast(`🪙 ${coinGiftTo.nickname}님에게 ${amt}코인을 선물했어요`);
  } catch (err) {
    console.warn(err);
    msg.textContent = "보내지 못했어요. 코인이 모자라거나 Firestore 규칙을 확인해 주세요.";
  }
});


/* 제작자: 온코인 무한대로 주기 (내 코인은 안 깎임) */
async function giveCoins(u, amt, row) {
  if (!creatorMode) return;
  try {
    const at = Date.now();
    const batch = writeBatch(db);
    const ref = coinRef(u.phone);
    if (!(await getDoc(ref)).exists()) await setDoc(ref, { n: 0, streak: 0, packs: {} });
    batch.set(ref, { n: increment(amt), got: { from: myPhone, amt, at: serverTimestamp() } }, { merge: true });
    const text = amt >= 0
      ? `🪙 온챗에서 ${u.nickname}님에게 온코인 ${amt}개를 드렸어요! 설정 → 이모티콘 상점에서 확인해 보세요.`
      : `🪙 ${u.nickname}님의 온코인 ${-amt}개를 거두어 갔어요.`;
    batch.set(doc(collection(db, "support", u.phone, "messages")), { from: OC_ID, text, at });
    batch.set(doc(db, "support", u.phone), {
      phone: u.phone, nickname: String(u.nickname || "").slice(0, 12),
      lastText: text.slice(0, 100), lastAt: at, lastFrom: OC_ID, userUnread: increment(1),
    }, { merge: true });
    await batch.commit();
    toast(`🪙 ${u.nickname}님에게 ${amt}코인 ${amt >= 0 ? "줬어요" : "뺐어요"}`);
    if (row) row.querySelector(".coin-give-btn").textContent = "줬어요 ✓";
  } catch (err) {
    console.warn(err);
    toast("주지 못했어요 (Firestore 규칙 확인)");
  }
}
$("coin-give-row").addEventListener("click", () => {
  if (!creatorMode) return;
  $("coin-give-nick").value = "";
  $("coin-give-results").replaceChildren();
  openModal("coin-give-modal");
  setTimeout(() => $("coin-give-nick").focus(), 80);
});
$("coin-give-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const nick = $("coin-give-nick").value.trim();
  const box = $("coin-give-results");
  if (!nick) return $("coin-give-nick").focus();
  box.replaceChildren(el("p", "oc-help", "찾는 중..."));
  try {
    const snap = await getDocs(query(collection(db, "users"), where("nickname", "==", nick), limit(20)));
    const found = snap.docs.map((d) => ({ phone: d.id, ...d.data() })).filter((u) => u.uid);
    if (!found.length) {
      box.replaceChildren(el("p", "oc-help", `'${nick}' 닉네임을 쓰는 사람이 없어요. (띄어쓰기까지 똑같이)`));
      return;
    }
    box.replaceChildren(...found.map((u) => {
      const row = el("div", "pick-row");
      const name = el("div", "name");
      name.append(u.nickname, el("div", "note", formatPhone(u.phone)));
      const b = el("button", "btn sm coin-give-btn", "🪙 주기");
      b.type = "button";
      b.addEventListener("click", () => {
        const amt = Math.floor(Number($("coin-give-amount").value) || 0);
        if (!amt) return toast("줄 코인을 넣어 주세요");
        giveCoins(u, amt, row);
      });
      row.append(makeAvatar(u), name, b);
      return row;
    }));
  } catch (err) {
    console.warn(err);
    box.replaceChildren(el("p", "oc-help", "찾지 못했어요. Firestore 규칙을 확인해 주세요."));
  }
});

/* ================= 이용약관 · 개인정보처리방침 ================= */
// 글만 고치면 돼요. [제목, 내용] 묶음. 바꾸면 LEGAL_DATE 도 같이 바꾸기
const LEGAL_DATE = "2026년 12월 14일";
const LEGAL = {
  terms: {
    title: "📜 이용약관",
    parts: [
      ["1. 온챗은 어떤 앱인가요", "온챗(OnChat)은 온챗팀이 만들어 무료로 운영하는 채팅 앱이에요. 무료 서버로 운영해서, 큰 회사 앱만큼 안정적이지 않을 수 있어요."],
      ["2. 가입", "전화번호, 비밀번호, 닉네임으로 가입해요. 다른 사람의 전화번호나 이름으로 가입하면 안 돼요. 만 14세 미만은 보호자(부모님)의 허락을 받고 써 주세요."],
      ["3. 하면 안 되는 것", "• 욕설, 괴롭힘, 따돌림, 협박\n• 다른 사람인 척하기\n• 음란하거나 폭력적인 사진·글 올리기\n• 광고·도배\n• 다른 사람의 개인정보를 허락 없이 올리기\n• 앱을 망가뜨리거나 규칙을 속이려는 행동\n• 법을 어기는 모든 행동"],
      ["4. 신고와 정지", "나쁜 행동을 보면 신고할 수 있어요. 온챗팀은 신고를 확인하고, 약관을 어긴 사람을 일정 기간 또는 계속 정지시킬 수 있어요. 정지된 사람은 온챗 공식 채팅으로 문의할 수 있어요."],
      ["5. 내가 올린 글과 사진", "메시지, 사진, 게시물의 책임은 올린 사람에게 있어요. 약관을 어긴 내용은 온챗팀이 지울 수 있어요."],
      ["6. 온코인과 이모티콘", "온코인은 출석 등으로 받는 앱 안의 점수예요. 진짜 돈이 아니고, 돈으로 사거나 돈으로 바꿀 수 없어요. 환불도 없어요. 오류나 부정한 방법으로 얻은 코인은 온챗팀이 되돌릴 수 있고, 가격과 받는 방법은 바뀔 수 있어요."],
      ["7. 서비스가 바뀌거나 멈출 수 있어요", "무료 서버를 쓰기 때문에 앱이 느려지거나 잠시 멈출 수 있고, 기능이 바뀌거나 서비스가 끝날 수 있어요. 드물게 메시지나 사진이 사라질 수도 있으니 중요한 것은 따로 보관해 주세요. 오래된 사진은 자동으로 지워질 수 있어요."],
      ["8. 책임", "온챗팀은 앱을 안전하게 만들려고 노력하지만, 무료로 제공하는 앱이라 사용 중 생긴 손해를 책임지기 어려워요. 사용자끼리 생긴 문제는 당사자끼리 해결해야 해요."],
      ["9. 탈퇴", "설정에서 언제든 탈퇴할 수 있어요. 탈퇴하면 되돌릴 수 없어요."],
      ["10. 약관이 바뀌면", "약관이 바뀌면 온챗 공지로 알려드려요. 바뀐 뒤에도 계속 쓰면 동의한 것으로 봐요."],
      ["문의", "설정 → 온챗(공식) 채팅으로 보내 주세요."],
    ],
  },
  privacy: {
    title: "🔒 개인정보처리방침",
    parts: [
      ["1. 모으는 정보", "• 가입할 때: 전화번호, 비밀번호, 닉네임 (이메일은 받지 않아요. 로그인에 쓰는 계정 주소는 앱이 전화번호로 알아서 만들어요)\n• 내가 넣으면: 프로필 사진, 배경, 상태 메시지, 생일(월·일)\n• 쓰는 동안: 친구 목록, 차단 목록, 메시지·사진·음성·투표, 게시물·댓글·공감, 신고 내용, 온코인과 출석 기록, 접속 상태(접속 중인지, 마지막 접속 시각)\n• 알림을 켜면: 그 기기로 알림을 보내기 위한 주소\n• 하루에 메시지가 몇 개 오갔는지 같은 숫자 통계\n\n위치 정보와 폰 주소록은 모으지 않아요."],
      ["2. 왜 모으나요", "로그인, 친구 찾기, 대화 전달, 알림 보내기, 신고 처리와 나쁜 사용 막기, 오류 고치기에만 써요. 광고에 쓰지 않고, 다른 곳에 팔지 않아요."],
      ["3. 어디에 보관하나요", "• 계정·프로필·메시지: Google Firebase (구글의 서버)\n• 알림용 기기 주소: Cloudflare (알림 서버)\n• 앱 파일: GitHub Pages\n\n이 회사들의 서버는 한국 밖에 있을 수 있어요. 비밀번호는 구글이 암호화해서 보관하고 온챗팀은 볼 수 없어요."],
      ["4. 누가 볼 수 있나요", "프로필(닉네임, 사진, 상태 메시지, 생일)은 다른 사용자에게 보여요. 메시지는 그 채팅방에 있는 사람들이 봐요. 게시물은 내가 고른 공개 범위대로 보여요.\n메시지는 서버에 저장되고, 보내는 사람과 받는 사람만 풀 수 있는 방식(종단간 암호화)은 아니에요. 온챗팀은 신고를 처리하거나 오류를 고칠 때 필요한 만큼만 확인해요."],
      ["5. 언제까지 보관하나요", "탈퇴하면 프로필, 계정 연결, 친구·차단 목록, 내 게시물, 온코인 기록을 지워요. 이미 보낸 메시지는 대화 상대의 채팅방에 남아요. 신고·정지 기록과 온챗에 보낸 문의는 같은 문제가 되풀이되지 않도록 남을 수 있어요."],
      ["6. 내 정보 고치기·지우기", "프로필은 프로필 편집에서 고칠 수 있고, 설정에서 탈퇴하면 위 5번대로 지워져요. 그 밖의 요청은 온챗(공식) 채팅으로 보내 주세요."],
      ["7. 어린이", "만 14세 미만은 보호자(부모님)의 허락을 받고 가입해 주세요. 보호자가 아이의 정보를 지워 달라고 하면 지워 드려요."],
      ["8. 방침이 바뀌면", "바뀌면 온챗 공지로 알려드려요."],
      ["문의", "설정 → 온챗(공식) 채팅으로 보내 주세요."],
    ],
  },
};
function openLegal(kind) {
  const doc0 = LEGAL[kind];
  if (!doc0) return;
  $("legal-title").textContent = doc0.title;
  const body = $("legal-body");
  body.replaceChildren(el("p", "legal-date", "시행일: " + LEGAL_DATE));
  for (const [h, t] of doc0.parts) body.append(el("h4", "", h), el("p", "", t));
  body.scrollTop = 0;
  openModal("legal-modal");
}
$("terms-row").addEventListener("click", () => openLegal("terms"));
$("privacy-row").addEventListener("click", () => openLegal("privacy"));
$("welcome-terms").addEventListener("click", () => openLegal("terms"));
$("welcome-privacy").addEventListener("click", () => openLegal("privacy"));

/* ================= 이벤트 · 리뷰 ================= */
// events/{id} = { title, desc, coin, open, at, kind }   kind: "review" 는 별점 리뷰 (자동 지급)
// events/{id}/joins/{번호} = { nick, at, status }       status: "new" | "done"
// reviews/{번호} = { stars, text, nick, at }
const REVIEW_COIN = 10;
let reviewOn = true;        // 리뷰 이벤트 켜짐? (제작자가 상점에서 끄고 켬 → events/review 의 open)
const REVIEW_MIN = 10;      // 리뷰는 10글자 이상
let eventsAll = [];
let myJoins = {};           // 이벤트 id → 상태

function eventRef(id) { return doc(db, "events", id); }
// 기간: from(시작) ~ until(끝, 그날 밤 11:59). 0 이면 정하지 않음
function evMD(ms) { const d = new Date(ms); return `${d.getMonth() + 1}/${d.getDate()}`; }
function evPeriod(e) {
  if (!e.from && !e.until) return "기간 없음 (계속)";
  return `${e.from ? evMD(e.from) : "지금"} ~ ${e.until ? evMD(e.until) : "계속"}`;
}
function evState(e) {
  const now = Date.now();
  if (e.from && now < e.from) return "soon";
  if (e.until && now > e.until) return "over";
  return "on";
}
function newEventId(at) { return "e" + String(10000000000000 - at).padStart(14, "0"); }

async function loadEvents() {
  try {
    const snap = await getDocs(query(collection(db, "events"), limit(30)));
    const all = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    const rv = all.find((e) => e.id === "review");
    reviewOn = !(rv && rv.open === false);
    eventsAll = all.filter((e) => e.open !== false && e.kind !== "review");
    // 내가 신청한 것 확인
    myJoins = {};
    await Promise.all(eventsAll.filter((e) => e.kind !== "question").map(async (e) => {
      try {
        const j = await getDoc(doc(db, "events", e.id, "joins", myPhone));
        if (j.exists()) myJoins[e.id] = j.data().status || "new";
      } catch (err) { /* 괜찮음 */ }
    }));
  } catch (err) { console.warn(err); eventsAll = []; }
}
function renderEvents() {
  const box = $("event-list");
  if (!box) return;
  const rows = [];
  // 리뷰 이벤트는 맨 위 (켜져 있을 때만, 제작자는 꺼져 있어도 보임)
  const done = gotFirst("review");
  if (reviewOn || creatorMode) {
  const rv = el("div", "event-card review" + (reviewOn ? "" : " off"));
  rv.append(el("div", "ev-top", "⭐ 리뷰 쓰고 코인 받기"), el("div", "ev-desc", `별점과 ${REVIEW_MIN}글자 이상 리뷰를 남기면 바로 ${REVIEW_COIN}코인을 드려요. 한 번만 받을 수 있어요.`));
  const rvFoot = el("div", "ev-foot");
  rvFoot.append(el("span", "ev-coin", "🪙 " + REVIEW_COIN));
  if (!reviewOn) rvFoot.append(el("span", "ev-wait", "꺼져 있어요 (제작자에게만 보여요)"));
  else if (done) rvFoot.append(el("span", "ev-done", "받음 ✓"));
  else {
    const b = el("button", "btn sm", "리뷰 쓰기");
    b.type = "button";
    b.addEventListener("click", openReview);
    rvFoot.append(b);
  }
  if (creatorMode) {
    const t = el("button", "btn sm ghost", reviewOn ? "끄기" : "다시 켜기");
    t.type = "button";
    t.addEventListener("click", () => setReviewOn(!reviewOn));
    rvFoot.append(t);
  }
  rv.append(rvFoot);
  rows.push(rv);
  }

  for (const e of eventsAll) {
    if (e.kind === "review") continue;
    const state = evState(e);
    const q = e.kind === "question";
    if (state === "over" && !creatorMode && !myJoins[e.id] && !(q && answeredEv(e.id))) continue;   // 끝난 건 안 보여요 (제작자는 보임)
    const card = el("div", "event-card" + (state !== "on" ? " off" : ""));
    card.append(el("div", "ev-top", (q ? "💬 " : "🎉 ") + (e.title || "이벤트")), el("div", "ev-when", "📅 " + evPeriod(e) + (state === "soon" ? " · 곧 시작" : state === "over" ? " · 끝남" : "")), el("div", "ev-desc", e.desc || ""));
    const foot = el("div", "ev-foot");
    foot.append(el("span", "ev-coin", "🪙 " + (e.coin || 0)));
    const st = myJoins[e.id];
    if (q && answeredEv(e.id)) foot.append(el("span", "ev-done", "답함 · 받음 ✓"));
    else if (q && state === "on") {
      const b = el("button", "btn sm", "답하기");
      b.type = "button";
      b.addEventListener("click", () => openAnswer(e));
      foot.append(b);
    } else if (st === "done") foot.append(el("span", "ev-done", "받음 ✓"));
    else if (st) foot.append(el("span", "ev-wait", "확인 기다리는 중…"));
    else if (state === "soon") foot.append(el("span", "ev-wait", `${evMD(e.from)}부터 참여할 수 있어요`));
    else if (state === "over") foot.append(el("span", "ev-wait", "끝난 이벤트예요"));
    else {
      const b = el("button", "btn sm", "다 했어요!");
      b.type = "button";
      b.addEventListener("click", () => joinEvent(e, b));
      foot.append(b);
    }
    if (creatorMode && q) {
      const box = el("button", "btn sm ghost", "📬 답변함");
      box.type = "button";
      box.addEventListener("click", () => openAnswers(e));
      foot.append(box);
    }
    if (creatorMode) {
      const del = el("button", "btn sm ghost", "지우기");
      del.type = "button";
      del.addEventListener("click", () => removeEvent(e));
      foot.append(del);
    }
    card.append(foot);
    rows.push(card);
  }
  if (creatorMode) {
    const add = el("button", "btn", "➕ 이벤트 만들기");
    add.type = "button";
    add.addEventListener("click", openEventNew);
    rows.push(add);
    const chk = el("button", "btn ghost", "📥 이벤트 신청 확인");
    chk.type = "button";
    chk.addEventListener("click", openEventJoins);
    rows.push(chk);
  }
  if (!rows.length) rows.push(el("p", "oc-help", "지금 하는 이벤트가 없어요."));
  box.replaceChildren(...rows);
}
async function joinEvent(e, btn) {
  if (!myPhone || myJoins[e.id]) return;
  if (evState(e) !== "on") return toast("지금은 참여할 수 없는 이벤트예요");
  btn.disabled = true;
  try {
    await setDoc(doc(db, "events", e.id, "joins", myPhone), { nick: String((me && me.nickname) || "").slice(0, 12), at: Date.now(), status: "new" });
    myJoins[e.id] = "new";
    renderEvents();
    toast("✅ 신청했어요. 제작자가 확인하면 코인이 들어와요");
  } catch (err) { console.warn(err); toast("신청하지 못했어요"); btn.disabled = false; }
}

/* 리뷰 쓰기 */
let reviewStars = 0;
function paintStars() {
  [...$("review-stars").children].forEach((b, i) => b.classList.toggle("on", i < reviewStars));
}
function ensureStars() {
  if ($("review-stars").childElementCount) return;
  for (let i = 1; i <= 5; i++) {
    const b = el("button", "", "★");
    b.type = "button";
    b.addEventListener("click", () => { reviewStars = i; paintStars(); });
    $("review-stars").append(b);
  }
}
function openReview() {
  if (gotFirst("review")) return toast("리뷰 보너스는 이미 받았어요");
  if (!reviewOn) return toast("지금은 리뷰 이벤트를 안 해요");
  answerTarget = null;
  reviewStars = 0;
  $("review-text").value = "";
  $("review-msg").textContent = "";
  ensureStars();
  paintStars();
  $("review-title").textContent = "⭐ 리뷰 쓰기";
  $("review-help").textContent = `온챗을 써 보니 어땠어요? 별점과 ${REVIEW_MIN}글자 이상 리뷰를 남기면 ${REVIEW_COIN}코인을 드려요. 한 번만 받을 수 있어요.`;
  $("review-stars").classList.remove("hidden");
  $("review-label").textContent = `리뷰 (${REVIEW_MIN}~300글자)`;
  $("review-text").placeholder = "좋았던 점, 아쉬운 점을 써 주세요";
  $("review-send").textContent = `보내고 ${REVIEW_COIN}코인 받기`;
  openModal("review-modal");
}
$("review-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (answerTarget) return sendAnswer(answerTarget);
  const msg = $("review-msg");
  const text = $("review-text").value.trim();
  if (!reviewStars) return void (msg.textContent = "별점을 눌러 주세요.");
  if (text.length < REVIEW_MIN) return void (msg.textContent = `리뷰를 ${REVIEW_MIN}글자 이상 써 주세요. (지금 ${text.length}글자)`);
  msg.textContent = "보내는 중...";
  try {
    await setDoc(doc(db, "reviews", myPhone), { stars: reviewStars, text: text.slice(0, 300), nick: String((me && me.nickname) || "").slice(0, 12), at: Date.now() });
    const ref = coinRef(myPhone);
    if (!(await getDoc(ref)).exists()) await setDoc(ref, { n: 0, streak: 0, packs: {} });
    await updateDoc(ref, { n: increment(REVIEW_COIN), "first.review": true });
    closeModal("review-modal");
    toast(`🎉 리뷰 고마워요! 🪙 +${REVIEW_COIN}`);
    confetti();
    renderEvents();
  } catch (err) {
    console.warn(err);
    msg.textContent = "보내지 못했어요. 이미 썼거나 Firestore 규칙을 확인해 주세요.";
  }
});

/* ---------- 질문 이벤트: 답을 쓰면 바로 코인, 답은 "답변함"에 모여요 ---------- */
// events/{id} (kind: "question") + events/{id}/answers/{번호} = { text, stars, nick, at }
// 받은 코인은 coins.done.{이벤트id} 로 표시해서 한 번만 받아요
let answerTarget = null;   // null 이면 리뷰, 아니면 질문 이벤트
function answeredEv(id) { return !!(myCoins.done && myCoins.done[id]); }
function openAnswer(e) {
  answerTarget = e;
  if (answeredEv(e.id)) return toast("이미 답했어요");
  reviewStars = 0;
  $("review-text").value = "";
  $("review-msg").textContent = "";
  ensureStars();
  paintStars();
  const min = Number(e.minLen) || 0;
  $("review-title").textContent = "💬 " + (e.title || "질문");
  $("review-help").textContent = (e.desc || "") + `\n\n답을 보내면 바로 ${e.coin}코인을 드려요. 한 번만 받을 수 있어요.`;
  $("review-stars").classList.toggle("hidden", !e.stars);
  $("review-label").textContent = min ? `답 (${min}~300글자)` : "답 (300글자까지)";
  $("review-text").placeholder = "여기에 답을 써 주세요";
  $("review-send").textContent = `보내고 ${e.coin}코인 받기`;
  openModal("review-modal");
}
async function sendAnswer(e) {
  const msg = $("review-msg");
  const text = $("review-text").value.trim();
  const min = Number(e.minLen) || 0;
  if (e.stars && !reviewStars) return void (msg.textContent = "별점을 눌러 주세요.");
  if (!text) return void (msg.textContent = "답을 써 주세요.");
  if (text.length < min) return void (msg.textContent = `${min}글자 이상 써 주세요. (지금 ${text.length}글자)`);
  if (evState(e) !== "on") return void (msg.textContent = "지금은 답할 수 없는 이벤트예요.");
  msg.textContent = "보내는 중...";
  try {
    await setDoc(doc(db, "events", e.id, "answers", myPhone), { text: text.slice(0, 300), stars: e.stars ? reviewStars : 0, nick: String((me && me.nickname) || "").slice(0, 12), at: Date.now() });
    const ref = coinRef(myPhone);
    if (!(await getDoc(ref)).exists()) await setDoc(ref, { n: 0, streak: 0, packs: {} });
    await updateDoc(ref, { n: increment(e.coin), ["done." + e.id]: true, lastEv: e.id });
    closeModal("review-modal");
    toast(`🎉 답해 줘서 고마워요! 🪙 +${e.coin}`);
    confetti();
    renderEvents();
  } catch (err) {
    console.warn(err);
    msg.textContent = "보내지 못했어요. 이미 답했거나 Firestore 규칙을 확인해 주세요.";
  }
}
// 제작자: 질문 이벤트 답변함
async function openAnswers(e) {
  if (!creatorMode) return;
  const box = $("event-joins-list");
  $("event-joins-title").textContent = "📬 답변함 · " + (e.title || "");
  box.replaceChildren(el("p", "oc-help", "불러오는 중..."));
  openModal("event-joins-modal");
  try {
    const snap = await getDocs(query(collection(db, "events", e.id, "answers"), limit(500)));
    const list = snap.docs.map((d) => ({ phone: d.id, ...d.data() })).sort((a, b) => (b.at || 0) - (a.at || 0));
    if (!list.length) return box.replaceChildren(el("p", "oc-help", "아직 답이 없어요."));
    box.replaceChildren(el("p", "oc-help", `${list.length}명이 답했어요.`), ...list.map((r) => {
      const card = el("div", "event-card");
      const stars = r.stars ? "★".repeat(Math.max(1, Math.min(5, r.stars))) + " · " : "";
      card.append(el("div", "ev-top", stars + (r.nick || formatPhone(r.phone))), el("div", "ev-desc", r.text || ""));
      return card;
    }));
  } catch (err) { console.warn(err); box.replaceChildren(el("p", "oc-help", "불러오지 못했어요.")); }
}
// 제작자: 리뷰 이벤트 끄기 / 다시 켜기 (events/review 문서의 open)
async function setReviewOn(on) {
  if (!creatorMode) return;
  if (!on && !confirm("리뷰 이벤트를 끌까요? 사람들 화면에서 사라져요. (이미 받은 리뷰는 그대로 남아요)")) return;
  try {
    await setDoc(eventRef("review"), { title: "리뷰", desc: "", coin: REVIEW_COIN, open: on, at: Date.now(), kind: "review", from: 0, until: 0 });
    reviewOn = on;
    renderEvents();
    if (shopOpen()) renderShop(), renderEvents();
    toast(on ? "⭐ 리뷰 이벤트를 다시 켰어요" : "리뷰 이벤트를 껐어요");
  } catch (err) { console.warn(err); toast("바꾸지 못했어요 (Firestore 규칙 확인)"); }
}

/* 제작자: 이벤트 만들기 · 지우기 · 신청 확인 */
function openEventNew() {
  if (!creatorMode) return;
  $("event-form").reset();
  const d = new Date(), pad = (n) => String(n).padStart(2, "0");
  const ymd = (x) => `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())}`;
  $("event-from").value = ymd(d);
  $("event-until").value = ymd(new Date(Date.now() + 7 * 86400000));
  $("event-q-opts").classList.add("hidden");
  openModal("event-new-modal");
  setTimeout(() => $("event-title").focus(), 80);
}
$("event-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!creatorMode) return;
  const title = $("event-title").value.trim().slice(0, 40);
  const desc = $("event-desc").value.trim().slice(0, 500);
  const coin = Math.floor(Number($("event-coin").value) || 0);
  if (!title) return toast("제목을 써 주세요");
  if (coin < 1 || coin > 1000) return toast("코인은 1~1000 사이로 넣어 주세요");
  // 날짜 칸은 "2026-12-15" 꼴. 시작은 그날 0시, 끝은 그날 밤 23:59:59 (폰 시간 기준)
  const fv = $("event-from").value, uv = $("event-until").value;
  const from = fv ? new Date(fv + "T00:00:00").getTime() : 0;
  const until = uv ? new Date(uv + "T23:59:59").getTime() : 0;
  if (from && until && until < from) return toast("끝나는 날이 시작하는 날보다 빨라요");
  const kind = $("event-kind").value === "question" ? "question" : "custom";
  const extra = kind === "question"
    ? { stars: $("event-stars").checked, minLen: Math.max(0, Math.min(300, Math.floor(Number($("event-min").value) || 0))) }
    : {};
  const at = Date.now();
  try {
    await setDoc(eventRef(newEventId(at)), { title, desc, coin, open: true, at, kind, from, until, ...extra });
    closeModal("event-new-modal");
    toast("🎉 이벤트를 만들었어요");
    await loadEvents();
    renderEvents();
  } catch (err) { console.warn(err); toast("만들지 못했어요 (Firestore 규칙 확인)"); }
});
async function removeEvent(e) {
  if (!creatorMode || !confirm(`'${e.title}' 이벤트를 지울까요?`)) return;
  try {
    await deleteDoc(eventRef(e.id));
    eventsAll = eventsAll.filter((x) => x.id !== e.id);
    renderEvents();
    toast("지웠어요");
  } catch (err) { console.warn(err); toast("지우지 못했어요"); }
}
async function openEventJoins() {
  if (!creatorMode) return;
  $("event-joins-title").textContent = "📥 이벤트 신청";
  const box = $("event-joins-list");
  box.replaceChildren(el("p", "oc-help", "불러오는 중..."));
  openModal("event-joins-modal");
  const rows = [];
  for (const e of eventsAll) {
    if (e.kind === "review") continue;
    let snap;
    try { snap = await getDocs(collection(db, "events", e.id, "joins")); } catch (err) { console.warn(err); continue; }
    const waiting = snap.docs.map((d) => ({ phone: d.id, ...d.data() })).filter((j) => j.status !== "done");
    if (!waiting.length) continue;
    rows.push(el("h4", "shop-h", `🎉 ${e.title} (🪙 ${e.coin})`));
    for (const j of waiting) {
      const row = el("div", "pick-row");
      const name = el("div", "name");
      name.append(j.nick || "(이름 없음)", el("div", "note", formatPhone(j.phone)));
      const ok = el("button", "btn sm", `🪙 ${e.coin} 주기`);
      ok.type = "button";
      ok.addEventListener("click", async () => {
        ok.disabled = true;
        await giveCoins({ phone: j.phone, nickname: j.nick || formatPhone(j.phone) }, e.coin, null);
        try { await updateDoc(doc(db, "events", e.id, "joins", j.phone), { status: "done" }); } catch (err) { console.warn(err); }
        row.remove();
      });
      row.append(name, ok);
      rows.push(row);
    }
  }
  box.replaceChildren(...(rows.length ? rows : [el("p", "oc-help", "기다리는 신청이 없어요.")]));
}
/* 제작자: 받은 리뷰 보기 */
async function openReviews() {
  if (!creatorMode) return;
  const box = $("event-joins-list");
  box.replaceChildren(el("p", "oc-help", "불러오는 중..."));
  $("event-joins-title").textContent = "⭐ 받은 리뷰";
  openModal("event-joins-modal");
  try {
    const snap = await getDocs(query(collection(db, "reviews"), limit(300)));
    const list = snap.docs.map((d) => ({ phone: d.id, ...d.data() })).sort((a, b) => (b.at || 0) - (a.at || 0));
    if (!list.length) return box.replaceChildren(el("p", "oc-help", "아직 리뷰가 없어요."));
    box.replaceChildren(...list.map((r) => {
      const card = el("div", "event-card");
      card.append(el("div", "ev-top", "★".repeat(Math.max(1, Math.min(5, r.stars || 0))) + ` · ${r.nick || formatPhone(r.phone)}`), el("div", "ev-desc", r.text || ""));
      return card;
    }));
  } catch (err) { console.warn(err); box.replaceChildren(el("p", "oc-help", "불러오지 못했어요.")); }
}
$("reviews-row").addEventListener("click", openReviews);
$("event-kind").addEventListener("change", () => {
  const q = $("event-kind").value === "question";
  $("event-q-opts").classList.toggle("hidden", !q);
  $("event-desc").placeholder = q ? "예: 온챗에 새로 생겼으면 하는 기능은 뭐예요?" : "예: 친구 3명을 온챗에 데려오고 '다 했어요'를 눌러 주세요.";
  $("event-desc-label").textContent = q ? "질문" : "뭘 해야 하는지 설명";
});

/* ================= 가위바위보 ================= */
// 메시지 하나가 게임 한 판이에요. 10초 안에 고르고, 10초가 지나면 같이 공개돼요.
const RPS_SEC = 10;
const RPS = { r: { e: "✊", n: "바위" }, s: { e: "✌️", n: "가위" }, p: { e: "✋", n: "보" } };
// 이기는 쪽: 바위>가위, 가위>보, 보>바위
const RPS_WIN = { r: "s", s: "p", p: "r" };
function rpsOver(m) { return Date.now() >= ((m.rps && m.rps.until) || 0); }
function rpsPicks(m) { return (m && m.picks) || {}; }
function rpsWinner(m, room) {
  const picks = rpsPicks(m);
  const who = (room ? room.members : Object.keys(picks)).filter((p) => picks[p]);
  if (who.length < 2) return null;
  const [a, b] = who;
  if (picks[a] === picks[b]) return "draw";
  return RPS_WIN[picks[a]] === picks[b] ? a : b;
}
$("menu-rps").addEventListener("click", async () => {
  const room = currentRoom;
  if (!room) return;
  if (banActive(myBan)) return toast("정지된 계정은 게임을 만들 수 없어요");
  if (isGroup(room)) return toast("가위바위보는 1:1 채팅에서만 할 수 있어요");
  closeModal("room-menu");
  const until = Date.now() + RPS_SEC * 1000 + 1500; // 보내는 시간까지 조금 더
  await sendItems([{ type: "rps", text: "가위바위보", rps: { until }, picks: {} }], "✊ 가위바위보 한 판!", null, room);
});
async function pickRps(m, v) {
  const room = currentRoom;
  if (!room || !RPS[v] || rpsOver(m) || rpsPicks(m)[myPhone]) return;
  const picks = { ...rpsPicks(m), [myPhone]: v };
  patchLocalMessage(m.id, { picks });
  buzz([40]);
  try {
    await updateDoc(doc(db, "rooms", room.id, "messages", m.id), { [`picks.${myPhone}`]: v });
  } catch (err) {
    console.warn(err);
    patchLocalMessage(m.id, { picks: rpsPicks(m) });
    toast("고르지 못했어요 (시간이 지났을 수도 있어요)");
  }
}
function rpsBubble(m) {
  const room = currentRoom;
  const picks = rpsPicks(m);
  const over = rpsOver(m);
  const mine = picks[myPhone] || "";
  const box = el("div", "bubble rps" + (over ? " done" : ""));
  box.dataset.mid = m.id;
  box.dataset.until = String((m.rps && m.rps.until) || 0);
  box.append(el("div", "rps-title", "✊✌️✋ 가위바위보"));

  if (!over) {
    const left = Math.max(0, Math.ceil((((m.rps && m.rps.until) || 0) - Date.now()) / 1000));
    box.append(el("div", "rps-timer", `${left}초 안에 골라요!`));
    const row = el("div", "rps-pick");
    for (const [k, v] of Object.entries(RPS)) {
      const b = el("button", mine === k ? "on" : "", v.e);
      b.type = "button";
      b.title = v.n;
      b.disabled = !!mine;
      b.addEventListener("click", () => pickRps(m, k));
      row.append(b);
    }
    box.append(row);
    const others = (room ? room.members.filter((p) => p !== myPhone) : []).filter((p) => picks[p]).length;
    box.append(el("div", "rps-sub", (mine ? "나 고름 ✓ " : "아직 안 골랐어요 ") + (others ? "· 상대도 고름 ✓" : "· 상대 기다리는 중")));
    return box;
  }

  // 공개!
  const members = room ? room.members : Object.keys(picks);
  const grid = el("div", "rps-open");
  for (const p of members) {
    const cell = el("div", "rps-cell");
    const v = picks[p];
    cell.append(el("div", "e", v ? RPS[v].e : "❔"), el("div", "n", p === myPhone ? "나" : nameOf(p)), el("div", "w", v ? RPS[v].n : "안 냈어요"));
    grid.append(cell);
  }
  box.append(grid);
  const win = rpsWinner(m, room);
  let text = "아무도 안 냈어요";
  if (win === "draw") text = "🤝 비겼어요!";
  else if (win === myPhone) text = "🎉 내가 이겼어요!";
  else if (win) text = `😭 ${nameOf(win)}님이 이겼어요`;
  else if (Object.keys(picks).length === 1) text = picks[myPhone] ? "상대가 안 냈어요" : "내가 안 냈어요";
  box.append(el("div", "rps-result", text));
  return box;
}
// 10초가 지나면 저절로 공개되게 다시 그려요
setInterval(() => {
  const live = [...document.querySelectorAll(".rps[data-until]")].filter((b) => !b.classList.contains("done"));
  for (const b of live) {
    const until = Number(b.dataset.until) || 0;
    const left = Math.ceil((until - Date.now()) / 1000);
    if (left > 0) {
      const t = b.querySelector(".rps-timer");
      if (t) t.textContent = `${left}초 안에 골라요!`;
    } else {
      patchLocalMessage(b.dataset.mid, {});   // 공개 시점 → 다시 그리기
      break;
    }
  }
}, 500);

/* ================= 모든 대화에서 찾기 ================= */
// 방 하나하나를 서버에서 읽어와야 해서 (무료 사용량을 아끼려고) 버튼을 눌렀을 때만 찾아요
const AS_ROOMS = 20;        // 최근 대화 20개 방까지
const AS_MSGS = 250;        // 방마다 최근 250개까지
const asCache = new Map();  // 방 id → { at, msgs }  5분 동안 다시 안 읽음
let asBusy = false;

function asText(m) {
  if (m.deleted || m.type === "system" || m.type === "image" || m.type === "voice" || m.type === "emoticon" || m.type === "rps" || m.type === "chess" || m.type === "video" || m.type === "loc") return "";
  if (m.type === "poll") return [(m.poll || {}).q, ...(((m.poll || {}).opts) || [])].filter(Boolean).join(" ");
  if (m.type === "todo") return [(m.todo || {}).q, ...(((m.todo || {}).items) || [])].filter(Boolean).join(" ");
  return String(m.text || "");
}
async function asRoomMsgs(room) {
  const c = asCache.get(room.id);
  if (c && Date.now() - c.at < 300000) return c.msgs;
  const snap = await getDocs(messagesQuery(room.id, myJoinOf(room), limitToLast(AS_MSGS)));
  const msgs = toMessages(snap);
  asCache.set(room.id, { at: Date.now(), msgs });
  return msgs;
}
function asCut(text, word) {
  const i = text.toLowerCase().indexOf(word.toLowerCase());
  if (i < 0) return [text.slice(0, 60), "", ""];
  const from = Math.max(0, i - 16);
  const end = i + word.length;
  return [(from ? "…" : "") + text.slice(from, i), text.slice(i, end), text.slice(end, end + 40) + (text.length > end + 40 ? "…" : "")];
}
function renderAllSearch() {
  const q = $("room-search").value.trim();
  const btn = $("all-search-btn");
  btn.classList.toggle("hidden", q.length < 1);
  if (q) btn.textContent = `💬 모든 대화에서 "${q.length > 12 ? q.slice(0, 12) + "…" : q}" 찾기`;
}
$("room-search").addEventListener("input", renderAllSearch);
$("all-search-btn").addEventListener("click", () => runAllSearch($("room-search").value.trim()));

async function runAllSearch(word) {
  if (!word || asBusy) return;
  asBusy = true;
  const box = $("all-search-list");
  $("all-search-title").textContent = `"${word}" 찾는 중...`;
  box.replaceChildren(el("p", "oc-help", "대화를 읽어오는 중이에요. 처음엔 조금 걸려요."));
  openModal("all-search-modal");
  const low = word.toLowerCase();
  const hits = [];
  const targets = [...rooms].sort((a, b) => (b.lastAt || 0) - (a.lastAt || 0)).slice(0, AS_ROOMS);
  try {
    for (let i = 0; i < targets.length; i++) {
      const room = targets[i];
      $("all-search-title").textContent = `"${word}" 찾는 중... (${i + 1}/${targets.length})`;
      let msgs = [];
      try { msgs = await asRoomMsgs(room); } catch (err) { console.warn(room.id, err); continue; }
      for (const m of msgs) {
        if (m.hiddenFor && m.hiddenFor.includes(myPhone)) continue;
        const t = asText(m);
        if (t && t.toLowerCase().includes(low)) hits.push({ ...m, roomId: room.id, title: roomTitle(room) });
      }
    }
    hits.sort((a, b) => b.clientAt - a.clientAt);
    $("all-search-title").textContent = hits.length ? `"${word}" · ${hits.length}개 찾았어요` : `"${word}"`;
    if (!hits.length) {
      box.replaceChildren(el("p", "oc-help", `'${word}' 가 들어간 대화를 못 찾았어요.\n최근 대화 ${AS_ROOMS}개 방, 방마다 ${AS_MSGS}개까지만 찾아요.`));
      return;
    }
    box.replaceChildren(...hits.slice(0, 200).map((h) => {
      const row = el("button", "as-hit");
      row.type = "button";
      const top = el("div", "top");
      top.append(el("span", "room", h.title), el("span", "when", formatDay(h.clientAt)));
      const [a, b, c] = asCut(asText(h), word);
      const line = el("div", "line");
      line.append(el("span", "who", (h.sender === myPhone ? "나" : nameOf(h.sender)) + ": "), a, el("mark", "", b), c);
      row.append(top, line);
      row.addEventListener("click", () => asOpen(h));
      return row;
    }));
  } catch (err) {
    console.warn(err);
    box.replaceChildren(el("p", "oc-help", "찾지 못했어요. 잠시 뒤 다시 해 주세요."));
  } finally {
    asBusy = false;
  }
}
// 결과를 누르면 그 방을 열고, 예전 대화를 불러오면서 그 메시지까지 찾아가요
async function asOpen(h) {
  closeModal("all-search-modal");
  openRoom(h.roomId);
  for (let i = 0; i < 30; i++) {
    await new Promise((r) => setTimeout(r, 200));
    if (!currentRoom || currentRoom.id !== h.roomId) return;
    const row = [...$("msg-list").querySelectorAll(".msg")].find((r) => r.dataset.id === h.id || (r.dataset.ids || "").split(",").includes(h.id));
    if (row) return jumpToMessage(h.id);
    if (!currentRoom.loaded) continue;
    if (!hasMore) break;
    if (!loadingOlder) { if (i === 1) toast("예전 대화를 불러오는 중..."); await loadOlder(); }
  }
  toast("그 대화를 화면에서 찾지 못했어요");
}

/* ---------- 코인 모으는 방법 (처음 보너스 · 친구 초대) ---------- */
// 처음 한 번만 주는 보너스. 규칙 파일에도 같은 금액이 있어요
const FIRST = { photo: ["프로필 사진 넣기", 3], bday: ["생일 등록하기", 2], post: ["첫 게시물 올리기", 3] };
const INVITE_COIN = 10;
let firstBusy = false;
const firstFailed = new Set();   // 한 번 실패하면 앱을 다시 켤 때까지 그만 (서버에 계속 쓰지 않게)
function gotFirst(k) { return !!(myCoins.first && myCoins.first[k]); }
async function claimFirst(k) {
  if (!myPhone || !FIRST[k] || gotFirst(k) || firstBusy || firstFailed.has(k)) return;
  firstBusy = true;
  try {
    const ref = coinRef(myPhone);
    if (!(await getDoc(ref)).exists()) await setDoc(ref, { n: 0, streak: 0, packs: {} });
    await updateDoc(ref, { n: increment(FIRST[k][1]), ["first." + k]: true });
    toast(`🎉 ${FIRST[k][0]} 보너스 🪙 +${FIRST[k][1]}`);
    confetti();
  } catch (err) { console.warn(err); firstFailed.add(k); }
  firstBusy = false;
}
// 조건을 채웠으면 알아서 줌 (프로필 사진 · 생일)
function checkFirstBonus() {
  if (PANE || !myPhone || !me || !myCoins.loaded) return;
  if (!gotFirst("photo") && !firstFailed.has("photo") && safeImage(me.photo)) return void claimFirst("photo");
  if (!gotFirst("bday") && !firstFailed.has("bday") && bdayValid(me.birthday)) return void claimFirst("bday");
}

/* 나를 데려온 친구 쓰기: 둘 다 10코인 (한 번만) */
function invitedAlready() { return !!(myCoins.inviter); }
function openInvite() {
  if (invitedAlready()) return toast("이미 초대한 친구를 썼어요");
  $("invite-nick").value = "";
  $("invite-results").replaceChildren();
  openModal("invite-modal");
  setTimeout(() => $("invite-nick").focus(), 80);
}
$("invite-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const nick = $("invite-nick").value.trim();
  const box = $("invite-results");
  if (!nick) return $("invite-nick").focus();
  box.replaceChildren(el("p", "oc-help", "찾는 중..."));
  try {
    const snap = await getDocs(query(collection(db, "users"), where("nickname", "==", nick), limit(20)));
    const found = snap.docs.map((d) => ({ phone: d.id, ...d.data() })).filter((u) => u.uid && u.phone !== myPhone);
    if (!found.length) {
      box.replaceChildren(el("p", "oc-help", `'${nick}' 닉네임을 쓰는 사람이 없어요. (띄어쓰기까지 똑같이)`));
      return;
    }
    box.replaceChildren(...found.map((u) => {
      const row = el("div", "pick-row");
      const name = el("div", "name");
      name.append(u.nickname, el("div", "note", formatPhone(u.phone)));
      const b = el("button", "btn sm", "이 친구예요");
      b.type = "button";
      b.addEventListener("click", () => useInvite(u, b));
      row.append(makeAvatar(u), name, b);
      return row;
    }));
  } catch (err) {
    console.warn(err);
    box.replaceChildren(el("p", "oc-help", "찾지 못했어요. Firestore 규칙을 확인해 주세요."));
  }
});
async function useInvite(u, btn) {
  if (!myPhone || invitedAlready() || u.phone === myPhone) return;
  if (!confirm(`${u.nickname}님이 나를 온챗에 데려왔나요?\n맞으면 둘 다 ${INVITE_COIN}코인을 받아요. 한 번만 쓸 수 있어요.`)) return;
  btn.disabled = true;
  try {
    const mine = coinRef(myPhone);
    if (!(await getDoc(mine)).exists()) await setDoc(mine, { n: 0, streak: 0, packs: {} });
    const batch = writeBatch(db);
    batch.update(mine, { n: increment(INVITE_COIN), inviter: u.phone });
    batch.set(coinRef(u.phone), { n: increment(INVITE_COIN), thanks: { from: myPhone, at: serverTimestamp() } }, { merge: true });
    await batch.commit();
    closeModal("invite-modal");
    toast(`🎉 ${u.nickname}님과 함께 🪙 +${INVITE_COIN}코인!`);
    confetti();
  } catch (err) {
    console.warn(err);
    toast("쓰지 못했어요 (이미 썼거나 Firestore 규칙 확인)");
  }
  btn.disabled = false;
}

/* ---------- 가입자 목록 (제작자) ---------- */
let membersAll = [];
function tsMillis(t) {
  if (!t) return 0;
  if (typeof t === "number") return t;
  if (typeof t.toMillis === "function") return t.toMillis();
  if (t.seconds) return t.seconds * 1000;
  return 0;
}
function renderMembers() {
  const q = ($("members-search").value || "").trim().toLowerCase().replace(/-/g, "");
  const list = q ? membersAll.filter((u) => (u.nickname || "").toLowerCase().includes(q) || u.phone.includes(q)) : membersAll;
  $("members-title").textContent = `가입자 목록 (${membersAll.length.toLocaleString()}명)`;
  if (!list.length) {
    $("members-list").replaceChildren(el("p", "oc-help", q ? "찾는 사람이 없어요." : "아직 가입한 사람이 없어요."));
    return;
  }
  $("members-list").replaceChildren(
    ...list.map((u) => {
      const row = el("div", "pick-row");
      const name = el("div", "name");
      name.append((u.nickname || "(이름 없음)") + (u.phone === myPhone ? " (나)" : ""), el("div", "note", formatPhone(u.phone)));
      const t = tsMillis(u.createdAt);
      row.append(makeAvatar(u), name, el("span", "member-date", t ? new Date(t).toLocaleDateString("ko-KR", { year: "2-digit", month: "numeric", day: "numeric" }) + " 가입" : ""));
      row.addEventListener("click", () => { closeModal("members-modal"); openProfile(u, u.phone === myPhone); });
      if (u.phone !== myPhone) {
        const tools = el("div", "member-tools");
        const coin = el("button", "btn sm ghost", "🪙");
        coin.type = "button"; coin.title = "온코인 주기 / 뺏기";
        coin.addEventListener("click", (e) => { e.stopPropagation(); closeModal("members-modal"); openCoinGift(u); });
        const kick = el("button", "btn sm danger", "탈퇴");
        kick.type = "button"; kick.title = "강제 탈퇴";
        kick.addEventListener("click", (e) => { e.stopPropagation(); kickUser(u); });
        const devReset = el("button", "btn sm ghost", "📱");
        devReset.type = "button"; devReset.title = "로그인 기기 목록 초기화 (기기를 잃어버렸을 때)";
        devReset.addEventListener("click", async (e) => {
          e.stopPropagation();
          if (!confirm(`${u.nickname || u.phone} 님의 로그인 기기 목록을 비울까요?\n기기를 잃어버려서 승인을 못 받을 때 써요. 다음에 처음 로그인한 기기가 믿는 기기가 돼요.`)) return;
          try { await deleteDoc(doc(db, "devices", u.phone)); toast("📱 기기 목록을 비웠어요"); } catch (err) { console.warn(err); toast("비우지 못했어요 (Firestore 규칙 확인)"); }
        });
        tools.append(coin, devReset, kick);
        row.append(tools);
      }
      return row;
    })
  );
}
async function openMembers() {
  if (!creatorMode) return;
  $("members-search").value = "";
  $("members-list").replaceChildren(el("p", "oc-help", "불러오는 중..."));
  openModal("members-modal");
  try {
    const snap = await getDocs(query(collection(db, "users"), limit(2000)));
    membersAll = snap.docs.map((d) => ({ phone: d.id, ...d.data() })).filter((u) => u.uid)
      .sort((a, b) => tsMillis(b.createdAt) - tsMillis(a.createdAt));
    renderMembers();
  } catch (err) {
    console.warn(err);
    $("members-list").replaceChildren(el("p", "oc-help", "불러오지 못했어요. Firestore 규칙을 확인해 주세요."));
  }
}
$("members-row").addEventListener("click", openMembers);
$("members-search").addEventListener("input", renderMembers);

/* ---------- 제작자: 회원 강제 탈퇴 ---------- */
// 할 수 있는 것: 프로필 · 온코인 · 게시물 · 친구목록 지우기 + 영구 정지 + 로그인 연결 끊기
// 못 하는 것: 그 사람의 이메일 로그인(계정) 자체는 못 지워요. 그건 본인만 지울 수 있어요.
async function kickUser(u) {
  if (!creatorMode || !u || !u.phone) return;
  if (u.phone === myPhone) return toast("내 계정은 여기서 못 지워요 (설정 → 회원 탈퇴)");
  const nick = u.nickname || formatPhone(u.phone);
  if (!confirm(`${nick}님을 강제 탈퇴시킬까요?\n\n· 프로필, 온코인, 게시물이 지워져요\n· 영구 정지돼요\n· 되돌릴 수 없어요`)) return;
  if (!confirm(`정말로요? ${nick}님의 자료가 전부 사라져요.`)) return;
  toast("지우는 중...");
  try {
    const at = Date.now();
    // 1) 영구 정지 (다시 못 쓰게)
    await setDoc(doc(db, "bans", u.phone), { until: 0, reason: "제작자 강제 탈퇴", at, nick: String(nick).slice(0, 12) });
    // 2) 온코인 · 하위 자료 지우기
    await deleteDoc(coinRef(u.phone)).catch(() => {});
    for (const sub of ["friends", "blocked", "likes", "visits", "posts"]) {
      try {
        const snap = await getDocs(collection(db, "users", u.phone, sub));
        for (const d of snap.docs) await deleteDoc(d.ref).catch(() => {});
      } catch (err) { console.warn(sub, err); }
    }
    // 3) 프로필 + 로그인 연결 지우기 (연결이 끊기면 그 사람은 로그인해도 들어올 수 없어요)
    if (u.uid) await deleteDoc(doc(db, "accounts", u.uid)).catch((e) => console.warn("accounts", e));
    await deleteDoc(doc(db, "users", u.phone));
    toast(`🗑️ ${nick}님을 탈퇴시켰어요`);
    membersAll = membersAll.filter((x) => x.phone !== u.phone);
    renderMembers();
  } catch (err) {
    console.warn(err);
    toast("탈퇴시키지 못했어요 (Firestore 규칙 확인)");
  }
}

/* ---------- 회원 탈퇴 ---------- */
$("delete-acc-btn").addEventListener("click", () => {
  $("delete-acc-form").reset();
  $("del-msg").textContent = "";
  openModal("delete-acc-modal");
});
$("delete-acc-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const user = auth.currentUser;
  const phone = myPhone;
  const msg = $("del-msg");
  if (!user || !phone) return;
  if (!$("del-agree").checked) { msg.textContent = "'위 내용을 확인했어요'를 체크해 주세요."; return; }
  if (!confirm("정말 탈퇴할까요? 되돌릴 수 없어요.")) return;
  const btn = $("del-go");
  btn.disabled = true;
  btn.textContent = "탈퇴하는 중...";
  msg.textContent = "";
  try {
    // 1) 본인 확인
    await reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email, $("del-pw").value));
    // 2) 모든 채팅방에서 나가기
    const name = nameOf(phone);
    const now = Date.now();
    for (const room of rooms.slice()) {
      try {
        const batch = writeBatch(db);
        const text = `${name}님이 탈퇴했습니다.`;
        batch.update(doc(db, "rooms", room.id), { members: arrayRemove(phone), lastMessage: text, lastAt: now, lastSender: phone });
        addSystemMessage(batch, room.id, text, now);
        await batch.commit();
      } catch (err) { console.warn("방 나가기 실패", room.id, err); }
    }
    // 3) 친구 / 차단 / 받은 공감 지우기
    await deleteDoc(coinRef(phone)).catch(() => {}); // 온코인 기록
    for (const sub of ["friends", "blocked", "likes", "visits", "posts"]) {
      try {
        const snap = await getDocs(collection(db, "users", phone, sub));
        for (const d of snap.docs) await deleteDoc(d.ref).catch(() => {});
      } catch (err) { console.warn(sub, err); }
    }
    // 4) 프로필 + 계정 연결 지우기
    const batch = writeBatch(db);
    batch.delete(doc(db, "users", phone));
    batch.delete(doc(db, "accounts", user.uid));
    await batch.commit();
    // 5) 알림 끄기, 이 기기 기록 지우기
    if (pushOn()) { await unsubscribePush().catch(() => {}); setPushChoice("relogin"); }
    try {
      for (const k of Object.keys(localStorage)) if (k.includes(phone) || k === "onchat-lock") localStorage.removeItem(k);
    } catch (err) { /* 괜찮음 */ }
    // 6) 로그인 계정 삭제
    await deleteUser(user);
    closeModal("delete-acc-modal");
    cleanupSession();
    showWelcome();
    alert("탈퇴했어요. 그동안 온챗을 써 줘서 고마워요 🙏");
  } catch (err) {
    console.warn(err);
    msg.textContent = pwError(err).replace("바꾸지 못했어요", "탈퇴하지 못했어요");
  } finally {
    btn.disabled = false;
    btn.textContent = "탈퇴하기";
  }
});


/* ================= 음성 메시지 ================= */
const VOICE_MAX_SEC = 60;
let rec = null; // { recorder, stream, chunks, start, timer, room, cancelled }
let voicePlaying = null; // { audio, node, id }

function voiceMime() {
  if (typeof MediaRecorder === "undefined") return null;
  for (const t of ["audio/webm;codecs=opus", "audio/mp4", "audio/webm", "audio/ogg;codecs=opus"]) {
    try { if (MediaRecorder.isTypeSupported(t)) return t; } catch (e) { /* 다음 */ }
  }
  return "";
}
function fmtDur(sec) {
  sec = Math.max(0, Math.round(sec));
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;
}
function showRecBar(on) {
  $("rec-bar").classList.toggle("hidden", !on);
  $("chat-form").classList.toggle("hidden", on);
  if (on) $("emo-panel").classList.add("hidden");
}
async function startVoice() {
  if (!currentRoom || $("chat-text").disabled || rec) return;
  const mime = voiceMime();
  if (mime === null || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    toast("이 브라우저는 녹음을 못 해요");
    return;
  }
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
  } catch (err) {
    console.warn(err);
    toast("🎤 마이크 허용이 필요해요. 폰 설정에서 마이크를 허용해 주세요");
    return;
  }
  const opts = { audioBitsPerSecond: 24000 };
  if (mime) opts.mimeType = mime;
  let recorder;
  try { recorder = new MediaRecorder(stream, opts); } catch (e) { recorder = new MediaRecorder(stream); }
  rec = { recorder, stream, chunks: [], start: Date.now(), room: currentRoom, cancelled: false };
  recorder.ondataavailable = (e) => { if (e.data && e.data.size) rec && rec.chunks.push(e.data); };
  recorder.onstop = finishVoice;
  recorder.start(250);
  $("rec-time").textContent = "0:00";
  rec.timer = setInterval(() => {
    if (!rec) return;
    const sec = (Date.now() - rec.start) / 1000;
    $("rec-time").textContent = fmtDur(Math.floor(sec));
    if (sec >= VOICE_MAX_SEC) stopVoice(false);
  }, 200);
  showRecBar(true);
  if (navigator.vibrate) try { navigator.vibrate(20); } catch (e) { /* 괜찮음 */ }
}
function stopVoice(cancel) {
  if (!rec) return;
  rec.cancelled = !!cancel;
  rec.dur = Math.min(VOICE_MAX_SEC, (Date.now() - rec.start) / 1000);
  clearInterval(rec.timer);
  try { if (rec.recorder.state !== "inactive") rec.recorder.stop(); else finishVoice(); } catch (e) { finishVoice(); }
}
async function finishVoice() {
  const r = rec;
  rec = null;
  showRecBar(false);
  if (!r) return;
  try { r.stream.getTracks().forEach((t) => t.stop()); } catch (e) { /* 괜찮음 */ }
  if (r.cancelled) return;
  if ((r.dur || 0) < 0.8) { toast("너무 짧아요. 조금 더 길게 녹음해 주세요"); return; }
  const type = (r.recorder.mimeType || r.chunks[0]?.type || "audio/webm").split(";")[0];
  const blob = new Blob(r.chunks, { type });
  if (blob.size > 650000) { toast("음성이 너무 커요. 조금 짧게 녹음해 주세요"); return; }
  const audio = await new Promise((res) => {
    const fr = new FileReader();
    fr.onload = () => res(String(fr.result || ""));
    fr.onerror = () => res("");
    fr.readAsDataURL(blob);
  });
  if (!safeAudio(audio)) { toast("녹음을 저장하지 못했어요"); return; }
  const dur = Math.max(1, Math.round(r.dur));
  const room = rooms.find((x) => x.id === r.room.id) || r.room;
  const item = { type: "voice", audio, dur, text: "" };
  if (replyTo && replyTo.roomId === room.id) { item.reply = { id: replyTo.id, sender: replyTo.sender, text: replyTo.text }; setReply(null); }
  sendItems([item], `🎤 음성 메시지 (${fmtDur(dur)})`, null, room);
}
// 앱이 만든 음성(data:audio/...;base64,...)만 재생
function safeAudio(src) {
  return typeof src === "string" && /^data:audio\/(webm|mp4|ogg|mpeg|aac|x-m4a)(;codecs=[a-z0-9.]+)?;base64,[A-Za-z0-9+/=]+$/.test(src) ? src : "";
}
$("voice-btn").addEventListener("click", startVoice);
$("rec-cancel").addEventListener("click", () => stopVoice(true));
$("rec-send").addEventListener("click", () => stopVoice(false));

function voiceBubble(m) {
  const wrap = el("div", "bubble voice");
  const play = el("button", "voice-play", "▶");
  play.type = "button";
  play.setAttribute("aria-label", "음성 재생");
  const bars = el("div", "voice-bars");
  // 메시지마다 모양이 다른 파형 (진짜 소리 모양은 아님)
  let h = 0;
  for (const ch of String(m.id || "v")) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const N = 22;
  for (let i = 0; i < N; i++) {
    h = (h * 1103515245 + 12345) >>> 0;
    const bar = el("i");
    bar.style.height = 25 + ((h >>> 16) % 75) + "%";
    bars.append(bar);
  }
  const dur = el("span", "voice-dur", fmtDur(m.dur || 0));
  wrap.append(play, bars, dur);
  const src = safeAudio(m.audio);
  play.addEventListener("click", (e) => {
    e.stopPropagation();
    if (!src) { toast("재생할 수 없는 음성이에요"); return; }
    if (voicePlaying && voicePlaying.id === m.id) { stopVoicePlay(); return; }
    stopVoicePlay();
    const audio = new Audio(src);
    voicePlaying = { audio, play, bars, dur, id: m.id, total: m.dur || 0 };
    play.textContent = "❚❚";
    audio.addEventListener("timeupdate", () => {
      if (!voicePlaying || voicePlaying.audio !== audio) return; // 멈춘 뒤 늦게 온 소식은 무시
      const t = audio.currentTime;
      const total = isFinite(audio.duration) && audio.duration > 0 ? audio.duration : (m.dur || 1);
      const on = Math.round((t / total) * N);
      [...bars.children].forEach((b, i) => b.classList.toggle("on", i < on));
      dur.textContent = fmtDur(t);
    });
    audio.addEventListener("ended", stopVoicePlay);
    audio.addEventListener("error", () => { toast("이 폰에서는 이 음성을 재생할 수 없어요"); stopVoicePlay(); });
    audio.play().catch(() => { toast("재생하지 못했어요"); stopVoicePlay(); });
  });
  return wrap;
}
function stopVoicePlay() {
  const v = voicePlaying;
  voicePlaying = null;
  if (!v) return;
  try { v.audio.pause(); } catch (e) { /* 괜찮음 */ }
  v.play.textContent = "▶";
  [...v.bars.children].forEach((b) => b.classList.remove("on"));
  v.dur.textContent = fmtDur(v.total);
}

/* ================= 채팅방 상단 고정 / 알림 끄기 ================= */
function isPinned(room) { return !!(room && room.pinned && room.pinned[myPhone]); }
function isMuted(room) { return !!(room && room.muted && room.muted[myPhone]); }
function renderRoomMenuToggles(room) {
  $("menu-pin").textContent = isPinned(room) ? "📌 상단 고정 해제" : "📌 채팅방 상단 고정";
  $("menu-mute").textContent = isMuted(room) ? "🔔 이 방 알림 켜기" : "🔕 이 방 알림 끄기";
  const n = schedOf(room.id).length;
  $("menu-schedule").textContent = n ? `⏰ 예약 메시지 (${n}개)` : "⏰ 예약 메시지";
}
async function toggleRoomPref(field, target) {
  const room = target || currentRoom;
  if (!room) return;
  const on = field === "pinned" ? !isPinned(room) : !isMuted(room);
  const value = field === "pinned" ? (on ? Date.now() : 0) : on;
  // 화면 먼저 바꾸고 저장
  room[field] = { ...(room[field] || {}), [myPhone]: value };
  if (room === currentRoom) renderRoomMenuToggles(room);
  renderRooms();
  try {
    await updateDoc(doc(db, "rooms", room.id), { [`${field}.${myPhone}`]: value });
    toast(field === "pinned" ? (on ? "📌 맨 위에 고정했어요" : "고정을 풀었어요") : (on ? "🔕 이 방 알림을 껐어요" : "🔔 이 방 알림을 켰어요"));
  } catch (err) {
    console.warn(err);
    toast("바꾸지 못했어요 (Firestore 규칙 확인)");
  }
}
$("menu-pin").addEventListener("click", () => toggleRoomPref("pinned"));
$("menu-mute").addEventListener("click", () => toggleRoomPref("muted"));

/* ================= 사진 모아보기 ================= */
$("menu-album").addEventListener("click", async () => {
  const room = currentRoom;
  if (!room) return;
  closeModal("room-menu");
  const grid = $("album-grid");
  $("album-title").textContent = "사진";
  grid.replaceChildren(el("p", "oc-help", "사진을 모으는 중..."));
  openModal("album-modal");
  try {
    const snap = await getDocs(messagesQuery(room.id, myJoinOf(room), limitToLast(600)));
    const photos = toMessages(snap)
      .filter((m) => m.type === "image" && !m.deleted && safeImage(m.image) && !(m.hiddenFor && m.hiddenFor.includes(myPhone)))
      .sort((a, b) => b.clientAt - a.clientAt);
    $("album-title").textContent = `사진 ${photos.length}장`;
    if (!photos.length) { grid.replaceChildren(el("p", "oc-help", "아직 주고받은 사진이 없어요.")); return; }
    const nodes = [];
    let lastDay = "";
    for (const m of photos) {
      const day = new Date(m.clientAt).toLocaleDateString("ko-KR", { year: "numeric", month: "long", day: "numeric" });
      if (day !== lastDay) { nodes.push(el("div", "album-date", day)); lastDay = day; }
      const img = el("img");
      img.src = safeImage(m.image);
      img.alt = "사진";
      img.loading = "lazy";
      img.addEventListener("click", () => openViewer(safeImage(m.image)));
      nodes.push(img);
    }
    grid.replaceChildren(...nodes);
  } catch (err) {
    console.warn(err);
    grid.replaceChildren(el("p", "oc-help", "사진을 불러오지 못했어요."));
  }
});

/* ================= 예약 메시지 =================
 * 알림 서버가 있으면 서버에 맡겨서 앱을 꺼도 보내져요(srv: true). 서버에 못 맡기면 예전처럼 이 폰에서 보냄.
 */
function schedKey() { return "onchat-sched-" + myPhone; }
function schedAll() {
  try { const v = JSON.parse(localStorage.getItem(schedKey()) || "[]"); return Array.isArray(v) ? v : []; } catch (e) { return []; }
}
function schedSave(list) {
  try { localStorage.setItem(schedKey(), JSON.stringify(list)); } catch (e) { toast("저장 공간이 부족해요"); }
}
function schedOf(roomId) { return schedAll().filter((x) => x.roomId === roomId && !(x.srv && x.at <= Date.now())).sort((a, b) => a.at - b.at); }
function fmtWhen(t) {
  return new Date(t).toLocaleString("ko-KR", { month: "numeric", day: "numeric", weekday: "short", hour: "numeric", minute: "2-digit" });
}
function localInputValue(t) {
  const d = new Date(t - new Date().getTimezoneOffset() * 60000);
  return d.toISOString().slice(0, 16);
}
function renderSchedBar() {
  const bar = $("sched-bar");
  const list = currentRoom ? schedOf(currentRoom.id) : [];
  bar.classList.toggle("hidden", list.length === 0);
  if (list.length) bar.textContent = `⏰ 예약 ${list.length}개 · 다음: ${fmtWhen(list[0].at)}`;
}
function renderSchedList() {
  const box = $("sched-list");
  const list = currentRoom ? schedOf(currentRoom.id) : [];
  if (!list.length) { box.replaceChildren(el("p", "oc-help", "예약한 메시지가 없어요.")); return; }
  box.replaceChildren(
    ...list.map((x) => {
      const row = el("div", "pick-row sched-item");
      const name = el("div", "name");
      name.append(x.text, el("div", "note", "⏰ " + fmtWhen(x.at) + (x.srv ? " · 앱을 꺼도 보내져요" : " · 이 폰에서 온챗이 켜져 있어야 보내져요")));
      const del = el("button", "btn sm ghost", "취소");
      del.type = "button";
      del.addEventListener("click", async () => {
        schedSave(schedAll().filter((y) => y.id !== x.id));
        renderSchedList(); renderSchedBar();
        if (x.srv) { try { await pushApi("/unschedule", { id: x.id }); } catch (e) { /* 괜찮음 */ } }
        toast("예약을 취소했어요");
      });
      row.append(name, del);
      return row;
    })
  );
}
function openSched() {
  if (!currentRoom) return;
  closeModal("room-menu");
  $("sched-form").reset();
  const soon = Date.now() + 10 * 60000;
  $("sched-at").value = localInputValue(soon);
  $("sched-at").min = localInputValue(Date.now() + 60000);
  renderSchedList();
  openModal("sched-modal");
}
$("menu-schedule").addEventListener("click", openSched);
$("sched-bar").addEventListener("click", openSched);
$("sched-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!currentRoom) return;
  const text = $("sched-text").value.trim().slice(0, 2000);
  const at = new Date($("sched-at").value).getTime();
  if (!text) return toast("보낼 메시지를 써 주세요");
  if (!at || isNaN(at)) return toast("보낼 시간을 골라 주세요");
  if (at < Date.now() + 30000) return toast("지금보다 나중 시간으로 골라 주세요");
  if (at > Date.now() + 366 * 86400000) return toast("1년 안으로 골라 주세요");
  const item = { id: "s" + Date.now() + Math.random().toString(36).slice(2, 6), roomId: currentRoom.id, text, at };
  // 서버에 맡기기 (앱을 꺼도 보내지게)
  let srv = false;
  const btn = e.submitter || $("sched-form").querySelector('button[type="submit"]');
  if (btn) btn.disabled = true;
  try {
    const u = auth.currentUser;
    if (PUSH_URL && u && u.refreshToken) {
      const res = await pushApi("/schedule", { ...item, refresh: u.refreshToken, appUrl: location.origin + location.pathname });
      srv = !!(res && res.ok);
    }
  } catch (err) { console.warn(err); }
  if (btn) btn.disabled = false;
  const list = schedAll();
  list.push({ ...item, srv });
  schedSave(list);
  $("sched-text").value = "";
  renderSchedList(); renderSchedBar();
  toast(srv ? `⏰ ${fmtWhen(at)}에 보낼게요 (앱을 꺼도 보내져요)` : `⏰ ${fmtWhen(at)}에 보낼게요 (이 폰에서 온챗이 켜져 있어야 해요)`);
});
let schedBusy = false;
async function runScheduled() {
  if (PANE || schedBusy || !myPhone || !roomsLoaded) return;
  // 서버에 맡긴 건: 시간 지나고 3분이 넘었는데도 서버에 남아 있으면(서버 1분 자동 실행이 꺼져 있는 등) 이 폰이 대신 보냄
  const srvDue = schedAll().filter((x) => x.srv && x.at + 180000 <= Date.now());
  const due = schedAll().filter((x) => !x.srv && x.at <= Date.now());
  if (!due.length && !srvDue.length) return;
  schedBusy = true;
  try {
    for (const x of srvDue) {
      let removed = false;
      try {
        const res = await pushApi("/unschedule", { id: x.id });
        if (res && res.ok) removed = !!(await res.json()).removed;
        else continue; // 서버에 못 물어봄 → 다음에 다시
      } catch (err) { continue; }
      schedSave(schedAll().filter((y) => y.id !== x.id));
      if (removed) due.push(x);   // 서버가 아직 안 보냄 → 여기서 보냄
    }
    // 먼저 목록에서 빼고 보냄 (두 번 보내지 않게). 못 보내면 "못 보낸 메시지"로 남아 자동 재전송
    const ids = new Set(due.map((x) => x.id));
    schedSave(schedAll().filter((x) => !ids.has(x.id)));
    for (const x of due) {
      const room = allRooms.find((r) => r.id === x.roomId);
      if (!room || !room.members.includes(myPhone)) continue;
      const late = Date.now() - x.at > 120000;
      await sendItems([{ type: "text", text: x.text }], x.text, null, room);
      toast(late ? "⏰ 예약 시간이 지나서 방금 보냈어요" : "⏰ 예약 메시지를 보냈어요");
    }
  } finally {
    schedBusy = false;
    renderSchedBar();
  }
}
setInterval(runScheduled, 15000);
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") setTimeout(runScheduled, 1500); });

/* ================= 업데이트 소식 ================= */
// 업데이트할 때마다 맨 위에 추가. 맨 위 id 가 바뀌면 사람들에게 창이 한 번 떠요 (작은 수정이면 id 는 그대로 두고 items 에만 추가)
const NEWS_LIST = [
  { id: "V1.4.0", ver: "V1.4.0", date: "2026.12.28", items: [
    "☑️ <b>할 일 체크</b> — 채팅방 메뉴(☰)의 '할 일 만들기'로 목록을 올리면, 방 사람 모두가 같이 체크해요",
  ] },
  { id: "V1.3.0", ver: "V1.3.0", date: "2026.12.27", items: [
    "🎬 <b>동영상 3분까지</b> — 자동으로 압축해서 보내요. 20초까지는 화질도 고를 수 있어요 (7일 뒤 자동 삭제)",
    "📥 <b>사진·동영상 저장</b> — 사진과 동영상 밑의 '저장'을 눌러요",
    "⛶ <b>크게 보기</b> — 사진과 동영상을 화면 가득 볼 수 있어요",
    "🔐 <b>새 기기 로그인 확인</b> — 처음 쓰는 기기는 원래 기기에 나온 숫자 4자리를 넣어야 들어와요",
  ] },
  { ver: "12월 하순", date: "2026.12.20 ~ 26", items: [
    "♟️ <b>체스</b>와 <b>게임챗</b> — 얼굴 보면서 체스를 둬요",
    "📍 <b>위치 보내기</b> · 📝 <b>나와의 채팅</b>",
    "🪟 <b>컴퓨터에서 채팅방 3개 같이 보기</b> — 설정에서 켜요",
    "🖱️ 컴퓨터에서 말풍선에 마우스를 올리면 답장·감정 표현 버튼이 나와요",
    "🥚 온챗 어딘가에 <b>숨은 업적</b>이 있어요. 찾으면 코인!",
  ] },
  { ver: "12월 중순", date: "2026.12.13 ~ 17", items: [
    "🎨 <b>이모티콘 만들기</b> — 상점에서 직접 그려요. 뽑히면 모두가 써요",
    "📹 <b>비디오챗</b> · ✊ <b>가위바위보</b>",
    "🛍️ <b>상점 탭</b> — 이모티콘, 프로필 테두리, 채팅방 배경, 이벤트",
    "🔎 <b>모든 대화에서 찾기</b> · 👉 채팅 목록 옆으로 밀기",
  ] },
  { ver: "11월", date: "2026.11.28", items: [
    "🎂 생일 알림 · 👀 방문자 수 · ❤️ 메시지 공감 · 📊 투표 · 🎨 채팅방 배경",
  ] },
];
const NEWS = NEWS_LIST[0];
const NEWS_KEY = "onchat-news-seen";
function openNews(markSeen) {
  $("news-title").textContent = "🎉 업데이트 소식";
  $("news-body").replaceChildren(...NEWS_LIST.flatMap((n, k) => {
    const ul = el("ul");
    for (const html of n.items) {
      const li = el("li");
      li.innerHTML = html; // 앱에 직접 쓴 글만 (사용자 입력 아님)
      ul.append(li);
    }
    return [el("div", "news-ver" + (k ? " old" : ""), `${k ? "" : "✨ 새 버전 "}${n.ver} · ${n.date}`), ul];
  }));
  openModal("news-modal");
  if (markSeen) try { localStorage.setItem(NEWS_KEY, NEWS.id); } catch (e) { /* 괜찮음 */ }
}
$("news-ok").addEventListener("click", () => closeModal("news-modal"));
$("news-row").addEventListener("click", () => openNews(true));
function maybeShowNews() {
  setTimeout(() => {
    if (!myPhone) return;
    let seen = null;
    try { seen = localStorage.getItem(NEWS_KEY); } catch (e) { return; }
    if (seen === NEWS.id) return;
    // 방금 처음 가입한 사람에겐 안 보여 줌 (전부 새로운 거니까)
    if (!me) return; // 내 프로필을 아직 못 불러왔으면 다음에
    const created = tsMillis(me.createdAt);
    if (!seen && created && Date.now() - created < 6 * 3600000) {
      try { localStorage.setItem(NEWS_KEY, NEWS.id); } catch (e) { /* 괜찮음 */ }
      return;
    }
    if (document.querySelector(".overlay:not(.hidden)")) return; // 다른 창이 떠 있으면 다음에
    openNews(true);
  }, 2200);
}


/* ================= 사용 통계 (대시보드용) ================= */
// 메시지를 보낼 때마다 바로 쓰지 않고 모았다가 1분마다 한 번에 (무료 쓰기 횟수 아끼기)
function dayKey(t = Date.now()) {
  const d = new Date(t);
  return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`;
}
let statPending = null;
let statTimer = null;
function statBump(items) {
  if (!myPhone) return;
  if (!statPending) statPending = { day: dayKey(), msgs: 0, kinds: {}, emos: {} };
  for (const it of items) {
    statPending.msgs++;
    const k = ["text", "image", "voice", "emoticon"].includes(it.type) ? it.type : "text";
    statPending.kinds[k] = (statPending.kinds[k] || 0) + 1;
    if (it.type === "emoticon" && typeof it.emo === "string" && /^[a-z]+\/[a-z]+$/.test(it.emo)) {
      const ek = it.emo.replace("/", "__");
      statPending.emos[ek] = (statPending.emos[ek] || 0) + 1;
    }
  }
  if (!statTimer) statTimer = setTimeout(flushStats, 60000);
}
async function flushStats() {
  clearTimeout(statTimer);
  statTimer = null;
  const p = statPending;
  statPending = null;
  if (!p || !p.msgs || !myPhone) return;
  const data = { day: p.day, msgs: increment(p.msgs), kinds: {}, emos: {} };
  for (const [k, n] of Object.entries(p.kinds)) data.kinds[k] = increment(n);
  for (const [k, n] of Object.entries(p.emos)) data.emos[k] = increment(n);
  try { await setDoc(doc(db, "stats", p.day), data, { merge: true }); } catch (e) { console.warn("stats", e); }
}
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") flushStats(); });
// 오늘 처음 들어오면 "오늘 접속" 한 번 기록
async function markActiveToday() {
  const day = dayKey();
  const key = "onchat-active-" + myPhone;
  try { if (localStorage.getItem(key) === day) return; } catch (e) { /* 괜찮음 */ }
  try {
    await setDoc(doc(db, "stats", day, "active", myPhone), { at: Date.now() });
    try { localStorage.setItem(key, day); } catch (e) { /* 괜찮음 */ }
  } catch (e) { console.warn("active", e); }
}

/* ================= 신고하기 ================= */
const REPORT_REASONS = ["욕설 · 괴롭힘", "스팸 · 광고", "이상한 사진", "다른 사람인 척 (사칭)", "기타"];
let reportCtx = null; // { target, msg, roomId }
function openReport(ctx) {
  if (!ctx || !ctx.target || ctx.target === myPhone) return;
  reportCtx = ctx;
  $("report-form").reset();
  $("report-title").textContent = ctx.msg ? "메시지 신고" : "사용자 신고";
  $("report-target").textContent = `신고할 사람: ${nameOf(ctx.target)}` + (ctx.msg ? ` · "${String(ctx.msg.text || previewOf(ctx.msg)).slice(0, 40)}"` : "");
  $("report-reasons").replaceChildren(
    ...REPORT_REASONS.map((r, i) => {
      const lab = el("label");
      const inp = el("input");
      inp.type = "radio";
      inp.name = "report-reason";
      inp.value = r;
      if (i === 0) inp.checked = true;
      lab.append(inp, r);
      return lab;
    })
  );
  openModal("report-modal");
}
function previewOf(m) {
  if (!m) return "";
  if (m.type === "image") return "사진";
  if (m.type === "voice") return "음성 메시지";
  if (m.type === "emoticon") return "이모티콘";
  return m.text || "";
}
$("report-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const ctx = reportCtx;
  if (!ctx || !myPhone) return;
  const reason = (document.querySelector('input[name="report-reason"]:checked') || {}).value || "기타";
  const data = {
    from: myPhone,
    fromNick: nameOf(myPhone).slice(0, 12),
    target: ctx.target,
    targetNick: nameOf(ctx.target).slice(0, 12),
    reason,
    detail: $("report-detail").value.trim().slice(0, 300),
    msgText: ctx.msg ? String(previewOf(ctx.msg)).slice(0, 300) : "",
    msgId: ctx.msg ? String(ctx.msg.id || "") : "",
    roomId: ctx.roomId || "",
    status: "new",
    at: Date.now(),
  };
  try {
    await setDoc(doc(collection(db, "reports")), data);
    closeModal("report-modal");
    toast("🚨 신고했어요. 온챗팀이 확인할게요");
  } catch (err) {
    console.warn(err);
    toast("신고하지 못했어요 (Firestore 규칙 확인)");
  }
});
$("mm-report").addEventListener("click", () => {
  const m = menuMsg;
  if (!m || m.sender === myPhone) return;
  closeModal("msg-menu");
  openReport({ target: m.sender, msg: m, roomId: currentRoom && currentRoom.id });
});

/* ---------- 신고함 (제작자) ---------- */
let reports = [];
let reportsTab = "new";
let reportsStop = null;
function startReports() {
  if (reportsStop) return;
  let first = true;
  reportsStop = onSnapshot(query(collection(db, "reports"), orderBy("at"), limitToLast(200)), (snap) => {
    const before = reports.filter((r) => r.status === "new").length;
    reports = snap.docs.map((d) => ({ id: d.id, ...d.data() })).reverse();
    const now = reports.filter((r) => r.status === "new").length;
    if (!first && now > before) toast("🚨 새 신고가 들어왔어요");
    first = false;
    const badge = $("reports-badge");
    badge.textContent = String(now);
    badge.classList.toggle("hidden", now === 0);
    if (!$("reports-modal").classList.contains("hidden")) renderReports();
  }, (err) => console.warn(err));
}
function renderReports() {
  $("rp-new").classList.toggle("on", reportsTab === "new");
  $("rp-done").classList.toggle("on", reportsTab === "done");
  const list = reports.filter((r) => (reportsTab === "new" ? r.status === "new" : r.status !== "new"));
  $("reports-title").textContent = `신고함 (처리 전 ${reports.filter((r) => r.status === "new").length}개)`;
  if (!list.length) {
    $("reports-list").replaceChildren(el("p", "oc-empty", reportsTab === "new" ? "처리할 신고가 없어요 👍" : "처리한 신고가 없어요."));
    return;
  }
  $("reports-list").replaceChildren(
    ...list.map((r) => {
      const card = el("div", "rp-card");
      const head = el("div", "rp-head");
      head.append(el("span", "rp-reason", r.reason || "기타"), el("span", "rp-time", new Date(r.at).toLocaleString("ko-KR", { month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit" })));
      card.append(head, el("div", "", `신고된 사람: ${r.targetNick || ""} (${formatPhone(r.target)})`), el("div", "", `신고한 사람: ${r.fromNick || ""} (${formatPhone(r.from)})`));
      if (r.msgText) card.append(el("div", "rp-msg", r.msgText));
      if (r.detail) card.append(el("div", "", "📝 " + r.detail));
      const btns = el("div", "rp-btns");
      const view = el("button", "btn sm ghost", "신고된 사람 프로필");
      view.type = "button";
      view.addEventListener("click", async () => {
        try {
          const snap = await getDoc(doc(db, "users", r.target));
          closeModal("reports-modal");
          openProfile(snap.exists() ? { phone: r.target, ...snap.data() } : { phone: r.target, nickname: r.targetNick || formatPhone(r.target) }, false);
        } catch (err) { toast("프로필을 못 불러왔어요"); }
      });
      const msg = el("button", "btn sm ghost", "온챗으로 메시지");
      msg.type = "button";
      msg.addEventListener("click", () => {
        closeModal("reports-modal");
        if (!ocInbox.some((t) => t.phone === r.target)) ocInbox = [{ phone: r.target, nickname: r.targetNick }, ...ocInbox];
        setOcMode("thread", r.target);
      });
      const done = el("button", "btn sm", r.status === "new" ? "✔ 처리 완료" : "↩ 처리 전으로");
      done.type = "button";
      done.addEventListener("click", async () => {
        try { await updateDoc(doc(db, "reports", r.id), { status: r.status === "new" ? "done" : "new" }); } catch (err) { toast("바꾸지 못했어요"); }
      });
      const del = el("button", "btn sm ghost", "지우기");
      del.type = "button";
      del.addEventListener("click", async () => {
        if (!confirm("이 신고를 지울까요?")) return;
        try { await deleteDoc(doc(db, "reports", r.id)); } catch (err) { toast("지우지 못했어요"); }
      });
      const ban = el("button", "btn sm danger", "🚫 정지");
      ban.type = "button";
      ban.addEventListener("click", () => { closeModal("reports-modal"); openBan(r.target, r.targetNick, r.reason); });
      btns.append(view, msg, ban, done, del);
      card.append(btns);
      return card;
    })
  );
}
$("reports-row").addEventListener("click", () => { if (!creatorMode) return; reportsTab = "new"; renderReports(); openModal("reports-modal"); });
$("rp-new").addEventListener("click", () => { reportsTab = "new"; renderReports(); });
$("rp-done").addEventListener("click", () => { reportsTab = "done"; renderReports(); });

/* ---------- 대시보드 (제작자) ---------- */
function dashTile(label, value, sub, warn) {
  const t = el("div", "dash-tile" + (warn ? " warn" : ""));
  t.append(el("div", "l", label), el("div", "v", typeof value === "number" ? value.toLocaleString() : String(value)));
  if (sub) t.append(el("div", "d", sub));
  return t;
}
async function openDash() {
  if (!creatorMode) return;
  const body = $("dash-body");
  body.replaceChildren(el("p", "oc-help", "숫자를 모으는 중..."));
  openModal("dash-modal");
  await flushStats(); // 내 것부터 반영
  try {
    const days = [];
    for (let i = 6; i >= 0; i--) days.push(dayKey(Date.now() - i * 86400000));
    const today = days[6];
    const [usersSnap, statSnaps, activeSnap, yActiveSnap] = await Promise.all([
      getDocs(query(collection(db, "users"), limit(2000))),
      Promise.all(days.map((d) => getDoc(doc(db, "stats", d)).catch(() => null))),
      getDocs(collection(db, "stats", today, "active")).catch(() => ({ size: 0 })),
      getDocs(collection(db, "stats", days[5], "active")).catch(() => ({ size: 0 })),
    ]);
    const users = usersSnap.docs.map((d) => d.data()).filter((u) => u.uid);
    const startToday = new Date(); startToday.setHours(0, 0, 0, 0);
    const t0 = startToday.getTime();
    const joinedToday = users.filter((u) => tsMillis(u.createdAt) >= t0).length;
    const joined7 = users.filter((u) => tsMillis(u.createdAt) >= t0 - 6 * 86400000).length;
    const stats = statSnaps.map((s) => (s && s.exists() ? s.data() : {}));
    const msgs = stats.map((x) => Number(x.msgs) || 0);
    const emoTotal = {};
    for (const x of stats) for (const [k, n] of Object.entries(x.emos || {})) emoTotal[k] = (emoTotal[k] || 0) + (Number(n) || 0);
    const kindsToday = stats[6].kinds || {};
    const newReports = reports.filter((r) => r.status === "new").length;
    const waitingQ = ocInbox.reduce((s, t) => s + (t.creatorUnread || 0), 0);

    const tiles = el("div", "dash-tiles");
    tiles.append(
      dashTile("전체 가입자", users.length, `오늘 +${joinedToday} · 7일 +${joined7}`),
      dashTile("오늘 접속한 사람", activeSnap.size || 0, `어제 ${yActiveSnap.size || 0}명`),
      dashTile("오늘 보낸 메시지", msgs[6], `어제 ${msgs[5].toLocaleString()}개`),
      dashTile("7일 메시지", msgs.reduce((a, b) => a + b, 0), `하루 평균 ${Math.round(msgs.reduce((a, b) => a + b, 0) / 7)}개`),
      dashTile("처리 전 신고", newReports, newReports ? "신고함을 확인해 주세요" : "깨끗해요 👍", newReports > 0),
      dashTile("안 읽은 문의", waitingQ, waitingQ ? "온챗 문의함 확인" : "다 읽었어요", waitingQ > 0),
    );
    const max = Math.max(1, ...msgs);
    const bars = el("div", "dash-bars");
    days.forEach((d, i) => {
      const b = el("div", "dash-bar" + (i === 6 ? " today" : ""));
      const bar = el("i");
      bar.style.height = Math.round((msgs[i] / max) * 85) + "%";
      const dt = new Date(Number(d.slice(0, 4)), Number(d.slice(4, 6)) - 1, Number(d.slice(6)));
      b.append(el("b", "", String(msgs[i])), bar, el("span", "", i === 6 ? "오늘" : `${dt.getMonth() + 1}/${dt.getDate()}`));
      bars.append(b);
    });
    const kindLine = el("p", "oc-help", `오늘: 글 ${kindsToday.text || 0} · 사진 ${kindsToday.image || 0} · 음성 ${kindsToday.voice || 0} · 이모티콘 ${kindsToday.emoticon || 0}`);
    const top = Object.entries(emoTotal).sort((a, b) => b[1] - a[1]).slice(0, 5);
    const emos = el("div", "dash-emos");
    if (!top.length) emos.append(el("p", "oc-help", "아직 이모티콘 기록이 없어요."));
    top.forEach(([k, n], i) => {
      const code = k.replace("__", "/");
      const row = el("div", "dash-emo");
      row.append(el("span", "", `${i + 1}`), emoticonImg(code), el("span", "", (EMOTICONS[code.split("/")[0]] || {}).name || code), el("span", "n", `${n.toLocaleString()}번`));
      emos.append(row);
    });
    body.replaceChildren(
      tiles,
      el("div", "dash-h", "📈 최근 7일 메시지"), bars, kindLine,
      el("div", "dash-h", "🏆 인기 이모티콘 (7일)"), emos,
      el("p", "oc-help", "메시지 수는 이번 업데이트부터 세기 시작했어요. 업데이트 안 한 폰에서 보낸 건 안 세져요."),
    );
  } catch (err) {
    console.warn(err);
    body.replaceChildren(el("p", "oc-help", "불러오지 못했어요. Firestore 규칙을 확인해 주세요."));
  }
}
$("dash-row").addEventListener("click", openDash);


/* ================= 앱 버전 바꾸기 (제작자) ================= */
$("ver-row").addEventListener("click", async () => {
  if (!creatorMode) return;
  const v = prompt("모든 사람 설정에 보일 버전을 입력하세요 (예: V1.2.5)", shownVersion);
  if (v === null) return;
  const val = v.trim().slice(0, 20);
  if (!val) return toast("버전을 입력해 주세요");
  if (pickVersion(val) !== val && val !== DEFAULT_SHOWN_VERSION) return toast(`지금 앱 버전(${DEFAULT_SHOWN_VERSION})보다 높은 버전만 넣을 수 있어요`);
  try {
    const u = ocUser();
    await setDoc(doc(db, "official", OC_ID), {
      nickname: u.nickname, statusMessage: u.statusMessage || "", photo: u.photo || "", bg: u.bg || "",
      youtube: safeYoutube(u.youtube) || "", appVersion: val,
    });
    toast(`🏷️ 버전을 ${val}(으)로 바꿨어요`);
  } catch (err) {
    console.warn(err);
    toast("바꾸지 못했어요 (Firestore 규칙 확인)");
  }
});

/* ================= 정지 ================= */
// bans/{번호} = { until: 끝나는 시간(0이면 영구), reason, at }
let myBan = null;
function banActive(b) { return !!(b && (b.until === 0 || b.until > Date.now())); }
function banText(b) {
  const when = b.until === 0 ? "영구 정지" : `${new Date(b.until).toLocaleString("ko-KR", { month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit" })}까지`;
  return `🚫 계정이 정지됐어요 (${when}) · 사유: ${b.reason || "운영 정책 위반"} · 문의는 온챗 채팅으로`;
}
function applyBan() {
  const on = banActive(myBan);
  $("ban-banner").classList.toggle("hidden", !on || !currentRoom);
  if (on) $("ban-banner").textContent = banText(myBan);
  // 온챗 공식 채팅: 왜 막혔는지 알려 주고, 여기서는 문의할 수 있다고 안내
  $("oc-ban").classList.toggle("hidden", !on || ocMode !== "user");
  if (on) $("oc-ban").textContent = banText(myBan).replace(" · 문의는 온챗 채팅으로", " · 여기에 문의를 쓸 수 있어요");
  $("oc-text").placeholder = on && ocMode === "user" ? "정지 문의 쓰기 (여기는 보낼 수 있어요)"
    : ocMode === "notice" ? "공지 내용 쓰기" : ocMode === "thread" ? "온챗으로 답장하기" : "온챗에 물어보기";
  if (currentRoom) {
    if (on) {
      $("chat-text").disabled = true;
      $("attach-btn").disabled = true;
      $("voice-btn").disabled = true;
      $("send-btn").disabled = true;
      $("chat-text").placeholder = "정지된 계정은 메시지를 보낼 수 없어요";
    } else if ($("chat-text").placeholder.startsWith("정지된")) {
      $("chat-text").disabled = false;
      $("attach-btn").disabled = false;
      $("voice-btn").disabled = false;
      $("chat-text").placeholder = "메시지 입력";
    }
  }
}
function startBanWatch(phone) {
  let first = true;
  const stop = onSnapshot(doc(db, "bans", phone), (snap) => {
    const was = banActive(myBan);
    myBan = snap.exists() ? snap.data() : null;
    const now = banActive(myBan);
    if (now && (first || !was)) setTimeout(() => alert(banText(myBan).replace(" · 문의", "\n\n문의").replace(" · 사유", "\n사유")), 600);
    if (!now && was && !first) toast("✅ 계정 정지가 풀렸어요");
    first = false;
    applyBan();
  }, (err) => console.warn(err));
  const t = setInterval(applyBan, 60000); // 기간이 끝나면 자동으로 풀림
  return () => { stop(); clearInterval(t); myBan = null; };
}
const BAN_DAYS = [[1, "1일"], [3, "3일"], [7, "7일"], [30, "30일"], [0, "영구 정지"]];
let banTarget = null;
function openBan(target, nick, reason) {
  if (!creatorMode || !target || target === myPhone) return;
  banTarget = { phone: target, nick: nick || nameOf(target) };
  $("ban-target").textContent = `정지할 사람: ${banTarget.nick} (${formatPhone(target)})`;
  $("ban-reason").value = reason || "";
  $("ban-days").replaceChildren(
    ...BAN_DAYS.map(([d, label], i) => {
      const lab = el("label");
      const inp = el("input");
      inp.type = "radio";
      inp.name = "ban-days";
      inp.value = String(d);
      if (i === 0) inp.checked = true;
      lab.append(inp, label);
      return lab;
    })
  );
  openModal("ban-modal");
}
$("ban-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!creatorMode || !banTarget) return;
  const days = Number((document.querySelector('input[name="ban-days"]:checked') || {}).value || 1);
  const reason = $("ban-reason").value.trim().slice(0, 60);
  if (!reason) return toast("사유를 써 주세요");
  const until = days === 0 ? 0 : Date.now() + days * 86400000;
  if (!confirm(`${banTarget.nick}님을 ${days === 0 ? "영구" : days + "일"} 정지할까요?`)) return;
  try {
    const at = Date.now();
    const batch = writeBatch(db);
    batch.set(doc(db, "bans", banTarget.phone), { until, reason, at, nick: String(banTarget.nick).slice(0, 12) });
    const text = `🚫 운영 정책 위반으로 계정이 ${days === 0 ? "영구" : days + "일"} 정지됐어요.\n사유: ${reason}\n문의할 게 있으면 여기에 답장해 주세요.`;
    batch.set(doc(collection(db, "support", banTarget.phone, "messages")), { from: OC_ID, text, at });
    batch.set(doc(db, "support", banTarget.phone), { phone: banTarget.phone, nickname: String(banTarget.nick).slice(0, 12), lastText: text.slice(0, 100), lastAt: at, lastFrom: OC_ID, userUnread: increment(1) }, { merge: true });
    await batch.commit();
    closeModal("ban-modal");
    toast(`🚫 ${banTarget.nick}님을 정지했어요`);
  } catch (err) {
    console.warn(err);
    toast("정지하지 못했어요 (Firestore 규칙 확인)");
  }
});
async function unban(phone, nick) {
  if (!creatorMode) return;
  if (!confirm(`${nick || formatPhone(phone)}님의 정지를 풀까요?`)) return;
  try {
    await deleteDoc(doc(db, "bans", phone));
    toast("✅ 정지를 풀었어요");
    if (!$("bans-modal").classList.contains("hidden")) openBans();
  } catch (err) { console.warn(err); toast("풀지 못했어요"); }
}
async function openBans() {
  if (!creatorMode) return;
  const box = $("bans-list");
  box.replaceChildren(el("p", "oc-help", "불러오는 중..."));
  openModal("bans-modal");
  try {
    const snap = await getDocs(collection(db, "bans"));
    const list = snap.docs.map((d) => ({ phone: d.id, ...d.data() })).filter(banActive).sort((a, b) => (b.at || 0) - (a.at || 0));
    $("bans-title").textContent = `정지된 사용자 (${list.length}명)`;
    if (!list.length) { box.replaceChildren(el("p", "oc-help", "정지된 사람이 없어요 👍")); return; }
    box.replaceChildren(...list.map((b) => {
      const row = el("div", "pick-row");
      const name = el("div", "name");
      name.append(`${b.nick || formatPhone(b.phone)}`, el("div", "note", `${formatPhone(b.phone)} · ${b.until === 0 ? "영구" : new Date(b.until).toLocaleDateString("ko-KR") + "까지"} · ${b.reason || ""}`));
      const btn = el("button", "btn sm ghost", "해제");
      btn.type = "button";
      btn.addEventListener("click", () => unban(b.phone, b.nick));
      row.append(name, btn);
      return row;
    }));
  } catch (err) {
    console.warn(err);
    box.replaceChildren(el("p", "oc-help", "불러오지 못했어요. Firestore 규칙을 확인해 주세요."));
  }
}
$("bans-row").addEventListener("click", openBans);
async function isBanned(phone) {
  try { const s = await getDoc(doc(db, "bans", phone)); return s.exists() && banActive(s.data()) ? s.data() : null; } catch (e) { return null; }
}

/* ================= 메시지 공감 ================= */
const MSG_REACTS = [["heart", "❤️"], ["like", "👍"], ["haha", "😆"], ["wow", "😮"], ["sad", "😢"], ["fire", "🔥"]];
const MSG_REACT_EMOJI = Object.fromEntries(MSG_REACTS);
function renderMenuReacts(m) {
  const box = $("mm-reacts");
  const can = !m.deleted && m.type !== "system" && !!currentRoom && !$("chat-text").disabled;
  box.classList.toggle("hidden", !can);
  if (!can) return;
  const mine = (m.reacts || {})[myPhone];
  box.replaceChildren(...MSG_REACTS.map(([k, e]) => {
    const b = el("button", mine === k ? "on" : "", e);
    b.type = "button";
    b.setAttribute("aria-label", "공감 " + e);
    b.addEventListener("click", () => { closeModal("msg-menu"); toggleMsgReact(m, k); });
    return b;
  }));
}
async function toggleMsgReact(m, kind) {
  const room = currentRoom;
  if (!room || !m || !m.id) return;
  const cur = (m.reacts || {})[myPhone];
  const next = cur === kind ? "" : kind;
  const reacts = { ...(m.reacts || {}) };
  if (next) reacts[myPhone] = next; else delete reacts[myPhone];
  patchLocalMessage(m.id, { reacts });
  try {
    await updateDoc(doc(db, "rooms", room.id, "messages", m.id), { [`reacts.${myPhone}`]: next });
    if (navigator.vibrate) try { navigator.vibrate(10); } catch (e) { /* 괜찮음 */ }
  } catch (err) {
    console.warn(err);
    patchLocalMessage(m.id, { reacts: m.reacts || {} });
    toast("공감하지 못했어요");
  }
}
function msgReactsRow(m) {
  const r = m.reacts || {};
  const counts = {};
  for (const [p, k] of Object.entries(r)) if (k && MSG_REACT_EMOJI[k]) (counts[k] = counts[k] || []).push(p);
  const kinds = MSG_REACTS.filter(([k]) => counts[k]);
  if (!kinds.length) return null;
  const row = el("div", "msg-reacts");
  for (const [k, e] of kinds) {
    const b = el("button", counts[k].includes(myPhone) ? "on" : "", `${e} ${counts[k].length}`);
    b.type = "button";
    b.addEventListener("click", () => showReactors(m));
    row.append(b);
  }
  return row;
}
function showReactors(m) {
  const r = m.reacts || {};
  const list = Object.entries(r).filter(([, k]) => k && MSG_REACT_EMOJI[k]);
  $("likes-title").textContent = `공감한 사람 ${list.length}`;
  $("likes-list").replaceChildren(...list.map(([p, k]) => {
    const row = el("div", "pick-row");
    row.append(makeAvatar(userOf(p)), el("div", "name", nameOf(p) + (p === myPhone ? " (나)" : "")), el("span", "likes-total", MSG_REACT_EMOJI[k]));
    if (p === myPhone) { row.style.cursor = "pointer"; row.addEventListener("click", () => { closeModal("likes-modal"); toggleMsgReact(m, k); }); }
    return row;
  }));
  openModal("likes-modal");
}

/* ================= 투표 ================= */
function pollOptRow(val) {
  const row = el("div", "poll-opt-row");
  const inp = el("input", "input");
  inp.type = "text";
  inp.maxLength = 40;
  inp.placeholder = "항목";
  inp.value = val || "";
  const del = el("button", "", "✕");
  del.type = "button";
  del.setAttribute("aria-label", "항목 빼기");
  del.addEventListener("click", () => { if ($("poll-opts").children.length > 2) row.remove(); });
  row.append(inp, del);
  return row;
}
$("menu-poll").addEventListener("click", () => {
  if (!currentRoom) return;
  if (banActive(myBan)) return toast("정지된 계정은 투표를 만들 수 없어요");
  closeModal("room-menu");
  $("poll-form").reset();
  $("poll-opts").replaceChildren(pollOptRow(), pollOptRow());
  openModal("poll-modal");
  setTimeout(() => $("poll-q").focus(), 80);
});
$("poll-add").addEventListener("click", () => {
  if ($("poll-opts").children.length >= 6) return toast("항목은 6개까지예요");
  const r = pollOptRow();
  $("poll-opts").append(r);
  r.querySelector("input").focus();
});
$("poll-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const room = currentRoom;
  if (!room) return;
  const q = $("poll-q").value.trim().slice(0, 100);
  const opts = [...$("poll-opts").querySelectorAll("input")].map((i) => i.value.trim().slice(0, 40)).filter(Boolean);
  if (!q) return toast("질문을 써 주세요");
  if (opts.length < 2) return toast("항목을 2개 이상 써 주세요");
  if (new Set(opts).size !== opts.length) return toast("같은 항목이 있어요");
  closeModal("poll-modal");
  await sendItems([{ type: "poll", text: q, poll: { q, opts, multi: $("poll-multi").checked }, votes: {}, closed: false }], `📊 투표: ${q}`, null, room);
});
function pollBubble(m) {
  const poll = m.poll || {};
  const opts = Array.isArray(poll.opts) ? poll.opts : [];
  const votes = m.votes || {};
  const box = el("div", "bubble poll" + (poll.multi ? " multi" : ""));
  const voters = Object.entries(votes).filter(([, v]) => Array.isArray(v) && v.length);
  const counts = opts.map((_, i) => voters.filter(([, v]) => v.includes(i)).length);
  const mine = Array.isArray(votes[myPhone]) ? votes[myPhone] : [];
  const closed = !!m.closed;
  box.append(el("div", "poll-q", "📊 " + (poll.q || m.text || "투표")), el("div", "poll-sub", (poll.multi ? "여러 개 선택 가능" : "하나만 선택") + (closed ? " · 마감됨" : "")));
  const max = Math.max(1, voters.length);
  opts.forEach((o, i) => {
    const item = el("button", "poll-item" + (mine.includes(i) ? " on" : ""));
    item.type = "button";
    item.disabled = closed || banActive(myBan);
    const fill = el("div", "fill");
    fill.style.width = Math.round((counts[i] / max) * 100) + "%";
    item.append(fill, el("span", "ck", mine.includes(i) ? "✓" : ""), el("span", "t", String(o)), el("span", "n", String(counts[i])));
    item.addEventListener("click", (e) => { e.stopPropagation(); if (!longPressed) votePoll(m, i); });
    box.append(item);
  });
  const foot = el("div", "poll-foot");
  const who = el("button", "", `${voters.length}명 참여 ›`);
  who.type = "button";
  who.addEventListener("click", (e) => { e.stopPropagation(); showVoters(m); });
  foot.append(who);
  if (m.sender === myPhone && !closed) {
    const end = el("button", "", "투표 마감");
    end.type = "button";
    end.addEventListener("click", async (e) => {
      e.stopPropagation();
      if (!confirm("투표를 마감할까요? 더 이상 투표할 수 없어요.")) return;
      try { await updateDoc(doc(db, "rooms", currentRoom.id, "messages", m.id), { closed: true }); patchLocalMessage(m.id, { closed: true }); } catch (err) { toast("마감하지 못했어요"); }
    });
    foot.append(end);
  }
  box.append(foot);
  return box;
}
async function votePoll(m, i) {
  const room = currentRoom;
  if (!room || m.closed) return;
  const poll = m.poll || {};
  const cur = Array.isArray((m.votes || {})[myPhone]) ? m.votes[myPhone] : [];
  let next;
  if (poll.multi) next = cur.includes(i) ? cur.filter((x) => x !== i) : [...cur, i].sort();
  else next = cur.length === 1 && cur[0] === i ? [] : [i];
  const votes = { ...(m.votes || {}), [myPhone]: next };
  patchLocalMessage(m.id, { votes });
  try {
    await updateDoc(doc(db, "rooms", room.id, "messages", m.id), { [`votes.${myPhone}`]: next });
  } catch (err) {
    console.warn(err);
    patchLocalMessage(m.id, { votes: m.votes || {} });
    toast("투표하지 못했어요");
  }
}
function showVoters(m) {
  const poll = m.poll || {};
  const opts = Array.isArray(poll.opts) ? poll.opts : [];
  const votes = m.votes || {};
  $("likes-title").textContent = "투표한 사람";
  const nodes = [];
  opts.forEach((o, i) => {
    const who = Object.entries(votes).filter(([, v]) => Array.isArray(v) && v.includes(i)).map(([p]) => p);
    nodes.push(el("div", "section-title", `${o} · ${who.length}명`));
    for (const p of who) {
      const row = el("div", "pick-row");
      row.append(makeAvatar(userOf(p)), el("div", "name", nameOf(p) + (p === myPhone ? " (나)" : "")));
      nodes.push(row);
    }
  });
  $("likes-list").replaceChildren(...nodes);
  openModal("likes-modal");
}

/* ================= 할 일 체크 =================
 * 메시지 { type:"todo", todo:{ q:제목, items:["할 일",...] }, checks:{ "0": 체크한 사람 번호, ... } }
 * 방 사람 누구나 체크/체크 풀기/할 일 추가를 할 수 있어요. 순서 번호로 체크를 저장하니까 가운데를 빼거나 순서를 바꾸면 안 돼요 (맨 뒤에 추가만)
 */
const TODO_MAX = 20;
function todoRow() {
  const row = el("div", "poll-opt-row");
  const inp = el("input", "input");
  inp.type = "text";
  inp.maxLength = 60;
  inp.placeholder = "할 일";
  inp.enterKeyHint = "next";
  // 엔터 = 다음 칸 (마지막 칸이면 새 칸)
  inp.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" || e.isComposing || e.keyCode === 229) return;
    e.preventDefault();
    if (row.nextElementSibling) row.nextElementSibling.querySelector("input").focus();
    else if (inp.value.trim()) $("todo-add").click();
  });
  const del = el("button", "", "✕");
  del.type = "button";
  del.setAttribute("aria-label", "할 일 빼기");
  del.addEventListener("click", () => { if ($("todo-items").children.length > 1) row.remove(); else inp.value = ""; });
  row.append(inp, del);
  return row;
}
$("menu-todo").addEventListener("click", () => {
  if (!currentRoom) return;
  if (banActive(myBan)) return toast("정지된 계정은 할 일을 만들 수 없어요");
  closeModal("room-menu");
  $("todo-form").reset();
  $("todo-items").replaceChildren(todoRow(), todoRow(), todoRow());
  openModal("todo-modal");
  setTimeout(() => $("todo-items").querySelector("input").focus(), 80);
});
$("todo-add").addEventListener("click", () => {
  if ($("todo-items").children.length >= TODO_MAX) return toast(`할 일은 ${TODO_MAX}개까지예요`);
  const r = todoRow();
  $("todo-items").append(r);
  r.querySelector("input").focus();
});
$("todo-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const room = currentRoom;
  if (!room) return;
  const q = $("todo-q").value.trim().slice(0, 60) || "할 일";
  const items = [...$("todo-items").querySelectorAll("input")].map((i) => i.value.trim().slice(0, 60)).filter(Boolean).slice(0, TODO_MAX);
  if (!items.length) return toast("할 일을 하나 이상 써 주세요");
  closeModal("todo-modal");
  await sendItems([{ type: "todo", text: `☑️ ${q}`, todo: { q, items }, checks: {} }], `☑️ ${q}`, null, room);
});
function todoItems(m) { return m.todo && Array.isArray(m.todo.items) ? m.todo.items.slice(0, TODO_MAX) : []; }
function todoBubble(m) {
  const items = todoItems(m);
  const checks = m.checks || {};
  const done = items.filter((_, i) => checks[i]).length;
  const all = items.length > 0 && done === items.length;
  const box = el("div", "bubble poll multi todo" + (all ? " all" : ""));
  const bar = el("div", "todo-bar");
  const fill = el("i");
  fill.style.width = Math.round((done / Math.max(1, items.length)) * 100) + "%";
  bar.append(fill);
  box.append(
    el("div", "poll-q", "☑️ " + ((m.todo && m.todo.q) || "할 일")),
    el("div", "poll-sub", all ? "🎉 다 했어요!" : `${items.length}개 중 ${done}개 했어요`),
    bar
  );
  items.forEach((t, i) => {
    const by = checks[i];
    const item = el("button", "poll-item" + (by ? " on" : ""));
    item.type = "button";
    item.disabled = banActive(myBan);
    item.setAttribute("role", "checkbox");
    item.setAttribute("aria-checked", by ? "true" : "false");
    item.append(el("span", "ck", by ? "✓" : ""), el("span", "t", String(t)));
    if (by) item.append(el("span", "who", by === myPhone ? "나" : nameOf(by)));
    item.addEventListener("click", (e) => { e.stopPropagation(); if (!longPressed) toggleTodo(m, i); });
    box.append(item);
  });
  if (items.length < TODO_MAX && !banActive(myBan)) {
    const foot = el("div", "poll-foot");
    const add = el("button", "", "+ 할 일 추가");
    add.type = "button";
    add.addEventListener("click", (e) => { e.stopPropagation(); if (!longPressed) addTodo(m); });
    foot.append(add);
    box.append(foot);
  }
  return box;
}
async function toggleTodo(m, i) {
  const room = currentRoom;
  if (!room) return;
  if (!navigator.onLine) return toast("📶 인터넷이 연결되면 체크할 수 있어요");
  const checks = { ...(m.checks || {}) };
  const on = !checks[i];
  if (on) checks[i] = myPhone; else delete checks[i];
  patchLocalMessage(m.id, { checks });
  try {
    await updateDoc(doc(db, "rooms", room.id, "messages", m.id), { [`checks.${i}`]: on ? myPhone : deleteField() });
  } catch (err) {
    console.warn(err);
    patchLocalMessage(m.id, { checks: m.checks || {} });
    toast("체크하지 못했어요. 한 번 더 눌러 주세요");
  }
}
async function addTodo(m) {
  const room = currentRoom;
  if (!room) return;
  const t = (prompt("추가할 할 일을 써 주세요") || "").trim().slice(0, 60);
  if (!t) return;
  // 쓰는 동안 다른 사람이 추가했을 수 있으니 지금 목록으로 확인
  const now = roomMessages.find((x) => x.id === m.id) || m;
  const items = todoItems(now);
  if (now.deleted) return toast("삭제된 할 일이에요");
  if (items.includes(t)) return toast("이미 있는 할 일이에요");
  if (items.length >= TODO_MAX) return toast(`할 일은 ${TODO_MAX}개까지예요`);
  patchLocalMessage(m.id, { todo: { ...now.todo, items: [...items, t] } });
  try {
    await updateDoc(doc(db, "rooms", room.id, "messages", m.id), { "todo.items": arrayUnion(t) });
  } catch (err) {
    console.warn(err);
    patchLocalMessage(m.id, { todo: now.todo });
    toast("추가하지 못했어요");
  }
}

/* ================= 채팅방 배경 (이 폰에만) ================= */
const ROOM_BGS = [
  ["", "기본", ""],
  ["sky", "하늘", "linear-gradient(180deg,#BFE3FF,#EAF6FF)"],
  ["mint", "민트", "linear-gradient(180deg,#C8F2E1,#F0FBF6)"],
  ["peach", "복숭아", "linear-gradient(180deg,#FFD3C2,#FFF1EA)"],
  ["lilac", "라일락", "linear-gradient(180deg,#DCCBFF,#F4EEFF)"],
  ["night", "밤하늘", "linear-gradient(180deg,#1B2340,#3A3F6B)"],
  ["sunset", "노을", "linear-gradient(180deg,#FF9A6B,#FFD36E)"],
  ["forest", "숲", "linear-gradient(180deg,#2F5D50,#6FA48F)"],
  ["dots", "물방울", "radial-gradient(circle,#FFC9A3 2px,transparent 2.5px) 0 0/22px 22px,#FFF6EE"],
  ["grid", "모눈", "linear-gradient(#E3E8EF 1px,transparent 1px) 0 0/20px 20px,linear-gradient(90deg,#E3E8EF 1px,transparent 1px) 0 0/20px 20px,#FAFCFF"],
  ["cherry", "벚꽃", "linear-gradient(180deg,#FFD6E5,#FFF2F7)"],
];
// 배경은 rooms/{방}.bg 에 저장해서 그 방 사람 모두에게 똑같이 보여요
function roomBgNow() {
  if (!currentRoom) return "";
  const live = allRooms.find((r) => r.id === currentRoom.id);
  return (live && live.bg) || currentRoom.bg || "";
}
function roomBgCss(v) {
  if (!v) return "";
  if (v.startsWith("data:image/jpeg;base64,") && safeImage(v)) return `url("${v}") center/cover`;
  const p = ROOM_BGS.find((x) => x[0] === v) || SHOP_BGS.find((x) => x[0] === v);
  return p ? p[2] : "";
}
function applyRoomBg() {
  const list = $("msg-list");
  const v = roomBgNow();
  const css = roomBgCss(v);
  list.style.background = css;
  list.classList.toggle("has-bg", !!css);
}
async function setRoomBg(v) {
  if (!currentRoom) return;
  const room = currentRoom;
  room.bg = v;                      // 내 화면엔 바로
  const live = allRooms.find((r) => r.id === room.id);
  if (live) live.bg = v;
  applyRoomBg();
  renderRoomBgs();
  try {
    await updateDoc(doc(db, "rooms", room.id), { bg: v });
  } catch (err) {
    console.warn(err);
    toast("배경을 바꾸지 못했어요 (Firestore 규칙 확인)");
  }
}
function renderRoomBgs() {
  const cur = roomBgNow();
  const btns = ROOM_BGS.map(([id, name, css]) => {
    const b = el("button", cur === id ? "on" : "", name);
    b.type = "button";
    if (css) b.style.background = css;
    if (id === "night" || id === "forest") b.style.color = "#fff";
    b.addEventListener("click", () => setRoomBg(id));
    return b;
  });
  const photo = el("button", cur.startsWith("data:") ? "on" : "", "📷 사진");
  photo.type = "button";
  if (cur.startsWith("data:")) { photo.style.background = roomBgCss(cur); photo.style.color = "#fff"; }
  photo.addEventListener("click", () => $("room-bg-input").click());
  // 온코인으로 사는 배경: 가진 것은 바로 고르고, 없는 것은 🔒 가격
  const shopBtns = SHOP_BGS.map(([id, name, css, price, white]) => {
    const have = ownsPack(id);
    const b = el("button", cur === id ? "on" : "", have ? name : `🔒 ${name}\n🪙 ${price}`);
    b.type = "button";
    b.style.background = css;
    b.style.whiteSpace = "pre-line";
    if (white) b.style.color = "#fff";
    b.addEventListener("click", () => {
      if (have) return setRoomBg(id);
      closeModal("bg-modal");
      closeModal("room-menu");
      $("chat-back").click();
      showTab("shop");
      toast("상점에서 살 수 있어요 🪙");
    });
    return b;
  });
  $("room-bgs").replaceChildren(...btns, photo, ...shopBtns);
}
$("menu-bg").addEventListener("click", () => { if (!currentRoom) return; closeModal("room-menu"); renderRoomBgs(); openModal("bg-modal"); });
$("room-bg-input").addEventListener("change", async (e) => {
  const f = e.target.files[0]; e.target.value = "";
  if (!f) return;
  try { setRoomBg(await compressImage(f, { maxSide: 900, quality: 0.65, maxBytes: 150000 })); toast("🎨 배경을 바꿨어요"); } catch (err) { toast(err.message || "사진을 못 불러왔어요"); }
});


/* ================= 생일 ================= */
// users/{번호}.birthday = "MM-DD" (연도는 안 받음)
function bdayValid(b) { return typeof b === "string" && /^(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$/.test(b); }
function bdayText(b) { if (!bdayValid(b)) return ""; const [m, d] = b.split("-").map(Number); return `${m}월 ${d}일`; }
function todayMD(t = Date.now()) { const d = new Date(t); return `${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; }
function daysUntilBday(b) {
  if (!bdayValid(b)) return Infinity;
  const [m, d] = b.split("-").map(Number);
  const now = new Date(); now.setHours(0, 0, 0, 0);
  let next = new Date(now.getFullYear(), m - 1, d);
  if (next < now) next = new Date(now.getFullYear() + 1, m - 1, d);
  return Math.round((next - now) / 86400000);
}
function fillBdaySelects(b) {
  const ms = $("edit-bmonth"), ds = $("edit-bday");
  ms.replaceChildren(el("option", "", "월"), ...Array.from({ length: 12 }, (_, i) => { const o = el("option", "", `${i + 1}월`); o.value = String(i + 1).padStart(2, "0"); return o; }));
  ms.firstChild.value = "";
  ds.replaceChildren(el("option", "", "일"), ...Array.from({ length: 31 }, (_, i) => { const o = el("option", "", `${i + 1}일`); o.value = String(i + 1).padStart(2, "0"); return o; }));
  ds.firstChild.value = "";
  if (bdayValid(b)) { const [m, d] = b.split("-"); ms.value = m; ds.value = d; }
}
function readBdaySelects() {
  const m = $("edit-bmonth").value, d = $("edit-bday").value;
  if (!m || !d) return "";
  const v = `${m}-${d}`;
  const days = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][Number(m) - 1];
  return Number(d) <= days ? v : null; // null = 없는 날짜
}
function confetti() {
  const box = el("div", "bday-confetti");
  const colors = ["#FF6B9A", "#FF9F43", "#FFD43B", "#69DB7C", "#4DABF7", "#B197FC"];
  for (let i = 0; i < 70; i++) {
    const c = el("i");
    c.style.left = Math.random() * 100 + "%";
    c.style.background = colors[i % colors.length];
    c.style.animationDuration = 2 + Math.random() * 2.5 + "s";
    c.style.animationDelay = Math.random() * 0.8 + "s";
    box.append(c);
  }
  document.body.append(box);
  setTimeout(() => box.remove(), 5500);
}
function renderBdayBox() {
  const box = $("bday-box");
  if (!box) return;
  const list = friends
    .filter((f) => bdayValid(f.birthday) && !blocked.has(f.phone))
    .map((f) => ({ f, d: daysUntilBday(f.birthday) }))
    .filter((x) => x.d <= 7)
    .sort((a, b) => a.d - b.d);
  box.classList.toggle("hidden", list.length === 0 || !!$("friend-search").value.trim());
  if (!list.length) return;
  const nodes = [el("div", "bt", list.some((x) => x.d === 0) ? "🎂 오늘 생일인 친구가 있어요!" : "🎂 다가오는 생일")];
  for (const { f, d } of list) {
    const row = el("div", "bd-row");
    row.append(makeAvatar(f), el("span", "nm", f.nickname), el("span", "when", d === 0 ? "오늘!" : d === 1 ? "내일" : `${d}일 뒤 · ${bdayText(f.birthday)}`));
    if (d === 0) {
      const b = el("button", "btn sm", "🎉 축하하기");
      b.type = "button";
      b.addEventListener("click", (e) => { e.stopPropagation(); celebrate(f); });
      row.append(b);
    }
    row.addEventListener("click", () => openProfile(f, false));
    nodes.push(row);
  }
  box.replaceChildren(...nodes);
}
// 생일 축하: 1:1 채팅을 열고 축하 메시지를 입력해 둠
async function celebrate(f) {
  closeModal("profile-modal");
  await openDm(f);
  setTimeout(() => {
    const t = $("chat-text");
    if (t && !t.disabled && !t.value) { t.value = "생일 축하해! 🎂🎉"; t.dispatchEvent(new Event("input")); t.focus(); }
  }, 400);
}
// 앱을 열 때 하루에 한 번: 오늘 생일인 친구 알려 주기 / 내 생일이면 축하
function checkBirthdays() {
  if (!myPhone) return;
  const today = todayMD();
  const key = "onchat-bday-seen-" + myPhone;
  let seen = "";
  try { seen = localStorage.getItem(key) || ""; } catch (e) { /* 괜찮음 */ }
  const stamp = dayKey();
  if (seen === stamp) return;
  const mine = me && me.birthday === today;
  const theirs = friends.filter((f) => f.birthday === today && !blocked.has(f.phone));
  if (!mine && !theirs.length) return;
  try { localStorage.setItem(key, stamp); } catch (e) { /* 괜찮음 */ }
  setTimeout(() => {
    if (mine) {
      confetti();
      alert(`🎂 ${me.nickname}님, 생일 축하해요! 🎉\n\n오늘 하루 행복하세요 - 온챗팀`);
    }
    if (theirs.length) {
      toast(`🎂 오늘 ${theirs.map((f) => f.nickname).slice(0, 3).join(", ")}${theirs.length > 3 ? ` 외 ${theirs.length - 3}명` : ""} 생일이에요! 친구 탭에서 축하해 주세요`);
    }
  }, 3000);
}

/* ================= 프로필 방문자 수 (숫자만) ================= */
// users/{번호}/visits/{날짜 또는 total} = { n }  — 누가 봤는지는 저장 안 함
async function recordVisit(phone) {
  if (!myPhone || !phone || phone === myPhone || phone === OC_ID) return;
  const day = dayKey();
  const key = `onchat-visit-${myPhone}`;
  let seen = {};
  try { seen = JSON.parse(localStorage.getItem(key) || "{}") || {}; } catch (e) { seen = {}; }
  if (seen.day !== day) seen = { day, p: {} };
  if (seen.p[phone]) return; // 오늘 이미 셌어요 (같은 사람은 하루 1번)
  seen.p[phone] = 1;
  try { localStorage.setItem(key, JSON.stringify(seen)); } catch (e) { /* 괜찮음 */ }
  try {
    const batch = writeBatch(db);
    batch.set(doc(db, "users", phone, "visits", day), { n: increment(1) }, { merge: true });
    batch.set(doc(db, "users", phone, "visits", "total"), { n: increment(1) }, { merge: true });
    await batch.commit();
  } catch (e) { console.warn("visit", e); }
}
async function showMyVisits() {
  const box = $("pv-visits");
  box.classList.add("hidden");
  if (!myPhone) return;
  try {
    const [t, a] = await Promise.all([
      getDoc(doc(db, "users", myPhone, "visits", dayKey())),
      getDoc(doc(db, "users", myPhone, "visits", "total")),
    ]);
    if (!profileIsMe) return;
    const today = t.exists() ? Number(t.data().n) || 0 : 0;
    const total = a.exists() ? Number(a.data().n) || 0 : 0;
    box.textContent = `👀 오늘 ${today.toLocaleString()}명 · 전체 ${total.toLocaleString()}명이 내 프로필을 봤어요`;
    box.classList.remove("hidden");
  } catch (e) { console.warn(e); }
}


/* ================= 화면 크기 (핸드폰 / 아이패드 / 컴퓨터) ================= */
const LAYOUTS = [["phone", "핸드폰"], ["tablet", "아이패드"], ["desktop", "컴퓨터"]];
function currentLayout() {
  let v = "phone";
  try { v = localStorage.getItem("onchat-layout") || "phone"; } catch (e) { /* 괜찮음 */ }
  return LAYOUTS.some(([k]) => k === v) ? v : "phone";
}
function applyLayout() {
  const v = PANE ? "phone" : currentLayout(); // 옆 칸 안은 늘 채팅방 하나만
  document.body.classList.toggle("layout-tablet", v === "tablet");
  document.body.classList.toggle("layout-desktop", v === "desktop");
  const label = (LAYOUTS.find(([k]) => k === v) || LAYOUTS[0])[1];
  $("layout-value").textContent = label + " ›";
  $("layout-sub").textContent = v === "phone" ? "이 기기에서만 바뀌어요" : "왼쪽 목록 + 오른쪽 채팅방 (이 기기에서만)";
  // 넓은 화면이면 늘 보여 줌 (켜면 컴퓨터 화면으로 바꿔 줌)
  $("multi-row").classList.toggle("hidden", !(v !== "phone" || window.innerWidth >= 820));
  if (v === "phone" && typeof closeAllPanes === "function") closeAllPanes();
  if (typeof renderMultiRow === "function") renderMultiRow();
}
$("layout-row").addEventListener("click", () => {
  const v = currentLayout();
  const i = LAYOUTS.findIndex(([k]) => k === v);
  const next = LAYOUTS[(i + 1) % LAYOUTS.length];
  try { localStorage.setItem("onchat-layout", next[0]); } catch (e) { /* 괜찮음 */ }
  applyLayout();
  toast(`🖥️ ${next[1]} 화면으로 바꿨어요`);
});
applyLayout();

/* ================= 이모티콘 창 ↔ 키보드 (폰) ================= */
// 폰에서 글을 쓰려고 입력창을 누르면(키보드가 올라오면) 이모티콘 창은 닫기
$("chat-text").addEventListener("focus", () => {
  if (phoneKeyboard() && !$("emo-panel").classList.contains("hidden")) toggleEmoPanel(false);
});


/* ================= 게시물 (프로필 소식) =================
   저장 위치: users/{번호}/posts/{글id}
     { at, text, imgs[], vis, aud[], kind, reacts{번호:종류}, cc, nick }
   공개 범위(vis): all 전체 · friends 친구만 · me 나만
     aud = 볼 수 있는 사람 목록. 전체면 ['all'], 친구만이면 친구 번호들, 나만이면 []
     → 규칙과 검색이 똑같아서(aud에 내가 있으면 읽기 가능) 색인 추가 없이 동작함
   댓글: users/{번호}/posts/{글id}/comments/{댓글id}
================================================================= */
const POST_IMG_MAX = 4;
const POST_KIND = { profile: "🖼️ 프로필 변경" };
const VIS_TAG = { all: "🌍 전체 공개", friends: "👥 친구만", me: "🔒 나만 보기" };
const FEED_FRESH = 90000; // 소식 탭: 90초 안에 불러온 건 다시 안 불러옴

// 새 글이 위로 오도록 만든 글 id (큰 수에서 빼서 글자순 정렬 = 최신순)
function newPostId(at) {
  return "p" + String(10000000000000 - at).padStart(14, "0") + "_" + Math.random().toString(36).slice(2, 8);
}
function postRef(owner, id) { return doc(db, "users", owner, "posts", id); }
function postAud(vis) {
  if (vis === "all") return ["all"];
  if (vis === "friends") return friends.map((f) => f.phone).slice(0, 300);
  return [];
}
// 아는 사람이면 내가 저장한 이름, 모르는 사람이면 글에 적힌 닉네임
function postName(phone, nick) {
  if (phone === myPhone || userInfo.has(phone)) return nameOf(phone);
  return nick || formatPhone(phone);
}
function postUser(phone, nick) {
  return userInfo.has(phone) || phone === myPhone ? userOf(phone) : { phone, nickname: nick || formatPhone(phone), photo: "" };
}
function timeAgo(ms) {
  const d = Date.now() - ms;
  if (d < 60000) return "방금 전";
  if (d < 3600000) return Math.floor(d / 60000) + "분 전";
  if (d < 86400000) return Math.floor(d / 3600000) + "시간 전";
  if (d < 172800000) return "어제";
  if (d < 604800000) return Math.floor(d / 86400000) + "일 전";
  return new Date(ms).toLocaleDateString("ko-KR", { month: "numeric", day: "numeric" });
}

async function createPost({ text = "", imgs = [], vis = "friends", kind = "post" }) {
  if (!myPhone) return null;
  if (banActive(myBan)) { toast("정지된 계정은 게시물을 올릴 수 없어요"); return null; }
  const at = Date.now();
  const data = {
    at, text: String(text).slice(0, 1000), imgs: imgs.slice(0, POST_IMG_MAX),
    vis, aud: postAud(vis), kind, reacts: {}, cc: 0,
    nick: String((me && me.nickname) || "").slice(0, 12),
  };
  const id = newPostId(at);
  await setDoc(postRef(myPhone, id), data);
  setTimeout(() => claimFirst("post"), 600);   // 첫 게시물 보너스
  return { id, owner: myPhone, ...data };
}

// 한 사람의 게시물 가져오기 (내 것이면 전부, 남의 것이면 내가 볼 수 있는 것만)
async function fetchPosts(owner, n) {
  try {
    const col = collection(db, "users", owner, "posts");
    const q = owner === myPhone ? query(col, limit(n)) : query(col, where("aud", "array-contains-any", ["all", myPhone]), limit(n));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, owner, ...d.data() }));
  } catch (err) {
    console.warn("posts", owner, err);
    return [];
  }
}

/* ---------- 게시물 카드 그리기 ---------- */
function postImages(p) {
  const imgs = (Array.isArray(p.imgs) ? p.imgs : []).map(safeImage).filter(Boolean).slice(0, POST_IMG_MAX);
  if (!imgs.length) return null;
  const box = el("div", "post-imgs n" + imgs.length);
  for (const src of imgs) {
    const im = el("img");
    im.src = src;
    im.alt = "사진";
    im.loading = "lazy";
    im.addEventListener("click", (e) => { e.stopPropagation(); openViewer(src); });
    box.append(im);
  }
  return box;
}

function postReactRow(p) {
  const r = p.reacts || {};
  const counts = {};
  for (const [who, k] of Object.entries(r)) if (k && MSG_REACT_EMOJI[k]) (counts[k] = counts[k] || []).push(who);
  const kinds = MSG_REACTS.filter(([k]) => counts[k]);
  if (!kinds.length) return null;
  const row = el("div", "post-reacts");
  for (const [k, e] of kinds) {
    const b = el("button", counts[k].includes(myPhone) ? "on" : "", `${e} ${counts[k].length}`);
    b.type = "button";
    b.addEventListener("click", (ev) => { ev.stopPropagation(); showPostReactors(p); });
    row.append(b);
  }
  return row;
}
function showPostReactors(p) {
  const list = Object.entries(p.reacts || {}).filter(([, k]) => k && MSG_REACT_EMOJI[k]);
  $("likes-title").textContent = `공감한 사람 ${list.length}`;
  $("likes-list").replaceChildren(...list.map(([who, k]) => {
    const row = el("div", "pick-row");
    row.append(makeAvatar(userOf(who)), el("div", "name", nameOf(who) + (who === myPhone ? " (나)" : "")), el("span", "likes-total", MSG_REACT_EMOJI[k]));
    return row;
  }));
  openModal("likes-modal");
}

async function togglePostReact(p, kind, rerender) {
  const cur = (p.reacts || {})[myPhone];
  const next = cur === kind ? "" : kind;
  const before = { ...(p.reacts || {}) };
  p.reacts = { ...before };
  if (next) p.reacts[myPhone] = next; else delete p.reacts[myPhone];
  rerender();
  try {
    await updateDoc(postRef(p.owner, p.id), { [`reacts.${myPhone}`]: next });
    if (navigator.vibrate) try { navigator.vibrate(10); } catch (e) { /* 괜찮음 */ }
  } catch (err) {
    console.warn(err);
    p.reacts = before;
    rerender();
    toast("공감하지 못했어요");
  }
}

function renderPostCard(p, onChange) {
  const card = el("div", "post-card");
  const redraw = () => {
    const fresh = renderPostCard(p, onChange);
    if (card.parentNode) card.replaceWith(fresh);
  };
  const u = postUser(p.owner, p.nick);
  const top = el("div", "post-top");
  const av = makeAvatar(u);
  av.addEventListener("click", () => openProfile(u, p.owner === myPhone));
  const who = el("div", "who");
  const nm = el("div", "nm", postName(p.owner, p.nick));
  nm.addEventListener("click", () => openProfile(u, p.owner === myPhone));
  const when = el("div", "when");
  when.append(timeAgo(p.at));
  if (p.owner === myPhone) when.append(" · " + (VIS_TAG[p.vis] || ""));
  who.append(nm, when);
  top.append(av, who);
  if (p.owner === myPhone || creatorMode) {
    const more = el("button", "post-more", "⋯");
    more.type = "button";
    more.setAttribute("aria-label", "게시물 메뉴");
    more.addEventListener("click", (e) => { e.stopPropagation(); postMenu(p, onChange); });
    top.append(more);
  }
  card.append(top);
  if (POST_KIND[p.kind]) card.append(el("div", "post-kind", POST_KIND[p.kind]));
  if (p.text) card.append(el("div", "post-body", p.text));
  const imgs = postImages(p);
  if (imgs) card.append(imgs);
  const rr = postReactRow(p);
  if (rr) card.append(rr);

  const foot = el("div", "post-foot");
  const mine = (p.reacts || {})[myPhone];
  const like = el("button", mine ? "on" : "", `${mine ? MSG_REACT_EMOJI[mine] : "🤍"} 공감`);
  like.type = "button";
  like.addEventListener("click", (e) => {
    e.stopPropagation();
    if (mine) return togglePostReact(p, mine, redraw);
    pickPostReact(p, redraw);
  });
  const cmt = el("button", "", `💬 댓글${p.cc ? " " + p.cc : ""}`);
  cmt.type = "button";
  cmt.addEventListener("click", (e) => { e.stopPropagation(); openPostView(p, onChange); });
  foot.append(like, cmt, el("div", "spacer"));
  card.append(foot);
  return card;
}

// 공감 종류 고르기 (메시지 공감과 같은 6가지)
function pickPostReact(p, redraw) {
  $("likes-title").textContent = "공감 고르기";
  $("likes-list").replaceChildren(...MSG_REACTS.map(([k, e]) => {
    const row = el("div", "pick-row");
    row.style.cursor = "pointer";
    row.append(el("span", "likes-e", e), el("div", "name", { heart: "좋아요", like: "최고", haha: "웃겨요", wow: "놀라워요", sad: "슬퍼요", fire: "멋져요" }[k] || e));
    row.addEventListener("click", () => { closeModal("likes-modal"); togglePostReact(p, k, redraw); });
    return row;
  }));
  openModal("likes-modal");
}

function postMenu(p, onChange) {
  const mineOwner = p.owner === myPhone;
  $("likes-title").textContent = "게시물";
  const rows = [];
  if (mineOwner) {
    for (const [v, label] of Object.entries(VIS_TAG)) {
      const row = el("div", "pick-row");
      row.style.cursor = "pointer";
      row.append(el("div", "name", label + (p.vis === v ? "  ✓" : "")));
      row.addEventListener("click", async () => {
        closeModal("likes-modal");
        if (p.vis === v) return;
        try {
          await updateDoc(postRef(p.owner, p.id), { vis: v, aud: postAud(v) });
          p.vis = v;
          toast("공개 범위를 바꿨어요");
          if (onChange) onChange();
        } catch (err) { console.warn(err); toast("바꾸지 못했어요"); }
      });
      rows.push(row);
    }
  }
  const del = el("div", "pick-row");
  del.style.cursor = "pointer";
  del.append(el("div", "name", "🗑️ 게시물 지우기"));
  del.addEventListener("click", async () => {
    closeModal("likes-modal");
    if (!confirm("이 게시물을 지울까요?")) return;
    try {
      await deleteDoc(postRef(p.owner, p.id));
      toast("게시물을 지웠어요");
      if (onChange) onChange();
    } catch (err) { console.warn(err); toast("지우지 못했어요"); }
  });
  rows.push(del);
  $("likes-list").replaceChildren(...rows);
  openModal("likes-modal");
}

/* ---------- 게시물 하나 + 댓글 ---------- */
let viewPost = null;
let viewPostOnChange = null;
async function openPostView(p, onChange) {
  viewPost = p;
  viewPostOnChange = onChange || null;
  const body = $("post-view-body");
  body.replaceChildren(renderPostCard(p, () => { if (onChange) onChange(); }), el("div", "cmt-title", "댓글"), el("p", "oc-help", "불러오는 중..."));
  $("comment-text").value = "";
  openModal("post-view-modal");
  await loadComments();
}
async function loadComments() {
  const p = viewPost;
  if (!p) return;
  const body = $("post-view-body");
  let list = [];
  try {
    const snap = await getDocs(query(collection(db, "users", p.owner, "posts", p.id, "comments"), limit(200)));
    list = snap.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => (a.at || 0) - (b.at || 0));
  } catch (err) {
    console.warn(err);
  }
  if (viewPost !== p) return;
  p.cc = list.length;
  const nodes = [renderPostCard(p, () => { if (viewPostOnChange) viewPostOnChange(); }), el("div", "cmt-title", `댓글 ${list.length}`)];
  if (!list.length) nodes.push(el("p", "oc-help", "첫 댓글을 써 보세요!"));
  for (const c of list) {
    const u = postUser(c.from, c.nick);
    const row = el("div", "cmt");
    const box = el("div", "box");
    box.append(el("div", "nm", postName(c.from, c.nick)), el("div", "tx", c.text || ""), el("div", "tm", timeAgo(c.at)));
    row.append(makeAvatar(u), box);
    if (c.from === myPhone || p.owner === myPhone) {
      const del = el("button", "del", "지우기");
      del.type = "button";
      del.addEventListener("click", async () => {
        if (!confirm("댓글을 지울까요?")) return;
        try {
          await deleteDoc(doc(db, "users", p.owner, "posts", p.id, "comments", c.id));
          await updateDoc(postRef(p.owner, p.id), { cc: Math.max(0, (p.cc || 1) - 1) }).catch(() => {});
          loadComments();
        } catch (err) { console.warn(err); toast("지우지 못했어요"); }
      });
      row.append(del);
    }
    nodes.push(row);
  }
  body.replaceChildren(...nodes);
  body.scrollTop = body.scrollHeight;
}
$("comment-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const p = viewPost;
  const text = $("comment-text").value.trim().slice(0, 300);
  if (!p || !text || !myPhone) return;
  if (banActive(myBan)) return toast("정지된 계정은 댓글을 쓸 수 없어요");
  $("comment-text").value = "";
  const at = Date.now();
  try {
    const cid = String(at).padStart(14, "0") + Math.random().toString(36).slice(2, 6);
    await setDoc(doc(db, "users", p.owner, "posts", p.id, "comments", cid), {
      from: myPhone, nick: String((me && me.nickname) || "").slice(0, 12), text, at,
    });
    await updateDoc(postRef(p.owner, p.id), { cc: (p.cc || 0) + 1 }).catch(() => {});
    p.cc = (p.cc || 0) + 1;
    await loadComments();
    if (viewPostOnChange) viewPostOnChange();
  } catch (err) {
    console.warn(err);
    $("comment-text").value = text;
    toast("댓글을 쓰지 못했어요");
  }
});

/* ---------- 게시물 쓰기 ---------- */
let postDraftImgs = [];
function renderPostDraft() {
  $("post-photos").replaceChildren(...postDraftImgs.map((src, i) => {
    const box = el("div", "pp");
    box.style.backgroundImage = `url("${src}")`;
    const x = el("button", "", "✕");
    x.type = "button";
    x.setAttribute("aria-label", "사진 빼기");
    x.addEventListener("click", () => { postDraftImgs.splice(i, 1); renderPostDraft(); });
    box.append(x);
    return box;
  }));
  $("post-add-photo").disabled = postDraftImgs.length >= POST_IMG_MAX;
}
function openPostWrite() {
  if (!myPhone) return;
  if (banActive(myBan)) return toast("정지된 계정은 게시물을 올릴 수 없어요");
  $("post-form").reset();
  postDraftImgs = [];
  renderPostDraft();
  $("post-vis").value = "friends";
  openModal("post-modal");
  setTimeout(() => $("post-text").focus(), 80);
}
$("post-write-btn").addEventListener("click", openPostWrite);
$("post-add-photo").addEventListener("click", () => $("post-photo-input").click());
$("post-photo-input").addEventListener("change", async (e) => {
  const files = [...e.target.files].slice(0, POST_IMG_MAX - postDraftImgs.length);
  e.target.value = "";
  for (const f of files) {
    try { postDraftImgs.push(await compressImage(f, { maxSide: 1280, quality: 0.72, maxBytes: 200000 })); }
    catch (err) { toast(err.message || "사진을 못 불러왔어요"); }
  }
  renderPostDraft();
});
$("post-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const text = $("post-text").value.trim();
  if (!text && !postDraftImgs.length) return toast("글이나 사진을 넣어 주세요");
  const btn = $("post-submit");
  btn.disabled = true;
  btn.textContent = "올리는 중...";
  try {
    await createPost({ text, imgs: postDraftImgs, vis: $("post-vis").value, kind: "post" });
    closeModal("post-modal");
    postDraftImgs = [];
    toast("게시물을 올렸어요 🎉");
    loadFeed(true);
  } catch (err) {
    console.warn(err);
    toast("올리지 못했어요 (Firestore 규칙 확인)");
  } finally {
    btn.disabled = false;
    btn.textContent = "올리기";
  }
});

/* ---------- 소식 탭 (친구들 게시물 모아보기) ---------- */
let feedPosts = [];
let feedAt = 0;
let feedLoading = false;
function feedSeenKey() { return "onchat-feed-seen-" + myPhone; }
function feedSeen() { try { return Number(localStorage.getItem(feedSeenKey()) || 0); } catch (e) { return 0; } }
function markFeedSeen() {
  const newest = feedPosts.reduce((a, p) => Math.max(a, p.at || 0), 0);
  try { localStorage.setItem(feedSeenKey(), String(Math.max(feedSeen(), newest))); } catch (e) { /* 괜찮음 */ }
  updateFeedBadge();
}
function updateFeedBadge() {
  const seen = feedSeen();
  const n = feedPosts.filter((p) => p.owner !== myPhone && (p.at || 0) > seen).length;
  const b = $("posts-tab-badge");
  b.textContent = n > 99 ? "99+" : String(n);
  b.classList.toggle("hidden", n === 0);
}
async function loadFeed(force) {
  if (!myPhone || feedLoading) return;
  if (!force && Date.now() - feedAt < FEED_FRESH) { renderFeed(); return; }
  feedLoading = true;
  const list = $("feed-list");
  if (!feedPosts.length) list.replaceChildren(el("p", "feed-empty", "불러오는 중..."));
  try {
    const owners = [myPhone, ...friends.map((f) => f.phone).filter((p) => !blocked.has(p))].slice(0, 40);
    const all = await Promise.all(owners.map((p) => fetchPosts(p, 6)));
    feedPosts = all.flat().sort((a, b) => (b.at || 0) - (a.at || 0)).slice(0, 60);
    feedAt = Date.now();
  } finally {
    feedLoading = false;
  }
  renderFeed();
  updateFeedBadge();
}
function renderFeed() {
  const list = $("feed-list");
  if (!feedPosts.length) {
    list.replaceChildren(el("p", "feed-empty", "아직 소식이 없어요.\n오른쪽 위 ✏️ 를 눌러 첫 게시물을 올려 보세요!"));
    return;
  }
  list.replaceChildren(...feedPosts.map((p) => renderPostCard(p, () => loadFeed(true))));
}
$("feed-refresh").addEventListener("click", () => loadFeed(true));

/* ---------- 어떤 사람의 게시물 모아보기 ---------- */
async function openUserPosts(user) {
  const box = $("posts-list");
  $("posts-modal-title").textContent = (user.phone === myPhone ? "내" : postName(user.phone, user.nickname) + "님의") + " 게시물";
  box.replaceChildren(el("p", "feed-empty", "불러오는 중..."));
  openModal("posts-modal");
  const posts = (await fetchPosts(user.phone, 40)).sort((a, b) => (b.at || 0) - (a.at || 0));
  if ($("posts-modal").classList.contains("hidden")) return;
  if (!posts.length) {
    box.replaceChildren(el("p", "feed-empty", user.phone === myPhone ? "아직 올린 게시물이 없어요.\n소식 탭에서 올려 보세요!" : "아직 볼 수 있는 게시물이 없어요."));
    return;
  }
  box.replaceChildren(...posts.map((p) => renderPostCard(p, () => openUserPosts(user))));
}

/* ---------- 프로필을 바꾸면 게시물로 남기기 ---------- */
function autoPostOn() {
  try { return localStorage.getItem("onchat-autopost") !== "off"; } catch (e) { return true; }
}
async function autoPostProfile(before) {
  if (!autoPostOn() || !me) return;
  const imgs = [];
  if (me.photo && me.photo !== before.photo && safeImage(me.photo)) imgs.push(me.photo);
  if (me.bg && me.bg !== before.bg && safeImage(me.bg)) imgs.push(me.bg);
  const statusChanged = (me.statusMessage || "") !== (before.statusMessage || "") && (me.statusMessage || "").trim();
  if (!imgs.length && !statusChanged) return;
  try {
    await createPost({ text: statusChanged ? me.statusMessage : "", imgs, vis: "friends", kind: "profile" });
    toast("🖼️ 프로필 변경을 게시물로 남겼어요");
    feedAt = 0;
  } catch (err) { console.warn("autopost", err); }
}

/* ---------- 온챗 공식 프로필 편집 (제작자) ---------- */
let oceDraft = null;
function renderOce() {
  const u = { ...oceDraft, phone: OC_ID };
  paintAvatar($("oce-avatar"), u);
  paintBg($("oce-preview"), u.bg);
  const box = $("oce-bgs");
  const opts = [["preset:logo", BG_PRESETS.logo]].concat(Object.entries(BG_PRESETS).filter(([k]) => k !== "logo").map(([k, v]) => ["preset:" + k, v]));
  const btns = opts.map(([id, p]) => {
    const b = el("button", oceDraft.bg === id ? "on" : "");
    b.type = "button";
    b.title = p.name;
    b.style.background = p.css;
    b.addEventListener("click", () => { oceDraft.bg = id; renderOce(); });
    return b;
  });
  const up = el("button", safeImage(oceDraft.bg) ? "on" : "", "📷 사진");
  up.type = "button";
  if (safeImage(oceDraft.bg)) up.style.background = bgCss(oceDraft.bg);
  up.addEventListener("click", () => $("oce-bg-input").click());
  box.replaceChildren(...btns, up);
}
function openOcEdit() {
  if (!creatorMode) return;
  oceDraft = { ...ocUser() };
  $("oce-name").value = oceDraft.nickname || "";
  $("oce-status").value = oceDraft.statusMessage || "";
  $("oce-yt").value = oceDraft.youtube || "";
  renderOce();
  openModal("oc-edit-modal");
}
$("oc-edit-row").addEventListener("click", openOcEdit);
$("yt-row").addEventListener("click", openYoutube);
$("oce-name").addEventListener("input", () => { oceDraft.nickname = $("oce-name").value; renderOce(); });
$("oce-photo-btn").addEventListener("click", () => $("oce-photo-input").click());
$("oce-photo-reset").addEventListener("click", () => { oceDraft.photo = ""; renderOce(); });
$("oce-photo-input").addEventListener("change", async (e) => {
  const f = e.target.files[0]; e.target.value = "";
  if (!f) return;
  try { oceDraft.photo = await compressImage(f, { maxSide: 400, quality: 0.8, maxBytes: 150000 }); renderOce(); } catch (err) { toast(err.message || "사진을 못 불러왔어요"); }
});
$("oce-bg-input").addEventListener("change", async (e) => {
  const f = e.target.files[0]; e.target.value = "";
  if (!f) return;
  try { oceDraft.bg = await compressImage(f, { maxSide: 1080, quality: 0.75, maxBytes: 350000 }); renderOce(); } catch (err) { toast(err.message || "사진을 못 불러왔어요"); }
});
$("oce-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const nickname = $("oce-name").value.trim().slice(0, 12);
  if (!nickname) return toast("이름을 입력해 주세요");
  const ytRaw = $("oce-yt").value.trim();
  const youtube = safeYoutube(ytRaw);
  if (ytRaw && !youtube) return toast("유튜브 주소(https://www.youtube.com/...)만 넣을 수 있어요");
  const data = { nickname, statusMessage: $("oce-status").value.trim().slice(0, 40), photo: oceDraft.photo || "", bg: oceDraft.bg || "", youtube, appVersion: shownVersion };
  try {
    await setDoc(doc(db, "official", OC_ID), data);
    closeModal("oc-edit-modal");
    toast("온챗 프로필을 저장했어요");
  } catch (err) {
    console.warn(err);
    toast("저장하지 못했어요 (Firestore 규칙 확인)");
  }
});

/* ================= 오토클리커 (제작자 + 제작자에게 선물받은 사람) ================= */
let ac = { x: null, y: null, timer: null, count: 0, max: 0, gap: 200 };
function acEls() {
  let panel = $("ac-panel");
  if (panel) return panel;
  panel = el("div");
  panel.id = "ac-panel";
  panel.innerHTML = `
    <div class="ac-head"><span>🖱️ 오토클리커</span><button class="ac-x" type="button" aria-label="닫기">✕</button></div>
    <button class="ac-btn" data-a="pick" type="button">🎯 누를 곳 정하기</button>
    <div class="ac-line"><span>간격</span><select data-a="gap">
      <option value="5">0.005초</option><option value="10">0.01초</option><option value="20">0.02초</option>
      <option value="50" selected>0.05초</option><option value="100">0.1초</option><option value="200">0.2초</option>
      <option value="500">0.5초</option><option value="1000">1초</option><option value="3000">3초</option></select></div>
    <div class="ac-line"><span>횟수 (0=무한)</span><input data-a="max" type="number" min="0" max="100000" value="0" inputmode="numeric"></div>
    <button class="ac-btn go" data-a="run" type="button">▶ 시작</button>
    <div class="ac-count">누른 횟수: <b data-a="count">0</b></div>`;
  document.body.append(panel);
  const mark = el("div");
  mark.id = "ac-mark";
  mark.style.display = "none";
  document.body.append(mark);
  panel.querySelector(".ac-x").addEventListener("click", () => stopAutoClicker(true));
  panel.querySelector('[data-a="pick"]').addEventListener("click", acPick);
  panel.querySelector('[data-a="run"]').addEventListener("click", () => (ac.timer ? stopAutoClicker(false) : startAutoClicker()));
  // 패널 끌어서 옮기기
  const head = panel.querySelector(".ac-head");
  let drag = null;
  head.addEventListener("pointerdown", (e) => {
    if (e.target.closest(".ac-x")) return;
    const r = panel.getBoundingClientRect();
    drag = { dx: e.clientX - r.left, dy: e.clientY - r.top };
    head.setPointerCapture(e.pointerId);
  });
  head.addEventListener("pointermove", (e) => {
    if (!drag) return;
    panel.style.left = Math.max(0, Math.min(innerWidth - panel.offsetWidth, e.clientX - drag.dx)) + "px";
    panel.style.top = Math.max(0, Math.min(innerHeight - panel.offsetHeight, e.clientY - drag.dy)) + "px";
    panel.style.right = "auto";
    panel.style.bottom = "auto";
  });
  head.addEventListener("pointerup", () => { drag = null; });
  return panel;
}
function openAutoClicker() {
  if (!canAutoClick()) return toast("오토클리커는 선물받아야 쓸 수 있어요");
  acEls();
  $("ac-panel").style.display = "";
  toast("🎯 누를 곳을 먼저 정해 주세요");
}
$("ac-row").addEventListener("click", openAutoClicker);
$("ac-user-row").addEventListener("click", openAutoClicker);

function acPick() {
  if (ac.timer) stopAutoClicker(false);
  const cover = el("div");
  cover.id = "ac-pick";
  cover.append(el("p", "", "누를 곳을 탭하세요"));
  cover.addEventListener("click", (e) => {
    ac.x = e.clientX;
    ac.y = e.clientY;
    cover.remove();
    const mark = $("ac-mark");
    mark.style.left = ac.x + "px";
    mark.style.top = ac.y + "px";
    mark.style.display = "";
  });
  document.body.append(cover);
}

function acClickOnce() {
  const panel = $("ac-panel");
  const mark = $("ac-mark");
  panel.style.visibility = "hidden";
  const target = document.elementFromPoint(ac.x, ac.y);
  panel.style.visibility = "";
  if (target && !target.closest("#ac-panel")) {
    const o = { bubbles: true, cancelable: true, clientX: ac.x, clientY: ac.y, view: window };
    try {
      target.dispatchEvent(new PointerEvent("pointerdown", { ...o, pointerId: 99, isPrimary: true }));
      target.dispatchEvent(new MouseEvent("mousedown", o));
      target.dispatchEvent(new PointerEvent("pointerup", { ...o, pointerId: 99, isPrimary: true }));
      target.dispatchEvent(new MouseEvent("mouseup", o));
    } catch (e) { /* 일부 브라우저 */ }
    target.dispatchEvent(new MouseEvent("click", o));
  }
  ac.count++;
  panel.querySelector('[data-a="count"]').textContent = ac.count;
  mark.classList.remove("hit");
  void mark.offsetWidth;
  mark.classList.add("hit");
  if (ac.max > 0 && ac.count >= ac.max) stopAutoClicker(false);
}
function startAutoClicker() {
  if (!canAutoClick()) return;
  const panel = acEls();
  if (ac.x == null) { toast("🎯 누를 곳을 먼저 정해 주세요"); return acPick(); }
  ac.gap = Number(panel.querySelector('[data-a="gap"]').value) || 50;
  ac.max = Math.max(0, Math.floor(Number(panel.querySelector('[data-a="max"]').value) || 0));
  ac.count = 0;
  panel.querySelector('[data-a="count"]').textContent = "0";
  const btn = panel.querySelector('[data-a="run"]');
  btn.textContent = "■ 멈추기";
  btn.className = "ac-btn stop";
  // 브라우저 타이머는 너무 짧으면 느려져서, 10ms마다 여러 번 눌러서 속도를 맞춤 (0.005초 = 10ms에 2번)
  const tick = Math.max(ac.gap, 10);
  const per = Math.max(1, Math.round(tick / ac.gap));
  ac.timer = setInterval(() => {
    for (let i = 0; i < per && ac.timer; i++) acClickOnce();
  }, tick);
}
function stopAutoClicker(close) {
  if (ac.timer) clearInterval(ac.timer);
  ac.timer = null;
  const panel = $("ac-panel");
  if (!panel) return;
  const btn = panel.querySelector('[data-a="run"]');
  btn.textContent = "▶ 시작";
  btn.className = "ac-btn go";
  if (close) {
    panel.style.display = "none";
    $("ac-mark").style.display = "none";
    ac.x = ac.y = null;
  }
}
window.__onchatAc = { get state() { return { ...ac, running: !!ac.timer }; } };

/* ================= 하단 탭 ================= */
document.querySelectorAll(".tabbar button").forEach((btn) => {
  btn.addEventListener("click", () => showTab(btn.dataset.tab));
});

function showTab(name) {
  document.querySelectorAll(".tabbar button").forEach((b) => {
    b.classList.toggle("active", b.dataset.tab === name);
  });
  for (const tab of ["friends", "chats", "posts", "shop", "settings"]) {
    $(`tab-${tab}`).classList.toggle("hidden", tab !== name);
  }
  if (name === "posts") { loadFeed(false); setTimeout(markFeedSeen, 1200); }
  if (name === "shop") { renderShop(); renderEvents(); loadEvents().then(renderEvents); }
}

/* ================= 팝업 열고 닫기 ================= */
function openModal(id) {
  $(id).classList.remove("hidden");
}
function closeModal(id) {
  $(id).classList.add("hidden");
}
function closeAllModals() {
  document.querySelectorAll(".overlay").forEach((o) => o.classList.add("hidden"));
  $("viewer").classList.add("hidden");
}
document.querySelectorAll(".overlay").forEach((overlay) => {
  // 바깥 어두운 부분 누르면 닫기
  overlay.addEventListener("click", (e) => {
    if (e.target === overlay) overlay.classList.add("hidden");
  });
  const x = overlay.querySelector("[data-close]"); // 닫기 버튼이 따로 있는 창(이모티콘 만들기)은 없음
  if (x) x.addEventListener("click", () => {
    overlay.classList.add("hidden");
  });
});

/* ================= 로그인 (Gmail 인증) ================= */
// 가입: 닉네임 + 전화번호 + Gmail + 비밀번호 → Gmail로 온 링크를 누르면 끝
// 로그인: 전화번호 + Gmail + 비밀번호 (전화번호가 그 Gmail에 등록된 번호여야 함)
// 계정(uid) ↔ 전화번호 연결은 accounts/{uid} 에 저장
auth.languageCode = "ko"; // 인증 메일을 한국어로

let authMode = "signup";  // "signup" | "login" | "verify" | "finish"
let inFlow = false;       // 가입/로그인 버튼 처리 중 (이때는 화면 이동을 버튼 쪽에서 처리)
let loginPhone = "";      // 로그인할 때 입력한 번호 (계정 번호와 맞는지 확인용)
let verifyTimer = null;
let resendTimer = null;
let useGmail = false;     // 예전에 Gmail로 가입한 사람이 로그인할 때만 Gmail 칸 보임

// Gmail 없이 가입: 전화번호로 계정용 주소를 만듦 (메일은 안 감)
function phoneEmail(phone) {
  return phone + "@onchat-fc78e.firebaseapp.com";
}

function showLoginMsg(text) {
  $("login-msg").textContent = text;
}

function authErrorMessage(err) {
  const map = {
    "auth/email-already-in-use": "이미 가입된 Gmail이에요. '기존 프로필로 로그인'으로 들어가 주세요.",
    "auth/invalid-email": "Gmail 주소를 다시 확인해 주세요.",
    "auth/missing-email": "Gmail 주소를 입력해 주세요.",
    "auth/weak-password": "비밀번호는 6자 이상으로 해 주세요.",
    "auth/missing-password": "비밀번호를 입력해 주세요.",
    "auth/invalid-credential": "Gmail 또는 비밀번호가 맞지 않아요.",
    "auth/invalid-login-credentials": "Gmail 또는 비밀번호가 맞지 않아요.",
    "auth/wrong-password": "Gmail 또는 비밀번호가 맞지 않아요.",
    "auth/user-not-found": "Gmail 또는 비밀번호가 맞지 않아요.",
    "auth/user-disabled": "사용이 정지된 계정이에요.",
    "auth/too-many-requests": "너무 자주 시도해서 잠깐 막혔어요. 1시간쯤 뒤에 다시 해 주세요. (그동안 누르면 더 오래 막혀요)",
    "auth/network-request-failed": "인터넷 연결을 확인해 주세요.",
    "auth/operation-not-allowed": "Firebase에서 '이메일/비밀번호' 로그인이 꺼져 있어요. (Authentication → 로그인 방법)",
    "auth/operation-not-supported-in-this-environment": "파일로 열면 로그인이 안 돼요. GitHub Pages 주소로 열어 주세요.",
    "auth/unauthorized-domain": "이 주소는 Firebase에 등록되지 않았어요. (Authentication → 설정 → 승인된 도메인)",
    "permission-denied": "권한이 없어요. Firebase 보안 규칙을 최신으로 게시했는지 확인해 주세요.",
  };
  return map[err && err.code] || `문제가 생겼어요. (${(err && (err.code || err.message)) || "알 수 없음"})`;
}

/* ---------- 화면 전환 ---------- */
function hideSplash() {
  const sp = document.getElementById("splash");
  if (!sp || sp.classList.contains("out")) return;
  sp.classList.add("out");
  setTimeout(() => sp.remove(), 300);
}

function showWelcome() {
  hideSplash();
  stopVerifyWatch();
  $("auth-form").reset();
  $("welcome").classList.remove("hidden");
  $("auth-panel").classList.add("hidden");
  $("login-screen").classList.remove("hidden");
  $("main-screen").classList.add("hidden");
  showLoginMsg("");
}

const AUTH_TEXT = {
  signup: {
    title: "새 프로필 만들기",
    desc: "전화번호와 비밀번호로 다른 기기에서도 로그인할 수 있어요. 비밀번호는 꼭 기억해 주세요.",
    submit: "가입하고 시작하기",
    switchText: "이미 프로필이 있나요?",
    switchBtn: "기존 프로필로 로그인",
  },
  login: {
    title: "기존 프로필로 로그인",
    desc: "가입할 때 쓴 전화번호와 비밀번호를 입력해 주세요. 다른 기기에서도 그대로 이어서 쓸 수 있어요.",
    submit: "로그인",
    switchText: "처음이신가요?",
    switchBtn: "새 프로필 만들기",
  },
  verify: {
    title: "Gmail 인증",
    desc: "",
    submit: "",
    switchText: "",
    switchBtn: "다른 계정으로 로그인",
  },
  finish: {
    title: "프로필 만들기",
    desc: "닉네임과 전화번호를 정하면 시작할 수 있어요.",
    submit: "시작하기",
    switchText: "",
    switchBtn: "다른 계정으로 로그인",
  },
};

function showAuth(mode) {
  hideSplash();
  authMode = mode;
  const t = AUTH_TEXT[mode];
  $("welcome").classList.add("hidden");
  $("auth-panel").classList.remove("hidden");
  $("login-screen").classList.remove("hidden");
  $("main-screen").classList.add("hidden");
  showLoginMsg("");

  $("auth-title").textContent = t.title;
  $("auth-desc").textContent = t.desc;
  $("auth-desc").classList.toggle("hidden", !t.desc);
  $("auth-submit").textContent = t.submit;
  $("switch-text").textContent = t.switchText;
  $("switch-btn").textContent = t.switchBtn;

  const isVerify = mode === "verify";
  $("auth-form").classList.toggle("hidden", isVerify);
  $("verify-box").classList.toggle("hidden", !isVerify);
  $("nick-field").classList.toggle("hidden", mode === "login");
  $("email-field").classList.toggle("hidden", !(mode === "login" && useGmail));
  $("gmail-toggle").classList.toggle("hidden", mode !== "login" || useGmail);
  $("pw-field").classList.toggle("hidden", mode === "finish");
  $("forgot-btn").classList.toggle("hidden", !(mode === "login" && useGmail));
  $("password").autocomplete = mode === "signup" ? "new-password" : "current-password";

  if (!isVerify) stopVerifyWatch();
  setTimeout(() => {
    // 이미 다른 칸에 입력 중이면 커서를 뺏지 않음
    const a = document.activeElement;
    if (a && (a.tagName === "INPUT" || a.tagName === "TEXTAREA")) return;
    if (mode === "signup" || mode === "finish") $("nickname").focus();
    else if (mode === "login") $("phone").focus();
  }, 50);
}

$("gmail-toggle").addEventListener("click", () => {
  useGmail = true;
  showAuth("login");
  $("email").focus();
});
$("go-signup").addEventListener("click", () => {
  useGmail = false;
  $("auth-form").reset();
  showAuth("signup");
});
$("go-login").addEventListener("click", () => {
  useGmail = false;
  $("auth-form").reset();
  showAuth("login");
});
$("auth-back").addEventListener("click", async () => {
  if (auth.currentUser) await signOut(auth); // 인증 대기/프로필 만들기에서 뒤로 → 로그아웃
  showWelcome();
});
$("switch-btn").addEventListener("click", async () => {
  if (authMode === "verify" || authMode === "finish") {
    await signOut(auth); // → 첫 화면
    return;
  }
  useGmail = false;
  showAuth(authMode === "login" ? "signup" : "login");
});

/* ---------- 가입하다 만 정보 기억 (인증 링크 누르고 돌아왔을 때 이어서) ---------- */
function savePending(email, data) {
  try { localStorage.setItem("onchat-pending:" + email, JSON.stringify(data)); } catch (e) { /* 못 저장해도 프로필 만들기 화면에서 다시 물어봄 */ }
}
function readPending(email) {
  try { return JSON.parse(localStorage.getItem("onchat-pending:" + email) || "null"); } catch (e) { return null; }
}
function clearPending(email) {
  try { localStorage.removeItem("onchat-pending:" + email); } catch (e) { /* 괜찮음 */ }
}

/* ---------- 가입 / 로그인 / 프로필 만들기 버튼 ---------- */
$("auth-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (inFlow) return;
  showLoginMsg("");
  const nickname = $("nickname").value.trim();
  const phone = onlyDigits($("phone").value);
  const typed = $("email").value.trim().toLowerCase();
  const gmailLogin = authMode === "login" && useGmail;
  const email = gmailLogin ? typed : phoneEmail(phone);
  const password = $("password").value;

  if ((authMode === "signup" || authMode === "finish") && !nickname) return fail("닉네임을 입력해 주세요.", "nickname");
  if (!isValidPhone(phone)) return fail("전화번호를 다시 확인해 주세요.", "phone");
  if (authMode !== "finish") {
    if (gmailLogin && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fail("Gmail 주소를 다시 확인해 주세요.", "email");
    if (password.length < 6) return fail("비밀번호는 6자 이상으로 해 주세요.", "password");
  }

  const btn = $("auth-submit");
  const label = btn.textContent;
  btn.disabled = true;
  btn.textContent = "잠시만요...";
  inFlow = true;
  try {
    if (authMode === "signup") await doSignup(nickname, phone, email, password);
    else if (authMode === "login") await doLogin(phone, email, password);
    else if (authMode === "finish") await createProfile(auth.currentUser, phone, nickname);
  } catch (err) {
    console.warn(err);
    const code = err && err.code;
    const badLogin = ["auth/invalid-credential", "auth/invalid-login-credentials", "auth/wrong-password", "auth/user-not-found"].includes(code);
    if (authMode === "signup" && code === "auth/email-already-in-use") {
      showLoginMsg("이미 가입된 전화번호예요. '기존 프로필로 로그인'으로 들어가 주세요.");
    } else if (authMode === "login" && !gmailLogin && badLogin) {
      showLoginMsg("전화번호 또는 비밀번호가 맞지 않아요. 예전에 Gmail로 가입했다면 위의 '예전에 Gmail로 가입했어요'를 눌러 주세요.");
    } else {
      showLoginMsg(authErrorMessage(err));
    }
  } finally {
    inFlow = false;
    btn.disabled = false;
    btn.textContent = label;
  }
});

function fail(text, focusId) {
  showLoginMsg(text);
  if (focusId) $(focusId).focus();
}

async function doSignup(nickname, phone, email, password) {
  let user;
  try {
    ({ user } = await createUserWithEmailAndPassword(auth, email, password));
  } catch (err) {
    if (err && err.code === "auth/email-already-in-use") {
      // 예전에 가입하다 만 Gmail일 수 있음 → 비밀번호가 맞으면 이어서 진행
      try {
        ({ user } = await signInWithEmailAndPassword(auth, email, password));
      } catch (e) {
        throw err; // 비밀번호가 다르면 "이미 가입된 Gmail" 안내
      }
      savePending(email, { nickname, phone });
      loginPhone = phone;
      await afterVerified(user);
      return;
    }
    throw err;
  }
  // 이미 다른 사람이 쓰는 번호면 방금 만든 계정은 지우고 안내
  const taken = await phoneOwner(phone);
  if (taken && taken !== user.uid) {
    await deleteUser(user).catch(() => signOut(auth));
    showAuth("signup");
    $("nickname").value = nickname;
    $("email").value = email;
    fail("이미 다른 사람이 가입한 전화번호예요.", "phone");
    return;
  }
  await createProfile(user, phone, nickname);
}

async function doLogin(phone, email, password) {
  const { user } = await signInWithEmailAndPassword(auth, email, password);
  loginPhone = phone;
  freshLogin = true; // 🔐 방금 비밀번호로 로그인 → 처음 보는 기기면 다른 기기 승인
  await afterVerified(user);
}

// 이 번호를 이미 쓰는 계정 (없으면 null, 예전 버전에서 만든 주인 없는 프로필도 null)
async function phoneOwner(phone) {
  const snap = await getDoc(doc(db, "users", phone));
  return snap.exists() ? snap.data().uid || null : null;
}

/* ---------- Gmail 인증 기다리기 ---------- */
let mailBlocked = false; // Firebase가 메일 발송을 잠깐 막은 상태
const AUTO_MAIL_GAP = 10 * 60 * 1000; // 로그인할 때 자동으로 다시 보내는 건 10분에 한 번만

function lastMailAt(email) {
  try { return Number(localStorage.getItem("onchat-mail:" + email)) || 0; } catch (e) { return 0; }
}
function rememberMail(email) {
  try { localStorage.setItem("onchat-mail:" + email, String(Date.now())); } catch (e) { /* 괜찮음 */ }
}
function verifyUrl() {
  // 링크를 누른 뒤 "계속" 버튼으로 돌아올 주소 (웹 주소일 때만)
  return location.protocol.startsWith("http") ? { url: location.origin + location.pathname } : undefined;
}

async function sendVerifyMail(user) {
  try {
    try {
      await sendEmailVerification(user, verifyUrl());
    } catch (err) {
      if (err && /continue-uri|unauthorized/.test(err.code || "")) {
        await sendEmailVerification(user); // 돌아올 주소가 등록 안 됐으면 주소 없이
      } else {
        throw err;
      }
    }
  } catch (err) {
    if (err && err.code === "auth/too-many-requests") mailBlocked = true;
    throw err;
  }
  mailBlocked = false;
  rememberMail(user.email);
  startResendCooldown();
}

// 로그인했는데 인증이 안 된 계정: 최근에 보낸 적 없으면 메일을 새로 보냄
async function autoResend(user) {
  if (Date.now() - lastMailAt(user.email) < AUTO_MAIL_GAP) return;
  try {
    await sendVerifyMail(user);
    toast("인증 메일을 새로 보냈어요");
  } catch (err) {
    console.warn(err);
    showLoginMsg(authErrorMessage(err));
  }
}

function showVerify(user) {
  showAuth("verify");
  $("verify-email").textContent = user.email;
  startVerifyWatch();
}

// 3초마다 "링크 눌렀나?" 확인 + 다른 탭(Gmail)에서 돌아오면 바로 확인
function startVerifyWatch() {
  stopVerifyWatch();
  verifyTimer = setInterval(checkVerified, 3000);
}
function stopVerifyWatch() {
  clearInterval(verifyTimer);
  verifyTimer = null;
}
window.addEventListener("focus", () => {
  if (authMode === "verify" && verifyTimer) checkVerified();
});

let checking = false;
async function checkVerified(fromButton = false) {
  const user = auth.currentUser;
  if (!user || checking) return;
  checking = true;
  try {
    await user.reload();
    if (!user.emailVerified) {
      if (fromButton) {
        showLoginMsg(
          mailBlocked
            ? "아직 인증이 안 됐어요. 메일을 너무 자주 보내서 잠깐 막혔으니 1시간쯤 뒤에 '메일 다시 보내기'를 한 번만 눌러 주세요."
            : "아직 인증이 안 됐어요. Gmail에서 링크를 눌러 주세요. (스팸함, 'firebaseapp' 검색도 확인)"
        );
      }
      return;
    }
    stopVerifyWatch();
    await user.getIdToken(true); // 인증된 상태를 보안 규칙에도 바로 반영
    inFlow = true;
    await afterVerified(user);
  } catch (err) {
    console.warn(err);
    if (fromButton) showLoginMsg(authErrorMessage(err));
  } finally {
    inFlow = false;
    checking = false;
  }
}
$("check-verified-btn").addEventListener("click", () => checkVerified(true));

function startResendCooldown() {
  clearInterval(resendTimer);
  let left = 60;
  const btn = $("resend-btn");
  btn.disabled = true;
  btn.textContent = `메일 다시 보내기 (${left})`;
  resendTimer = setInterval(() => {
    left -= 1;
    if (left <= 0) {
      clearInterval(resendTimer);
      btn.disabled = false;
      btn.textContent = "메일 다시 보내기";
    } else {
      btn.textContent = `메일 다시 보내기 (${left})`;
    }
  }, 1000);
}

$("resend-btn").addEventListener("click", async () => {
  const user = auth.currentUser;
  if (!user) return showWelcome();
  try {
    await sendVerifyMail(user);
    toast("인증 메일을 다시 보냈어요");
  } catch (err) {
    console.warn(err);
    showLoginMsg(authErrorMessage(err));
  }
});

/* ---------- 비밀번호 찾기 ---------- */
$("forgot-btn").addEventListener("click", async () => {
  const email = $("email").value.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fail("비밀번호를 받을 Gmail 주소를 먼저 입력해 주세요.", "email");
  try {
    await sendPasswordResetEmail(auth, email, verifyUrl());
  } catch (err) {
    if (!(err && err.code === "auth/user-not-found")) {
      console.warn(err);
      return showLoginMsg(authErrorMessage(err));
    }
  }
  // 가입 여부를 알려주지 않으려고, 결과와 상관없이 같은 안내
  showLoginMsg(`${email}(으)로 비밀번호 재설정 메일을 보냈어요. (가입된 주소일 때만 와요)`);
});

/* ---------- 인증 끝난 뒤: 프로필로 들어가기 ---------- */
async function afterVerified(user) {
  const acc = await getDoc(doc(db, "accounts", user.uid));
  if (acc.exists()) {
    const phone = acc.data().phone;
    if (loginPhone && loginPhone !== phone) {
      loginPhone = "";
      await signOut(auth);
      showAuth("login");
      showLoginMsg("이 Gmail에 등록된 전화번호와 달라요.");
      return;
    }
    loginPhone = "";
    clearPending(user.email);
    const fresh = freshLogin;
    freshLogin = false;
    await deviceGate(phone, fresh);
    return;
  }

  // 아직 프로필이 없는 계정
  const pending = readPending(user.email);
  const phone = loginPhone || (pending && pending.phone) || "";
  loginPhone = "";
  if (phone) {
    const snap = await getDoc(doc(db, "users", phone));
    const data = snap.exists() ? snap.data() : null;
    if (data && data.uid && data.uid !== user.uid) {
      showFinish(pending, "이미 다른 사람이 가입한 전화번호예요. 다른 번호를 입력해 주세요.");
      return;
    }
    // 예전 버전에서 만든 이 번호 프로필 → 닉네임/사진 그대로 이어받기
    if (data && !data.uid) {
      await createProfile(user, phone, data.nickname);
      return;
    }
    if (pending && pending.nickname) {
      await createProfile(user, phone, pending.nickname);
      return;
    }
  }
  showFinish(pending, "");
}

function showFinish(pending, msg) {
  showAuth("finish");
  if (pending) {
    $("nickname").value = pending.nickname || "";
    $("phone").value = formatPhone(pending.phone || "");
  }
  if (msg) showLoginMsg(msg);
}

// 계정 ↔ 번호 연결 + 프로필 만들기 (한 번에 저장)
async function createProfile(user, phone, nickname) {
  if (!user) return showWelcome();
  const ref = doc(db, "users", phone);
  const snap = await getDoc(ref);
  const data = snap.exists() ? snap.data() : null;
  if (data && data.uid && data.uid !== user.uid) {
    showFinish({ nickname, phone }, "이미 다른 사람이 가입한 전화번호예요.");
    return;
  }

  const batch = writeBatch(db);
  batch.set(doc(db, "accounts", user.uid), { phone, email: user.email, createdAt: serverTimestamp() });
  if (data) {
    // 예전 프로필 이어받기: 사진/상태메시지는 그대로, 주인(uid)만 등록
    batch.set(ref, { phone, uid: user.uid, nickname: data.nickname || nickname }, { merge: true });
  } else {
    batch.set(ref, {
      phone,
      uid: user.uid,
      nickname,
      photo: "",
      statusMessage: "",
      createdAt: serverTimestamp(),
    });
  }
  await batch.commit();
  clearPending(user.email);
  freshLogin = false;
  trustThisDevice(phone).catch(() => {}); // 새로 가입한 기기 = 첫 번째 믿는 기기
  enterMain(phone);
}

/* ================= 로그인 상태가 바뀔 때마다 (앱 시작 포함) ================= */
// 새로고침 / 로그아웃 → 여기서 화면을 정함
localStorage.removeItem("onchat-phone"); // 예전 버전(번호만 입력) 흔적 정리

onAuthStateChanged(auth, async (user) => {
  // 늦게 도착한 예전 소식은 무시 (지금 로그인 상태와 다르면)
  const nowUser = auth.currentUser;
  if ((user && (!nowUser || nowUser.uid !== user.uid)) || (!user && nowUser)) return;

  // 로그아웃하면 옆 칸들도 닫기 (옆 칸 안에서는 바깥 창에 닫아 달라고)
  if (!user && PANE) { try { window.parent.postMessage({ type: "oc-pane-close" }, location.origin); } catch (e) { /* 괜찮음 */ } return; }
  if (!user && typeof closeAllPanes === "function") closeAllPanes();

  if (!user) {
    if (myPhone) {
      cleanupSession();
      showWelcome();
      return;
    }
    // 가입/로그인 화면에서 실패해서 로그아웃된 거면 안내 문구를 보여주던 화면 그대로
    const onForm =
      !$("login-screen").classList.contains("hidden") &&
      !$("auth-panel").classList.contains("hidden") &&
      (authMode === "login" || authMode === "signup");
    if (!onForm) showWelcome();
    return;
  }
  // 예전 버전(문자 인증/익명 로그인) 계정 → 로그아웃하고 다시 로그인
  if (!user.email) {
    await signOut(auth);
    return;
  }
  if (inFlow || myPhone) return; // 가입/로그인 버튼 쪽에서 처리 중이거나 이미 들어와 있음

  try {
    inFlow = true;
    await afterVerified(user);
  } catch (err) {
    console.warn(err);
    showWelcome();
    showLoginMsg("정보를 불러오지 못했어요. (" + (err.code || err.message) + ")");
  } finally {
    inFlow = false;
  }
});

/* ================= 메인 화면 들어가기 ================= */
function enterMain(phone) {
  setTimeout(hideSplash, 6000); // 채팅 목록이 늦어도 6초 뒤엔 보여 줌
  myPhone = phone;
  const mySession = ++session;
  $("login-screen").classList.add("hidden");
  $("main-screen").classList.remove("hidden");
  showTab("friends");
  nudgeGmailPassword();

  // 1) 내 정보 실시간 감시
  const stopMe = onSnapshot(doc(db, "users", phone), (snap) => {
    if (!snap.exists()) return;
    me = snap.data();
    cacheUser(me);
    renderMe();
    setTimeout(syncThumb, 1500);
  });

  // 2) 내 친구 목록 실시간 감시
  const stopFriends = onSnapshot(
    collection(db, "users", phone, "friends"),
    (snap) => {
      if (mySession !== session) return;
      const phones = snap.docs.map((d) => d.id);
      friendSet = new Set(phones);
      aliases = new Map(
        snap.docs
          .map((d) => [d.id, (d.data().alias || "").trim()])
          .filter(([, a]) => a)
      );
      // 친구 프로필은 실시간으로 (사진/이름/상태메시지 바꾸면 바로 반영)
      phones.forEach(watchUser);
      rebuildFriends();
      applyRoomFilter();
    },
    (err) => console.error(err)
  );

  // 3) 내가 들어가 있는 채팅방 목록 실시간 감시
  roomsLoaded = false;
  bdayChecked = false;
  seenUnread.clear();
  const stopRooms = onSnapshot(
    query(collection(db, "rooms"), where("members", "array-contains", phone)),
    async (snap) => {
      const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }));

      // 방에 있는 상대들 프로필 미리 읽어두기 (+ 바뀌면 바로 반영)
      const others = new Set(list.flatMap((r) => r.members).filter((p) => p !== myPhone));
      others.forEach(watchUser);
      await Promise.all([...others].map(getUser));
      if (mySession !== session) return;

      // 대화가 하나라도 있는 방만, 최근 대화 순으로
      allRooms = list
        .filter((r) => r.lastAt)
        .sort((a, b) => b.lastAt - a.lastAt);
      applyRoomFilter();
      if (currentRoom) applyRoomBg();   // 상대가 배경을 바꿨을 때
      checkNewMessages(snap.metadata.fromCache);
      hideSplash();
      if (!cleanupScheduled && !PANE) {
        cleanupScheduled = true;
        setTimeout(() => cleanupOldPhotos(mySession).catch((e) => console.warn("사진 정리 실패", e)), 15000);
      }
    },
    (err) => console.error(err)
  );

  // 4) 차단 목록 실시간 감시
  const stopBlocked = onSnapshot(
    collection(db, "users", phone, "blocked"),
    async (snap) => {
      // 지금 차단 중인 사람 + 예전에 차단했던 기간 (그 사이 온 1:1 메시지는 계속 숨김)
      const docs = snap.docs.map((d) => ({ phone: d.id, ...d.data() }));
      blocked = new Map(docs.filter((d) => d.active !== false).map((d) => [d.phone, d.blockedAt || 0]));
      blockRanges = new Map(
        docs.map((d) => [
          d.phone,
          (d.ranges || []).concat(d.active !== false ? [{ from: d.blockedAt || 0, to: Infinity }] : []),
        ])
      );
      await Promise.all(docs.map((d) => getUser(d.phone)));
      if (mySession !== session) return;
      $("blocked-count").textContent = blocked.size ? `${blocked.size}명` : "";
      applyRoomFilter();
      renderBlockedList();
      if (currentRoom && currentRoom.loaded) {
        renderDmBanner();
        renderMessages(false);
      }
    },
    (err) => console.error(err)
  );

  stopListeners = PANE
    ? [stopMe, stopFriends, stopRooms, stopBlocked, startCoins(phone), startBanWatch(phone)] // 옆 칸: 전화 받기·공지·선물 알림은 바깥 창만
    : [stopMe, stopFriends, stopRooms, stopBlocked, listenIncomingCalls(phone), startOfficial(phone), startGifts(phone), startCoins(phone), startBanWatch(phone), startLoginWatch(phone), startDeviceWatch(phone)];
  startPresence();
  if (!PANE) checkPushHealth();

  // 알림을 눌러서 열린 경우 그 방으로
  if (pendingOpenRoom) {
    const id = pendingOpenRoom;
    pendingOpenRoom = null;
    history.replaceState(null, "", location.pathname);
    openRoom(id);
  }
}

// 차단한 사람과의 1:1 방은 목록에서 숨김
function applyRoomFilter() {
  rooms = allRooms.filter((r) => !(r.type === "dm" && blocked.has(dmPartner(r))));
  renderRooms();
}

/* ================= 알림 ================= */
const prefs = {
  get notify() { return readPref("onchat-notify", "on") === "on"; },
  get sound() { return readPref("onchat-sound", "on") === "on"; },
  get buzz() { return readPref("onchat-buzz", "on") === "on"; },
};
// 앱을 보고 있을 때 메시지가 오면 짧게 지잉 (갤럭시·안드로이드만 됨)
function buzzSupported() { return typeof navigator.vibrate === "function" && !isIOS(); }
function buzz(pattern) {
  if (!prefs.buzz || !buzzSupported()) return;
  try { navigator.vibrate(pattern || [60, 50, 60]); } catch (e) { /* 안 되면 그냥 넘어감 */ }
}
function readPref(key, fallback) {
  try { return localStorage.getItem(key) || fallback; } catch (e) { return fallback; }
}
function writePref(key, on) {
  try { localStorage.setItem(key, on ? "on" : "off"); } catch (e) { /* 저장 못 해도 이번엔 동작 */ }
}

function notifySupported() {
  return "Notification" in window;
}

function renderNotifySettings() {
  $("notify-switch").classList.toggle("on", prefs.notify);
  $("sound-switch").classList.toggle("on", prefs.sound);
  $("buzz-switch").classList.toggle("on", prefs.buzz);
  $("buzz-sub").textContent = !buzzSupported()
    ? (isIOS() ? "아이폰은 앱 안에서 진동을 못 울려요 (애플이 막아 뒀어요)" : "이 폰·브라우저는 진동을 지원하지 않아요")
    : prefs.buzz ? "앱을 보고 있을 때 메시지가 오면 짧게 울려요" : "";
  let sub = "";
  if (prefs.notify) {
    if (!notifySupported()) sub = "이 브라우저는 알림 창을 지원하지 않아요 (앱 안 알림만)";
    else if (Notification.permission === "denied") sub = "브라우저에서 알림이 차단돼 있어요 (주소창 왼쪽 자물쇠에서 허용)";
    else if (Notification.permission === "default") sub = "눌러서 브라우저 알림 허용하기";
    else sub = "다른 창을 보고 있어도 알려드려요";
  }
  $("notify-sub").textContent = sub;
}

$("notify-row").addEventListener("click", async () => {
  // 켜져 있는데 브라우저 허락이 아직이면 → 허락 요청만
  if (prefs.notify && notifySupported() && Notification.permission === "default") {
    await Notification.requestPermission();
    renderNotifySettings();
    return;
  }
  const next = !prefs.notify;
  writePref("onchat-notify", next);
  if (next && notifySupported() && Notification.permission === "default") {
    await Notification.requestPermission();
  }
  renderNotifySettings();
});
$("buzz-row").addEventListener("click", () => {
  writePref("onchat-buzz", !prefs.buzz);
  renderNotifySettings();
  if (prefs.buzz) { if (buzzSupported()) buzz([70, 60, 70]); else toast(isIOS() ? "아이폰은 앱 안에서 진동을 못 울려요" : "이 폰은 진동을 지원하지 않아요"); }
});
$("sound-row").addEventListener("click", () => {
  writePref("onchat-sound", !prefs.sound);
  renderNotifySettings();
  if (prefs.sound) playDing();
});
renderNotifySettings();

// 알림 소리 "띵-동" (파일 없이 브라우저에서 직접 만듦)
let audioCtx = null;
function unlockAudio() {
  // 브라우저는 사용자가 한 번 누르기 전엔 소리를 막아서, 누를 때마다 준비해 둠
  // (예전엔 처음 한 번만 했는데, 아이폰은 앱을 내렸다 올리면 소리가 'interrupted'(멈춤)로 바뀌어서
  //  그 뒤로 알림 소리가 안 났음 → 누를 때마다 살아 있는지 확인)
  if (!audioCtx || audioCtx.state === "closed") {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (Ctx) { try { audioCtx = new Ctx(); } catch (e) { audioCtx = null; } }
  }
  unlockDingEl();
  if (!audioCtx) return;
  const done = () => {
    audioUnlocked = true;
    sleepAudioSoon(); // 준비만 하고 바로 재움 (켜 두면 배터리를 계속 씀)
  };
  if (audioCtx.state !== "running") audioCtx.resume().then(done).catch(() => {});
  else if (!audioUnlocked) done();
}
// 예비 소리: <audio> 로 트는 "띵-동" (Web Audio 가 막혔을 때)
// 아이폰은 한 번 손으로 틀어 본 <audio> 는 나중에 손 안 대도 다시 틀 수 있어요
let dingEl = null;
let dingElReady = false;
function dingWavUrl() {
  const rate = 22050, len = Math.floor(rate * 0.5);
  const buf = new ArrayBuffer(44 + len * 2);
  const v = new DataView(buf);
  const w = (o, t) => [...t].forEach((ch, i) => v.setUint8(o + i, ch.charCodeAt(0)));
  w(0, "RIFF"); v.setUint32(4, 36 + len * 2, true); w(8, "WAVE"); w(12, "fmt ");
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  w(36, "data"); v.setUint32(40, len * 2, true);
  for (let i = 0; i < len; i++) {
    const t = i / rate;
    let x = 0;
    [[880, 0], [1320, 0.12]].forEach(([f, st]) => {
      const u = t - st;
      if (u < 0 || u > 0.35) return;
      const env = Math.min(1, u / 0.02) * Math.exp(-u * 9);
      x += Math.sin(2 * Math.PI * f * u) * env * 0.3;
    });
    v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, x)) * 32767, true);
  }
  let bin = "";
  new Uint8Array(buf).forEach((b) => { bin += String.fromCharCode(b); });
  return "data:audio/wav;base64," + btoa(bin);
}
function unlockDingEl() {
  if (dingElReady) return;
  try {
    if (!dingEl) { dingEl = new Audio(dingWavUrl()); dingEl.preload = "auto"; }
    dingEl.muted = true;
    const p = dingEl.play();
    if (p && p.then) p.then(() => { dingEl.pause(); dingEl.currentTime = 0; dingEl.muted = false; dingElReady = true; }).catch(() => { dingEl.muted = false; });
  } catch (e) { /* 괜찮음 */ }
}
function dingFallback() {
  if (!dingEl) return false;
  try {
    dingEl.muted = false;
    dingEl.currentTime = 0;
    const p = dingEl.play();
    if (p && p.catch) p.catch(() => {});
    return true;
  } catch (e) { return false; }
}
let lastDingWay = ""; // 알림 점검에서 보여 줌
let audioUnlocked = false;
let audioSleepTimer = null;
function sleepAudioSoon() {
  clearTimeout(audioSleepTimer);
  if (typeof call !== "undefined" && call && call.speaker) return; // 스피커 통화 중엔 계속 켜 둠
  audioSleepTimer = setTimeout(() => {
    if (audioCtx && audioCtx.state === "running") audioCtx.suspend().catch(() => {});
  }, 1000);
}
document.addEventListener("pointerdown", unlockAudio);
document.addEventListener("keydown", unlockAudio);

function playDing() {
  if (typeof call !== "undefined" && call) return; // 통화 중엔 안 울림
  if (!audioCtx || audioCtx.state === "closed") { lastDingWay = dingFallback() ? "예비 소리" : "소리 준비 안 됨"; return; }
  if (audioCtx.state !== "running") {
    // suspended(잠듦)·interrupted(아이폰 멈춤) → 깨워서 울리고, 0.4초 안에 안 깨면 예비 소리로
    let done = false;
    audioCtx.resume().then(() => {
      if (done || audioCtx.state !== "running") return;
      done = true;
      dingNow();
    }).catch(() => {});
    setTimeout(() => { if (!done) { done = true; lastDingWay = dingFallback() ? "예비 소리" : "막힘"; } }, 400);
    return;
  }
  dingNow();
}
function dingNow() {
  lastDingWay = "기본 소리";
  sleepAudioSoon();
  const now = audioCtx.currentTime;
  [[880, 0], [1320, 0.12]].forEach(([freq, start]) => {
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = "sine";
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.0001, now + start);
    gain.gain.exponentialRampToValueAtTime(0.25, now + start + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + start + 0.35);
    osc.connect(gain).connect(audioCtx.destination);
    osc.start(now + start);
    osc.stop(now + start + 0.4);
  });
}

// 홈 화면 아이콘 숫자 (안 읽은 메시지 수)
let lastBadge = -1;
function updateAppBadge() {
  let total = 0;
  for (const room of allRooms) {
    if (room.type === "dm" && blocked.has(dmPartner(room))) continue;
    total += myUnread(room);
  }
  if (total === lastBadge) return;
  lastBadge = total;
  try {
    if ("setAppBadge" in navigator) total > 0 ? navigator.setAppBadge(total).catch(() => {}) : navigator.clearAppBadge().catch(() => {});
  } catch (e) { /* 지원 안 하는 기기 */ }
  // 앱이 꺼져 있을 때 알림이 오면 서비스 워커가 이 숫자에서 +1 해요
  try { caches.open("onchat-badge").then((c) => c.put("/badge", new Response(String(total)))); } catch (e) { /* 괜찮음 */ }
}

// 방 목록이 바뀔 때마다: 내 안 읽음 수가 늘어난 방 = 새 메시지 도착
function checkNewMessages(fromCache) {
  updateAppBadge();
  // 폰에 저장해 둔 목록(서버 확인 전)은 화면만 그리고, 알림·처음 할 일은 서버 것이 온 뒤에
  // (안 그러면 꺼져 있던 동안 온 메시지마다 켜자마자 띵동이 울림)
  if (fromCache && !roomsLoaded) return;
  if (!roomsLoaded && PANE) { roomsLoaded = true; for (const room of allRooms) seenUnread.set(room.id, myUnread(room)); return; }
  if (PANE) { for (const room of allRooms) seenUnread.set(room.id, myUnread(room)); return; } // 옆 칸은 알림 안 함
  if (!roomsLoaded) { markActiveToday(); setTimeout(() => loadFeed(true), 4000); setTimeout(() => { if (!bdayChecked) { bdayChecked = true; checkBirthdays(); } }, 2500); loadOutbox(); updateOffline(); setTimeout(flushOutbox, 1500); setTimeout(runScheduled, 2500); setTimeout(maybeShowNews, 800); }
  const firstTime = !roomsLoaded;
  roomsLoaded = true;
  for (const room of allRooms) {
    const unread = myUnread(room);
    const before = seenUnread.has(room.id) ? seenUnread.get(room.id) : (firstTime ? unread : 0);
    seenUnread.set(room.id, unread);
    if (firstTime || unread <= before) continue;
    if (room.type === "dm" && blocked.has(dmPartner(room))) continue;
    if (!room.lastSender || room.lastSender === myPhone) continue;
    const watching = currentRoom && currentRoom.id === room.id && document.visibilityState === "visible";
    if (watching) continue;
    if (panes && panes.some((x) => x.id === room.id) && document.visibilityState === "visible") continue; // 옆 칸에 띄워 둔 방
    if (isMuted(room)) continue; // 이 방 알림 끔
    notifyMessage(room);
  }
}

async function notifyMessage(room) {
  if (!prefs.notify) return;
  const sender = nameOf(room.lastSender);
  const title = isGroup(room) ? roomTitle(room) : sender;
  const body = isGroup(room) ? `${sender}: ${room.lastMessage}` : room.lastMessage;

  const hidden = document.visibilityState !== "visible";
  if (hidden && pushOn() && PUSH_URL) return; // 서버 알림이 따로 옴

  if (prefs.sound) playDing();
  buzz();                      // 앱을 켜 두고 있어도 진동

  if (!hidden) {
    showNotice(room, title, body);
    return;
  }
  // 다른 탭/창을 보고 있으면 → 브라우저 알림 창
  if (notifySupported() && Notification.permission === "granted") {
    // 홈 화면 앱/폰에선 서비스 워커로 띄워야 함 (누르면 그 방이 열림)
    try {
      const reg = canUseSW ? await navigator.serviceWorker.getRegistration() : null;
      if (reg) {
        await reg.showNotification(title, { body, tag: room.id, icon: "icon-192.png", data: { roomId: room.id } });
        return;
      }
    } catch (e) {
      // 아래 방식으로
    }
    try {
      const n = new Notification(title, {
        body,
        tag: room.id, // 같은 방 알림은 하나로 합침
        icon: safeImage(userOf(room.lastSender).photo) || "icon-192.png",
      });
      n.onclick = () => {
        window.focus();
        openRoom(room.id);
        n.close();
      };
    } catch (e) {
      // 일부 폰 브라우저는 이 방식의 알림을 지원 안 함 → 소리/배지로만
    }
  }
}

let noticeTimer = null;
function showNotice(room, title, body) {
  const box = $("notice");
  $("notice-avatar").replaceChildren(makeRoomAvatar(room));
  $("notice-title").textContent = title;
  $("notice-body").textContent = body;
  box.dataset.room = room.id;
  box.classList.remove("hidden");
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => box.classList.add("hidden"), 3500);
}
$("notice").addEventListener("click", () => {
  const id = $("notice").dataset.room;
  $("notice").classList.add("hidden");
  if (id) {
    closeAllModals();
    openRoom(id);
  }
});

// 탭 제목에 안 읽은 수: "(3) OnChat"
function updateTitle(total) {
  document.title = total > 0 ? `(${total > 99 ? "99+" : total}) OnChat` : "OnChat";
}

/* ================= 앱 꺼져도 오는 알림 (웹 푸시) ================= */
function pushSupported() {
  return canUseSW && "PushManager" in window && "Notification" in window;
}
function pushOn() {
  return readPref("onchat-push", "off") === "on";
}
function isIOS() {
  return /iPhone|iPad|iPod/.test(navigator.userAgent);
}

function renderPushSettings() {
  $("push-switch").classList.toggle("on", pushOn());
  let sub;
  if (!PUSH_URL) sub = "알림 서버를 아직 연결하지 않았어요";
  else if (!pushSupported()) sub = isIOS() ? "홈 화면에 추가한 온챗 아이콘으로 열어야 쓸 수 있어요" : "이 브라우저는 지원하지 않아요";
  else if (Notification.permission === "denied") sub = "알림이 차단돼 있어요 (브라우저/폰 설정에서 허용)";
  else if (pushOn() && pushBroken) sub = "⚠️ 알림이 끊겼어요. 껐다가 다시 켜 주세요";
  else sub = pushOn() ? "앱을 꺼도 새 메시지를 알려드려요" : "켜면 앱을 꺼도 카톡처럼 알림이 와요";
  $("push-sub").textContent = sub;
  $("push-sub").classList.toggle("warn", !!(pushOn() && pushBroken));
  const test = $("push-test-row");
  if (test) test.classList.toggle("hidden", !pushOn());
}

function b64urlToBytes(str) {
  const s = str.replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(s + "===".slice((s.length + 3) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

async function pushApi(path, body) {
  const user = auth.currentUser;
  if (!PUSH_URL || !user) return null;
  const token = await user.getIdToken();
  return fetch(PUSH_URL + path, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
    body: JSON.stringify(body || {}),
    keepalive: true,
  });
}

// 이 기기를 알림 받는 기기로 등록 (askPermission: 버튼 눌렀을 때만 허락 창)
async function subscribePush(askPermission, force) {
  if (!PUSH_URL || !pushSupported()) return false;
  if (Notification.permission !== "granted") {
    if (!askPermission) return false;
    if ((await Notification.requestPermission()) !== "granted") return false;
  }
  const reg = await navigator.serviceWorker.ready;
  const key = b64urlToBytes(await (await fetch(PUSH_URL + "/vapid")).text());
  let sub = await reg.pushManager.getSubscription();
  // 서버 키가 바뀌었으면 새로 등록
  if (sub && sub.options && sub.options.applicationServerKey) {
    const old = new Uint8Array(sub.options.applicationServerKey);
    if (old.length !== key.length || old.some((b, i) => b !== key[i])) {
      await sub.unsubscribe();
      sub = null;
    }
  }
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  // 같은 기기 주소를 3일 안에 이미 등록했으면 서버에 또 안 씀
  // (앱 열 때마다 등록하면 알림 서버의 무료 저장 횟수(하루 1000번)를 다 써서 알림이 멈출 수 있음)
  const mark = "onchat-push-sync2:" + myPhone; // 2: 기기 번호(dev)를 같이 등록하는 새 방식
  let last = null;
  try { last = JSON.parse(localStorage.getItem(mark) || "null"); } catch (e) { last = null; }
  // force 면 무조건 다시 등록 (알림 테스트 버튼)
  // 아니면 하루에 한 번만 (알림 서버의 무료 저장 횟수를 아끼려고)
  if (!force && !askPermission && last && last.ep === sub.endpoint && Date.now() - last.at < 86400000) return true;
  const res = await pushApi("/subscribe", { subscription: sub.toJSON(), dev: DEV_ID });
  const ok = !!(res && res.ok);
  if (ok) try { localStorage.setItem(mark, JSON.stringify({ ep: sub.endpoint, at: Date.now() })); } catch (e) { /* 괜찮음 */ }
  return ok;
}
let pushBroken = false;
$("push-test-row").addEventListener("click", async () => {
  try {
    if (Notification.permission !== "granted") {
      toast("알림 허용이 꺼져 있어요. 폰 설정 → 알림 → OnChat에서 허용해 주세요");
      return;
    }
    const row = $("push-test-row");
    row.disabled = true;
    // 이 폰을 알림 받는 기기로 다시 등록 (주소가 바뀌었거나 서버에서 지워졌을 수 있어요)
    let ok = false;
    try { ok = await subscribePush(false, true); } catch (e) { console.warn(e); }
    pushBroken = !ok;
    renderPushSettings();
    row.disabled = false;
    const reg = await navigator.serviceWorker.ready;
    await reg.showNotification("OnChat 알림 테스트", {
      body: ok ? "알림 기기 등록을 새로 했어요 👍 앱을 완전히 끄고 메시지를 받아 보세요" : "⚠️ 알림 서버에 등록하지 못했어요",
      tag: "onchat-test-" + Date.now(), icon: "icon-192.png", silent: false,
    });
    toast(ok ? "기기를 다시 등록했어요" : "알림 서버에 등록하지 못했어요");
  } catch (err) {
    console.warn(err);
    toast("알림을 띄우지 못했어요");
  }
});
/* ---------- 🔍 알림 점검: 어디서 막히는지 한 줄씩 보여 줌 ---------- */
let lastNotify = null; // 내가 마지막으로 메시지를 보냈을 때 알림 서버가 뭐라고 했는지
const PUSH_CODE = { 201: "보냄 ✅", 200: "보냄 ✅", 202: "보냄 ✅", 403: "서버 키가 안 맞음 ❌", 404: "죽은 주소 ❌", 410: "죽은 주소 ❌", 413: "내용이 너무 큼 ❌", 429: "너무 많이 보냄 ❌", 0: "보내다 오류 ❌" };
function pushCodeText(st) { return (PUSH_CODE[st] || "이상한 응답 ❌") + ` (${st})`; }
function pushHostName(h) {
  if (/apple/.test(h)) return "아이폰";
  if (/fcm|google/.test(h)) return "갤럭시/크롬";
  if (/mozilla/.test(h)) return "파이어폭스";
  if (/windows|microsoft/.test(h)) return "윈도우 엣지";
  return h;
}
async function pushDiag(extraDelay) {
  const L = [];
  const add = (ok, text) => L.push((ok === true ? "✅ " : ok === false ? "❌ " : "ℹ️ ") + text);
  const standalone = window.matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
  add(null, `버전 ${(document.querySelector('script[src*="app.js"]') || {}).src?.split("b=")[1] || "?"} · ${isIOS() ? "아이폰" : /Android/.test(navigator.userAgent) ? "안드로이드" : "컴퓨터"} · ${standalone ? "홈 화면 앱" : "브라우저"}`);
  if (isIOS() && !standalone) add(false, "아이폰은 홈 화면에 추가한 아이콘으로 열어야 알림이 와요");
  add(!!prefs.notify, "앱 설정: 새 메시지 알림 " + (prefs.notify ? "켜짐" : "꺼짐"));
  add(pushOn(), "앱 설정: 앱 꺼져도 알림 받기 " + (pushOn() ? "켜짐" : "꺼짐 → 이걸 켜야 해요"));
  // 앱 켜 놓고 있을 때 나는 "띵-동"
  add(!!prefs.sound, "앱 설정: 알림 소리 " + (prefs.sound ? "켜짐" : "꺼짐 → 앱을 보고 있을 때 소리가 안 나요"));
  const mutedRooms = allRooms.filter((r) => isMuted(r)).length;
  if (mutedRooms) add(null, `알림 끈 방(🔕): ${mutedRooms}개 → 이 방들은 소리·알림이 안 와요`);
  unlockAudio(); // 점검 버튼을 누른 손으로 소리를 깨움
  add(!!audioCtx || !!dingEl, `앱 안 소리: ${audioCtx ? audioCtx.state : "없음"}${dingElReady ? " · 예비 소리 준비됨" : ""}${lastDingWay ? " · 마지막: " + lastDingWay : ""} (지금 "띵-동" 한 번 울려요)`);
  setTimeout(playDing, 300);
  add(null, "이 기기 번호: " + (DEV_ID || "없음") + " (다른 기기로 보고 있어도 이 기기는 알림이 와요)");
  if (!pushSupported()) { add(false, "이 브라우저는 앱 꺼진 알림을 못 써요"); return L; }
  add(Notification.permission === "granted", "폰/브라우저 알림 허용: " + Notification.permission);
  if (Notification.permission !== "granted") return L;
  let reg = null, sub = null;
  try {
    reg = await navigator.serviceWorker.getRegistration();
    add(!!(reg && reg.active), "서비스 워커: " + (reg && reg.active ? "켜져 있음" : "없음"));
    if (reg) sub = await reg.pushManager.getSubscription();
  } catch (e) { add(false, "서비스 워커 확인 실패: " + (e && e.message)); }
  add(!!sub, sub ? `이 기기 알림 주소: 있음 (${pushHostName(new URL(sub.endpoint).host)} …${sub.endpoint.slice(-6)})` : "이 기기 알림 주소: 없음");
  if (!pushOn()) return L;
  // 서버에 다시 등록
  try {
    const key = b64urlToBytes(await (await fetch(PUSH_URL + "/vapid")).text());
    if (sub && sub.options && sub.options.applicationServerKey) {
      const old = new Uint8Array(sub.options.applicationServerKey);
      const same = old.length === key.length && !old.some((b, i) => b !== key[i]);
      add(same, "서버 키: " + (same ? "맞음" : "안 맞음 → 다시 등록할게요"));
    }
  } catch (e) { add(false, "알림 서버에 연결 못 함: " + (e && e.message)); return L; }
  let ok = false;
  try { ok = await subscribePush(false, true); } catch (e) { add(false, "등록 오류: " + (e && e.message)); }
  add(ok, "알림 서버에 이 기기 등록: " + (ok ? "됨" : "안 됨"));
  pushBroken = !ok;
  renderPushSettings();
  if (!ok) return L;
  // 서버가 진짜 알림을 내 기기들로 보내 봄
  try {
    const res = await pushApi("/selftest", { delay: extraDelay || 0 });
    if (res && res.status === 404) add(null, "서버 테스트: 알림 서버가 옛날 버전이라 못 해요 (push-worker.js 를 새로 올려야 해요)");
    else if (!res || !res.ok) add(false, "서버 테스트 실패: " + (res ? res.status + " " + (await res.text()).slice(0, 80) : "응답 없음"));
    else {
      const j = await res.json();
      add(j.devices > 0, `서버에 등록된 내 기기: ${j.devices}대`);
      (j.results || []).forEach((r) => {
        const mine = sub && sub.endpoint.slice(-6) === r.tail;
        add(r.status >= 200 && r.status < 300, `${pushHostName(r.host)} …${r.tail}${mine ? " (이 기기)" : ""}: ${pushCodeText(r.status)}${r.err ? " " + r.err : ""}`);
      });
      if (j.watching) add(null, "지금 내가 '온챗 보는 중'으로 표시돼 있어요 → 이럴 땐 친구 메시지 알림을 안 보내요");
      if (extraDelay) add(null, `${extraDelay}초 뒤에 알림을 한 번 더 보내요. 지금 앱을 끄고 기다려 보세요!`);
    }
  } catch (e) { add(false, "서버 테스트 오류: " + (e && e.message)); }
  try {
    await iceServers();
    add(iceHasTurn, iceHasTurn ? "통화 중계 서버(TURN): 켜져 있음 → 데이터·차 안에서도 통화돼요" : "통화 중계 서버(TURN): 꺼져 있음 → 와이파이가 아니면 톡챗·비디오챗이 안 될 수 있어요");
  } catch (e) { /* 괜찮음 */ }
  // 예약 메시지 (앱을 꺼도 보내기): 서버의 1분 시계가 도는지, 못 보낸 이유
  try {
    const res = await pushApi("/schedlist", {});
    if (res && res.status === 404) add(false, "예약 메시지 서버: 알림 서버가 옛날 버전이에요 → push-worker.js 를 새로 올려야 해요");
    else if (res && res.ok) {
      const j = await res.json();
      const now = j.now || Date.now();
      if (j.cronAt === undefined) add(null, "예약 메시지 서버: 알림 서버를 새 버전으로 올리면 더 자세히 볼 수 있어요");
      else if (!j.cronAt) add(false, "예약 메시지 1분 시계: 한 번도 안 돌았어요 → Cloudflare 워커 → Settings → Trigger events 에 Cron(1분)을 넣어야 해요");
      else add(now - j.cronAt < 20 * 60000, `예약 메시지 1분 시계: ${now - j.cronAt < 20 * 60000 ? "돌고 있어요" : "멈춘 것 같아요 → Cron 설정 확인"} (마지막 ${timeAgo(j.cronAt)})`);
      const late = (j.list || []).filter((x) => x.at < now - 2 * 60000);
      add(late.length ? false : null, `서버에 맡긴 내 예약: ${(j.list || []).length}개${late.length ? `, 그중 ${late.length}개는 시간이 지났는데 아직 못 보냈어요` : ""}`);
      late.forEach((x) => x.why && add(false, `  "${x.text}" 못 보낸 이유: ${x.why}`));
      (j.log || []).forEach((x) => add(!String(x.why).startsWith("❌"), `  최근 기록(${timeAgo(x.at)}): ${x.text ? '"' + x.text + '" ' : ""}${x.why}`));
    } else add(false, "예약 메시지 서버 확인 실패: " + (res ? res.status : "응답 없음"));
  } catch (e) { /* 괜찮음 */ }
  if (lastNotify) {
    const d = lastNotify;
    add(d.status === 200 && d.sent > 0, `내가 마지막으로 보낸 메시지(${timeAgo(d.at)}): 서버 응답 ${d.status}, ${d.sent}대에 보냄`);
    (d.detail || []).forEach((x, i) => add(null, `  받는 사람 ${i + 1}: ${x.subs >= 0 ? `기기 ${x.subs}대` : "안 보냄"}${x.why ? ", 안 보낸 이유: " + x.why : ""}${x.st && x.st.length ? ", 결과 " + x.st.join("/") : ""}`));
  } else add(null, "내가 보낸 메시지의 알림 결과: 아직 없음 (메시지를 하나 보낸 뒤 다시 눌러 보세요)");
  return L;
}
async function runPushDiag(delay) {
  const box = $("diag-body");
  box.textContent = "점검하는 중...";
  let lines;
  try { lines = await pushDiag(delay); } catch (e) { lines = ["❌ 점검하다 오류: " + (e && e.message)]; }
  box.textContent = lines.join("\n");
}
$("push-diag-row").addEventListener("click", () => { openModal("diag-modal"); runPushDiag(0); });
$("diag-again").addEventListener("click", () => runPushDiag(0));
$("diag-delay").addEventListener("click", () => runPushDiag(10));
$("diag-copy").addEventListener("click", async () => { await copyText($("diag-body").textContent); toast("복사했어요"); });

// "앱 꺼져도 알림 받기" 를 어떻게 골랐나: "on" 켬 / "off" 본인이 직접 끔 / "relogin" 로그아웃해서 잠깐 꺼짐 / null 고른 적 없음
function pushChoice() {
  try { return localStorage.getItem("onchat-push"); } catch (e) { return null; }
}
function setPushChoice(v) {
  try { localStorage.setItem("onchat-push", v); } catch (e) { /* 괜찮음 */ }
}
// 로그인하면: 직접 끈 사람이 아니면 알림을 자동으로 켜거나, 켜라고 물어봄
async function autoPush() {
  if (!PUSH_URL || !pushSupported() || pushOn()) return;
  let c = pushChoice();
  // 예전 버전은 로그아웃할 때도 "off" 로 적었음 → 직접 끈 건지 알 수 없어서 딱 한 번만 다시 물어봄
  let mig = "";
  try { mig = localStorage.getItem("onchat-push-mig1") || ""; } catch (e) { /* 괜찮음 */ }
  if (!mig) {
    try { localStorage.setItem("onchat-push-mig1", "1"); } catch (e) { /* 괜찮음 */ }
    if (c === "off") c = "relogin";
  }
  if (c === "off") return;
  if (Notification.permission === "granted") {
    // 이미 허락한 폰 → 물어볼 것 없이 바로 등록
    try { if (await subscribePush(false, true)) { setPushChoice("on"); pushBroken = false; renderPushSettings(); } } catch (e) { console.warn(e); }
    return;
  }
  if (Notification.permission === "default") showPushNudge();
}
function showPushNudge() {
  if (document.getElementById("push-nudge")) return;
  let snooze = 0;
  try { snooze = Number(localStorage.getItem("onchat-push-snooze")) || 0; } catch (e) { /* 괜찮음 */ }
  if (Date.now() < snooze) return;
  const card = el("div", "push-nudge");
  card.id = "push-nudge";
  const txt = el("div", "pn-text");
  txt.append(el("b", "", "🔔 알림을 켤까요?"), el("span", "", "앱을 꺼도 새 메시지를 알려드려요"));
  const yes = el("button", "btn sm", "켜기");
  const no = el("button", "btn sm ghost", "나중에");
  yes.type = no.type = "button";
  yes.addEventListener("click", async () => {
    yes.disabled = true;
    let ok = false;
    try { ok = await subscribePush(true, true); } catch (e) { console.warn(e); }
    card.remove();
    if (ok) { setPushChoice("on"); pushBroken = false; toast("이제 앱을 꺼도 알림이 와요 🔔"); }
    else toast(Notification.permission === "denied" ? "알림이 차단돼 있어요. 폰 설정에서 허용해 주세요" : "알림을 켜지 못했어요. 설정 → 알림 점검을 눌러 보세요");
    renderPushSettings();
  });
  no.addEventListener("click", () => {
    try { localStorage.setItem("onchat-push-snooze", String(Date.now() + 3 * 86400000)); } catch (e) { /* 괜찮음 */ }
    card.remove();
  });
  card.append(txt, yes, no);
  document.body.append(card);
}

// 앱을 열 때: 알림을 켜 뒀는데 폰에서 알림이 끊겼으면 알려 줌
async function checkPushHealth() {
  try { await autoPush(); } catch (e) { console.warn(e); }
  if (!pushOn() || !PUSH_URL || !pushSupported()) { pushBroken = false; renderPushSettings(); return; }
  let ok = false;
  try { ok = await subscribePush(false); } catch (e) { console.warn(e); ok = false; }
  pushBroken = !ok;
  renderPushSettings();
  if (pushBroken) {
    const key = "onchat-push-warn";
    const today = new Date().toDateString();
    let shown = "";
    try { shown = localStorage.getItem(key) || ""; } catch (e) { /* 괜찮음 */ }
    if (shown !== today) {
      try { localStorage.setItem(key, today); } catch (e) { /* 괜찮음 */ }
      setTimeout(() => toast("🔕 앱 꺼진 알림이 끊겼어요. 설정 → 알림에서 다시 켜 주세요"), 2500);
    }
  }
}

async function unsubscribePush() {
  if (!pushSupported()) return;
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.getSubscription();
  if (sub) {
    await pushApi("/unsubscribe", { endpoint: sub.endpoint }).catch(() => {});
    await sub.unsubscribe().catch(() => {});
  }
}

$("push-row").addEventListener("click", async () => {
  if (!PUSH_URL) {
    toast("알림 서버 주소가 아직 연결되지 않았어요");
    return;
  }
  if (!pushSupported()) {
    toast(isIOS() ? "홈 화면에 추가한 온챗 아이콘으로 열어서 켜 주세요" : "이 브라우저는 앱 꺼진 알림을 지원하지 않아요");
    return;
  }
  const row = $("push-row");
  row.disabled = true;
  try {
    if (pushOn()) {
      await unsubscribePush();
      writePref("onchat-push", false);
      toast("앱 꺼진 알림을 껐어요");
    } else if (await subscribePush(true)) {
      pushBroken = false;
      writePref("onchat-push", true);
      toast("이제 앱을 꺼도 알림이 와요 🔔");
    } else {
      toast(Notification.permission === "denied" ? "알림이 차단돼 있어요. 설정에서 허용해 주세요" : "알림을 켜지 못했어요");
    }
  } catch (err) {
    console.warn(err);
    toast("알림을 켜지 못했어요");
  } finally {
    row.disabled = false;
    renderPushSettings();
  }
});
setTimeout(renderPushSettings, 0); // 아래쪽 설정(서비스 워커)이 준비된 뒤에 그림

// 메시지 보낸 뒤: 받는 사람들 폰으로 알림 보내 달라고 서버에 부탁 (실패해도 채팅엔 영향 없음)
function requestPush(roomId, room, kind) {
  if (!PUSH_URL) return;
  const skip = kind === "call" || kind === "video" || kind === "game" ? [] : ((room && room.members) || []).filter((p) => {
    if (p === myPhone) return false;
    if (room.muted && room.muted[p]) return true; // 그 사람이 이 방 알림을 끔
    // 8명 이하 방은 서버가 기기마다 "보는 중"인지 확인해요 (컴퓨터로 보고 있어도 폰은 울리게)
    if (((room && room.members) || []).length <= 8) return false;
    const pr = presence.get(p);
    return pr && pr.online && (pr.conns || []).some(isWatchingValue);
  });
  pushApi("/notify", { roomId, skip, kind: kind || "", appUrl: location.origin + location.pathname })
    .then(async (res) => {
      if (!res) return;
      let j = {};
      try { j = await res.json(); } catch (e) { /* 글자로 온 오류 */ }
      lastNotify = { at: Date.now(), status: res.status, sent: j.sent || 0, detail: j.detail || null, skipped: skip.length };
    })
    .catch(() => { lastNotify = { at: Date.now(), status: 0, sent: 0, detail: null, skipped: skip.length }; });
}

/* ================= 차단 ================= */
async function blockUser(user) {
  if (!confirm(`${user.nickname}님을 차단할까요?\n차단하면 친구 목록에서 빠지고, 1:1 메시지를 받지 않아요.`)) return false;
  const batch = writeBatch(db);
  batch.set(doc(db, "users", myPhone, "blocked", user.phone), { active: true, blockedAt: Date.now() }, { merge: true });
  batch.delete(doc(db, "users", myPhone, "friends", user.phone));
  try {
    await batch.commit();
    toast(`${user.nickname}님을 차단했어요`);
    return true;
  } catch (err) {
    console.error(err);
    toast("차단하지 못했어요");
    return false;
  }
}

async function unblockUser(user) {
  const now = Date.now();
  const from = blocked.get(user.phone) || 0;
  try {
    // 지우지 않고 "차단했던 기간"으로 남겨서, 그동안 온 메시지가 다시 나타나지 않게
    await updateDoc(doc(db, "users", myPhone, "blocked", user.phone), {
      active: false,
      ranges: arrayUnion({ from, to: now }),
    });
    // 차단 중에 쌓인 안 읽음 숫자는 0으로
    const dmId = [myPhone, user.phone].sort().join("_");
    const dmRoom = allRooms.find((r) => r.id === dmId);
    if (dmRoom && dmRoom.members.includes(myPhone) && myUnread(dmRoom) > 0) {
      await updateDoc(doc(db, "rooms", dmId), {
        [`unread.${myPhone}`]: 0,
        [`lastRead.${myPhone}`]: Math.max(now, dmRoom.lastAt || 0),
      });
    }
    toast(`${user.nickname}님 차단을 해제했어요`);
    return true;
  } catch (err) {
    console.error(err);
    toast("차단을 해제하지 못했어요");
    return false;
  }
}

function renderBlockedList() {
  const list = $("blocked-list");
  if (blocked.size === 0) {
    list.replaceChildren(el("p", "empty", "차단한 친구가 없어요."));
    return;
  }
  const people = [...blocked.keys()].map(userOf).sort((a, b) => a.nickname.localeCompare(b.nickname, "ko"));
  list.replaceChildren(
    ...people.map((u) => {
      const row = el("div", "pick-row");
      const btn = el("button", "btn sm ghost", "차단 해제");
      btn.addEventListener("click", () => unblockUser(u));
      row.append(makeAvatar(u), el("div", "name", u.nickname), btn);
      return row;
    })
  );
}
$("blocked-row").addEventListener("click", () => {
  renderBlockedList();
  openModal("blocked-modal");
});

/* ================= 친구 목록 그리기 ================= */
function makePersonRow(user, { isMe = false } = {}) {
  const row = el("div", isMe ? "person me" : "person");
  if (!isMe && isOnline(user.phone)) row.classList.add("online");
  const info = el("div", "info");
  info.appendChild(el("div", "name", user.nickname));

  const subText = isMe
    ? user.statusMessage || formatPhone(user.phone)
    : user.statusMessage || "";
  if (subText) info.appendChild(el("div", "sub", subText));

  row.append(makeAvatar(user), info);
  row.addEventListener("click", () => openProfile(isMe ? me : user, isMe));
  return row;
}

function renderMe() {
  $("my-row").replaceChildren(makePersonRow(me, { isMe: true }));
  $("settings-me").replaceChildren(makePersonRow(me, { isMe: true }));
}

function renderFriends() {
  if (currentRoom && currentRoom.loaded) renderDmBanner();
  const list = $("friend-list");
  const q = $("friend-search").value.trim().toLowerCase();
  renderBdayBox();
  if (q) {
    // 이름이나 상태메시지에 검색어가 들어간 친구만
    const found = friends.filter((f) => (f.nickname + " " + (f.realNickname || "") + " " + (f.statusMessage || "")).toLowerCase().includes(q));
    $("friend-title").textContent = `검색 결과 ${found.length}`;
    list.replaceChildren(...(found.length ? found.map((f) => makePersonRow(f)) : [el("p", "empty", "찾는 친구가 없어요.")]));
    return;
  }
  $("friend-title").textContent = `친구 ${friends.length}`;

  if (friends.length === 0) {
    const empty = el("p", "empty");
    empty.append("아직 친구가 없어요.", el("br"), "오른쪽 위 버튼으로 친구를 추가해 보세요.");
    list.replaceChildren(empty);
    return;
  }
  list.replaceChildren(...friends.map((f) => makePersonRow(f)));
  renderBdayBox();
  if (!bdayChecked && roomsLoaded) { bdayChecked = true; checkBirthdays(); }
}

$("friend-search").addEventListener("input", renderFriends);
$("room-search").addEventListener("input", renderRooms);

/* ================= 친구 추가 ================= */
$("open-add-friend").addEventListener("click", () => {
  $("search-form").reset();
  $("search-result").replaceChildren();
  openModal("add-friend-modal");
  setTimeout(() => $("search-phone").focus(), 50);
});

function showSearchMsg(text) {
  $("search-result").replaceChildren(el("p", "result-msg", text));
}

$("search-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const phone = onlyDigits($("search-phone").value);

  if (!isValidPhone(phone)) {
    showSearchMsg("전화번호를 다시 확인해 주세요.");
    return;
  }
  // 경우 1: 내 번호
  if (phone === myPhone) {
    showSearchMsg("내 번호예요.");
    return;
  }

  showSearchMsg("찾는 중...");
  try {
    const snap = await getDoc(doc(db, "users", phone));

    // 경우 2: 가입 안 한 번호
    if (!snap.exists()) {
      showSearchMsg("OnChat에 가입하지 않은 번호예요.");
      return;
    }

    const user = snap.data();
    const card = el("div", "result-card");
    const info = el("div", "info");
    info.append(el("div", "name", user.nickname), el("div", "sub", formatPhone(user.phone)));

    const btn = el("button", "btn");
    if (blocked.has(phone)) {
      // 경우 5: 내가 차단한 사람
      btn.textContent = "차단 해제";
      btn.className = "btn ghost";
      btn.addEventListener("click", async () => {
        btn.disabled = true;
        if (await unblockUser(user)) closeModal("add-friend-modal");
        btn.disabled = false;
      });
    } else if (friendSet.has(phone)) {
      // 경우 3: 이미 친구
      btn.textContent = "이미 친구예요";
      btn.disabled = true;
    } else {
      // 경우 4: 추가 가능
      btn.textContent = "친구 추가";
      btn.addEventListener("click", async () => {
        btn.disabled = true;
        btn.textContent = "추가 중...";
        try {
          await setDoc(doc(db, "users", myPhone, "friends", phone), {
            addedAt: serverTimestamp(),
          });
          btn.textContent = "추가 완료";
          toast(`${user.nickname}님을 친구로 추가했어요`);
          setTimeout(() => closeModal("add-friend-modal"), 600);
        } catch (err) {
          console.error(err);
          btn.disabled = false;
          btn.textContent = "친구 추가";
          toast("추가에 실패했어요");
        }
      });
    }

    card.append(makeAvatar(user), info, btn);
    $("search-result").replaceChildren(card);
  } catch (err) {
    console.error(err);
    showSearchMsg("검색에 실패했어요. 잠시 후 다시 해주세요.");
  }
});

/* ================= 프로필 배경 ================= */
// 저장 형태: "" (기본) / "preset:이름" / "data:image/jpeg;base64,..." (내 사진)
const BG_PRESETS = {
  sunset: { name: "노을", css: "linear-gradient(170deg, #FFC37A 0%, #FF8A4C 55%, #E8603C 100%)" },
  pastel: { name: "파스텔", css: "linear-gradient(170deg, #FFF1E0, #FFD3B0)" },
  night: { name: "밤 노을", css: "radial-gradient(120% 70% at 50% 110%, #FF9F43 0%, #7A3E2B 35%, #1E1F2E 75%)" },
  dots: { name: "물방울", css: "radial-gradient(#FFB36B 2.6px, transparent 3px) 0 0 / 22px 22px, #FFF6EC" },
  check: {
    name: "체크",
    css: "linear-gradient(45deg, #FFE1BF 25%, transparent 25%, transparent 75%, #FFE1BF 75%) 0 0 / 36px 36px, linear-gradient(45deg, #FFE1BF 25%, transparent 25%, transparent 75%, #FFE1BF 75%) 18px 18px / 36px 36px, #FFF4E6",
  },
  mint: { name: "민트", css: "linear-gradient(170deg, #C9F0E1, #FFE6CC)" },
  logo: {
    name: "온챗",
    css: `url("data:image/svg+xml,${encodeURIComponent(
      "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 200 300'><text x='-12' y='200' font-family='Arial,sans-serif' font-size='150' font-weight='900' fill='#FFE4C8' transform='rotate(-12 100 150)'>On</text></svg>"
    )}") center / cover no-repeat, #FFF8F0`,
  },
};
const BG_DEFAULT = "linear-gradient(170deg, #A7B4C2, #7D8B99)";

function bgCss(bg) {
  if (typeof bg === "string" && bg.startsWith("preset:")) {
    const preset = BG_PRESETS[bg.slice(7)];
    if (preset) return preset.css;
  }
  const photo = safeImage(bg);
  if (photo) return `url("${photo}") center / cover no-repeat`;
  return BG_DEFAULT;
}

function paintBg(node, bg) {
  node.style.background = bgCss(bg);
}

/* ================= 프로필 팝업 ================= */
let profileShown = null; // 지금 보고 있는 프로필 (사진 크게 보기용)
let profileIsMe = false;

function refreshProfileView() {
  if (!profileShown) return;
  const fresh = profileIsMe ? me : userOf(profileShown.phone);
  if (fresh) openProfile(fresh, profileIsMe);
}

$("pf-alias").addEventListener("click", async () => {
  const user = profileShown;
  if (!user || !friendSet.has(user.phone)) return;
  const now = aliases.get(user.phone) || "";
  const real = user.realNickname || user.nickname;
  const input = prompt(`${real}님의 이름을 나한테만 보이게 바꿔요.\n(비우면 원래 이름으로)`, now || real);
  if (input === null) return;
  const alias = input.trim().slice(0, 20);
  try {
    await setDoc(doc(db, "users", myPhone, "friends", user.phone), { alias: alias === real ? "" : alias }, { merge: true });
    toast(alias && alias !== real ? "친구 이름을 바꿨어요" : "원래 이름으로 돌렸어요");
  } catch (err) {
    console.error(err);
    toast("이름을 바꾸지 못했어요");
  }
});

function openProfile(user, isMe) {
  // 친구는 최신 프로필 + 내가 정한 이름으로
  if (!isMe && user && user.phone) user = userInfo.has(user.phone) ? userOf(user.phone) : withAlias(user);
  profileShown = user;
  profileIsMe = isMe;
  const alias = !isMe && aliases.get(user.phone);
  $("pf-alias").classList.toggle("hidden", isMe || !friendSet.has(user.phone));
  $("pf-real").classList.toggle("hidden", !alias);
  $("pf-real").textContent = alias ? `원래 이름: ${user.realNickname || ""}` : "";
  paintBg($("pv-bg"), user.bg);
  renderStickers($("pv-stickers"), user.bgStickers, false);
  paintAvatar($("pf-avatar"), user);
  $("pf-name").textContent = user.nickname;
  $("pf-status").textContent = user.statusMessage || "";
  {
    const bd = $("pf-bday");
    const isToday = !user.official && bdayValid(user.birthday) && user.birthday === todayMD();
    bd.className = "pf-bday" + (isToday ? " today" : "");
    bd.textContent = isToday ? (isMe ? "🎂 오늘은 내 생일!" : "🎂 오늘 생일이에요!") : (bdayValid(user.birthday) && !user.official ? `🎂 ${bdayText(user.birthday)}` : "");
    bd.classList.toggle("hidden", !bd.textContent);
    if (isToday && !isMe) setTimeout(confetti, 200);
    if (isMe && !user.official) showMyVisits(); else { $("pv-visits").classList.add("hidden"); recordVisit(user.phone); }
  }
  $("pf-phone").textContent = user.official ? "010-onchat · 공식" : formatPhone(user.phone);
  loadLikes(user, isMe);

  const actions = $("pf-actions");
  actions.replaceChildren();

  if (!user.official && user.phone) {
    const pb = el("button", "btn ghost", "📷 게시물");
    pb.addEventListener("click", () => { closeModal("profile-modal"); openUserPosts(user); });
    actions.append(pb);
  }

  if (!isMe && !user.official && user.phone && (friendSet.has(user.phone) || creatorMode)) {
    const gb = el("button", "btn ghost", creatorMode ? "🪙 코인 주기" : "🪙 코인 선물");
    gb.addEventListener("click", () => { closeModal("profile-modal"); openCoinGift(user); });
    actions.append(gb);
  }
  if (!isMe && !user.official && user.phone && user.birthday === todayMD()) {
    const cb = el("button", "btn", "🎉 생일 축하하기");
    cb.addEventListener("click", () => celebrate(user));
    actions.append(cb);
  }
  if (!isMe && !user.official && user.phone) {
    setTimeout(async () => {
      if (creatorMode) {
        const b = await isBanned(user.phone);
        const bb = el("button", "btn danger", b ? "✅ 정지 해제" : "🚫 정지");
        bb.addEventListener("click", () => { closeModal("profile-modal"); b ? unban(user.phone, user.nickname) : openBan(user.phone, user.nickname, ""); });
        actions.append(bb);
      } else {
        const rp = el("button", "btn ghost report-btn", "🚨 신고");
        rp.addEventListener("click", () => { closeModal("profile-modal"); openReport({ target: user.phone }); });
        actions.append(rp);
      }
    }, 0);
  }
  if (user.official) {
    const chat = el("button", "btn", creatorMode ? "문의함" : "1:1 채팅");
    chat.addEventListener("click", () => { closeModal("profile-modal"); openOc(); });
    actions.append(chat);
    if (safeYoutube(user.youtube)) {
      const yt = el("button", "btn yt-btn", "▶ 유튜브");
      yt.addEventListener("click", openYoutube);
      actions.append(yt);
    }
    if (creatorMode) {
      const edit = el("button", "btn ghost", "프로필 편집");
      edit.addEventListener("click", () => { closeModal("profile-modal"); openOcEdit(); });
      actions.append(edit);
    }
  } else if (isMe) {
    const selfChat = el("button", "btn", "📝 나와의 채팅");
    selfChat.addEventListener("click", () => { closeModal("profile-modal"); openSelfChat(); });
    actions.append(selfChat);
    const edit = el("button", "btn ghost", "프로필 편집");
    edit.addEventListener("click", () => {
      closeModal("profile-modal");
      openEditProfile();
    });
    actions.append(edit);
  } else if (blocked.has(user.phone)) {
    const unblock = el("button", "btn ghost", "차단 해제");
    unblock.addEventListener("click", async () => {
      if (await unblockUser(user)) closeModal("profile-modal");
    });
    actions.append(unblock);
  } else {
    const chat = el("button", "btn", "1:1 채팅");
    chat.addEventListener("click", () => {
      closeModal("profile-modal");
      openDm(user);
    });
    actions.append(chat);
    if (talkSupported()) {
      const talk = el("button", "btn ghost", "톡챗");
      talk.addEventListener("click", async () => {
        closeModal("profile-modal");
        await openDm(user);
        startCall(user.phone);
      });
      actions.append(talk);
      const vid = el("button", "btn ghost", "비디오챗");
      vid.addEventListener("click", async () => {
        closeModal("profile-modal");
        await openDm(user);
        startCall(user.phone, true);
      });
      actions.append(vid);
      const game = el("button", "btn ghost", "♟️ 게임챗");
      game.title = "체스 두면서 비디오챗";
      game.addEventListener("click", () => {
        closeModal("profile-modal");
        startGameChat(user.phone);
      });
      actions.append(game);
    }

    const block = el("button", "btn danger", "차단");
    block.addEventListener("click", async () => {
      if (await blockUser(user)) closeModal("profile-modal");
    });

    if (!friendSet.has(user.phone)) {
      actions.append(block);
    } else {
      const remove = el("button", "btn danger", "친구 삭제");
      remove.addEventListener("click", async () => {
        if (!confirm(`${user.nickname}님을 친구에서 삭제할까요?`)) return;
        try {
          await deleteDoc(doc(db, "users", myPhone, "friends", user.phone));
          closeModal("profile-modal");
          toast("친구를 삭제했어요");
        } catch (err) {
          console.error(err);
          toast("삭제에 실패했어요");
        }
      });
      actions.append(remove, block);
    }
  }

  openModal("profile-modal");
}

$("pf-avatar").addEventListener("click", () => {
  const photo = profileShown && safeImage(profileShown.photo);
  if (photo) openViewer(photo);
});
$("pv-bg").addEventListener("click", () => {
  const photo = profileShown && safeImage(profileShown.bg);
  if (photo) openViewer(photo);
});

/* ================= 프로필 편집 ================= */
let editPhoto = ""; // 편집 중인 사진 (저장 누르기 전까지는 여기만 바뀜)
let editBg = "";    // 편집 중인 배경

function openEditProfile() {
  editPhoto = me.photo || "";
  editBg = me.bg || "";
  editStickers = cleanStickers(me.bgStickers);
  $("edit-nickname").value = me.nickname;
  $("edit-status").value = me.statusMessage || "";
  fillBdaySelects(me.birthday || "");
  $("edit-autopost").checked = autoPostOn();
  refreshEditAvatar();
  renderBgPicker();
  renderDecoGrid();
  openModal("edit-modal");
}

let editorBackup = null;
$("open-bg-editor").addEventListener("click", () => {
  editorBackup = { bg: editBg, stickers: editStickers.map((x) => ({ ...x })) };
  paintAvatar($("be-avatar"), { nickname: $("edit-nickname").value || me.nickname, photo: editPhoto });
  $("be-name").textContent = $("edit-nickname").value || me.nickname;
  decoPack = "bg";
  renderDecoGrid();
  renderDeco();
  openModal("bg-editor");
});
$("be-done").addEventListener("click", () => {
  editorBackup = null;
  closeModal("bg-editor");
  toast("아래 '저장'을 누르면 적용돼요");
});
// 취소(또는 닫기) → 열기 전으로 되돌림
$("be-cancel").addEventListener("click", () => {
  if (editorBackup) {
    editBg = editorBackup.bg;
    editStickers = editorBackup.stickers;
    editorBackup = null;
    renderBgPicker();
  }
});

// 배경 고르기: 기본 + 7가지 + 내 사진
function renderBgPicker() {
  const tiles = [];
  const add = (value, label, css, cls = "") => {
    const t = el("button", "bg-tile " + cls);
    t.type = "button";
    t.dataset.bg = value;
    t.title = label;
    t.setAttribute("aria-label", label);
    if (css) t.style.background = css;
    if (cls !== "upload") t.appendChild(el("span", "lbl", label));
    else t.textContent = "📷";
    t.classList.toggle("on", cls !== "upload" && (value === editBg || (value === "photo" && safeImage(editBg) !== "")));
    t.addEventListener("click", () => {
      if (value === "photo") {
        $("edit-bg-input").click();
        return;
      }
      editBg = value;
      renderBgPicker();
    });
    tiles.push(t);
  };
  add("photo", "내 사진 올리기", "", "upload");
  if (safeImage(editBg)) add("photo", "내 사진", bgCss(editBg));
  add("", "기본", BG_DEFAULT);
  for (const [id, preset] of Object.entries(BG_PRESETS)) add("preset:" + id, preset.name, preset.css);
  $("bg-picker").replaceChildren(...tiles);
  renderDeco();
}

/* ---------- 배경 꾸미기: 이모티콘 붙이기 ---------- */
// 저장 형태: bgStickers = [{ e: "oni/hi" 또는 "😀", x: 0~100(%), y: 0~100(%) }] 최대 6개
const MAX_STICKERS = 6;
let editStickers = [];
let decoPack = "bg";

function clampPct(v) {
  v = Number(v);
  return Number.isFinite(v) ? Math.min(95, Math.max(5, Math.round(v * 10) / 10)) : 50;
}
// 이상한 값은 버림 (앱에 있는 이모티콘/이모지만)
function cleanStickers(list) {
  return (Array.isArray(list) ? list : [])
    .filter((s) => s && typeof s.e === "string" && (emoticonOf(s.e) || EMOJI_LIST.includes(s.e)))
    .slice(0, MAX_STICKERS)
    .map((s) => ({ e: s.e, x: clampPct(s.x), y: clampPct(s.y) }));
}

function renderStickers(layer, list, editable) {
  const items = editable ? list : cleanStickers(list);
  layer.replaceChildren(
    ...items.map((s, i) => {
      const isEmo = !!emoticonOf(s.e);
      const n = el("div", "stk" + (isEmo ? "" : " emoji"));
      n.style.left = s.x + "%";
      n.style.top = s.y + "%";
      if (isEmo) n.appendChild(emoticonImg(s.e));
      else n.appendChild(document.createTextNode(s.e));
      if (editable) {
        const x = el("button", "x", "✕");
        x.type = "button";
        x.setAttribute("aria-label", "떼기");
        x.addEventListener("pointerdown", (ev) => ev.stopPropagation());
        x.addEventListener("click", () => {
          editStickers.splice(i, 1);
          renderDeco();
        });
        n.appendChild(x);
        makeDraggable(n, s);
      }
      return n;
    })
  );
}

function makeDraggable(node, s) {
  node.addEventListener("pointerdown", (ev) => {
    ev.preventDefault();
    const box = $("deco-layer").getBoundingClientRect();
    // 아래 고르는 칸 밑으로는 못 들어가게 (들어가면 다시 못 잡음)
    const panel = document.querySelector(".be-panel").getBoundingClientRect();
    const maxY = ((panel.top - box.top) / box.height) * 100 - 4;
    try { node.setPointerCapture(ev.pointerId); } catch (e) { /* 괜찮음 */ }
    const move = (e) => {
      s.x = clampPct(((e.clientX - box.left) / box.width) * 100);
      s.y = Math.min(clampPct(((e.clientY - box.top) / box.height) * 100), Math.round(maxY * 10) / 10);
      node.style.left = s.x + "%";
      node.style.top = s.y + "%";
    };
    const up = () => {
      node.removeEventListener("pointermove", move);
      node.removeEventListener("pointerup", up);
      node.removeEventListener("pointercancel", up);
    };
    node.addEventListener("pointermove", move);
    node.addEventListener("pointerup", up);
    node.addEventListener("pointercancel", up);
  });
}

function renderDeco() {
  paintBg($("deco-bg"), editBg);
  renderStickers($("deco-layer"), editStickers, true);
  paintBg($("bg-thumb"), editBg);
  renderStickers($("bg-thumb-layer"), editStickers, false);
  $("deco-count").textContent = `${editStickers.length} / ${MAX_STICKERS}`;
  $("deco-clear").classList.toggle("hidden", editStickers.length === 0);
}

function addSticker(e) {
  if (editStickers.length >= MAX_STICKERS) {
    toast(`이모티콘은 ${MAX_STICKERS}개까지 붙일 수 있어요`);
    return;
  }
  // 이름/버튼이 있는 아래쪽은 피해서 위쪽에 랜덤으로
  editStickers.push({ e, x: clampPct(20 + Math.random() * 60), y: clampPct(18 + Math.random() * 35) });
  renderDeco();
}

function renderDecoGrid() {
  document.querySelectorAll(".deco-tab").forEach((t) => t.classList.toggle("on", t.dataset.pack === decoPack));
  const grid = $("deco-grid");
  $("bg-picker").classList.toggle("hidden", decoPack !== "bg");
  grid.classList.toggle("hidden", decoPack === "bg");
  if (decoPack === "bg") return;
  grid.classList.toggle("emoji", decoPack === "emoji");
  const btn = (label, child, value) => {
    const b = el("button");
    b.type = "button";
    b.title = label;
    b.setAttribute("aria-label", label);
    b.appendChild(child);
    b.addEventListener("click", () => addSticker(value));
    return b;
  };
  if (decoPack === "emoji") {
    grid.replaceChildren(...EMOJI_LIST.map((e) => btn(e, document.createTextNode(e), e)));
  } else {
    grid.replaceChildren(
      ...Object.entries((EMOTICONS[decoPack] || EMOTICONS.oni).items).map(([key, item]) =>
        btn(item.name, emoticonImg(decoPack + "/" + key), decoPack + "/" + key))
    );
  }
}

document.querySelectorAll(".deco-tab").forEach((t) =>
  t.addEventListener("click", () => {
    decoPack = t.dataset.pack;
    renderDecoGrid();
  })
);
$("deco-clear").addEventListener("click", () => {
  editStickers = [];
  renderDeco();
});

$("edit-bg-input").addEventListener("change", async (e) => {
  const file = e.target.files[0];
  e.target.value = "";
  if (!file) return;
  try {
    // 배경은 화면 전체라 프로필 사진보다 크게, 그래도 프로필 문서(1MB)에 들어가게
    editBg = await compressImage(file, { maxSide: 1080, quality: 0.75, maxBytes: 350000 });
    renderBgPicker();
  } catch (err) {
    toast(err.message);
  }
});

function refreshEditAvatar() {
  paintAvatar($("edit-avatar"), { nickname: $("edit-nickname").value || me.nickname, photo: editPhoto });
  $("edit-photo-reset").classList.toggle("hidden", !editPhoto);
}

$("edit-nickname").addEventListener("input", refreshEditAvatar);
$("edit-cam").addEventListener("click", () => $("edit-photo-input").click());
$("edit-avatar").addEventListener("click", () => $("edit-photo-input").click());

$("edit-photo-input").addEventListener("change", async (e) => {
  const file = e.target.files[0];
  e.target.value = ""; // 같은 사진 다시 골라도 동작하게
  if (!file) return;
  try {
    // 프로필은 작게 (여기저기 반복해서 보이니까)
    editPhoto = await compressImage(file, { maxSide: 400, quality: 0.8, maxBytes: 150000 });
    refreshEditAvatar();
  } catch (err) {
    toast(err.message);
  }
});

$("edit-photo-reset").addEventListener("click", () => {
  editPhoto = "";
  refreshEditAvatar();
});

$("edit-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const nickname = $("edit-nickname").value.trim();
  const statusMessage = $("edit-status").value.trim();
  if (!nickname) {
    toast("닉네임을 입력해 주세요");
    return;
  }

  $("edit-save").disabled = true;
  try {
    const birthday = readBdaySelects();
    if (birthday === null) { toast("없는 날짜예요. 생일을 다시 골라 주세요"); return; }
    const beforeProfile = { photo: me.photo || "", bg: me.bg || "", statusMessage: me.statusMessage || "" };
    try { localStorage.setItem("onchat-autopost", $("edit-autopost").checked ? "on" : "off"); } catch (err) { /* 괜찮음 */ }
    await updateDoc(doc(db, "users", myPhone), { nickname, statusMessage, photo: editPhoto, bg: editBg, bgStickers: cleanStickers(editStickers), birthday });
    closeModal("edit-modal");
    toast("프로필을 저장했어요");
    setTimeout(() => autoPostProfile(beforeProfile), 900); // 내 프로필이 새로 들어온 뒤에 비교
  } catch (err) {
    console.error(err);
    toast("저장에 실패했어요");
  } finally {
    $("edit-save").disabled = false;
  }
});

/* ================= 시간 표시 ================= */
function sameDay(a, b) {
  return a.toDateString() === b.toDateString();
}

// 말풍선 옆: "오후 3:05"
function formatTime(ms) {
  return new Date(ms).toLocaleTimeString("ko-KR", { hour: "numeric", minute: "2-digit" });
}

// 날짜 구분선: "2026년 10월 24일 토요일"
function formatDay(ms) {
  return new Date(ms).toLocaleDateString("ko-KR", {
    year: "numeric", month: "long", day: "numeric", weekday: "long",
  });
}

// 채팅 목록: 오늘이면 시간, 어제면 "어제", 그 외 날짜
function formatListTime(ms) {
  const d = new Date(ms);
  const now = new Date();
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);

  if (sameDay(d, now)) return formatTime(ms);
  if (sameDay(d, yesterday)) return "어제";
  if (d.getFullYear() === now.getFullYear()) return `${d.getMonth() + 1}월 ${d.getDate()}일`;
  return d.toLocaleDateString("ko-KR");
}

/* ================= 채팅방 공통 ================= */
function otherMembers(room) {
  return room.members.filter((p) => p !== myPhone);
}

function isGroup(room) {
  return room.type === "group";
}

// 나와의 채팅: 1:1 방인데 두 칸이 다 나 (방 번호 "내번호_내번호")
function isSelfRoom(room) {
  return !!room && room.type === "dm" && String(room.id || "").split("_").every((p) => p === myPhone);
}
function roomTitle(room) {
  if (isSelfRoom(room)) return "📝 나와의 채팅";
  if (room.name) return room.name;
  const others = otherMembers(room);
  if (others.length === 0) return isGroup(room) ? "대화상대 없음" : nameOf(dmPartner(room));
  return others.map(nameOf).join(", ");
}

// 1:1 방의 상대 (상대가 나갔어도 방 번호로 알 수 있음)
function dmPartner(room) {
  return room.id.split("_").find((p) => p !== myPhone) || myPhone;
}

function myUnread(room) {
  return (room.unread && room.unread[myPhone]) || 0;
}

// 단톡방은 최대 4명 얼굴 모자이크, 1:1은 상대 얼굴
function makeRoomAvatar(room) {
  if (!isGroup(room)) return makeAvatar(userOf(dmPartner(room)));
  const people = otherMembers(room).slice(0, 4);
  if (people.length <= 1) return makeAvatar(userOf(people[0] || myPhone));
  const box = el("div", `group-avatar n${people.length}`);
  people.forEach((p) => box.appendChild(makeAvatar(userOf(p))));
  return box;
}

// 제목 + 인원수 (단톡방만)
function fillTitle(node, room) {
  node.replaceChildren(roomTitle(room));
  if (isGroup(room)) node.appendChild(el("span", "count", String(room.members.length)));
}

/* ================= 채팅 목록 ================= */
function renderRooms() {
  const list = $("room-list");

  // 탭바 배지: 안 읽은 메시지 총합
  const total = rooms.reduce((sum, r) => sum + myUnread(r), 0);
  const badge = $("chat-tab-badge");
  badge.textContent = total > 99 ? "99+" : total;
  badge.classList.toggle("hidden", total === 0);
  updateTitle(total);

  if (rooms.length === 0) {
    const empty = el("p", "empty");
    empty.append("아직 대화가 없어요.", el("br"), "오른쪽 위 버튼이나 친구 프로필에서 대화를 시작해 보세요.");
    list.replaceChildren(empty);
    return;
  }

  // 채팅방 이름이나 마지막 메시지로 검색
  const q = $("room-search").value.trim().toLowerCase();
  const filtered = q ? rooms.filter((r) => (roomTitle(r) + " " + (r.lastMessage || "")).toLowerCase().includes(q)) : rooms;
  // 고정한 방은 맨 위 (나중에 고정한 게 위), 나머지는 최근 대화 순
  const shown = [...filtered].sort((a, b) => {
    const pa = (a.pinned && a.pinned[myPhone]) || 0;
    const pb = (b.pinned && b.pinned[myPhone]) || 0;
    if (pa || pb) return pb - pa;
    return (b.lastAt || 0) - (a.lastAt || 0);
  });
  if (q && shown.length === 0) {
    list.replaceChildren(el("p", "empty", "찾는 채팅방이 없어요."));
    return;
  }

  list.replaceChildren(
    ...shown.map((room) => {
      const row = el("div", isPinned(room) ? "room-row pinned" : "room-row");

      const info = el("div", "info");
      const name = el("div", "name");
      fillTitle(name, room);
      if (isPinned(room)) name.appendChild(el("span", "room-pin", "📌"));
      if (isMuted(room)) name.appendChild(el("span", "room-mute", "🔕"));
      info.append(name, el("div", "last", room.lastMessage));

      const side = el("div", "side");
      side.append(el("div", "time", formatListTime(room.lastAt)));
      const unread = myUnread(room);
      if (unread > 0) side.append(el("div", "badge", unread > 99 ? "99+" : String(unread)));

      row.append(makeRoomAvatar(room), info, side);
      row.addEventListener("click", () => openRoomSmart(room.id));
      return makeSwipe(room, row);
    })
  );
}

/* ================= 채팅 목록 밀기 ================= */
// 왼쪽으로 밀면(오른쪽에서 왼쪽) → 오른쪽에 [읽음] [알림 끄기/켜기]
// 오른쪽으로 밀면(왼쪽에서 오른쪽) → 왼쪽에 [삭제]
const SW_LEFT = 84;    // 삭제 버튼 너비
const SW_RIGHT = 156;  // 읽음 + 알림 버튼 너비
let swOpen = null;     // { id, x } 열려 있는 방 (목록이 새로 그려져도 다시 열어 둠)
function swSet(wrap, x, animate) {
  const row = wrap.querySelector(".room-row");
  row.style.transition = animate ? "transform .22s ease" : "none";
  row.style.transform = x ? `translateX(${x}px)` : "";
  wrap.classList.toggle("show-left", x > 0);
  wrap.classList.toggle("show-right", x < 0);
  wrap.dataset.x = String(x);
}
function swCloseAll(except) {
  document.querySelectorAll("#room-list .room-swipe").forEach((w) => { if (w !== except && Number(w.dataset.x)) swSet(w, 0, true); });
  if (!except) swOpen = null;
}
function makeSwipe(room, row) {
  const wrap = el("div", "room-swipe");
  const left = el("div", "rs-left");
  const del = el("button", "rs-btn del", "🗑️\n삭제");
  del.type = "button";
  del.addEventListener("click", (e) => { e.stopPropagation(); swCloseAll(); leaveRoom(room, true); });
  left.append(del);

  const right = el("div", "rs-right");
  const read = el("button", "rs-btn read", "✓\n읽음");
  read.type = "button";
  read.addEventListener("click", (e) => { e.stopPropagation(); swCloseAll(); markRoomRead(room); });
  // 지금 상태에 맞춰서: 알림이 켜져 있으면 "끄기", 꺼져 있으면 "켜기"
  const mute = el("button", "rs-btn mute", isMuted(room) ? "🔔\n알림 켜기" : "🔕\n알림 끄기");
  mute.type = "button";
  mute.addEventListener("click", (e) => { e.stopPropagation(); swCloseAll(); toggleRoomPref("muted", room); });
  right.append(read, mute);

  wrap.append(left, right, row);
  wrap.dataset.x = "0";

  let sx = 0, sy = 0, base = 0, x = 0, down = false, decided = false, horiz = false, moved = false, pid = null;
  row.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    down = true; decided = false; horiz = false; moved = false; pid = e.pointerId;
    sx = e.clientX; sy = e.clientY;
    base = x = Number(wrap.dataset.x) || 0;
  });
  row.addEventListener("pointermove", (e) => {
    if (!down || e.pointerId !== pid) return;
    const mx = e.clientX - sx, my = e.clientY - sy;
    if (!decided) {
      if (Math.abs(mx) < 8 && Math.abs(my) < 8) return;
      decided = true;
      horiz = Math.abs(mx) > Math.abs(my) * 1.2;
      if (!horiz) return;
      try { row.setPointerCapture(pid); } catch (err) { /* 괜찮음 */ }
      swCloseAll(wrap);
    }
    if (!horiz) return;
    moved = true;
    x = Math.max(-SW_RIGHT - 24, Math.min(SW_LEFT + 24, base + mx));
    swSet(wrap, x, false);
  });
  const end = () => {
    if (!down) return;
    down = false;
    if (!horiz) return;
    let to = 0;
    if (x > SW_LEFT * 0.45) to = SW_LEFT;
    else if (x < -SW_RIGHT * 0.3) to = -SW_RIGHT;
    swSet(wrap, to, true);
    swOpen = to ? { id: room.id, x: to } : null;
  };
  row.addEventListener("pointerup", end);
  row.addEventListener("pointercancel", end);
  // 밀다가 손을 뗀 거면 방 열기 막기, 열려 있으면 탭으로 닫기
  row.addEventListener("click", (e) => {
    if (moved) { moved = false; e.stopImmediatePropagation(); return; }
    if (Number(wrap.dataset.x)) { e.stopImmediatePropagation(); swSet(wrap, 0, true); swOpen = null; }
  }, true);

  if (swOpen && swOpen.id === room.id) swSet(wrap, swOpen.x, false);
  return wrap;
}
// 목록 바깥을 누르면 열린 것 닫기
document.addEventListener("pointerdown", (e) => {
  if (swOpen && !e.target.closest(".room-swipe")) swCloseAll();
});
async function markRoomRead(room) {
  if (!myUnread(room)) return toast("이미 다 읽었어요");
  room.unread = { ...(room.unread || {}), [myPhone]: 0 };
  renderRooms();
  try {
    await updateDoc(doc(db, "rooms", room.id), { [`lastRead.${myPhone}`]: Date.now(), [`unread.${myPhone}`]: 0 });
  } catch (err) {
    console.warn(err);
    toast("읽음 표시를 하지 못했어요");
  }
}

/* ================= 1:1 채팅 시작 ================= */
// 1:1 방 번호는 두 사람 번호를 정렬해서 붙임 → 누가 먼저 열어도 같은 방
async function openDm(friend) {
  const pair = [myPhone, friend.phone].sort();
  const id = pair.join("_");
  const ref = doc(db, "rooms", id);
  const now = Date.now();

  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        type: "dm",
        members: pair,
        lastMessage: "",
        lastAt: 0,
        lastSender: "",
        lastRead: {},
        unread: {},
        joinedAt: { [pair[0]]: now, [pair[1]]: now },
        createdAt: serverTimestamp(),
      });
    } else if (!snap.data().members.includes(myPhone)) {
      // 예전에 내가 나갔던 방 → 다시 들어감 (예전 대화는 안 보임)
      await updateDoc(ref, {
        members: arrayUnion(myPhone),
        [`joinedAt.${myPhone}`]: now,
        [`lastRead.${myPhone}`]: now,
        [`unread.${myPhone}`]: 0,
      });
    }
    cacheUser(friend);
    openRoom(id);
  } catch (err) {
    console.error(err);
    toast("채팅방을 열지 못했어요");
  }
}

/* ================= 친구 선택 창 (단톡 만들기 / 초대) ================= */
let pickMode = null;       // "create" | "invite"
let picked = new Set();

function openPicker(mode) {
  pickMode = mode;
  picked = new Set();
  const inRoom = mode === "invite" ? new Set(currentRoom.members) : new Set();

  $("pick-title").textContent = mode === "create" ? "대화상대 선택" : "대화상대 초대";
  $("pick-name").value = "";
  $("pick-name").classList.toggle("hidden", mode !== "create");

  const list = $("pick-list");
  if (friends.length === 0) {
    list.replaceChildren(el("p", "empty", "먼저 친구를 추가해 주세요."));
  } else {
    list.replaceChildren(
      ...friends.map((f) => {
        const row = el("div", "pick-row");
        const name = el("div", "name", f.nickname);
        row.append(makeAvatar(f), name);

        if (inRoom.has(f.phone)) {
          row.classList.add("disabled");
          row.appendChild(el("span", "note", "참여 중"));
        } else {
          row.appendChild(el("div", "check"));
          row.addEventListener("click", () => {
            if (picked.has(f.phone)) picked.delete(f.phone);
            else picked.add(f.phone);
            row.classList.toggle("on", picked.has(f.phone));
            updatePickButton();
          });
        }
        return row;
      })
    );
  }
  updatePickButton();
  openModal("pick-modal");
}

function updatePickButton() {
  const n = picked.size;
  const btn = $("pick-ok");
  btn.disabled = n === 0;
  if (pickMode === "create") {
    btn.textContent = n === 0 ? "확인" : n === 1 ? "1:1 채팅 시작" : `단톡방 만들기 (${n}명)`;
  } else {
    btn.textContent = n === 0 ? "초대" : `${n}명 초대`;
  }
}

$("open-new-chat").addEventListener("click", () => openPicker("create"));

$("pick-ok").addEventListener("click", async () => {
  const selected = [...picked];
  if (selected.length === 0) return;
  $("pick-ok").disabled = true;

  try {
    if (pickMode === "create") {
      if (selected.length === 1) {
        // 한 명만 고르면 그냥 1:1
        closeModal("pick-modal");
        await openDm(userOf(selected[0]));
      } else {
        const id = await createGroup([myPhone, ...selected], $("pick-name").value.trim(), selected);
        closeModal("pick-modal");
        openRoom(id);
      }
    } else {
      await inviteToCurrentRoom(selected);
      closeModal("pick-modal");
    }
  } catch (err) {
    console.error(err);
    toast("처리하지 못했어요");
  } finally {
    updatePickButton();
  }
});

/* ================= 단톡방 만들기 / 초대 / 이름 변경 / 나가기 ================= */
function namesText(phones) {
  return phones.map((p) => `${nameOf(p)}님`).join(", ");
}

// 안내 문구(시스템 메시지)를 방에 남기는 batch 작업 추가
function addSystemMessage(batch, roomId, text, now) {
  const msgRef = doc(collection(db, "rooms", roomId, "messages"));
  batch.set(msgRef, {
    type: "system",
    sender: myPhone,
    text,
    clientAt: now,
    createdAt: serverTimestamp(),
  });
}

async function createGroup(members, name, invited) {
  const now = Date.now();
  const ref = doc(collection(db, "rooms")); // 자동 ID
  const joinedAt = {};
  members.forEach((p) => (joinedAt[p] = now));
  const text = `${nameOf(myPhone)}님이 ${namesText(invited)}을 초대했습니다.`;

  const batch = writeBatch(db);
  batch.set(ref, {
    type: "group",
    name: name || "",
    members,
    lastMessage: text,
    lastAt: now,
    lastSender: myPhone,
    lastRead: { [myPhone]: now },
    unread: {},
    joinedAt,
    createdBy: myPhone,
    createdAt: serverTimestamp(),
  });
  addSystemMessage(batch, ref.id, text, now);
  await batch.commit();
  return ref.id;
}

async function inviteToCurrentRoom(selected) {
  const room = currentRoom;

  // 1:1 방에서 초대하면 → 셋 이상 새 단톡방 (카톡 방식)
  if (!isGroup(room)) {
    const partner = dmPartner(room);
    const id = await createGroup([myPhone, partner, ...selected], "", [partner, ...selected]);
    closeModal("room-menu");
    openRoom(id);
    return;
  }

  const now = Date.now();
  const text = `${nameOf(myPhone)}님이 ${namesText(selected)}을 초대했습니다.`;
  const update = {
    members: arrayUnion(...selected),
    lastMessage: text,
    lastAt: now,
    lastSender: myPhone,
  };
  selected.forEach((p) => {
    update[`joinedAt.${p}`] = now;  // 이 시간 이전 대화는 안 보임
    update[`lastRead.${p}`] = now;
    update[`unread.${p}`] = 0;
  });

  const batch = writeBatch(db);
  batch.update(doc(db, "rooms", room.id), update);
  addSystemMessage(batch, room.id, text, now);
  await batch.commit();
  closeModal("room-menu");
}

async function renameCurrentRoom() {
  const room = currentRoom;
  const name = prompt("채팅방 이름 (비우면 참여자 이름으로 표시)", room.name || "");
  if (name === null) return;
  const trimmed = name.trim().slice(0, 20);
  if (trimmed === (room.name || "")) return;

  const now = Date.now();
  const text = trimmed
    ? `${nameOf(myPhone)}님이 채팅방 이름을 '${trimmed}'(으)로 바꿨습니다.`
    : `${nameOf(myPhone)}님이 채팅방 이름을 지웠습니다.`;

  const batch = writeBatch(db);
  batch.update(doc(db, "rooms", room.id), { name: trimmed, lastMessage: text, lastAt: now, lastSender: myPhone });
  addSystemMessage(batch, room.id, text, now);
  try {
    await batch.commit();
    closeModal("room-menu");
  } catch (err) {
    console.error(err);
    toast("이름을 바꾸지 못했어요");
  }
}

async function leaveCurrentRoom() { return leaveRoom(currentRoom, false); }
async function leaveRoom(room, fromList) {
  if (!room) return;
  if (!confirm(fromList ? `'${roomTitle(room)}' 채팅방을 삭제할까요?\n나가게 되고 대화 내용이 모두 사라져요.` : "채팅방을 나가면 대화 내용이 모두 사라져요. 나갈까요?")) return;

  const now = Date.now();
  const text = `${nameOf(myPhone)}님이 나갔습니다.`;
  const batch = writeBatch(db);
  batch.update(doc(db, "rooms", room.id), {
    members: arrayRemove(myPhone),
    lastMessage: text,
    lastAt: now,
    lastSender: myPhone,
  });
  addSystemMessage(batch, room.id, text, now);
  leavingRoomId = room.id;
  try {
    await batch.commit();
    if (!fromList || currentRoom === room) { closeModal("room-menu"); closeRoom(); }
    toast(fromList ? "🗑️ 채팅방을 삭제했어요" : "채팅방을 나갔어요");
  } catch (err) {
    console.error(err);
    toast("나가지 못했어요");
  }
}

/* ================= 채팅방 메뉴 ================= */
$("chat-menu-btn").addEventListener("click", () => {
  if (!currentRoom || !currentRoom.loaded) return;
  const room = currentRoom;
  $("menu-title").textContent = `대화상대 ${room.members.length}`;

  // 나를 맨 위, 나머지는 가나다순
  const others = otherMembers(room).sort((a, b) => nameOf(a).localeCompare(nameOf(b), "ko"));
  $("menu-members").replaceChildren(
    ...[myPhone, ...others].map((p) => {
      const row = el("div", "member-row");
      const name = el("div", "name", nameOf(p));
      if (p === myPhone) name.appendChild(el("span", "me-tag", "나"));
      row.append(makeAvatar(userOf(p)), name);
      if (p !== myPhone) {
        row.style.cursor = "pointer";
        row.addEventListener("click", () => {
          closeModal("room-menu");
          openProfile(userOf(p), false);
        });
      }
      return row;
    })
  );
  $("menu-rename").classList.toggle("hidden", !isGroup(room));
  renderRoomMenuToggles(room);
  openModal("room-menu");
});

$("menu-invite").addEventListener("click", () => {
  closeModal("room-menu");
  openPicker("invite");
});
$("menu-rename").addEventListener("click", renameCurrentRoom);
$("menu-leave").addEventListener("click", leaveCurrentRoom);

/* ================= 채팅방 열기 / 닫기 ================= */
let stopMsgListener = null;
let roomFirstLoad = true;
let olderMessages = [];   // 위로 올려서 불러온 예전 대화 (한 번만 읽음)
let liveMessages = [];    // 최근 대화 (실시간)
let leavingRoomId = null; // 내가 방금 나간 방 (안내 문구 두 번 안 뜨게)

function myJoinOf(room) {
  return (room && room.joinedAt && room.joinedAt[myPhone]) || 0;
}

function openRoom(id) {
  if (ocMode) closeOc();
  closeRoom();
  const mySession = session;
  roomMessages = [];
  olderMessages = [];
  liveMessages = [];
  hasMore = false;
  loadingOlder = false;
  roomFirstLoad = true;
  currentRoom = { id, members: [myPhone], lastRead: {}, unread: {}, joinedAt: {}, loaded: false };
  $("chat-title").textContent = "";
  $("msg-list").replaceChildren();
  $("dm-banner").classList.add("hidden");
  $("chat-screen").classList.remove("hidden");
  renderSchedBar();
  applyRoomBg();
  setTimeout(applyBan, 0);
  let msgsStarted = false;

  // 방 정보 (읽음 상태·인원·이름이 바뀌면 다시 그림)
  const stopRoom = onSnapshot(
    doc(db, "rooms", id),
    async (snap) => {
      if (!currentRoom || currentRoom.id !== id || mySession !== session) return;
      if (!snap.exists()) {
        closeRoom();
        toast("채팅방을 찾을 수 없어요");
        return;
      }
      const data = snap.data();

      // 이미 나간 방 (예전 알림 등으로 들어온 경우)
      if (!data.members.includes(myPhone)) {
        if (leavingRoomId === id) return;
        closeRoom();
        if (data.type === "dm") {
          const partner = id.split("_").find((p) => p !== myPhone) || myPhone; // 나와의 채팅이면 나
          if (partner === myPhone) openSelfChat();
          else openDm(await getUser(partner)); // 1:1은 다시 들어감
        } else {
          toast("이미 나간 채팅방이에요");
        }
        return;
      }

      await Promise.all(data.members.filter((p) => p !== myPhone).map(getUser));
      if (!currentRoom || currentRoom.id !== id || mySession !== session) return;
      currentRoom = { id, ...data, loaded: true };
      fillTitle($("chat-title"), currentRoom);
      if (!isGroup(currentRoom)) watchPresence(dmPartner(currentRoom));
      else currentRoom.members.forEach(watchPresence);
      $("call-btn").classList.toggle("hidden", isGroup(currentRoom) || isSelfRoom(currentRoom) || !talkSupported());
      $("video-btn").classList.toggle("hidden", isGroup(currentRoom) || isSelfRoom(currentRoom) || !talkSupported());
      $("game-chat-btn").classList.toggle("hidden", isGroup(currentRoom) || isSelfRoom(currentRoom) || !talkSupported());
      renderChatSub();
      renderDmBanner();

      // 내가 들어온 시간을 알아야 그 뒤 대화만 받아올 수 있어서, 방 정보를 받은 뒤에 시작
      if (!msgsStarted) {
        msgsStarted = true;
        listenMessages(id, myJoinOf(currentRoom));
        return;
      }
      renderMessages(false);
      markRead();
    },
    (err) => {
      console.warn(err);
      if (currentRoom && currentRoom.id === id) {
        closeRoom();
        toast("채팅방을 열 수 없어요");
      }
    }
  );

  listenTyping(id);
  stopRoomListeners = [stopRoom, () => stopMsgListener && stopMsgListener(), () => typingStop && typingStop()];
  // 혹시 연결이 멈춰서 8초가 지나도 방이 안 열리면: 연결을 껐다 켜서 다시 시도 (한 번)
  setTimeout(async () => {
    if (!currentRoom || currentRoom.id !== id || mySession !== session || currentRoom.loaded) return;
    toast("연결이 느려서 다시 이어 볼게요...");
    try { await disableNetwork(db); await enableNetwork(db); } catch (e) { /* 괜찮음 */ }
    setTimeout(() => {
      if (currentRoom && currentRoom.id === id && mySession === session && !currentRoom.loaded) toast("채팅방을 못 불러왔어요. 인터넷을 확인하고 온챗을 다시 켜 주세요");
    }, 8000);
  }, 8000);
  setTimeout(() => $("chat-text").focus(), 50);
}

// 내가 들어온 뒤의 대화만 (들어오기 전 대화는 서버에서부터 안 받음)
function messagesQuery(id, myJoin, ...rest) {
  return query(collection(db, "rooms", id, "messages"), where("clientAt", ">=", myJoin), orderBy("clientAt"), ...rest);
}

function toMessages(snap) {
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}

function combineMessages() {
  const liveIds = new Set(liveMessages.map((m) => m.id));
  roomMessages = olderMessages.filter((m) => !liveIds.has(m.id)).concat(liveMessages);
}

// 최근 50개는 실시간으로
function listenMessages(id, myJoin) {
  if (stopMsgListener) stopMsgListener();
  const mySession = session;
  let firstSnap = true;
  stopMsgListener = onSnapshot(
    messagesQuery(id, myJoin, limitToLast(PAGE)),
    async (snap) => {
      if (!currentRoom || currentRoom.id !== id || mySession !== session) return;
      const next = toMessages(snap);

      // 새 메시지가 많이 와서 실시간 범위(50개) 밖으로 밀려난 건 예전 대화 쪽으로 옮겨 둠
      const nextIds = new Set(next.map((m) => m.id));
      const firstLive = next.length ? next[0].clientAt : Infinity;
      const pushedOut = liveMessages.filter((m) => !nextIds.has(m.id) && m.clientAt < firstLive);
      if (pushedOut.length) {
        const olderIds = new Set(olderMessages.map((m) => m.id));
        olderMessages = olderMessages.concat(pushedOut.filter((m) => !olderIds.has(m.id))).sort((a, b) => a.clientAt - b.clientAt);
      }
      liveMessages = next;
      // 🥚 마법 단어: 방을 연 뒤에 새로 온(또는 내가 보낸) 메시지만 효과
      if (!firstSnap) {
        for (const ch of snap.docChanges()) {
          if (ch.type !== "added") continue;
          const m = ch.doc.data();
          if (m && !m.deleted && (m.type || "text") === "text" && typeof m.text === "string") magicCheck(m.text, m.sender === myPhone);
        }
      }
      if (firstSnap) hasMore = next.length >= PAGE;
      firstSnap = false;
      combineMessages();

      // 처음 보는 보낸 사람(나간 사람 등) 프로필도 읽어둠
      await Promise.all([...new Set(roomMessages.map((m) => m.sender))].map(getUser));
      if (!currentRoom || currentRoom.id !== id || mySession !== session) return;

      renderMessages(roomFirstLoad);
      roomFirstLoad = false;
      markRead();
    },
    (err) => console.warn(err)
  );
}

// 예전 대화는 50개씩 한 번만 읽어옴 (이미 받은 사진을 다시 받지 않게)
async function loadOlder() {
  if (!hasMore || loadingOlder || !currentRoom || !currentRoom.loaded) return;
  const room = currentRoom;
  const oldest = roomMessages[0];
  if (!oldest) {
    hasMore = false;
    return;
  }
  const box = $("msg-list");
  const keep = { height: box.scrollHeight, top: box.scrollTop };
  loadingOlder = true;
  renderLoadMore();
  try {
    const snap = await getDocs(messagesQuery(room.id, myJoinOf(room), endBefore(oldest.clientAt), limitToLast(PAGE)));
    if (!currentRoom || currentRoom.id !== room.id) return;
    const got = toMessages(snap);
    hasMore = got.length >= PAGE;
    olderMessages = got.concat(olderMessages);
    combineMessages();
    await Promise.all([...new Set(got.map((m) => m.sender))].map(getUser));
    if (!currentRoom || currentRoom.id !== room.id) return;
    loadingOlder = false;
    keepScroll = keep;
    renderMessages(false, true);
  } catch (err) {
    console.warn(err);
    loadingOlder = false;
    renderLoadMore();
  }
}

// 예전 대화는 실시간이 아니라서, 내가 지운 건 화면에 바로 반영
function patchLocalMessage(id, patch) {
  olderMessages = olderMessages.map((m) => (m.id === id ? { ...m, ...patch } : m));
  combineMessages();
  renderMessages(false);
}

// 맨 위까지 올리면 예전 대화 50개 더
$("msg-list").addEventListener("scroll", () => {
  if ($("msg-list").scrollTop <= 60) loadOlder();
});

function closeRoom() {
  if (currentRoom) clearTyping(currentRoom.id);
  closeVideoBig();
  videoStopAll(); // 보던 동영상 소리가 방을 나가도 계속 나지 않게
  if (rec) stopVoice(true);       // 녹음 중이면 취소
  stopVoicePlay();
  $("sched-bar").classList.add("hidden");
  editing = null;
  setReply(null);
  toggleEmoPanel(false);
  $("msg-search").classList.add("hidden");
  searchQuery = "";
  searchHits = [];
  searchIndex = -1;
  stopRoomListeners.forEach((stop) => stop());
  typingStop = null;
  typingState = {};
  $("typing-line").classList.add("hidden");
  $("chat-sub").textContent = "";
  stopRoomListeners = [];
  stopMsgListener = null;
  currentRoom = null;
  roomMessages = [];
  $("chat-screen").classList.add("hidden");
  $("chat-form").reset();
  $("chat-text").style.height = "";
  $("send-btn").disabled = true;
  setInputBlocked(false);
}

$("chat-back").addEventListener("click", () => {
  if (PANE) { try { window.parent.postMessage({ type: "oc-pane-close", id: new URLSearchParams(location.search).get("room") }, location.origin); } catch (e) { /* 괜찮음 */ } return; }
  closeRoom();
});

// 화면 왼쪽 끝에서 오른쪽으로 밀면 채팅방 → 목록 (아이폰 앱처럼)
(() => {
  const scr = $("chat-screen");
  let sx = 0, sy = 0, on = false, mode = null, dx = 0;
  scr.addEventListener("touchstart", (e) => {
    if (e.touches.length !== 1) return;
    sx = e.touches[0].clientX; sy = e.touches[0].clientY;
    on = sx < 28 && !document.querySelector(".overlay:not(.hidden)");
    mode = null; dx = 0;
  }, { passive: true });
  scr.addEventListener("touchmove", (e) => {
    if (!on) return;
    const x = e.touches[0].clientX - sx, y = e.touches[0].clientY - sy;
    if (!mode) { if (Math.abs(x) < 6 && Math.abs(y) < 6) return; mode = x > Math.abs(y) ? "back" : "none"; }
    if (mode !== "back") return;
    dx = Math.max(0, x);
    scr.style.transition = "none";
    scr.style.transform = `translateX(${dx}px)`;
    scr.style.boxShadow = "-8px 0 24px rgba(0,0,0,0.15)";
  }, { passive: true });
  const end = () => {
    if (!on || mode !== "back") { on = false; return; }
    on = false;
    const go = dx > Math.min(120, innerWidth * 0.3);
    scr.style.transition = "transform 0.22s ease-out";
    scr.style.transform = go ? "translateX(100%)" : "";
    setTimeout(() => {
      scr.style.transition = ""; scr.style.transform = ""; scr.style.boxShadow = "";
      if (go) closeRoom();
    }, 230);
  };
  scr.addEventListener("touchend", end);
  scr.addEventListener("touchcancel", end);
})();

// 채팅 목록을 맨 위에서 아래로 당기면 새로고침
(() => {
  const page = $("tab-chats");
  const ptr = el("div", "ptr");
  ptr.innerHTML = '<div class="ptr-spin">↻</div><span>당겨서 새로고침</span>';
  page.prepend(ptr);
  let sy = 0, on = false, dy = 0, busy = false;
  page.addEventListener("touchstart", (e) => {
    on = page.scrollTop <= 0 && !busy && e.touches.length === 1;
    sy = e.touches[0].clientY; dy = 0;
  }, { passive: true });
  page.addEventListener("touchmove", (e) => {
    if (!on) return;
    dy = e.touches[0].clientY - sy;
    if (dy <= 0) { ptr.style.height = "0px"; return; }
    const h = Math.min(90, dy * 0.5);
    ptr.style.transition = "none";
    ptr.style.height = h + "px";
    ptr.querySelector(".ptr-spin").style.transform = `rotate(${dy * 2}deg)`;
    ptr.querySelector("span").textContent = h >= 60 ? "놓으면 새로고침" : "당겨서 새로고침";
    ptr.classList.toggle("ready", h >= 60);
  }, { passive: true });
  page.addEventListener("touchend", () => {
    if (!on) return;
    on = false;
    ptr.style.transition = "height 0.2s";
    if (Math.min(90, dy * 0.5) >= 60) {
      busy = true;
      ptr.style.height = "60px";
      ptr.classList.add("busy");
      ptr.querySelector("span").textContent = "새로고침 중…";
      setTimeout(() => location.reload(), 500);
    } else ptr.style.height = "0px";
  });
})();

/* ================= 친구 아닌 사용자 / 차단 배너 (1:1 방) ================= */
function renderDmBanner() {
  const banner = $("dm-banner");
  if (!currentRoom || isGroup(currentRoom) || isSelfRoom(currentRoom)) {
    banner.classList.add("hidden");
    setInputBlocked(false);
    return;
  }
  const partner = dmPartner(currentRoom);
  const isBlocked = blocked.has(partner);
  const isFriend = friendSet.has(partner);

  if (isBlocked) {
    $("dm-banner-text").textContent = "차단한 사용자예요.";
  } else if (!isFriend) {
    $("dm-banner-text").textContent = "친구가 아닌 사용자예요. 모르는 사람이면 차단할 수 있어요.";
  }
  $("dm-add").classList.toggle("hidden", isBlocked);
  $("dm-block").classList.toggle("hidden", isBlocked);
  $("dm-unblock").classList.toggle("hidden", !isBlocked);
  banner.classList.toggle("hidden", isFriend && !isBlocked);
  setInputBlocked(isBlocked);
}

function setInputBlocked(on) {
  $("chat-text").disabled = on;
  $("attach-btn").disabled = on;
  $("voice-btn").disabled = on;
  $("chat-text").placeholder = on ? "차단을 해제하면 메시지를 보낼 수 있어요" : "메시지 입력";
  if (on) $("send-btn").disabled = true;
  if (!on) applyBan();
}

$("dm-add").addEventListener("click", async () => {
  const partner = dmPartner(currentRoom);
  try {
    await setDoc(doc(db, "users", myPhone, "friends", partner), { addedAt: serverTimestamp() });
    friendSet.add(partner);
    renderDmBanner();
    toast(`${nameOf(partner)}님을 친구로 추가했어요`);
  } catch (err) {
    console.error(err);
    toast("추가에 실패했어요");
  }
});
$("dm-block").addEventListener("click", () => blockUser(userOf(dmPartner(currentRoom))));
$("dm-unblock").addEventListener("click", () => unblockUser(userOf(dmPartner(currentRoom))));

/* ================= 읽음 처리 ================= */
// 방을 보고 있을 때 "여기까지 읽었음" 기록 + 내 안 읽음 수 0
function markRead() {
  if (!currentRoom || !currentRoom.loaded || document.visibilityState !== "visible") return;
  if (!currentRoom.members.includes(myPhone)) return;
  const last = roomMessages[roomMessages.length - 1];
  const myLastRead = (currentRoom.lastRead && currentRoom.lastRead[myPhone]) || 0;
  // 상대 폰 시계가 내 폰보다 빠를 수 있어서, 마지막 메시지 시간보다 작게 쓰지 않음
  const readUpTo = Math.max(Date.now(), last ? last.clientAt : 0);
  const needed = myUnread(currentRoom) > 0 || (last && last.clientAt > myLastRead);
  if (!needed) return;

  updateDoc(doc(db, "rooms", currentRoom.id), {
    [`lastRead.${myPhone}`]: readUpTo,
    [`unread.${myPhone}`]: 0,
  }).catch((err) => console.error(err));
}

// 다른 탭 보다가 돌아오면 읽음 처리
document.addEventListener("visibilitychange", markRead);

/* ================= 메시지 그리기 ================= */
let keepScroll = null; // 예전 대화 불러올 때 보던 위치 유지용

function minuteKey(m) {
  return Math.floor(m.clientAt / 60000);
}

// 같은 사람이 같은 분에 연달아 보낸 메시지는 한 묶음 (안내 문구는 묶음을 끊음)
function sameGroup(a, b) {
  return (
    a && b &&
    a.type !== "system" && b.type !== "system" &&
    a.sender === b.sender &&
    minuteKey(a) === minuteKey(b)
  );
}

// 이 메시지를 아직 안 읽은 사람 수
// (보낸 사람 빼고, 메시지 보낸 뒤에 들어온 사람도 빼고)
function unreadCount(m) {
  const lastRead = currentRoom.lastRead || {};
  const joinedAt = currentRoom.joinedAt || {};
  return currentRoom.members.filter(
    (p) => p !== m.sender && (joinedAt[p] || 0) <= m.clientAt && (lastRead[p] || 0) < m.clientAt
  ).length;
}

// 내 화면에 보여줄 메시지만 고르기
function visibleMessages() {
  const myJoin = (currentRoom.joinedAt && currentRoom.joinedAt[myPhone]) || 0;
  const partner = isGroup(currentRoom) ? null : dmPartner(currentRoom);
  const ranges = (partner && blockRanges.get(partner)) || [];
  return roomMessages.filter((m) => {
    if (m.clientAt < myJoin && m.sender !== myPhone) return false;       // 들어오기 전 대화
    if (m.hiddenFor && m.hiddenFor.includes(myPhone)) return false;      // 나에게서 삭제
    if (m.sender === partner && ranges.some((r) => m.clientAt >= r.from && m.clientAt < r.to)) return false; // 차단 중에 온 1:1 메시지
    return true;
  });
}

// 글자 속 링크를 누를 수 있게 (https://... 또는 www....)
const URL_RE = /(https?:\/\/[^\s<]+|www\.[^\s<]+)/gi;
function linkify(text) {
  const frag = document.createDocumentFragment();
  let last = 0;
  for (const match of text.matchAll(URL_RE)) {
    let url = match[0];
    // 문장 끝 마침표·괄호는 링크에서 빼기
    const trail = url.match(/[.,!?)\]'"]+$/);
    if (trail) url = url.slice(0, -trail[0].length);
    frag.append(text.slice(last, match.index));
    const a = el("a", null, url);
    a.href = url.startsWith("www.") ? "https://" + url : url;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    a.addEventListener("click", (e) => e.stopPropagation());
    frag.append(a);
    last = match.index + url.length;
  }
  frag.append(text.slice(last));
  return frag;
}

function openViewer(src) {
  $("viewer-img").src = src;
  $("viewer-save").textContent = "📥 사진 저장";
  $("viewer").classList.remove("hidden");
}
$("viewer-save").addEventListener("click", (e) => {
  e.stopPropagation();
  saveMedia($("viewer-img").src, "onchat-" + Date.now(), $("viewer-save"));
});

/* ================= 📥 사진·동영상을 폰에 저장 =================
 * 아이폰: 공유 창이 떠요 → "이미지 저장" / "비디오 저장" 을 누르면 사진 앱에 들어가요 (웹앱은 사진 앱에 바로 못 넣음)
 * 갤럭시·컴퓨터: 파일로 내려받아요 → 갤러리(다운로드 앨범) / 다운로드 폴더
 * 동영상은 먼저 내려받아야 해서, 받는 동안 공유 허락 시간이 지나면 버튼이 "한 번 더 누르기"로 바뀌어요
 */
const savedFiles = new Map(); // 주소 → 받아 둔 파일
async function saveMedia(src, name, btn) {
  if (!src) return;
  const label = btn ? btn.textContent : "";
  const setBtn = (t, off) => { if (btn) { btn.textContent = t; btn.disabled = !!off; } };
  try {
    let file = savedFiles.get(src);
    if (!file) {
      setBtn("⏳ 받는 중...", true);
      const res = await fetch(src);
      if (!res.ok) throw new Error(res.status === 404 ? "보관 기간이 지나서 삭제된 파일이에요" : "받지 못했어요");
      const blob = await res.blob();
      const type = (blob.type || "image/jpeg").split(";")[0];
      const ext = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif", "video/mp4": "mp4", "video/quicktime": "mov", "video/webm": "webm", "video/x-m4v": "m4v", "video/3gpp": "3gp" }[type] || "bin";
      file = new File([blob], `${name}.${ext}`, { type });
      if (savedFiles.size >= 3) savedFiles.delete(savedFiles.keys().next().value); // 메모리 아끼기
      savedFiles.set(src, file);
    }
    if (isIOS() && navigator.canShare && navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ files: [file] });
        setBtn(label);
        toast(file.type.startsWith("video") ? "공유 창에서 '비디오 저장'을 누르면 사진 앱에 저장돼요" : "공유 창에서 '이미지 저장'을 누르면 사진 앱에 저장돼요");
      } catch (err) {
        if (err && err.name === "AbortError") return setBtn(label); // 창을 그냥 닫음
        setBtn("📥 준비됐어요! 한 번 더 누르기"); // 받는 데 오래 걸려서 허락 시간이 지남 → 다시 누르면 바로 뜸
      }
      return;
    }
    const url = URL.createObjectURL(file);
    const a2 = el("a");
    a2.href = url; a2.download = file.name;
    document.body.appendChild(a2);
    a2.click();
    a2.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
    setBtn(label);
    toast(/android/i.test(navigator.userAgent) ? "📥 저장했어요. 갤러리의 '다운로드' 앨범에서 볼 수 있어요" : "📥 다운로드 폴더에 저장했어요");
  } catch (err) {
    console.warn(err);
    setBtn(label);
    toast("📥 " + ((err && err.message) || "저장하지 못했어요"));
  }
}
$("viewer").addEventListener("click", () => { $("viewer").classList.add("hidden"); exitFull(); });
// ⛶ 화면 꽉 채우기 (주소창·작업 표시줄까지 숨김). 아이폰은 이 기능이 없어서 버튼을 숨기고, 앱 화면 안에서 꽉 차게만
const canFull = !!document.fullscreenEnabled;
function exitFull() { if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); }
function toggleFull(node) {
  if (document.fullscreenElement) exitFull();
  else if (canFull) node.requestFullscreen().catch(() => {});
}
$("viewer-full").classList.toggle("hidden", !canFull);
$("viewer-full").addEventListener("click", (e) => { e.stopPropagation(); toggleFull($("viewer")); });

// 동영상 크게 보기: 보던 곳부터 이어서 틀고, 닫으면 말풍선도 그 자리로
let bigFrom = null, bigAt = 0;
function openVideoBig(v, src, at) {
  if (!src) return;
  const b = $("vbig-video");
  const t = v.currentTime || 0;
  v.pause();
  bigFrom = v; bigAt = at;
  b.poster = v.poster || "";
  b.src = src;
  b.onloadedmetadata = () => { if (t > 0 && t < b.duration - 0.3) b.currentTime = t; };
  $("vbig-save").textContent = "📥 저장";
  $("vbig").classList.remove("hidden");
  if (canFull) $("vbig").requestFullscreen().catch(() => {});
  b.play().catch(() => {}); // 막히면 ▶ 를 누르면 돼요
}
function closeVideoBig() {
  if ($("vbig").classList.contains("hidden")) return;
  const b = $("vbig-video");
  const t = b.currentTime;
  b.pause();
  $("vbig").classList.add("hidden");
  exitFull();
  if (bigFrom && bigFrom.readyState > 0 && t > 0 && !b.ended) { try { bigFrom.currentTime = t; } catch (e) { /* 괜찮음 */ } }
  b.onloadedmetadata = null;
  b.removeAttribute("src");
  b.load();
  bigFrom = null;
}
$("vbig-close").addEventListener("click", closeVideoBig);
$("vbig-save").addEventListener("click", () => saveMedia($("vbig-video").currentSrc, "onchat-" + bigAt, $("vbig-save")));
$("vbig-video").addEventListener("error", () => { if ($("vbig-video").getAttribute("src")) toast("동영상을 재생하지 못했어요. 인터넷을 확인해 주세요"); });
// 꽉 찬 화면에서 뒤로 가기나 ESC 로 나오면 크게 보기도 같이 닫음
document.addEventListener("fullscreenchange", () => { if (!document.fullscreenElement) closeVideoBig(); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape") { closeVideoBig(); $("viewer").classList.add("hidden"); } });

function renderLoadMore() {
  const box = $("msg-list");
  let top = box.querySelector(".load-more");
  if (hasMore || loadingOlder) {
    if (!top) {
      top = el("div", "load-more");
      box.prepend(top);
    }
    top.textContent = loadingOlder ? "이전 대화 불러오는 중..." : "위로 올리면 이전 대화를 볼 수 있어요";
  } else if (top) {
    top.remove();
  }
}

function renderMessages(forceBottom, applyKeep = false) {
  if (!currentRoom || !currentRoom.loaded) return;
  const box = $("msg-list");
  const nearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
  const msgs = mergePhotoGroups(visibleMessages());

  const nodes = [];
  msgs.forEach((m, i) => {
    const prev = msgs[i - 1];
    const next = msgs[i + 1];
    const day = new Date(m.clientAt);

    // 날짜가 바뀌면 구분선
    const newDay = !prev || !sameDay(new Date(prev.clientAt), day);
    if (newDay) {
      const divider = el("div", "day-divider");
      divider.appendChild(el("span", null, formatDay(m.clientAt)));
      nodes.push(divider);
    }

    // 안내 문구 (초대/나가기/이름 변경)
    if (m.type === "system") {
      const sys = el("div", "system-msg");
      sys.appendChild(el("span", null, m.text));
      nodes.push(sys);
      return;
    }

    const first = newDay || !sameGroup(prev, m);
    const lastInGroup = !next || !sameGroup(m, next) || !sameDay(new Date(next.clientAt), day);
    const mine = m.sender === myPhone;

    const row = el("div", `msg ${mine ? "mine" : "other"}${first ? " first" : ""}`);
    row.dataset.id = m.id;
    if (searchHits.length && searchHits[searchIndex] === m.id) row.classList.add("current");
    const body = el("div", "body");

    if (!mine) {
      const sender = userOf(m.sender);
      if (first) {
        const av = makeAvatar(sender);
        av.style.cursor = "pointer";
        av.addEventListener("click", () => openProfile(sender, false));
        row.appendChild(av);
        body.appendChild(el("div", "sender", sender.nickname));
      } else {
        row.appendChild(el("div", "avatar-space"));
      }
    }

    const line = el("div", "line");
    const meta = el("div", "meta");
    const count = unreadCount(m);
    if (count > 0) meta.appendChild(el("span", "unread", String(count)));
    if (m.edited && !m.deleted) meta.appendChild(el("span", "edited", "수정됨"));
    if (lastInGroup) meta.appendChild(el("span", "time", formatTime(m.clientAt)));

    let content;
    if (m.deleted) {
      content = el("div", "bubble deleted", "삭제된 메시지입니다.");
    } else if (m.groupMsgs) {
      content = makePhotoGrid(m.groupMsgs.filter((g) => !g.deleted), true);
    } else if (m.type === "emoticon") {
      content = stickerOf(m);
    } else if (m.type === "voice") {
      content = voiceBubble(m);
    } else if (m.type === "poll") {
      content = pollBubble(m);
    } else if (m.type === "todo") {
      content = todoBubble(m);
    } else if (m.type === "rps") {
      content = rpsBubble(m);
    } else if (m.type === "chess") {
      content = chessBubble(m);
    } else if (m.type === "video") {
      content = videoBubble(m);
    } else if (m.type === "loc") {
      content = locBubble(m);
    } else if (m.type === "image" && !safeImage(m.image)) {
      content = expiredPhoto();
    } else if (m.type === "image") {
      content = el("img", "photo");
      content.src = safeImage(m.image);
      content.alt = "사진";
      content.loading = "lazy";
      content.addEventListener("click", () => {
        if (!longPressed) openViewer(safeImage(m.image));
      });
      // 사진이 늦게 로드되면 맨 아래 위치가 밀리니까 다시 맞춤
      content.addEventListener("load", () => {
        if (!loadingOlder && box.scrollHeight - box.scrollTop - box.clientHeight < 400) box.scrollTop = box.scrollHeight;
      });
    } else {
      content = el("div", isOnlyEmoji(m.text) ? "bubble big-emoji" : "bubble");
      content.appendChild(linkify(m.text || ""));
      if (searchQuery) highlight(content, searchQuery);
    }
    if (!m.deleted && !m.groupMsgs) attachMessageMenu(content, m);
    if (m.groupMsgs) row.dataset.ids = m.groupMsgs.map((g) => g.id).join(",");
    if (!m.deleted && m.type === "image") content = withPhotoButtons(content, m.groupMsgs ? m.groupMsgs.filter((g) => !g.deleted) : [m]);

    // 답장이면 위에 인용
    if (m.reply && !m.deleted && typeof m.reply === "object" && typeof m.reply.id === "string") {
      const wrap = el("div", "reply-wrap");
      wrap.append(makeReplyQuote(m.reply), content);
      content = wrap;
    }

    line.append(content, meta);
    body.appendChild(line);
    if (!m.deleted) {
      const rx = msgReactsRow(m.groupMsgs ? m.groupMsgs[m.groupMsgs.length - 1] : m);
      if (rx) body.appendChild(rx);
    }
    row.appendChild(body);
    nodes.push(row);
  });

  // 보내지 못한 메시지는 맨 아래에 ! 표시와 함께
  for (const f of failedOf(currentRoom.id)) nodes.push(makeFailedRow(f));

  box.replaceChildren(...nodes);
  renderLoadMore();

  if (keepScroll && applyKeep) {
    // 예전 대화를 위에 붙였으면 보던 메시지가 그 자리에 있도록
    box.scrollTop = box.scrollHeight - keepScroll.height + keepScroll.top;
    keepScroll = null;
    return;
  }
  // 맨 아래 보고 있었거나, 처음 열었거나, 내가 방금 보냈으면 맨 아래로
  const last = msgs[msgs.length - 1];
  if (searchHits.length && !forceBottom) return;
  if (forceBottom || nearBottom || (last && last.sender === myPhone && last.type !== "system")) {
    box.scrollTop = box.scrollHeight;
  }
}

// 한 번에 보낸 사진 여러 장(같은 groupId)을 하나로 묶기
function mergePhotoGroups(list) {
  const out = [];
  for (const m of list) {
    const prev = out[out.length - 1];
    if (m.type === "image" && m.groupId && prev && prev.groupId === m.groupId && prev.sender === m.sender) {
      prev.groupMsgs.push(m);
      // 시간/읽음은 마지막 사진 기준, 전부 지웠을 때만 "삭제된 메시지"
      prev.clientAt = m.clientAt;
      prev.deleted = prev.groupMsgs.every((g) => g.deleted);
      continue;
    }
    if (m.type === "image" && m.groupId) {
      out.push({ ...m, groupMsgs: [m] });
    } else {
      out.push(m);
    }
  }
  // 묶음이 1장만 남았으면(나에게서 삭제 등) 그냥 사진 하나로
  return out.map((m) => (m.groupMsgs && m.groupMsgs.length === 1 ? { ...m.groupMsgs[0] } : m));
}

function expiredPhoto() {
  const box = el("div", "photo-expired");
  box.append(el("div", null, "🖼️"), el("div", null, "기간이 지난 사진이에요"));
  return box;
}

// 사진 밑에 [⛶ 크게] [📥 저장] (여러 장이면 모두 저장)
function withPhotoButtons(node, list) {
  const pics = list.filter((g) => safeImage(g.image));
  if (!pics.length) return node;
  const many = pics.length > 1;
  const wrap = el("div", "photo-wrap");
  const foot = el("div", "photo-foot");
  const big = el("button", "", "⛶ 크게");
  big.type = "button";
  big.addEventListener("click", (e) => { e.stopPropagation(); openViewer(safeImage(pics[0].image)); });
  const save = el("button", "", many ? `📥 ${pics.length}장 저장` : "📥 저장");
  save.type = "button";
  save.addEventListener("click", (e) => {
    e.stopPropagation();
    if (many) savePhotos(pics, save);
    else saveMedia(safeImage(pics[0].image), "onchat-" + pics[0].clientAt, save);
  });
  if (!many) foot.append(big); // 여러 장은 보고 싶은 사진을 누르면 돼요
  foot.append(save);
  wrap.append(node, foot);
  return wrap;
}
async function savePhotos(pics, btn) {
  if (btn.disabled) return;
  btn.disabled = true;
  try {
    const files = await Promise.all(pics.map(async (g, i) => {
      const blob = await (await fetch(safeImage(g.image))).blob();
      const type = blob.type || "image/jpeg";
      return new File([blob], `onchat-${g.clientAt}-${i + 1}.${type === "image/png" ? "png" : type === "image/webp" ? "webp" : "jpg"}`, { type });
    }));
    if (isIOS() && navigator.canShare && navigator.canShare({ files })) {
      await navigator.share({ files }); // 공유 창 → '이미지 저장'
    } else {
      for (const f of files) {
        const url = URL.createObjectURL(f);
        const a2 = el("a");
        a2.href = url; a2.download = f.name;
        document.body.appendChild(a2);
        a2.click();
        a2.remove();
        setTimeout(() => URL.revokeObjectURL(url), 30000);
        await new Promise((r) => setTimeout(r, 350)); // 한꺼번에 받으면 브라우저가 몇 장을 빼먹어서
      }
      toast(`📥 사진 ${files.length}장을 저장했어요`);
    }
  } catch (err) {
    if (!err || err.name !== "AbortError") { console.warn(err); toast("📥 저장하지 못했어요. 한 번 더 눌러 주세요"); }
  }
  btn.disabled = false;
}

// 사진 바둑판 (2~4장은 2줄, 5장 이상은 3줄)
function makePhotoGrid(photoMsgs, withMenu) {
  const grid = el("div", photoMsgs.length >= 5 ? "photo-grid cols3" : "photo-grid");
  for (const pm of photoMsgs) {
    if (!safeImage(pm.image)) {
      const ex = expiredPhoto();
      if (withMenu) attachMessageMenu(ex, pm);
      grid.appendChild(ex);
      continue;
    }
    const img = el("img", "photo");
    img.src = safeImage(pm.image);
    img.alt = "사진";
    img.loading = "lazy";
    img.addEventListener("click", () => {
      if (!longPressed) openViewer(safeImage(pm.image));
    });
    if (withMenu) attachMessageMenu(img, pm);
    grid.appendChild(img);
  }
  return grid;
}

function makeFailedRow(f) {
  const row = el("div", "msg mine first failed");
  const body = el("div", "body");
  const line = el("div", "line");
  let content;
  const first = f.items[0];
  if (first.type === "text") {
    content = el("div", "bubble");
    content.appendChild(linkify(first.text));
  } else if (first.type === "emoticon") {
    content = stickerOf(first);
  } else if (first.type === "voice") {
    content = el("div", "bubble", `🎤 음성 메시지 (${fmtDur(first.dur || 0)})`);
  } else if (first.type === "poll") {
    content = el("div", "bubble", "📊 투표: " + ((first.poll && first.poll.q) || ""));
  } else if (first.type === "todo") {
    content = el("div", "bubble", first.text || "☑️ 할 일");
  } else if (first.type === "rps") {
    content = el("div", "bubble", "✊ 가위바위보");
  } else if (f.items.length > 1) {
    content = makePhotoGrid(f.items, false);
  } else {
    content = el("img", "photo");
    content.src = safeImage(first.image);
    content.alt = "사진";
  }
  const auto = (f.tries || 0) < 5;
  const btn = el("button", "fail-btn" + (auto ? " wait" : ""), auto ? "⏳" : "!");
  btn.type = "button";
  btn.title = auto ? "연결되면 자동으로 보내요 (눌러서 지금 다시 보내기)" : "전송 실패 - 눌러서 재전송";
  btn.setAttribute("aria-label", "전송 실패, 재전송 또는 삭제");
  btn.addEventListener("click", () => openFailMenu(f));
  line.append(content, btn);
  body.appendChild(line);
  row.appendChild(body);
  return row;
}

/* ================= 이모티콘 ================= */
// 온챗 프렌즈 이모티콘 (그림은 코드 안에 들어 있음 → 메시지에는 "oni/hi" 같은 이름만 저장)
/* 이모티콘 그림 데이터는 js/emoticons.js 에 있음 */
// 온이 친구들 (모찌 · 소다 · 뭉게)
Object.assign(EMOTICONS, {
  mochi: {"name": "모찌", "items": {"hi": {"name": "안녕", "svg": "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 200 200\"><defs><linearGradient id=\"G\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"1\"><stop offset=\"0\" stop-color=\"#FFFFFF\"/><stop offset=\"1\" stop-color=\"#F6E3DC\"/></linearGradient></defs><g transform=\"translate(100 96) scale(0.8) rotate(-6) translate(-100 -100)\"><ellipse cx=\"100\" cy=\"192\" rx=\"50\" ry=\"7\" fill=\"#000\" opacity=\".1\"/><path d=\"M176 30l4 10 10 4-10 4-4 10-4-10-10-4 10-4z\" fill=\"#FFD84D\"/><path d=\"M22 52l3 7 7 3-7 3-3 7-3-7-7-3 7-3z\" fill=\"#FFD84D\"/><path d=\"M100 40C152 40 174 82 174 126C174 158 142 170 100 170C58 170 26 158 26 126C26 82 48 40 100 40Z\" fill=\"url(#G)\" stroke=\"#9C6B5E\" stroke-width=\"4\"/><path d=\"M44 150q56 14 112 0\" stroke=\"#E8CFC6\" stroke-width=\"5\" fill=\"none\" stroke-linecap=\"round\"/><path d=\"M100 40q-6-14 6-24q10 8 0 22\" fill=\"#FF9BB8\" stroke=\"#C25A7C\" stroke-width=\"2.5\"/><path d=\"M100 40q8-12 22-8q-4 12-20 10\" fill=\"#FFC2D4\" stroke=\"#C25A7C\" stroke-width=\"2.5\"/><ellipse cx=\"70\" cy=\"66\" rx=\"16\" ry=\"8\" transform=\"rotate(-25 70 66)\" fill=\"#fff\" opacity=\".9\"/><ellipse cx=\"64\" cy=\"116\" rx=\"10\" ry=\"6\" fill=\"#FF7FA0\" opacity=\".45\"/><ellipse cx=\"136\" cy=\"116\" rx=\"10\" ry=\"6\" fill=\"#FF7FA0\" opacity=\".45\"/><path d=\"M71 98 q9 -10 18 0\" stroke=\"#2B1E16\" stroke-width=\"4.5\" fill=\"none\" stroke-linecap=\"round\"/><path d=\"M111 98 q9 -10 18 0\" stroke=\"#2B1E16\" stroke-width=\"4.5\" fill=\"none\" stroke-linecap=\"round\"/><path d=\"M86 110q14 22 28 0z\" fill=\"#2B1E16\" stroke=\"#2B1E16\" stroke-width=\"3\" stroke-linejoin=\"round\"/><path d=\"M93 120q7 6 14 0q-7-5-14 0z\" fill=\"#FF7B7B\"/><ellipse cx=\"38\" cy=\"122\" rx=\"11\" ry=\"15\" transform=\"rotate(25 38 122)\" fill=\"#FFF6F2\" stroke=\"#9C6B5E\" stroke-width=\"3.5\"/><ellipse cx=\"166\" cy=\"66\" rx=\"11\" ry=\"15\" transform=\"rotate(-160 166 66)\" fill=\"#FFF6F2\" stroke=\"#9C6B5E\" stroke-width=\"3.5\"/></g><rect x=\"61.5\" y=\"166\" width=\"77\" height=\"30\" rx=\"15\" fill=\"#fff\" stroke=\"#9C6B5E\" stroke-width=\"3\"/><text x=\"100\" y=\"187\" text-anchor=\"middle\" font-size=\"18\" font-weight=\"800\" fill=\"#3E3550\" font-family=\"Apple SD Gothic Neo, Malgun Gothic, Noto Sans KR, sans-serif\">안녕~</text></svg>"}, "yum": {"name": "맛있어", "svg": "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 200 200\"><defs><linearGradient id=\"G\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"1\"><stop offset=\"0\" stop-color=\"#FFFFFF\"/><stop offset=\"1\" stop-color=\"#F6E3DC\"/></linearGradient></defs><g transform=\"translate(100 96) scale(0.8) rotate(0) translate(-100 -100)\"><ellipse cx=\"100\" cy=\"192\" rx=\"50\" ry=\"7\" fill=\"#000\" opacity=\".1\"/><path d=\"M100 40C152 40 174 82 174 126C174 158 142 170 100 170C58 170 26 158 26 126C26 82 48 40 100 40Z\" fill=\"url(#G)\" stroke=\"#9C6B5E\" stroke-width=\"4\"/><path d=\"M44 150q56 14 112 0\" stroke=\"#E8CFC6\" stroke-width=\"5\" fill=\"none\" stroke-linecap=\"round\"/><path d=\"M100 40q-6-14 6-24q10 8 0 22\" fill=\"#FF9BB8\" stroke=\"#C25A7C\" stroke-width=\"2.5\"/><path d=\"M100 40q8-12 22-8q-4 12-20 10\" fill=\"#FFC2D4\" stroke=\"#C25A7C\" stroke-width=\"2.5\"/><ellipse cx=\"70\" cy=\"66\" rx=\"16\" ry=\"8\" transform=\"rotate(-25 70 66)\" fill=\"#fff\" opacity=\".9\"/><ellipse cx=\"64\" cy=\"116\" rx=\"10\" ry=\"6\" fill=\"#FF7FA0\" opacity=\".45\"/><ellipse cx=\"136\" cy=\"116\" rx=\"10\" ry=\"6\" fill=\"#FF7FA0\" opacity=\".45\"/><path d=\"M71 98 q9 -10 18 0\" stroke=\"#2B1E16\" stroke-width=\"4.5\" fill=\"none\" stroke-linecap=\"round\"/><path d=\"M111 98 q9 -10 18 0\" stroke=\"#2B1E16\" stroke-width=\"4.5\" fill=\"none\" stroke-linecap=\"round\"/><path d=\"M92 114q8 6 16 0\" stroke=\"#2B1E16\" stroke-width=\"3.5\" fill=\"none\" stroke-linecap=\"round\"/><path d=\"M106 117q3 10 0 14q-4-4 0-14z\" fill=\"#9FD8FF\"/><path d=\"M150 150l34-60\" stroke=\"#B07A4A\" stroke-width=\"5\" stroke-linecap=\"round\"/><circle cx=\"176\" cy=\"104\" r=\"11\" fill=\"#FFB3C6\" stroke=\"#7A3F12\" stroke-width=\"3\"/><circle cx=\"166\" cy=\"122\" r=\"11\" fill=\"#FFF\" stroke=\"#7A3F12\" stroke-width=\"3\"/><circle cx=\"156\" cy=\"140\" r=\"11\" fill=\"#B8E29A\" stroke=\"#7A3F12\" stroke-width=\"3\"/><path d=\"M30 52c-4-4-11 0-7 5l7 7 7-7c4-5-3-9-7-5z\" fill=\"#FF8FA3\"/><path d=\"M178 36c-4-4-11 0-7 5l7 7 7-7c4-5-3-9-7-5z\" fill=\"#FF4D6D\"/><ellipse cx=\"38\" cy=\"122\" rx=\"11\" ry=\"15\" transform=\"rotate(25 38 122)\" fill=\"#FFF6F2\" stroke=\"#9C6B5E\" stroke-width=\"3.5\"/><ellipse cx=\"150\" cy=\"146\" rx=\"11\" ry=\"15\" transform=\"rotate(-60 150 146)\" fill=\"#FFF6F2\" stroke=\"#9C6B5E\" stroke-width=\"3.5\"/></g><rect x=\"71.0\" y=\"166\" width=\"58\" height=\"30\" rx=\"15\" fill=\"#fff\" stroke=\"#9C6B5E\" stroke-width=\"3\"/><text x=\"100\" y=\"187\" text-anchor=\"middle\" font-size=\"18\" font-weight=\"800\" fill=\"#3E3550\" font-family=\"Apple SD Gothic Neo, Malgun Gothic, Noto Sans KR, sans-serif\">냠냠</text></svg>"}, "shy": {"name": "부끄", "svg": "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 200 200\"><defs><linearGradient id=\"G\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"1\"><stop offset=\"0\" stop-color=\"#FFFFFF\"/><stop offset=\"1\" stop-color=\"#F6E3DC\"/></linearGradient></defs><g transform=\"translate(100 96) scale(0.8) rotate(6) translate(-100 -100)\"><ellipse cx=\"100\" cy=\"192\" rx=\"50\" ry=\"7\" fill=\"#000\" opacity=\".1\"/><path d=\"M100 40C152 40 174 82 174 126C174 158 142 170 100 170C58 170 26 158 26 126C26 82 48 40 100 40Z\" fill=\"url(#G)\" stroke=\"#9C6B5E\" stroke-width=\"4\"/><path d=\"M44 150q56 14 112 0\" stroke=\"#E8CFC6\" stroke-width=\"5\" fill=\"none\" stroke-linecap=\"round\"/><path d=\"M100 40q-6-14 6-24q10 8 0 22\" fill=\"#FF9BB8\" stroke=\"#C25A7C\" stroke-width=\"2.5\"/><path d=\"M100 40q8-12 22-8q-4 12-20 10\" fill=\"#FFC2D4\" stroke=\"#C25A7C\" stroke-width=\"2.5\"/><ellipse cx=\"70\" cy=\"66\" rx=\"16\" ry=\"8\" transform=\"rotate(-25 70 66)\" fill=\"#fff\" opacity=\".9\"/><ellipse cx=\"64\" cy=\"116\" rx=\"10\" ry=\"6\" fill=\"#FF7FA0\" opacity=\".45\"/><ellipse cx=\"136\" cy=\"116\" rx=\"10\" ry=\"6\" fill=\"#FF7FA0\" opacity=\".45\"/><path d=\"M72 98q8-6 16 0M112 98q8-6 16 0\" stroke=\"#2B1E16\" stroke-width=\"4.5\" fill=\"none\" stroke-linecap=\"round\"/><path d=\"M90 112q5 6 10 0q5 6 10 0\" stroke=\"#2B1E16\" stroke-width=\"3.5\" fill=\"none\" stroke-linecap=\"round\"/><ellipse cx=\"66\" cy=\"114\" rx=\"14\" ry=\"8\" fill=\"#FF5E7E\" opacity=\".55\"/><ellipse cx=\"134\" cy=\"114\" rx=\"14\" ry=\"8\" fill=\"#FF5E7E\" opacity=\".55\"/><path d=\"M58 112l6-4M64 116l6-4M136 112l6-4M142 116l6-4\" stroke=\"#E0436A\" stroke-width=\"2\" stroke-linecap=\"round\"/><ellipse cx=\"62\" cy=\"118\" rx=\"11\" ry=\"15\" transform=\"rotate(-20 62 118)\" fill=\"#FFF6F2\" stroke=\"#9C6B5E\" stroke-width=\"3.5\"/><ellipse cx=\"138\" cy=\"118\" rx=\"11\" ry=\"15\" transform=\"rotate(20 138 118)\" fill=\"#FFF6F2\" stroke=\"#9C6B5E\" stroke-width=\"3.5\"/></g><rect x=\"71.0\" y=\"166\" width=\"58\" height=\"30\" rx=\"15\" fill=\"#fff\" stroke=\"#9C6B5E\" stroke-width=\"3\"/><text x=\"100\" y=\"187\" text-anchor=\"middle\" font-size=\"18\" font-weight=\"800\" fill=\"#3E3550\" font-family=\"Apple SD Gothic Neo, Malgun Gothic, Noto Sans KR, sans-serif\">부끄</text></svg>"}, "love": {"name": "좋아", "svg": "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 200 200\"><defs><linearGradient id=\"G\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"1\"><stop offset=\"0\" stop-color=\"#FFFFFF\"/><stop offset=\"1\" stop-color=\"#F6E3DC\"/></linearGradient></defs><g transform=\"translate(100 96) scale(0.8) rotate(0) translate(-100 -100)\"><ellipse cx=\"100\" cy=\"192\" rx=\"50\" ry=\"7\" fill=\"#000\" opacity=\".1\"/><path d=\"M100 40C152 40 174 82 174 126C174 158 142 170 100 170C58 170 26 158 26 126C26 82 48 40 100 40Z\" fill=\"url(#G)\" stroke=\"#9C6B5E\" stroke-width=\"4\"/><path d=\"M44 150q56 14 112 0\" stroke=\"#E8CFC6\" stroke-width=\"5\" fill=\"none\" stroke-linecap=\"round\"/><path d=\"M100 40q-6-14 6-24q10 8 0 22\" fill=\"#FF9BB8\" stroke=\"#C25A7C\" stroke-width=\"2.5\"/><path d=\"M100 40q8-12 22-8q-4 12-20 10\" fill=\"#FFC2D4\" stroke=\"#C25A7C\" stroke-width=\"2.5\"/><ellipse cx=\"70\" cy=\"66\" rx=\"16\" ry=\"8\" transform=\"rotate(-25 70 66)\" fill=\"#fff\" opacity=\".9\"/><ellipse cx=\"64\" cy=\"116\" rx=\"10\" ry=\"6\" fill=\"#FF7FA0\" opacity=\".45\"/><ellipse cx=\"136\" cy=\"116\" rx=\"10\" ry=\"6\" fill=\"#FF7FA0\" opacity=\".45\"/><path d=\"M80 105 C66 95 71 83 80 91 C89 83 94 95 80 105z\" fill=\"#FF4D6D\" stroke=\"#B3123A\" stroke-width=\"2\"/><path d=\"M120 105 C106 95 111 83 120 91 C129 83 134 95 120 105z\" fill=\"#FF4D6D\" stroke=\"#B3123A\" stroke-width=\"2\"/><path d=\"M90 112q10 10 20 0\" stroke=\"#2B1E16\" stroke-width=\"4\" fill=\"none\" stroke-linecap=\"round\"/><path d=\"M100 176c-24-14-36-26-36-40 0-11 9-18 19-18 8 0 14 5 17 11 3-6 9-11 17-11 10 0 19 7 19 18 0 14-12 26-36 40z\" fill=\"#FF4D6D\" stroke=\"#B3123A\" stroke-width=\"3.5\"/><ellipse cx=\"84\" cy=\"132\" rx=\"6\" ry=\"4\" fill=\"#fff\" opacity=\".6\" transform=\"rotate(-30 84 132)\"/><ellipse cx=\"58\" cy=\"146\" rx=\"11\" ry=\"15\" transform=\"rotate(50 58 146)\" fill=\"#FFF6F2\" stroke=\"#9C6B5E\" stroke-width=\"3.5\"/><ellipse cx=\"142\" cy=\"146\" rx=\"11\" ry=\"15\" transform=\"rotate(-50 142 146)\" fill=\"#FFF6F2\" stroke=\"#9C6B5E\" stroke-width=\"3.5\"/></g><rect x=\"61.5\" y=\"166\" width=\"77\" height=\"30\" rx=\"15\" fill=\"#fff\" stroke=\"#9C6B5E\" stroke-width=\"3\"/><text x=\"100\" y=\"187\" text-anchor=\"middle\" font-size=\"18\" font-weight=\"800\" fill=\"#3E3550\" font-family=\"Apple SD Gothic Neo, Malgun Gothic, Noto Sans KR, sans-serif\">좋아해</text></svg>"}, "ok": {"name": "응응", "svg": "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 200 200\"><defs><linearGradient id=\"G\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"1\"><stop offset=\"0\" stop-color=\"#FFFFFF\"/><stop offset=\"1\" stop-color=\"#F6E3DC\"/></linearGradient></defs><g transform=\"translate(100 96) scale(0.8) rotate(0) translate(-100 -100)\"><ellipse cx=\"100\" cy=\"192\" rx=\"50\" ry=\"7\" fill=\"#000\" opacity=\".1\"/><path d=\"M176 30l4 10 10 4-10 4-4 10-4-10-10-4 10-4z\" fill=\"#FFD84D\"/><path d=\"M22 52l3 7 7 3-7 3-3 7-3-7-7-3 7-3z\" fill=\"#FFD84D\"/><path d=\"M100 40C152 40 174 82 174 126C174 158 142 170 100 170C58 170 26 158 26 126C26 82 48 40 100 40Z\" fill=\"url(#G)\" stroke=\"#9C6B5E\" stroke-width=\"4\"/><path d=\"M44 150q56 14 112 0\" stroke=\"#E8CFC6\" stroke-width=\"5\" fill=\"none\" stroke-linecap=\"round\"/><path d=\"M100 40q-6-14 6-24q10 8 0 22\" fill=\"#FF9BB8\" stroke=\"#C25A7C\" stroke-width=\"2.5\"/><path d=\"M100 40q8-12 22-8q-4 12-20 10\" fill=\"#FFC2D4\" stroke=\"#C25A7C\" stroke-width=\"2.5\"/><ellipse cx=\"70\" cy=\"66\" rx=\"16\" ry=\"8\" transform=\"rotate(-25 70 66)\" fill=\"#fff\" opacity=\".9\"/><ellipse cx=\"64\" cy=\"116\" rx=\"10\" ry=\"6\" fill=\"#FF7FA0\" opacity=\".45\"/><ellipse cx=\"136\" cy=\"116\" rx=\"10\" ry=\"6\" fill=\"#FF7FA0\" opacity=\".45\"/><path d=\"M71 98 q9 -10 18 0\" stroke=\"#2B1E16\" stroke-width=\"4.5\" fill=\"none\" stroke-linecap=\"round\"/><path d=\"M111 98 q9 -10 18 0\" stroke=\"#2B1E16\" stroke-width=\"4.5\" fill=\"none\" stroke-linecap=\"round\"/><path d=\"M90 112q10 10 20 0\" stroke=\"#2B1E16\" stroke-width=\"4\" fill=\"none\" stroke-linecap=\"round\"/><ellipse cx=\"38\" cy=\"122\" rx=\"11\" ry=\"15\" transform=\"rotate(25 38 122)\" fill=\"#FFF6F2\" stroke=\"#9C6B5E\" stroke-width=\"3.5\"/><ellipse cx=\"164\" cy=\"84\" rx=\"11\" ry=\"15\" transform=\"rotate(-140 164 84)\" fill=\"#FFF6F2\" stroke=\"#9C6B5E\" stroke-width=\"3.5\"/><circle cx=\"170\" cy=\"66\" r=\"9\" fill=\"#FFF6F2\" stroke=\"#9C6B5E\" stroke-width=\"3.5\"/><circle cx=\"170\" cy=\"66\" r=\"3.5\" fill=\"#fff\" stroke=\"#9C6B5E\" stroke-width=\"2\"/></g><rect x=\"61.5\" y=\"166\" width=\"77\" height=\"30\" rx=\"15\" fill=\"#fff\" stroke=\"#9C6B5E\" stroke-width=\"3\"/><text x=\"100\" y=\"187\" text-anchor=\"middle\" font-size=\"18\" font-weight=\"800\" fill=\"#3E3550\" font-family=\"Apple SD Gothic Neo, Malgun Gothic, Noto Sans KR, sans-serif\">응응!</text></svg>"}, "best": {"name": "최고", "svg": "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 200 200\"><defs><linearGradient id=\"G\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"1\"><stop offset=\"0\" stop-color=\"#FFFFFF\"/><stop offset=\"1\" stop-color=\"#F6E3DC\"/></linearGradient></defs><g transform=\"translate(100 96) scale(0.8) rotate(0) translate(-100 -100)\"><ellipse cx=\"100\" cy=\"192\" rx=\"50\" ry=\"7\" fill=\"#000\" opacity=\".1\"/><rect x=\"24\" y=\"30\" width=\"8\" height=\"14\" rx=\"2\" fill=\"#5AB8FF\" transform=\"rotate(-20 28 37)\"/><rect x=\"168\" y=\"24\" width=\"8\" height=\"14\" rx=\"2\" fill=\"#6DBE45\" transform=\"rotate(25 172 31)\"/><circle cx=\"182\" cy=\"66\" r=\"5\" fill=\"#FF4D6D\"/><circle cx=\"18\" cy=\"76\" r=\"5\" fill=\"#FFD84D\"/><rect x=\"150\" y=\"10\" width=\"7\" height=\"12\" rx=\"2\" fill=\"#FF8FA3\" transform=\"rotate(40 153 16)\"/><path d=\"M100 40C152 40 174 82 174 126C174 158 142 170 100 170C58 170 26 158 26 126C26 82 48 40 100 40Z\" fill=\"url(#G)\" stroke=\"#9C6B5E\" stroke-width=\"4\"/><path d=\"M44 150q56 14 112 0\" stroke=\"#E8CFC6\" stroke-width=\"5\" fill=\"none\" stroke-linecap=\"round\"/><path d=\"M100 40q-6-14 6-24q10 8 0 22\" fill=\"#FF9BB8\" stroke=\"#C25A7C\" stroke-width=\"2.5\"/><path d=\"M100 40q8-12 22-8q-4 12-20 10\" fill=\"#FFC2D4\" stroke=\"#C25A7C\" stroke-width=\"2.5\"/><ellipse cx=\"70\" cy=\"66\" rx=\"16\" ry=\"8\" transform=\"rotate(-25 70 66)\" fill=\"#fff\" opacity=\".9\"/><ellipse cx=\"64\" cy=\"116\" rx=\"10\" ry=\"6\" fill=\"#FF7FA0\" opacity=\".45\"/><ellipse cx=\"136\" cy=\"116\" rx=\"10\" ry=\"6\" fill=\"#FF7FA0\" opacity=\".45\"/><path d=\"M80 85l3 8 8 3-8 3-3 8-3-8-8-3 8-3z\" fill=\"#2B1E16\"/><circle cx=\"80\" cy=\"96\" r=\"2\" fill=\"#fff\"/><path d=\"M120 85l3 8 8 3-8 3-3 8-3-8-8-3 8-3z\" fill=\"#2B1E16\"/><circle cx=\"120\" cy=\"96\" r=\"2\" fill=\"#fff\"/><path d=\"M86 110q14 22 28 0z\" fill=\"#2B1E16\" stroke=\"#2B1E16\" stroke-width=\"3\" stroke-linejoin=\"round\"/><path d=\"M93 120q7 6 14 0q-7-5-14 0z\" fill=\"#FF7B7B\"/><ellipse cx=\"30\" cy=\"64\" rx=\"11\" ry=\"15\" transform=\"rotate(160 30 64)\" fill=\"#FFF6F2\" stroke=\"#9C6B5E\" stroke-width=\"3.5\"/><ellipse cx=\"170\" cy=\"64\" rx=\"11\" ry=\"15\" transform=\"rotate(-160 170 64)\" fill=\"#FFF6F2\" stroke=\"#9C6B5E\" stroke-width=\"3.5\"/></g><rect x=\"61.5\" y=\"166\" width=\"77\" height=\"30\" rx=\"15\" fill=\"#fff\" stroke=\"#9C6B5E\" stroke-width=\"3\"/><text x=\"100\" y=\"187\" text-anchor=\"middle\" font-size=\"18\" font-weight=\"800\" fill=\"#3E3550\" font-family=\"Apple SD Gothic Neo, Malgun Gothic, Noto Sans KR, sans-serif\">최고!</text></svg>"}, "sorry": {"name": "미안", "svg": "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 200 200\"><defs><linearGradient id=\"G\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"1\"><stop offset=\"0\" stop-color=\"#FFFFFF\"/><stop offset=\"1\" stop-color=\"#F6E3DC\"/></linearGradient></defs><g transform=\"translate(100 96) scale(0.8) rotate(6) translate(-100 -100)\"><ellipse cx=\"100\" cy=\"192\" rx=\"50\" ry=\"7\" fill=\"#000\" opacity=\".1\"/><path d=\"M156 40q8 12 4 18q-8 2-8-8z\" fill=\"#7CC8FF\" stroke=\"#3B8FD1\" stroke-width=\"2\"/><path d=\"M100 40C152 40 174 82 174 126C174 158 142 170 100 170C58 170 26 158 26 126C26 82 48 40 100 40Z\" fill=\"url(#G)\" stroke=\"#9C6B5E\" stroke-width=\"4\"/><path d=\"M44 150q56 14 112 0\" stroke=\"#E8CFC6\" stroke-width=\"5\" fill=\"none\" stroke-linecap=\"round\"/><path d=\"M100 40q-6-14 6-24q10 8 0 22\" fill=\"#FF9BB8\" stroke=\"#C25A7C\" stroke-width=\"2.5\"/><path d=\"M100 40q8-12 22-8q-4 12-20 10\" fill=\"#FFC2D4\" stroke=\"#C25A7C\" stroke-width=\"2.5\"/><ellipse cx=\"70\" cy=\"66\" rx=\"16\" ry=\"8\" transform=\"rotate(-25 70 66)\" fill=\"#fff\" opacity=\".9\"/><ellipse cx=\"64\" cy=\"116\" rx=\"10\" ry=\"6\" fill=\"#FF7FA0\" opacity=\".45\"/><ellipse cx=\"136\" cy=\"116\" rx=\"10\" ry=\"6\" fill=\"#FF7FA0\" opacity=\".45\"/><path d=\"M70 84l18-6M130 84l-18-6\" stroke=\"#2B1E16\" stroke-width=\"4.5\" stroke-linecap=\"round\"/><ellipse cx=\"80\" cy=\"96\" rx=\"7.5\" ry=\"9.0\" fill=\"#2B1E16\"/><circle cx=\"82.5\" cy=\"92.5\" r=\"3.0\" fill=\"#fff\"/><ellipse cx=\"120\" cy=\"96\" rx=\"7.5\" ry=\"9.0\" fill=\"#2B1E16\"/><circle cx=\"122.5\" cy=\"92.5\" r=\"3.0\" fill=\"#fff\"/><path d=\"M86 118q4-5 7 0t7 0 7 0 7 0\" stroke=\"#2B1E16\" stroke-width=\"3.5\" fill=\"none\" stroke-linecap=\"round\"/><ellipse cx=\"88\" cy=\"150\" rx=\"11\" ry=\"15\" transform=\"rotate(40 88 150)\" fill=\"#FFF6F2\" stroke=\"#9C6B5E\" stroke-width=\"3.5\"/><ellipse cx=\"112\" cy=\"150\" rx=\"11\" ry=\"15\" transform=\"rotate(-40 112 150)\" fill=\"#FFF6F2\" stroke=\"#9C6B5E\" stroke-width=\"3.5\"/></g><rect x=\"61.5\" y=\"166\" width=\"77\" height=\"30\" rx=\"15\" fill=\"#fff\" stroke=\"#9C6B5E\" stroke-width=\"3\"/><text x=\"100\" y=\"187\" text-anchor=\"middle\" font-size=\"18\" font-weight=\"800\" fill=\"#3E3550\" font-family=\"Apple SD Gothic Neo, Malgun Gothic, Noto Sans KR, sans-serif\">미안…</text></svg>"}, "cry": {"name": "힝", "svg": "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 200 200\"><defs><linearGradient id=\"G\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"1\"><stop offset=\"0\" stop-color=\"#FFFFFF\"/><stop offset=\"1\" stop-color=\"#F6E3DC\"/></linearGradient></defs><g transform=\"translate(100 96) scale(0.8) rotate(0) translate(-100 -100)\"><ellipse cx=\"100\" cy=\"192\" rx=\"50\" ry=\"7\" fill=\"#000\" opacity=\".1\"/><path d=\"M100 40C152 40 174 82 174 126C174 158 142 170 100 170C58 170 26 158 26 126C26 82 48 40 100 40Z\" fill=\"url(#G)\" stroke=\"#9C6B5E\" stroke-width=\"4\"/><path d=\"M44 150q56 14 112 0\" stroke=\"#E8CFC6\" stroke-width=\"5\" fill=\"none\" stroke-linecap=\"round\"/><path d=\"M100 40q-6-14 6-24q10 8 0 22\" fill=\"#FF9BB8\" stroke=\"#C25A7C\" stroke-width=\"2.5\"/><path d=\"M100 40q8-12 22-8q-4 12-20 10\" fill=\"#FFC2D4\" stroke=\"#C25A7C\" stroke-width=\"2.5\"/><ellipse cx=\"70\" cy=\"66\" rx=\"16\" ry=\"8\" transform=\"rotate(-25 70 66)\" fill=\"#fff\" opacity=\".9\"/><ellipse cx=\"64\" cy=\"116\" rx=\"10\" ry=\"6\" fill=\"#FF7FA0\" opacity=\".45\"/><ellipse cx=\"136\" cy=\"116\" rx=\"10\" ry=\"6\" fill=\"#FF7FA0\" opacity=\".45\"/><path d=\"M70 84l18-6M130 84l-18-6\" stroke=\"#2B1E16\" stroke-width=\"4.5\" stroke-linecap=\"round\"/><path d=\"M71 94 q9 8 18 0\" stroke=\"#2B1E16\" stroke-width=\"4.5\" fill=\"none\" stroke-linecap=\"round\"/><path d=\"M111 94 q9 8 18 0\" stroke=\"#2B1E16\" stroke-width=\"4.5\" fill=\"none\" stroke-linecap=\"round\"/><path d=\"M73 100q-2 26 4 40\" stroke=\"#5AB8FF\" stroke-width=\"7\" fill=\"none\" stroke-linecap=\"round\" opacity=\".85\"/><path d=\"M127 100q2 26-4 40\" stroke=\"#5AB8FF\" stroke-width=\"7\" fill=\"none\" stroke-linecap=\"round\" opacity=\".85\"/><path d=\"M90 120q10-10 20 0\" stroke=\"#2B1E16\" stroke-width=\"4\" fill=\"none\" stroke-linecap=\"round\"/><ellipse cx=\"38\" cy=\"122\" rx=\"11\" ry=\"15\" transform=\"rotate(25 38 122)\" fill=\"#FFF6F2\" stroke=\"#9C6B5E\" stroke-width=\"3.5\"/><ellipse cx=\"162\" cy=\"122\" rx=\"11\" ry=\"15\" transform=\"rotate(-25 162 122)\" fill=\"#FFF6F2\" stroke=\"#9C6B5E\" stroke-width=\"3.5\"/></g><rect x=\"80.5\" y=\"166\" width=\"39\" height=\"30\" rx=\"15\" fill=\"#fff\" stroke=\"#9C6B5E\" stroke-width=\"3\"/><text x=\"100\" y=\"187\" text-anchor=\"middle\" font-size=\"18\" font-weight=\"800\" fill=\"#3E3550\" font-family=\"Apple SD Gothic Neo, Malgun Gothic, Noto Sans KR, sans-serif\">힝</text></svg>"}, "wow": {"name": "대박", "svg": "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 200 200\"><defs><linearGradient id=\"G\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"1\"><stop offset=\"0\" stop-color=\"#FFFFFF\"/><stop offset=\"1\" stop-color=\"#F6E3DC\"/></linearGradient></defs><g transform=\"translate(100 96) scale(0.8) rotate(0) translate(-100 -100)\"><ellipse cx=\"100\" cy=\"192\" rx=\"50\" ry=\"7\" fill=\"#000\" opacity=\".1\"/><path d=\"M30 46l14 12M22 74l16 4M178 46l-14 12M186 74l-16 4\" stroke=\"#7A3F12\" stroke-width=\"4\" stroke-linecap=\"round\"/><text x=\"150\" y=\"40\" font-size=\"30\" font-weight=\"900\" fill=\"#E8603C\" font-family=\"sans-serif\">!</text><path d=\"M100 40C152 40 174 82 174 126C174 158 142 170 100 170C58 170 26 158 26 126C26 82 48 40 100 40Z\" fill=\"url(#G)\" stroke=\"#9C6B5E\" stroke-width=\"4\"/><path d=\"M44 150q56 14 112 0\" stroke=\"#E8CFC6\" stroke-width=\"5\" fill=\"none\" stroke-linecap=\"round\"/><path d=\"M100 40q-6-14 6-24q10 8 0 22\" fill=\"#FF9BB8\" stroke=\"#C25A7C\" stroke-width=\"2.5\"/><path d=\"M100 40q8-12 22-8q-4 12-20 10\" fill=\"#FFC2D4\" stroke=\"#C25A7C\" stroke-width=\"2.5\"/><ellipse cx=\"70\" cy=\"66\" rx=\"16\" ry=\"8\" transform=\"rotate(-25 70 66)\" fill=\"#fff\" opacity=\".9\"/><ellipse cx=\"64\" cy=\"116\" rx=\"10\" ry=\"6\" fill=\"#FF7FA0\" opacity=\".45\"/><ellipse cx=\"136\" cy=\"116\" rx=\"10\" ry=\"6\" fill=\"#FF7FA0\" opacity=\".45\"/><circle cx=\"80\" cy=\"96\" r=\"12\" fill=\"#fff\" stroke=\"#2B1E16\" stroke-width=\"3\"/><circle cx=\"80\" cy=\"97\" r=\"4.5\" fill=\"#2B1E16\"/><circle cx=\"120\" cy=\"96\" r=\"12\" fill=\"#fff\" stroke=\"#2B1E16\" stroke-width=\"3\"/><circle cx=\"120\" cy=\"97\" r=\"4.5\" fill=\"#2B1E16\"/><ellipse cx=\"100\" cy=\"118\" rx=\"8\" ry=\"10\" fill=\"#2B1E16\"/><ellipse cx=\"30\" cy=\"64\" rx=\"11\" ry=\"15\" transform=\"rotate(160 30 64)\" fill=\"#FFF6F2\" stroke=\"#9C6B5E\" stroke-width=\"3.5\"/><ellipse cx=\"170\" cy=\"64\" rx=\"11\" ry=\"15\" transform=\"rotate(-160 170 64)\" fill=\"#FFF6F2\" stroke=\"#9C6B5E\" stroke-width=\"3.5\"/></g><rect x=\"71.0\" y=\"166\" width=\"58\" height=\"30\" rx=\"15\" fill=\"#fff\" stroke=\"#9C6B5E\" stroke-width=\"3\"/><text x=\"100\" y=\"187\" text-anchor=\"middle\" font-size=\"18\" font-weight=\"800\" fill=\"#3E3550\" font-family=\"Apple SD Gothic Neo, Malgun Gothic, Noto Sans KR, sans-serif\">대박</text></svg>"}, "angry": {"name": "뿌잉", "svg": "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 200 200\"><defs><linearGradient id=\"G\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"1\"><stop offset=\"0\" stop-color=\"#FFFFFF\"/><stop offset=\"1\" stop-color=\"#F6E3DC\"/></linearGradient></defs><g transform=\"translate(100 96) scale(0.8) rotate(-6) translate(-100 -100)\"><ellipse cx=\"100\" cy=\"192\" rx=\"50\" ry=\"7\" fill=\"#000\" opacity=\".1\"/><path d=\"M150 50l6 6m6-12l-6 6m-12-6l6 6m6 6l-6-6\" stroke=\"#E8343C\" stroke-width=\"4\" stroke-linecap=\"round\"/><path d=\"M100 40C152 40 174 82 174 126C174 158 142 170 100 170C58 170 26 158 26 126C26 82 48 40 100 40Z\" fill=\"url(#G)\" stroke=\"#9C6B5E\" stroke-width=\"4\"/><path d=\"M44 150q56 14 112 0\" stroke=\"#E8CFC6\" stroke-width=\"5\" fill=\"none\" stroke-linecap=\"round\"/><path d=\"M100 40q-6-14 6-24q10 8 0 22\" fill=\"#FF9BB8\" stroke=\"#C25A7C\" stroke-width=\"2.5\"/><path d=\"M100 40q8-12 22-8q-4 12-20 10\" fill=\"#FFC2D4\" stroke=\"#C25A7C\" stroke-width=\"2.5\"/><ellipse cx=\"70\" cy=\"66\" rx=\"16\" ry=\"8\" transform=\"rotate(-25 70 66)\" fill=\"#fff\" opacity=\".9\"/><ellipse cx=\"64\" cy=\"116\" rx=\"10\" ry=\"6\" fill=\"#FF7FA0\" opacity=\".45\"/><ellipse cx=\"136\" cy=\"116\" rx=\"10\" ry=\"6\" fill=\"#FF7FA0\" opacity=\".45\"/><path d=\"M68 80l20 8M132 80l-20 8\" stroke=\"#2B1E16\" stroke-width=\"5\" stroke-linecap=\"round\"/><ellipse cx=\"80\" cy=\"96\" rx=\"7.5\" ry=\"9.0\" fill=\"#2B1E16\"/><circle cx=\"82.5\" cy=\"92.5\" r=\"3.0\" fill=\"#fff\"/><ellipse cx=\"120\" cy=\"96\" rx=\"7.5\" ry=\"9.0\" fill=\"#2B1E16\"/><circle cx=\"122.5\" cy=\"92.5\" r=\"3.0\" fill=\"#fff\"/><path d=\"M90 120q10-10 20 0\" stroke=\"#2B1E16\" stroke-width=\"4\" fill=\"none\" stroke-linecap=\"round\"/><ellipse cx=\"38\" cy=\"122\" rx=\"11\" ry=\"15\" transform=\"rotate(25 38 122)\" fill=\"#FFF6F2\" stroke=\"#9C6B5E\" stroke-width=\"3.5\"/><ellipse cx=\"162\" cy=\"122\" rx=\"11\" ry=\"15\" transform=\"rotate(-25 162 122)\" fill=\"#FFF6F2\" stroke=\"#9C6B5E\" stroke-width=\"3.5\"/></g><rect x=\"71.0\" y=\"166\" width=\"58\" height=\"30\" rx=\"15\" fill=\"#fff\" stroke=\"#9C6B5E\" stroke-width=\"3\"/><text x=\"100\" y=\"187\" text-anchor=\"middle\" font-size=\"18\" font-weight=\"800\" fill=\"#3E3550\" font-family=\"Apple SD Gothic Neo, Malgun Gothic, Noto Sans KR, sans-serif\">뿌잉</text></svg>"}, "sleepy": {"name": "쿨쿨", "svg": "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 200 200\"><defs><linearGradient id=\"G\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"1\"><stop offset=\"0\" stop-color=\"#FFFFFF\"/><stop offset=\"1\" stop-color=\"#F6E3DC\"/></linearGradient></defs><g transform=\"translate(100 96) scale(0.8) rotate(-10) translate(-100 -100)\"><ellipse cx=\"100\" cy=\"192\" rx=\"50\" ry=\"7\" fill=\"#000\" opacity=\".1\"/><text x=\"140\" y=\"44\" font-size=\"22\" font-weight=\"900\" fill=\"#7A8BD9\" font-family=\"sans-serif\">Z</text><text x=\"160\" y=\"30\" font-size=\"16\" font-weight=\"900\" fill=\"#7A8BD9\" font-family=\"sans-serif\">z</text><text x=\"174\" y=\"18\" font-size=\"12\" font-weight=\"900\" fill=\"#7A8BD9\" font-family=\"sans-serif\">z</text><path d=\"M100 40C152 40 174 82 174 126C174 158 142 170 100 170C58 170 26 158 26 126C26 82 48 40 100 40Z\" fill=\"url(#G)\" stroke=\"#9C6B5E\" stroke-width=\"4\"/><path d=\"M44 150q56 14 112 0\" stroke=\"#E8CFC6\" stroke-width=\"5\" fill=\"none\" stroke-linecap=\"round\"/><path d=\"M100 40q-6-14 6-24q10 8 0 22\" fill=\"#FF9BB8\" stroke=\"#C25A7C\" stroke-width=\"2.5\"/><path d=\"M100 40q8-12 22-8q-4 12-20 10\" fill=\"#FFC2D4\" stroke=\"#C25A7C\" stroke-width=\"2.5\"/><ellipse cx=\"70\" cy=\"66\" rx=\"16\" ry=\"8\" transform=\"rotate(-25 70 66)\" fill=\"#fff\" opacity=\".9\"/><ellipse cx=\"64\" cy=\"116\" rx=\"10\" ry=\"6\" fill=\"#FF7FA0\" opacity=\".45\"/><ellipse cx=\"136\" cy=\"116\" rx=\"10\" ry=\"6\" fill=\"#FF7FA0\" opacity=\".45\"/><path d=\"M71 98h18\" stroke=\"#2B1E16\" stroke-width=\"4.5\" stroke-linecap=\"round\"/><path d=\"M111 98h18\" stroke=\"#2B1E16\" stroke-width=\"4.5\" stroke-linecap=\"round\"/><path d=\"M92 114q8 6 16 0\" stroke=\"#2B1E16\" stroke-width=\"3.5\" fill=\"none\" stroke-linecap=\"round\"/><path d=\"M106 117q3 10 0 14q-4-4 0-14z\" fill=\"#9FD8FF\"/><ellipse cx=\"38\" cy=\"122\" rx=\"11\" ry=\"15\" transform=\"rotate(25 38 122)\" fill=\"#FFF6F2\" stroke=\"#9C6B5E\" stroke-width=\"3.5\"/><ellipse cx=\"162\" cy=\"122\" rx=\"11\" ry=\"15\" transform=\"rotate(-25 162 122)\" fill=\"#FFF6F2\" stroke=\"#9C6B5E\" stroke-width=\"3.5\"/></g><rect x=\"71.0\" y=\"166\" width=\"58\" height=\"30\" rx=\"15\" fill=\"#fff\" stroke=\"#9C6B5E\" stroke-width=\"3\"/><text x=\"100\" y=\"187\" text-anchor=\"middle\" font-size=\"18\" font-weight=\"800\" fill=\"#3E3550\" font-family=\"Apple SD Gothic Neo, Malgun Gothic, Noto Sans KR, sans-serif\">쿨쿨</text></svg>"}, "night": {"name": "잘자", "svg": "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 200 200\"><defs><linearGradient id=\"G\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"1\"><stop offset=\"0\" stop-color=\"#FFFFFF\"/><stop offset=\"1\" stop-color=\"#F6E3DC\"/></linearGradient></defs><g transform=\"translate(100 96) scale(0.8) rotate(0) translate(-100 -100)\"><ellipse cx=\"100\" cy=\"192\" rx=\"50\" ry=\"7\" fill=\"#000\" opacity=\".1\"/><path d=\"M180 14a18 18 0 1 0 8 30a14 14 0 1 1 -8 -30z\" fill=\"#FFE27A\" stroke=\"#D9A400\" stroke-width=\"2.5\"/><path d=\"M24 40l2 5 5 2-5 2-2 5-2-5-5-2 5-2z\" fill=\"#FFE27A\"/><path d=\"M100 40C152 40 174 82 174 126C174 158 142 170 100 170C58 170 26 158 26 126C26 82 48 40 100 40Z\" fill=\"url(#G)\" stroke=\"#9C6B5E\" stroke-width=\"4\"/><path d=\"M44 150q56 14 112 0\" stroke=\"#E8CFC6\" stroke-width=\"5\" fill=\"none\" stroke-linecap=\"round\"/><path d=\"M100 40q-6-14 6-24q10 8 0 22\" fill=\"#FF9BB8\" stroke=\"#C25A7C\" stroke-width=\"2.5\"/><path d=\"M100 40q8-12 22-8q-4 12-20 10\" fill=\"#FFC2D4\" stroke=\"#C25A7C\" stroke-width=\"2.5\"/><ellipse cx=\"70\" cy=\"66\" rx=\"16\" ry=\"8\" transform=\"rotate(-25 70 66)\" fill=\"#fff\" opacity=\".9\"/><ellipse cx=\"64\" cy=\"116\" rx=\"10\" ry=\"6\" fill=\"#FF7FA0\" opacity=\".45\"/><ellipse cx=\"136\" cy=\"116\" rx=\"10\" ry=\"6\" fill=\"#FF7FA0\" opacity=\".45\"/><path d=\"M71 98 q9 -10 18 0\" stroke=\"#2B1E16\" stroke-width=\"4.5\" fill=\"none\" stroke-linecap=\"round\"/><path d=\"M111 98 q9 -10 18 0\" stroke=\"#2B1E16\" stroke-width=\"4.5\" fill=\"none\" stroke-linecap=\"round\"/><path d=\"M90 112q5 6 10 0q5 6 10 0\" stroke=\"#2B1E16\" stroke-width=\"3.5\" fill=\"none\" stroke-linecap=\"round\"/><ellipse cx=\"88\" cy=\"150\" rx=\"11\" ry=\"15\" transform=\"rotate(40 88 150)\" fill=\"#FFF6F2\" stroke=\"#9C6B5E\" stroke-width=\"3.5\"/><ellipse cx=\"112\" cy=\"150\" rx=\"11\" ry=\"15\" transform=\"rotate(-40 112 150)\" fill=\"#FFF6F2\" stroke=\"#9C6B5E\" stroke-width=\"3.5\"/></g><rect x=\"61.5\" y=\"166\" width=\"77\" height=\"30\" rx=\"15\" fill=\"#fff\" stroke=\"#9C6B5E\" stroke-width=\"3\"/><text x=\"100\" y=\"187\" text-anchor=\"middle\" font-size=\"18\" font-weight=\"800\" fill=\"#3E3550\" font-family=\"Apple SD Gothic Neo, Malgun Gothic, Noto Sans KR, sans-serif\">잘자~</text></svg>"}}},
  soda: {"name": "소다", "items": {"hi": {"name": "하이", "svg": "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 200 200\"><defs><linearGradient id=\"G\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"1\"><stop offset=\"0\" stop-color=\"#B8F0FF\"/><stop offset=\"1\" stop-color=\"#3FB2F0\"/></linearGradient></defs><g transform=\"translate(100 96) scale(0.8) rotate(-6) translate(-100 -100)\"><ellipse cx=\"100\" cy=\"192\" rx=\"50\" ry=\"7\" fill=\"#000\" opacity=\".1\"/><circle cx=\"34\" cy=\"60\" r=\"6\" fill=\"none\" stroke=\"#3FB2F0\" stroke-width=\"3\"/><circle cx=\"24\" cy=\"36\" r=\"4\" fill=\"none\" stroke=\"#3FB2F0\" stroke-width=\"2.5\"/><circle cx=\"172\" cy=\"48\" r=\"7\" fill=\"none\" stroke=\"#3FB2F0\" stroke-width=\"3\"/><circle cx=\"184\" cy=\"24\" r=\"4\" fill=\"none\" stroke=\"#3FB2F0\" stroke-width=\"2.5\"/><ellipse cx=\"82\" cy=\"178\" rx=\"12\" ry=\"7\" fill=\"#2E9BD8\" stroke=\"#1C5F8A\" stroke-width=\"3\"/><ellipse cx=\"118\" cy=\"178\" rx=\"12\" ry=\"7\" fill=\"#2E9BD8\" stroke=\"#1C5F8A\" stroke-width=\"3\"/><path d=\"M100 20C118 52 166 86 166 124C166 160 136 176 100 176C64 176 34 160 34 124C34 86 82 52 100 20Z\" fill=\"url(#G)\" stroke=\"#1C5F8A\" stroke-width=\"4\" stroke-linejoin=\"round\"/><circle cx=\"140\" cy=\"140\" r=\"6\" fill=\"#fff\" opacity=\".55\"/><circle cx=\"152\" cy=\"122\" r=\"3.5\" fill=\"#fff\" opacity=\".55\"/><circle cx=\"58\" cy=\"146\" r=\"4\" fill=\"#fff\" opacity=\".5\"/><path d=\"M74 70q8-18 20-30\" stroke=\"#fff\" stroke-width=\"8\" fill=\"none\" stroke-linecap=\"round\" opacity=\".75\"/><ellipse cx=\"64\" cy=\"116\" rx=\"10\" ry=\"6\" fill=\"#FF6B8B\" opacity=\".45\"/><ellipse cx=\"136\" cy=\"116\" rx=\"10\" ry=\"6\" fill=\"#FF6B8B\" opacity=\".45\"/><ellipse cx=\"80\" cy=\"96\" rx=\"7.5\" ry=\"9.0\" fill=\"#2B1E16\"/><circle cx=\"82.5\" cy=\"92.5\" r=\"3.0\" fill=\"#fff\"/><path d=\"M111 98 q9 -10 18 0\" stroke=\"#2B1E16\" stroke-width=\"4.5\" fill=\"none\" stroke-linecap=\"round\"/><path d=\"M86 110q14 22 28 0z\" fill=\"#2B1E16\" stroke=\"#2B1E16\" stroke-width=\"3\" stroke-linejoin=\"round\"/><path d=\"M93 120q7 6 14 0q-7-5-14 0z\" fill=\"#FF7B7B\"/><ellipse cx=\"38\" cy=\"122\" rx=\"11\" ry=\"15\" transform=\"rotate(25 38 122)\" fill=\"#7AD3FA\" stroke=\"#1C5F8A\" stroke-width=\"3.5\"/><ellipse cx=\"166\" cy=\"66\" rx=\"11\" ry=\"15\" transform=\"rotate(-160 166 66)\" fill=\"#7AD3FA\" stroke=\"#1C5F8A\" stroke-width=\"3.5\"/></g><rect x=\"61.5\" y=\"166\" width=\"77\" height=\"30\" rx=\"15\" fill=\"#fff\" stroke=\"#1C5F8A\" stroke-width=\"3\"/><text x=\"100\" y=\"187\" text-anchor=\"middle\" font-size=\"18\" font-weight=\"800\" fill=\"#3E3550\" font-family=\"Apple SD Gothic Neo, Malgun Gothic, Noto Sans KR, sans-serif\">하이!</text></svg>"}, "cool": {"name": "시원", "svg": "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 200 200\"><defs><linearGradient id=\"G\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"1\"><stop offset=\"0\" stop-color=\"#B8F0FF\"/><stop offset=\"1\" stop-color=\"#3FB2F0\"/></linearGradient></defs><g transform=\"translate(100 96) scale(0.8) rotate(0) translate(-100 -100)\"><ellipse cx=\"100\" cy=\"192\" rx=\"50\" ry=\"7\" fill=\"#000\" opacity=\".1\"/><circle cx=\"34\" cy=\"60\" r=\"6\" fill=\"none\" stroke=\"#3FB2F0\" stroke-width=\"3\"/><circle cx=\"24\" cy=\"36\" r=\"4\" fill=\"none\" stroke=\"#3FB2F0\" stroke-width=\"2.5\"/><circle cx=\"172\" cy=\"48\" r=\"7\" fill=\"none\" stroke=\"#3FB2F0\" stroke-width=\"3\"/><circle cx=\"184\" cy=\"24\" r=\"4\" fill=\"none\" stroke=\"#3FB2F0\" stroke-width=\"2.5\"/><ellipse cx=\"82\" cy=\"178\" rx=\"12\" ry=\"7\" fill=\"#2E9BD8\" stroke=\"#1C5F8A\" stroke-width=\"3\"/><ellipse cx=\"118\" cy=\"178\" rx=\"12\" ry=\"7\" fill=\"#2E9BD8\" stroke=\"#1C5F8A\" stroke-width=\"3\"/><path d=\"M100 20C118 52 166 86 166 124C166 160 136 176 100 176C64 176 34 160 34 124C34 86 82 52 100 20Z\" fill=\"url(#G)\" stroke=\"#1C5F8A\" stroke-width=\"4\" stroke-linejoin=\"round\"/><circle cx=\"140\" cy=\"140\" r=\"6\" fill=\"#fff\" opacity=\".55\"/><circle cx=\"152\" cy=\"122\" r=\"3.5\" fill=\"#fff\" opacity=\".55\"/><circle cx=\"58\" cy=\"146\" r=\"4\" fill=\"#fff\" opacity=\".5\"/><path d=\"M74 70q8-18 20-30\" stroke=\"#fff\" stroke-width=\"8\" fill=\"none\" stroke-linecap=\"round\" opacity=\".75\"/><ellipse cx=\"64\" cy=\"116\" rx=\"10\" ry=\"6\" fill=\"#FF6B8B\" opacity=\".45\"/><ellipse cx=\"136\" cy=\"116\" rx=\"10\" ry=\"6\" fill=\"#FF6B8B\" opacity=\".45\"/><path d=\"M64 88h72v6q0 16-16 16h-6q-12 0-14-12h-0q-2 12-14 12h-6q-16 0-16-16z\" fill=\"#1F2A36\"/><path d=\"M70 92l10 0M110 92l10 0\" stroke=\"#fff\" stroke-width=\"3\" stroke-linecap=\"round\" opacity=\".7\"/><path d=\"M90 112q10 10 20 0\" stroke=\"#2B1E16\" stroke-width=\"4\" fill=\"none\" stroke-linecap=\"round\"/><ellipse cx=\"38\" cy=\"122\" rx=\"11\" ry=\"15\" transform=\"rotate(25 38 122)\" fill=\"#7AD3FA\" stroke=\"#1C5F8A\" stroke-width=\"3.5\"/><ellipse cx=\"164\" cy=\"84\" rx=\"11\" ry=\"15\" transform=\"rotate(-140 164 84)\" fill=\"#7AD3FA\" stroke=\"#1C5F8A\" stroke-width=\"3.5\"/><circle cx=\"170\" cy=\"66\" r=\"9\" fill=\"#7AD3FA\" stroke=\"#1C5F8A\" stroke-width=\"3.5\"/><circle cx=\"170\" cy=\"66\" r=\"3.5\" fill=\"#fff\" stroke=\"#1C5F8A\" stroke-width=\"2\"/></g><rect x=\"61.5\" y=\"166\" width=\"77\" height=\"30\" rx=\"15\" fill=\"#fff\" stroke=\"#1C5F8A\" stroke-width=\"3\"/><text x=\"100\" y=\"187\" text-anchor=\"middle\" font-size=\"18\" font-weight=\"800\" fill=\"#3E3550\" font-family=\"Apple SD Gothic Neo, Malgun Gothic, Noto Sans KR, sans-serif\">시원~</text></svg>"}, "lol": {"name": "ㅋㅋ", "svg": "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 200 200\"><defs><linearGradient id=\"G\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"1\"><stop offset=\"0\" stop-color=\"#B8F0FF\"/><stop offset=\"1\" stop-color=\"#3FB2F0\"/></linearGradient></defs><g transform=\"translate(100 96) scale(0.8) rotate(8) translate(-100 -100)\"><ellipse cx=\"100\" cy=\"192\" rx=\"50\" ry=\"7\" fill=\"#000\" opacity=\".1\"/><path d=\"M60 92q-12 6-10 16q6 4 12-4z\" fill=\"#7CC8FF\"/><path d=\"M140 92q12 6 10 16q-6 4-12-4z\" fill=\"#7CC8FF\"/><text x=\"150\" y=\"34\" font-size=\"22\" font-weight=\"900\" fill=\"#E8603C\" font-family=\"sans-serif\" transform=\"rotate(14 150 34)\">ㅋㅋ</text><text x=\"14\" y=\"44\" font-size=\"18\" font-weight=\"900\" fill=\"#E8603C\" font-family=\"sans-serif\" transform=\"rotate(-14 14 44)\">ㅋ</text><ellipse cx=\"82\" cy=\"178\" rx=\"12\" ry=\"7\" fill=\"#2E9BD8\" stroke=\"#1C5F8A\" stroke-width=\"3\"/><ellipse cx=\"118\" cy=\"178\" rx=\"12\" ry=\"7\" fill=\"#2E9BD8\" stroke=\"#1C5F8A\" stroke-width=\"3\"/><path d=\"M100 20C118 52 166 86 166 124C166 160 136 176 100 176C64 176 34 160 34 124C34 86 82 52 100 20Z\" fill=\"url(#G)\" stroke=\"#1C5F8A\" stroke-width=\"4\" stroke-linejoin=\"round\"/><circle cx=\"140\" cy=\"140\" r=\"6\" fill=\"#fff\" opacity=\".55\"/><circle cx=\"152\" cy=\"122\" r=\"3.5\" fill=\"#fff\" opacity=\".55\"/><circle cx=\"58\" cy=\"146\" r=\"4\" fill=\"#fff\" opacity=\".5\"/><path d=\"M74 70q8-18 20-30\" stroke=\"#fff\" stroke-width=\"8\" fill=\"none\" stroke-linecap=\"round\" opacity=\".75\"/><ellipse cx=\"64\" cy=\"116\" rx=\"10\" ry=\"6\" fill=\"#FF6B8B\" opacity=\".45\"/><ellipse cx=\"136\" cy=\"116\" rx=\"10\" ry=\"6\" fill=\"#FF6B8B\" opacity=\".45\"/><path d=\"M71 94l10 5-10 5\" stroke=\"#2B1E16\" stroke-width=\"4.5\" fill=\"none\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M129 94l-10 5 10 5\" stroke=\"#2B1E16\" stroke-width=\"4.5\" fill=\"none\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M80 108q20 34 40 0z\" fill=\"#2B1E16\" stroke=\"#2B1E16\" stroke-width=\"3\" stroke-linejoin=\"round\"/><path d=\"M90 124q10 8 20 0q-10-7-20 0z\" fill=\"#FF7B7B\"/><ellipse cx=\"62\" cy=\"118\" rx=\"11\" ry=\"15\" transform=\"rotate(-20 62 118)\" fill=\"#7AD3FA\" stroke=\"#1C5F8A\" stroke-width=\"3.5\"/><ellipse cx=\"138\" cy=\"118\" rx=\"11\" ry=\"15\" transform=\"rotate(20 138 118)\" fill=\"#7AD3FA\" stroke=\"#1C5F8A\" stroke-width=\"3.5\"/></g><rect x=\"61.5\" y=\"166\" width=\"77\" height=\"30\" rx=\"15\" fill=\"#fff\" stroke=\"#1C5F8A\" stroke-width=\"3\"/><text x=\"100\" y=\"187\" text-anchor=\"middle\" font-size=\"18\" font-weight=\"800\" fill=\"#3E3550\" font-family=\"Apple SD Gothic Neo, Malgun Gothic, Noto Sans KR, sans-serif\">ㅋㅋㅋ</text></svg>"}, "go": {"name": "가자", "svg": "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 200 200\"><defs><linearGradient id=\"G\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"1\"><stop offset=\"0\" stop-color=\"#B8F0FF\"/><stop offset=\"1\" stop-color=\"#3FB2F0\"/></linearGradient></defs><g transform=\"translate(100 96) scale(0.8) rotate(0) translate(-100 -100)\"><ellipse cx=\"100\" cy=\"192\" rx=\"50\" ry=\"7\" fill=\"#000\" opacity=\".1\"/><path d=\"M184 44q8 10 4 22M190 36q14 16 6 36\" stroke=\"#7A3F12\" stroke-width=\"3\" fill=\"none\" stroke-linecap=\"round\" opacity=\".6\"/><ellipse cx=\"82\" cy=\"178\" rx=\"12\" ry=\"7\" fill=\"#2E9BD8\" stroke=\"#1C5F8A\" stroke-width=\"3\"/><ellipse cx=\"118\" cy=\"178\" rx=\"12\" ry=\"7\" fill=\"#2E9BD8\" stroke=\"#1C5F8A\" stroke-width=\"3\"/><path d=\"M100 20C118 52 166 86 166 124C166 160 136 176 100 176C64 176 34 160 34 124C34 86 82 52 100 20Z\" fill=\"url(#G)\" stroke=\"#1C5F8A\" stroke-width=\"4\" stroke-linejoin=\"round\"/><circle cx=\"140\" cy=\"140\" r=\"6\" fill=\"#fff\" opacity=\".55\"/><circle cx=\"152\" cy=\"122\" r=\"3.5\" fill=\"#fff\" opacity=\".55\"/><circle cx=\"58\" cy=\"146\" r=\"4\" fill=\"#fff\" opacity=\".5\"/><path d=\"M74 70q8-18 20-30\" stroke=\"#fff\" stroke-width=\"8\" fill=\"none\" stroke-linecap=\"round\" opacity=\".75\"/><ellipse cx=\"64\" cy=\"116\" rx=\"10\" ry=\"6\" fill=\"#FF6B8B\" opacity=\".45\"/><ellipse cx=\"136\" cy=\"116\" rx=\"10\" ry=\"6\" fill=\"#FF6B8B\" opacity=\".45\"/><path d=\"M68 78l20 6M132 78l-20 6\" stroke=\"#2B1E16\" stroke-width=\"5\" stroke-linecap=\"round\"/><ellipse cx=\"80\" cy=\"96\" rx=\"7.5\" ry=\"9.0\" fill=\"#2B1E16\"/><circle cx=\"82.5\" cy=\"92.5\" r=\"3.0\" fill=\"#fff\"/><ellipse cx=\"120\" cy=\"96\" rx=\"7.5\" ry=\"9.0\" fill=\"#2B1E16\"/><circle cx=\"122.5\" cy=\"92.5\" r=\"3.0\" fill=\"#fff\"/><rect x=\"86\" y=\"110\" width=\"28\" height=\"13\" rx=\"5\" fill=\"#fff\" stroke=\"#2B1E16\" stroke-width=\"3.5\"/><path d=\"M95 110v13M105 110v13\" stroke=\"#2B1E16\" stroke-width=\"2.5\"/><ellipse cx=\"38\" cy=\"122\" rx=\"11\" ry=\"15\" transform=\"rotate(25 38 122)\" fill=\"#7AD3FA\" stroke=\"#1C5F8A\" stroke-width=\"3.5\"/><ellipse cx=\"166\" cy=\"66\" rx=\"11\" ry=\"15\" transform=\"rotate(-170 166 66)\" fill=\"#7AD3FA\" stroke=\"#1C5F8A\" stroke-width=\"3.5\"/><circle cx=\"168\" cy=\"48\" r=\"13\" fill=\"#7AD3FA\" stroke=\"#1C5F8A\" stroke-width=\"3.5\"/><path d=\"M160 46h14M161 52h12\" stroke=\"#1C5F8A\" stroke-width=\"2\"/></g><rect x=\"61.5\" y=\"166\" width=\"77\" height=\"30\" rx=\"15\" fill=\"#fff\" stroke=\"#1C5F8A\" stroke-width=\"3\"/><text x=\"100\" y=\"187\" text-anchor=\"middle\" font-size=\"18\" font-weight=\"800\" fill=\"#3E3550\" font-family=\"Apple SD Gothic Neo, Malgun Gothic, Noto Sans KR, sans-serif\">가자!</text></svg>"}, "party": {"name": "축하", "svg": "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 200 200\"><defs><linearGradient id=\"G\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"1\"><stop offset=\"0\" stop-color=\"#B8F0FF\"/><stop offset=\"1\" stop-color=\"#3FB2F0\"/></linearGradient></defs><g transform=\"translate(100 96) scale(0.8) rotate(0) translate(-100 -100)\"><ellipse cx=\"100\" cy=\"192\" rx=\"50\" ry=\"7\" fill=\"#000\" opacity=\".1\"/><rect x=\"24\" y=\"30\" width=\"8\" height=\"14\" rx=\"2\" fill=\"#5AB8FF\" transform=\"rotate(-20 28 37)\"/><rect x=\"168\" y=\"24\" width=\"8\" height=\"14\" rx=\"2\" fill=\"#6DBE45\" transform=\"rotate(25 172 31)\"/><circle cx=\"182\" cy=\"66\" r=\"5\" fill=\"#FF4D6D\"/><circle cx=\"18\" cy=\"76\" r=\"5\" fill=\"#FFD84D\"/><rect x=\"150\" y=\"10\" width=\"7\" height=\"12\" rx=\"2\" fill=\"#FF8FA3\" transform=\"rotate(40 153 16)\"/><ellipse cx=\"82\" cy=\"178\" rx=\"12\" ry=\"7\" fill=\"#2E9BD8\" stroke=\"#1C5F8A\" stroke-width=\"3\"/><ellipse cx=\"118\" cy=\"178\" rx=\"12\" ry=\"7\" fill=\"#2E9BD8\" stroke=\"#1C5F8A\" stroke-width=\"3\"/><path d=\"M100 20C118 52 166 86 166 124C166 160 136 176 100 176C64 176 34 160 34 124C34 86 82 52 100 20Z\" fill=\"url(#G)\" stroke=\"#1C5F8A\" stroke-width=\"4\" stroke-linejoin=\"round\"/><circle cx=\"140\" cy=\"140\" r=\"6\" fill=\"#fff\" opacity=\".55\"/><circle cx=\"152\" cy=\"122\" r=\"3.5\" fill=\"#fff\" opacity=\".55\"/><circle cx=\"58\" cy=\"146\" r=\"4\" fill=\"#fff\" opacity=\".5\"/><path d=\"M74 70q8-18 20-30\" stroke=\"#fff\" stroke-width=\"8\" fill=\"none\" stroke-linecap=\"round\" opacity=\".75\"/><ellipse cx=\"64\" cy=\"116\" rx=\"10\" ry=\"6\" fill=\"#FF6B8B\" opacity=\".45\"/><ellipse cx=\"136\" cy=\"116\" rx=\"10\" ry=\"6\" fill=\"#FF6B8B\" opacity=\".45\"/><path d=\"M71 98 q9 -10 18 0\" stroke=\"#2B1E16\" stroke-width=\"4.5\" fill=\"none\" stroke-linecap=\"round\"/><path d=\"M111 98 q9 -10 18 0\" stroke=\"#2B1E16\" stroke-width=\"4.5\" fill=\"none\" stroke-linecap=\"round\"/><path d=\"M86 110q14 22 28 0z\" fill=\"#2B1E16\" stroke=\"#2B1E16\" stroke-width=\"3\" stroke-linejoin=\"round\"/><path d=\"M93 120q7 6 14 0q-7-5-14 0z\" fill=\"#FF7B7B\"/><path d=\"M100 2l22 44h-44z\" fill=\"#FF6FA0\" stroke=\"#7A2F4A\" stroke-width=\"3\" stroke-linejoin=\"round\"/><path d=\"M90 26l20 0M84 38l32 0\" stroke=\"#FFE066\" stroke-width=\"4\"/><circle cx=\"100\" cy=\"4\" r=\"6\" fill=\"#FFE066\" stroke=\"#7A2F4A\" stroke-width=\"2.5\"/><ellipse cx=\"30\" cy=\"64\" rx=\"11\" ry=\"15\" transform=\"rotate(160 30 64)\" fill=\"#7AD3FA\" stroke=\"#1C5F8A\" stroke-width=\"3.5\"/><ellipse cx=\"170\" cy=\"64\" rx=\"11\" ry=\"15\" transform=\"rotate(-160 170 64)\" fill=\"#7AD3FA\" stroke=\"#1C5F8A\" stroke-width=\"3.5\"/></g><rect x=\"61.5\" y=\"166\" width=\"77\" height=\"30\" rx=\"15\" fill=\"#fff\" stroke=\"#1C5F8A\" stroke-width=\"3\"/><text x=\"100\" y=\"187\" text-anchor=\"middle\" font-size=\"18\" font-weight=\"800\" fill=\"#3E3550\" font-family=\"Apple SD Gothic Neo, Malgun Gothic, Noto Sans KR, sans-serif\">축하해</text></svg>"}, "thanks": {"name": "땡큐", "svg": "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 200 200\"><defs><linearGradient id=\"G\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"1\"><stop offset=\"0\" stop-color=\"#B8F0FF\"/><stop offset=\"1\" stop-color=\"#3FB2F0\"/></linearGradient></defs><g transform=\"translate(100 96) scale(0.8) rotate(-10) translate(-100 -100)\"><ellipse cx=\"100\" cy=\"192\" rx=\"50\" ry=\"7\" fill=\"#000\" opacity=\".1\"/><path d=\"M172 40c-6-6-16 0-10 8l10 10 10-10c6-8-4-14-10-8z\" fill=\"#FF4D6D\"/><path d=\"M28 60c-4-4-11 0-7 5l7 7 7-7c4-5-3-9-7-5z\" fill=\"#FF8FA3\"/><ellipse cx=\"82\" cy=\"178\" rx=\"12\" ry=\"7\" fill=\"#2E9BD8\" stroke=\"#1C5F8A\" stroke-width=\"3\"/><ellipse cx=\"118\" cy=\"178\" rx=\"12\" ry=\"7\" fill=\"#2E9BD8\" stroke=\"#1C5F8A\" stroke-width=\"3\"/><path d=\"M100 20C118 52 166 86 166 124C166 160 136 176 100 176C64 176 34 160 34 124C34 86 82 52 100 20Z\" fill=\"url(#G)\" stroke=\"#1C5F8A\" stroke-width=\"4\" stroke-linejoin=\"round\"/><circle cx=\"140\" cy=\"140\" r=\"6\" fill=\"#fff\" opacity=\".55\"/><circle cx=\"152\" cy=\"122\" r=\"3.5\" fill=\"#fff\" opacity=\".55\"/><circle cx=\"58\" cy=\"146\" r=\"4\" fill=\"#fff\" opacity=\".5\"/><path d=\"M74 70q8-18 20-30\" stroke=\"#fff\" stroke-width=\"8\" fill=\"none\" stroke-linecap=\"round\" opacity=\".75\"/><ellipse cx=\"64\" cy=\"116\" rx=\"10\" ry=\"6\" fill=\"#FF6B8B\" opacity=\".45\"/><ellipse cx=\"136\" cy=\"116\" rx=\"10\" ry=\"6\" fill=\"#FF6B8B\" opacity=\".45\"/><path d=\"M71 98 q9 -10 18 0\" stroke=\"#2B1E16\" stroke-width=\"4.5\" fill=\"none\" stroke-linecap=\"round\"/><path d=\"M111 98 q9 -10 18 0\" stroke=\"#2B1E16\" stroke-width=\"4.5\" fill=\"none\" stroke-linecap=\"round\"/><path d=\"M90 112q5 6 10 0q5 6 10 0\" stroke=\"#2B1E16\" stroke-width=\"3.5\" fill=\"none\" stroke-linecap=\"round\"/><ellipse cx=\"88\" cy=\"150\" rx=\"11\" ry=\"15\" transform=\"rotate(40 88 150)\" fill=\"#7AD3FA\" stroke=\"#1C5F8A\" stroke-width=\"3.5\"/><ellipse cx=\"112\" cy=\"150\" rx=\"11\" ry=\"15\" transform=\"rotate(-40 112 150)\" fill=\"#7AD3FA\" stroke=\"#1C5F8A\" stroke-width=\"3.5\"/></g><rect x=\"71.0\" y=\"166\" width=\"58\" height=\"30\" rx=\"15\" fill=\"#fff\" stroke=\"#1C5F8A\" stroke-width=\"3\"/><text x=\"100\" y=\"187\" text-anchor=\"middle\" font-size=\"18\" font-weight=\"800\" fill=\"#3E3550\" font-family=\"Apple SD Gothic Neo, Malgun Gothic, Noto Sans KR, sans-serif\">땡큐</text></svg>"}, "love": {"name": "러브", "svg": "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 200 200\"><defs><linearGradient id=\"G\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"1\"><stop offset=\"0\" stop-color=\"#B8F0FF\"/><stop offset=\"1\" stop-color=\"#3FB2F0\"/></linearGradient></defs><g transform=\"translate(100 96) scale(0.8) rotate(0) translate(-100 -100)\"><ellipse cx=\"100\" cy=\"192\" rx=\"50\" ry=\"7\" fill=\"#000\" opacity=\".1\"/><ellipse cx=\"82\" cy=\"178\" rx=\"12\" ry=\"7\" fill=\"#2E9BD8\" stroke=\"#1C5F8A\" stroke-width=\"3\"/><ellipse cx=\"118\" cy=\"178\" rx=\"12\" ry=\"7\" fill=\"#2E9BD8\" stroke=\"#1C5F8A\" stroke-width=\"3\"/><path d=\"M100 20C118 52 166 86 166 124C166 160 136 176 100 176C64 176 34 160 34 124C34 86 82 52 100 20Z\" fill=\"url(#G)\" stroke=\"#1C5F8A\" stroke-width=\"4\" stroke-linejoin=\"round\"/><circle cx=\"140\" cy=\"140\" r=\"6\" fill=\"#fff\" opacity=\".55\"/><circle cx=\"152\" cy=\"122\" r=\"3.5\" fill=\"#fff\" opacity=\".55\"/><circle cx=\"58\" cy=\"146\" r=\"4\" fill=\"#fff\" opacity=\".5\"/><path d=\"M74 70q8-18 20-30\" stroke=\"#fff\" stroke-width=\"8\" fill=\"none\" stroke-linecap=\"round\" opacity=\".75\"/><ellipse cx=\"64\" cy=\"116\" rx=\"10\" ry=\"6\" fill=\"#FF6B8B\" opacity=\".45\"/><ellipse cx=\"136\" cy=\"116\" rx=\"10\" ry=\"6\" fill=\"#FF6B8B\" opacity=\".45\"/><path d=\"M80 105 C66 95 71 83 80 91 C89 83 94 95 80 105z\" fill=\"#FF4D6D\" stroke=\"#B3123A\" stroke-width=\"2\"/><path d=\"M120 105 C106 95 111 83 120 91 C129 83 134 95 120 105z\" fill=\"#FF4D6D\" stroke=\"#B3123A\" stroke-width=\"2\"/><path d=\"M86 110q14 22 28 0z\" fill=\"#2B1E16\" stroke=\"#2B1E16\" stroke-width=\"3\" stroke-linejoin=\"round\"/><path d=\"M93 120q7 6 14 0q-7-5-14 0z\" fill=\"#FF7B7B\"/><path d=\"M100 176c-24-14-36-26-36-40 0-11 9-18 19-18 8 0 14 5 17 11 3-6 9-11 17-11 10 0 19 7 19 18 0 14-12 26-36 40z\" fill=\"#FF4D6D\" stroke=\"#B3123A\" stroke-width=\"3.5\"/><ellipse cx=\"84\" cy=\"132\" rx=\"6\" ry=\"4\" fill=\"#fff\" opacity=\".6\" transform=\"rotate(-30 84 132)\"/><ellipse cx=\"58\" cy=\"146\" rx=\"11\" ry=\"15\" transform=\"rotate(50 58 146)\" fill=\"#7AD3FA\" stroke=\"#1C5F8A\" stroke-width=\"3.5\"/><ellipse cx=\"142\" cy=\"146\" rx=\"11\" ry=\"15\" transform=\"rotate(-50 142 146)\" fill=\"#7AD3FA\" stroke=\"#1C5F8A\" stroke-width=\"3.5\"/></g><rect x=\"71.0\" y=\"166\" width=\"58\" height=\"30\" rx=\"15\" fill=\"#fff\" stroke=\"#1C5F8A\" stroke-width=\"3\"/><text x=\"100\" y=\"187\" text-anchor=\"middle\" font-size=\"18\" font-weight=\"800\" fill=\"#3E3550\" font-family=\"Apple SD Gothic Neo, Malgun Gothic, Noto Sans KR, sans-serif\">러브</text></svg>"}, "wow": {"name": "헉", "svg": "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 200 200\"><defs><linearGradient id=\"G\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"1\"><stop offset=\"0\" stop-color=\"#B8F0FF\"/><stop offset=\"1\" stop-color=\"#3FB2F0\"/></linearGradient></defs><g transform=\"translate(100 96) scale(0.8) rotate(0) translate(-100 -100)\"><ellipse cx=\"100\" cy=\"192\" rx=\"50\" ry=\"7\" fill=\"#000\" opacity=\".1\"/><path d=\"M30 46l14 12M22 74l16 4M178 46l-14 12M186 74l-16 4\" stroke=\"#7A3F12\" stroke-width=\"4\" stroke-linecap=\"round\"/><text x=\"150\" y=\"40\" font-size=\"30\" font-weight=\"900\" fill=\"#E8603C\" font-family=\"sans-serif\">!</text><ellipse cx=\"82\" cy=\"178\" rx=\"12\" ry=\"7\" fill=\"#2E9BD8\" stroke=\"#1C5F8A\" stroke-width=\"3\"/><ellipse cx=\"118\" cy=\"178\" rx=\"12\" ry=\"7\" fill=\"#2E9BD8\" stroke=\"#1C5F8A\" stroke-width=\"3\"/><path d=\"M100 20C118 52 166 86 166 124C166 160 136 176 100 176C64 176 34 160 34 124C34 86 82 52 100 20Z\" fill=\"url(#G)\" stroke=\"#1C5F8A\" stroke-width=\"4\" stroke-linejoin=\"round\"/><circle cx=\"140\" cy=\"140\" r=\"6\" fill=\"#fff\" opacity=\".55\"/><circle cx=\"152\" cy=\"122\" r=\"3.5\" fill=\"#fff\" opacity=\".55\"/><circle cx=\"58\" cy=\"146\" r=\"4\" fill=\"#fff\" opacity=\".5\"/><path d=\"M74 70q8-18 20-30\" stroke=\"#fff\" stroke-width=\"8\" fill=\"none\" stroke-linecap=\"round\" opacity=\".75\"/><ellipse cx=\"64\" cy=\"116\" rx=\"10\" ry=\"6\" fill=\"#FF6B8B\" opacity=\".45\"/><ellipse cx=\"136\" cy=\"116\" rx=\"10\" ry=\"6\" fill=\"#FF6B8B\" opacity=\".45\"/><circle cx=\"80\" cy=\"96\" r=\"12\" fill=\"#fff\" stroke=\"#2B1E16\" stroke-width=\"3\"/><circle cx=\"80\" cy=\"97\" r=\"4.5\" fill=\"#2B1E16\"/><circle cx=\"120\" cy=\"96\" r=\"12\" fill=\"#fff\" stroke=\"#2B1E16\" stroke-width=\"3\"/><circle cx=\"120\" cy=\"97\" r=\"4.5\" fill=\"#2B1E16\"/><ellipse cx=\"100\" cy=\"118\" rx=\"8\" ry=\"10\" fill=\"#2B1E16\"/><ellipse cx=\"30\" cy=\"64\" rx=\"11\" ry=\"15\" transform=\"rotate(160 30 64)\" fill=\"#7AD3FA\" stroke=\"#1C5F8A\" stroke-width=\"3.5\"/><ellipse cx=\"170\" cy=\"64\" rx=\"11\" ry=\"15\" transform=\"rotate(-160 170 64)\" fill=\"#7AD3FA\" stroke=\"#1C5F8A\" stroke-width=\"3.5\"/></g><rect x=\"71.0\" y=\"166\" width=\"58\" height=\"30\" rx=\"15\" fill=\"#fff\" stroke=\"#1C5F8A\" stroke-width=\"3\"/><text x=\"100\" y=\"187\" text-anchor=\"middle\" font-size=\"18\" font-weight=\"800\" fill=\"#3E3550\" font-family=\"Apple SD Gothic Neo, Malgun Gothic, Noto Sans KR, sans-serif\">헉!</text></svg>"}, "angry": {"name": "부글", "svg": "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 200 200\"><defs><linearGradient id=\"G\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"1\"><stop offset=\"0\" stop-color=\"#B8F0FF\"/><stop offset=\"1\" stop-color=\"#3FB2F0\"/></linearGradient></defs><g transform=\"translate(100 96) scale(0.8) rotate(0) translate(-100 -100)\"><ellipse cx=\"100\" cy=\"192\" rx=\"50\" ry=\"7\" fill=\"#000\" opacity=\".1\"/><path d=\"M40 40q-10-8 0-16q10-8 0-16\" stroke=\"#C9C9C9\" stroke-width=\"6\" fill=\"none\" stroke-linecap=\"round\"/><path d=\"M160 40q10-8 0-16q-10-8 0-16\" stroke=\"#C9C9C9\" stroke-width=\"6\" fill=\"none\" stroke-linecap=\"round\"/><ellipse cx=\"82\" cy=\"178\" rx=\"12\" ry=\"7\" fill=\"#2E9BD8\" stroke=\"#1C5F8A\" stroke-width=\"3\"/><ellipse cx=\"118\" cy=\"178\" rx=\"12\" ry=\"7\" fill=\"#2E9BD8\" stroke=\"#1C5F8A\" stroke-width=\"3\"/><path d=\"M100 20C118 52 166 86 166 124C166 160 136 176 100 176C64 176 34 160 34 124C34 86 82 52 100 20Z\" fill=\"url(#G)\" stroke=\"#1C5F8A\" stroke-width=\"4\" stroke-linejoin=\"round\"/><circle cx=\"140\" cy=\"140\" r=\"6\" fill=\"#fff\" opacity=\".55\"/><circle cx=\"152\" cy=\"122\" r=\"3.5\" fill=\"#fff\" opacity=\".55\"/><circle cx=\"58\" cy=\"146\" r=\"4\" fill=\"#fff\" opacity=\".5\"/><path d=\"M74 70q8-18 20-30\" stroke=\"#fff\" stroke-width=\"8\" fill=\"none\" stroke-linecap=\"round\" opacity=\".75\"/><ellipse cx=\"64\" cy=\"116\" rx=\"10\" ry=\"6\" fill=\"#FF6B8B\" opacity=\".45\"/><ellipse cx=\"136\" cy=\"116\" rx=\"10\" ry=\"6\" fill=\"#FF6B8B\" opacity=\".45\"/><path d=\"M68 80l20 8M132 80l-20 8\" stroke=\"#2B1E16\" stroke-width=\"5\" stroke-linecap=\"round\"/><ellipse cx=\"80\" cy=\"96\" rx=\"7.5\" ry=\"9.0\" fill=\"#2B1E16\"/><circle cx=\"82.5\" cy=\"92.5\" r=\"3.0\" fill=\"#fff\"/><ellipse cx=\"120\" cy=\"96\" rx=\"7.5\" ry=\"9.0\" fill=\"#2B1E16\"/><circle cx=\"122.5\" cy=\"92.5\" r=\"3.0\" fill=\"#fff\"/><rect x=\"86\" y=\"110\" width=\"28\" height=\"13\" rx=\"5\" fill=\"#fff\" stroke=\"#2B1E16\" stroke-width=\"3.5\"/><path d=\"M95 110v13M105 110v13\" stroke=\"#2B1E16\" stroke-width=\"2.5\"/><ellipse cx=\"38\" cy=\"122\" rx=\"11\" ry=\"15\" transform=\"rotate(25 38 122)\" fill=\"#7AD3FA\" stroke=\"#1C5F8A\" stroke-width=\"3.5\"/><ellipse cx=\"162\" cy=\"122\" rx=\"11\" ry=\"15\" transform=\"rotate(-25 162 122)\" fill=\"#7AD3FA\" stroke=\"#1C5F8A\" stroke-width=\"3.5\"/></g><rect x=\"52.0\" y=\"166\" width=\"96\" height=\"30\" rx=\"15\" fill=\"#fff\" stroke=\"#1C5F8A\" stroke-width=\"3\"/><text x=\"100\" y=\"187\" text-anchor=\"middle\" font-size=\"18\" font-weight=\"800\" fill=\"#3E3550\" font-family=\"Apple SD Gothic Neo, Malgun Gothic, Noto Sans KR, sans-serif\">부글부글</text></svg>"}, "sad": {"name": "흑흑", "svg": "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 200 200\"><defs><linearGradient id=\"G\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"1\"><stop offset=\"0\" stop-color=\"#B8F0FF\"/><stop offset=\"1\" stop-color=\"#3FB2F0\"/></linearGradient></defs><g transform=\"translate(100 96) scale(0.8) rotate(0) translate(-100 -100)\"><ellipse cx=\"100\" cy=\"192\" rx=\"50\" ry=\"7\" fill=\"#000\" opacity=\".1\"/><ellipse cx=\"100\" cy=\"186\" rx=\"60\" ry=\"8\" fill=\"#7CC8FF\" opacity=\".55\"/><ellipse cx=\"82\" cy=\"178\" rx=\"12\" ry=\"7\" fill=\"#2E9BD8\" stroke=\"#1C5F8A\" stroke-width=\"3\"/><ellipse cx=\"118\" cy=\"178\" rx=\"12\" ry=\"7\" fill=\"#2E9BD8\" stroke=\"#1C5F8A\" stroke-width=\"3\"/><path d=\"M100 20C118 52 166 86 166 124C166 160 136 176 100 176C64 176 34 160 34 124C34 86 82 52 100 20Z\" fill=\"url(#G)\" stroke=\"#1C5F8A\" stroke-width=\"4\" stroke-linejoin=\"round\"/><circle cx=\"140\" cy=\"140\" r=\"6\" fill=\"#fff\" opacity=\".55\"/><circle cx=\"152\" cy=\"122\" r=\"3.5\" fill=\"#fff\" opacity=\".55\"/><circle cx=\"58\" cy=\"146\" r=\"4\" fill=\"#fff\" opacity=\".5\"/><path d=\"M74 70q8-18 20-30\" stroke=\"#fff\" stroke-width=\"8\" fill=\"none\" stroke-linecap=\"round\" opacity=\".75\"/><ellipse cx=\"64\" cy=\"116\" rx=\"10\" ry=\"6\" fill=\"#FF6B8B\" opacity=\".45\"/><ellipse cx=\"136\" cy=\"116\" rx=\"10\" ry=\"6\" fill=\"#FF6B8B\" opacity=\".45\"/><path d=\"M70 84l18-6M130 84l-18-6\" stroke=\"#2B1E16\" stroke-width=\"4.5\" stroke-linecap=\"round\"/><path d=\"M71 94 q9 8 18 0\" stroke=\"#2B1E16\" stroke-width=\"4.5\" fill=\"none\" stroke-linecap=\"round\"/><path d=\"M111 94 q9 8 18 0\" stroke=\"#2B1E16\" stroke-width=\"4.5\" fill=\"none\" stroke-linecap=\"round\"/><path d=\"M73 100q-2 26 4 40\" stroke=\"#5AB8FF\" stroke-width=\"7\" fill=\"none\" stroke-linecap=\"round\" opacity=\".85\"/><path d=\"M127 100q2 26-4 40\" stroke=\"#5AB8FF\" stroke-width=\"7\" fill=\"none\" stroke-linecap=\"round\" opacity=\".85\"/><path d=\"M86 118q4-5 7 0t7 0 7 0 7 0\" stroke=\"#2B1E16\" stroke-width=\"3.5\" fill=\"none\" stroke-linecap=\"round\"/><ellipse cx=\"38\" cy=\"122\" rx=\"11\" ry=\"15\" transform=\"rotate(25 38 122)\" fill=\"#7AD3FA\" stroke=\"#1C5F8A\" stroke-width=\"3.5\"/><ellipse cx=\"162\" cy=\"122\" rx=\"11\" ry=\"15\" transform=\"rotate(-25 162 122)\" fill=\"#7AD3FA\" stroke=\"#1C5F8A\" stroke-width=\"3.5\"/></g><rect x=\"71.0\" y=\"166\" width=\"58\" height=\"30\" rx=\"15\" fill=\"#fff\" stroke=\"#1C5F8A\" stroke-width=\"3\"/><text x=\"100\" y=\"187\" text-anchor=\"middle\" font-size=\"18\" font-weight=\"800\" fill=\"#3E3550\" font-family=\"Apple SD Gothic Neo, Malgun Gothic, Noto Sans KR, sans-serif\">흑흑</text></svg>"}, "what": {"name": "뭐야", "svg": "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 200 200\"><defs><linearGradient id=\"G\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"1\"><stop offset=\"0\" stop-color=\"#B8F0FF\"/><stop offset=\"1\" stop-color=\"#3FB2F0\"/></linearGradient></defs><g transform=\"translate(100 96) scale(0.8) rotate(10) translate(-100 -100)\"><ellipse cx=\"100\" cy=\"192\" rx=\"50\" ry=\"7\" fill=\"#000\" opacity=\".1\"/><text x=\"150\" y=\"48\" font-size=\"38\" font-weight=\"900\" fill=\"#5A7BD9\" font-family=\"sans-serif\">?</text><ellipse cx=\"82\" cy=\"178\" rx=\"12\" ry=\"7\" fill=\"#2E9BD8\" stroke=\"#1C5F8A\" stroke-width=\"3\"/><ellipse cx=\"118\" cy=\"178\" rx=\"12\" ry=\"7\" fill=\"#2E9BD8\" stroke=\"#1C5F8A\" stroke-width=\"3\"/><path d=\"M100 20C118 52 166 86 166 124C166 160 136 176 100 176C64 176 34 160 34 124C34 86 82 52 100 20Z\" fill=\"url(#G)\" stroke=\"#1C5F8A\" stroke-width=\"4\" stroke-linejoin=\"round\"/><circle cx=\"140\" cy=\"140\" r=\"6\" fill=\"#fff\" opacity=\".55\"/><circle cx=\"152\" cy=\"122\" r=\"3.5\" fill=\"#fff\" opacity=\".55\"/><circle cx=\"58\" cy=\"146\" r=\"4\" fill=\"#fff\" opacity=\".5\"/><path d=\"M74 70q8-18 20-30\" stroke=\"#fff\" stroke-width=\"8\" fill=\"none\" stroke-linecap=\"round\" opacity=\".75\"/><ellipse cx=\"64\" cy=\"116\" rx=\"10\" ry=\"6\" fill=\"#FF6B8B\" opacity=\".45\"/><ellipse cx=\"136\" cy=\"116\" rx=\"10\" ry=\"6\" fill=\"#FF6B8B\" opacity=\".45\"/><path d=\"M70 82q10-8 20-2\" stroke=\"#2B1E16\" stroke-width=\"4.5\" fill=\"none\" stroke-linecap=\"round\"/><path d=\"M110 84h20\" stroke=\"#2B1E16\" stroke-width=\"4.5\" stroke-linecap=\"round\"/><ellipse cx=\"80\" cy=\"96\" rx=\"7.5\" ry=\"9.0\" fill=\"#2B1E16\"/><circle cx=\"82.5\" cy=\"92.5\" r=\"3.0\" fill=\"#fff\"/><ellipse cx=\"120\" cy=\"96\" rx=\"7.5\" ry=\"9.0\" fill=\"#2B1E16\"/><circle cx=\"122.5\" cy=\"92.5\" r=\"3.0\" fill=\"#fff\"/><path d=\"M93 116h14\" stroke=\"#2B1E16\" stroke-width=\"4\" stroke-linecap=\"round\"/><ellipse cx=\"38\" cy=\"122\" rx=\"11\" ry=\"15\" transform=\"rotate(25 38 122)\" fill=\"#7AD3FA\" stroke=\"#1C5F8A\" stroke-width=\"3.5\"/><ellipse cx=\"132\" cy=\"130\" rx=\"11\" ry=\"15\" transform=\"rotate(-50 132 130)\" fill=\"#7AD3FA\" stroke=\"#1C5F8A\" stroke-width=\"3.5\"/></g><rect x=\"61.5\" y=\"166\" width=\"77\" height=\"30\" rx=\"15\" fill=\"#fff\" stroke=\"#1C5F8A\" stroke-width=\"3\"/><text x=\"100\" y=\"187\" text-anchor=\"middle\" font-size=\"18\" font-weight=\"800\" fill=\"#3E3550\" font-family=\"Apple SD Gothic Neo, Malgun Gothic, Noto Sans KR, sans-serif\">뭐야?</text></svg>"}, "dizzy": {"name": "어질", "svg": "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 200 200\"><defs><linearGradient id=\"G\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"1\"><stop offset=\"0\" stop-color=\"#B8F0FF\"/><stop offset=\"1\" stop-color=\"#3FB2F0\"/></linearGradient></defs><g transform=\"translate(100 96) scale(0.8) rotate(-8) translate(-100 -100)\"><ellipse cx=\"100\" cy=\"192\" rx=\"50\" ry=\"7\" fill=\"#000\" opacity=\".1\"/><path d=\"M156 40q8 12 4 18q-8 2-8-8z\" fill=\"#7CC8FF\" stroke=\"#3B8FD1\" stroke-width=\"2\"/><ellipse cx=\"82\" cy=\"178\" rx=\"12\" ry=\"7\" fill=\"#2E9BD8\" stroke=\"#1C5F8A\" stroke-width=\"3\"/><ellipse cx=\"118\" cy=\"178\" rx=\"12\" ry=\"7\" fill=\"#2E9BD8\" stroke=\"#1C5F8A\" stroke-width=\"3\"/><path d=\"M100 20C118 52 166 86 166 124C166 160 136 176 100 176C64 176 34 160 34 124C34 86 82 52 100 20Z\" fill=\"url(#G)\" stroke=\"#1C5F8A\" stroke-width=\"4\" stroke-linejoin=\"round\"/><circle cx=\"140\" cy=\"140\" r=\"6\" fill=\"#fff\" opacity=\".55\"/><circle cx=\"152\" cy=\"122\" r=\"3.5\" fill=\"#fff\" opacity=\".55\"/><circle cx=\"58\" cy=\"146\" r=\"4\" fill=\"#fff\" opacity=\".5\"/><path d=\"M74 70q8-18 20-30\" stroke=\"#fff\" stroke-width=\"8\" fill=\"none\" stroke-linecap=\"round\" opacity=\".75\"/><ellipse cx=\"64\" cy=\"116\" rx=\"10\" ry=\"6\" fill=\"#FF6B8B\" opacity=\".45\"/><ellipse cx=\"136\" cy=\"116\" rx=\"10\" ry=\"6\" fill=\"#FF6B8B\" opacity=\".45\"/><path d=\"M80 96m-8 0a8 8 0 1 1 8 8a5 5 0 1 1 -5 -5\" stroke=\"#2B1E16\" stroke-width=\"3.5\" fill=\"none\" stroke-linecap=\"round\"/><path d=\"M120 96m-8 0a8 8 0 1 1 8 8a5 5 0 1 1 -5 -5\" stroke=\"#2B1E16\" stroke-width=\"3.5\" fill=\"none\" stroke-linecap=\"round\"/><path d=\"M86 118q4-5 7 0t7 0 7 0 7 0\" stroke=\"#2B1E16\" stroke-width=\"3.5\" fill=\"none\" stroke-linecap=\"round\"/><ellipse cx=\"38\" cy=\"122\" rx=\"11\" ry=\"15\" transform=\"rotate(25 38 122)\" fill=\"#7AD3FA\" stroke=\"#1C5F8A\" stroke-width=\"3.5\"/><ellipse cx=\"162\" cy=\"122\" rx=\"11\" ry=\"15\" transform=\"rotate(-25 162 122)\" fill=\"#7AD3FA\" stroke=\"#1C5F8A\" stroke-width=\"3.5\"/></g><rect x=\"61.5\" y=\"166\" width=\"77\" height=\"30\" rx=\"15\" fill=\"#fff\" stroke=\"#1C5F8A\" stroke-width=\"3\"/><text x=\"100\" y=\"187\" text-anchor=\"middle\" font-size=\"18\" font-weight=\"800\" fill=\"#3E3550\" font-family=\"Apple SD Gothic Neo, Malgun Gothic, Noto Sans KR, sans-serif\">어질…</text></svg>"}}},
  mungge: {"name": "뭉게", "items": {"hi": {"name": "안뇽", "svg": "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 200 200\"><defs><linearGradient id=\"G\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"1\"><stop offset=\"0\" stop-color=\"#FFFFFF\"/><stop offset=\"1\" stop-color=\"#D9D2F7\"/></linearGradient></defs><g transform=\"translate(100 96) scale(0.8) rotate(-6) translate(-100 -100)\"><ellipse cx=\"100\" cy=\"192\" rx=\"50\" ry=\"7\" fill=\"#000\" opacity=\".1\"/><path d=\"M176 30l4 10 10 4-10 4-4 10-4-10-10-4 10-4z\" fill=\"#FFD84D\"/><path d=\"M22 52l3 7 7 3-7 3-3 7-3-7-7-3 7-3z\" fill=\"#FFD84D\"/><circle cx=\"58\" cy=\"112\" r=\"34\" fill=\"#6A5BA8\" stroke=\"#6A5BA8\" stroke-width=\"8\"/><circle cx=\"100\" cy=\"78\" r=\"42\" fill=\"#6A5BA8\" stroke=\"#6A5BA8\" stroke-width=\"8\"/><circle cx=\"144\" cy=\"110\" r=\"34\" fill=\"#6A5BA8\" stroke=\"#6A5BA8\" stroke-width=\"8\"/><circle cx=\"78\" cy=\"142\" r=\"30\" fill=\"#6A5BA8\" stroke=\"#6A5BA8\" stroke-width=\"8\"/><circle cx=\"124\" cy=\"142\" r=\"30\" fill=\"#6A5BA8\" stroke=\"#6A5BA8\" stroke-width=\"8\"/><circle cx=\"100\" cy=\"122\" r=\"44\" fill=\"#6A5BA8\" stroke=\"#6A5BA8\" stroke-width=\"8\"/><circle cx=\"70\" cy=\"82\" r=\"24\" fill=\"#6A5BA8\" stroke=\"#6A5BA8\" stroke-width=\"8\"/><circle cx=\"132\" cy=\"84\" r=\"24\" fill=\"#6A5BA8\" stroke=\"#6A5BA8\" stroke-width=\"8\"/><circle cx=\"58\" cy=\"112\" r=\"34\" fill=\"url(#G)\"/><circle cx=\"100\" cy=\"78\" r=\"42\" fill=\"url(#G)\"/><circle cx=\"144\" cy=\"110\" r=\"34\" fill=\"url(#G)\"/><circle cx=\"78\" cy=\"142\" r=\"30\" fill=\"url(#G)\"/><circle cx=\"124\" cy=\"142\" r=\"30\" fill=\"url(#G)\"/><circle cx=\"100\" cy=\"122\" r=\"44\" fill=\"url(#G)\"/><circle cx=\"70\" cy=\"82\" r=\"24\" fill=\"url(#G)\"/><circle cx=\"132\" cy=\"84\" r=\"24\" fill=\"url(#G)\"/><ellipse cx=\"78\" cy=\"62\" rx=\"14\" ry=\"7\" transform=\"rotate(-20 78 62)\" fill=\"#fff\" opacity=\".9\"/><ellipse cx=\"64\" cy=\"116\" rx=\"10\" ry=\"6\" fill=\"#FF8FB0\" opacity=\".45\"/><ellipse cx=\"136\" cy=\"116\" rx=\"10\" ry=\"6\" fill=\"#FF8FB0\" opacity=\".45\"/><path d=\"M71 98 q9 -10 18 0\" stroke=\"#2B1E16\" stroke-width=\"4.5\" fill=\"none\" stroke-linecap=\"round\"/><path d=\"M111 98 q9 -10 18 0\" stroke=\"#2B1E16\" stroke-width=\"4.5\" fill=\"none\" stroke-linecap=\"round\"/><path d=\"M86 110q14 22 28 0z\" fill=\"#2B1E16\" stroke=\"#2B1E16\" stroke-width=\"3\" stroke-linejoin=\"round\"/><path d=\"M93 120q7 6 14 0q-7-5-14 0z\" fill=\"#FF7B7B\"/><ellipse cx=\"38\" cy=\"122\" rx=\"11\" ry=\"15\" transform=\"rotate(25 38 122)\" fill=\"#EEEAFE\" stroke=\"#6A5BA8\" stroke-width=\"3.5\"/><ellipse cx=\"166\" cy=\"66\" rx=\"11\" ry=\"15\" transform=\"rotate(-160 166 66)\" fill=\"#EEEAFE\" stroke=\"#6A5BA8\" stroke-width=\"3.5\"/></g><rect x=\"71.0\" y=\"166\" width=\"58\" height=\"30\" rx=\"15\" fill=\"#fff\" stroke=\"#6A5BA8\" stroke-width=\"3\"/><text x=\"100\" y=\"187\" text-anchor=\"middle\" font-size=\"18\" font-weight=\"800\" fill=\"#3E3550\" font-family=\"Apple SD Gothic Neo, Malgun Gothic, Noto Sans KR, sans-serif\">안뇽</text></svg>"}, "cozy": {"name": "포근", "svg": "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 200 200\"><defs><linearGradient id=\"G\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"1\"><stop offset=\"0\" stop-color=\"#FFFFFF\"/><stop offset=\"1\" stop-color=\"#D9D2F7\"/></linearGradient></defs><g transform=\"translate(100 96) scale(0.8) rotate(0) translate(-100 -100)\"><ellipse cx=\"100\" cy=\"192\" rx=\"50\" ry=\"7\" fill=\"#000\" opacity=\".1\"/><circle cx=\"58\" cy=\"112\" r=\"34\" fill=\"#6A5BA8\" stroke=\"#6A5BA8\" stroke-width=\"8\"/><circle cx=\"100\" cy=\"78\" r=\"42\" fill=\"#6A5BA8\" stroke=\"#6A5BA8\" stroke-width=\"8\"/><circle cx=\"144\" cy=\"110\" r=\"34\" fill=\"#6A5BA8\" stroke=\"#6A5BA8\" stroke-width=\"8\"/><circle cx=\"78\" cy=\"142\" r=\"30\" fill=\"#6A5BA8\" stroke=\"#6A5BA8\" stroke-width=\"8\"/><circle cx=\"124\" cy=\"142\" r=\"30\" fill=\"#6A5BA8\" stroke=\"#6A5BA8\" stroke-width=\"8\"/><circle cx=\"100\" cy=\"122\" r=\"44\" fill=\"#6A5BA8\" stroke=\"#6A5BA8\" stroke-width=\"8\"/><circle cx=\"70\" cy=\"82\" r=\"24\" fill=\"#6A5BA8\" stroke=\"#6A5BA8\" stroke-width=\"8\"/><circle cx=\"132\" cy=\"84\" r=\"24\" fill=\"#6A5BA8\" stroke=\"#6A5BA8\" stroke-width=\"8\"/><circle cx=\"58\" cy=\"112\" r=\"34\" fill=\"url(#G)\"/><circle cx=\"100\" cy=\"78\" r=\"42\" fill=\"url(#G)\"/><circle cx=\"144\" cy=\"110\" r=\"34\" fill=\"url(#G)\"/><circle cx=\"78\" cy=\"142\" r=\"30\" fill=\"url(#G)\"/><circle cx=\"124\" cy=\"142\" r=\"30\" fill=\"url(#G)\"/><circle cx=\"100\" cy=\"122\" r=\"44\" fill=\"url(#G)\"/><circle cx=\"70\" cy=\"82\" r=\"24\" fill=\"url(#G)\"/><circle cx=\"132\" cy=\"84\" r=\"24\" fill=\"url(#G)\"/><ellipse cx=\"78\" cy=\"62\" rx=\"14\" ry=\"7\" transform=\"rotate(-20 78 62)\" fill=\"#fff\" opacity=\".9\"/><ellipse cx=\"64\" cy=\"116\" rx=\"10\" ry=\"6\" fill=\"#FF8FB0\" opacity=\".45\"/><ellipse cx=\"136\" cy=\"116\" rx=\"10\" ry=\"6\" fill=\"#FF8FB0\" opacity=\".45\"/><path d=\"M71 98 q9 -10 18 0\" stroke=\"#2B1E16\" stroke-width=\"4.5\" fill=\"none\" stroke-linecap=\"round\"/><path d=\"M111 98 q9 -10 18 0\" stroke=\"#2B1E16\" stroke-width=\"4.5\" fill=\"none\" stroke-linecap=\"round\"/><path d=\"M90 112q5 6 10 0q5 6 10 0\" stroke=\"#2B1E16\" stroke-width=\"3.5\" fill=\"none\" stroke-linecap=\"round\"/><ellipse cx=\"66\" cy=\"114\" rx=\"14\" ry=\"8\" fill=\"#FF5E7E\" opacity=\".55\"/><ellipse cx=\"134\" cy=\"114\" rx=\"14\" ry=\"8\" fill=\"#FF5E7E\" opacity=\".55\"/><path d=\"M58 112l6-4M64 116l6-4M136 112l6-4M142 116l6-4\" stroke=\"#E0436A\" stroke-width=\"2\" stroke-linecap=\"round\"/><ellipse cx=\"58\" cy=\"146\" rx=\"11\" ry=\"15\" transform=\"rotate(50 58 146)\" fill=\"#EEEAFE\" stroke=\"#6A5BA8\" stroke-width=\"3.5\"/><ellipse cx=\"142\" cy=\"146\" rx=\"11\" ry=\"15\" transform=\"rotate(-50 142 146)\" fill=\"#EEEAFE\" stroke=\"#6A5BA8\" stroke-width=\"3.5\"/></g><rect x=\"61.5\" y=\"166\" width=\"77\" height=\"30\" rx=\"15\" fill=\"#fff\" stroke=\"#6A5BA8\" stroke-width=\"3\"/><text x=\"100\" y=\"187\" text-anchor=\"middle\" font-size=\"18\" font-weight=\"800\" fill=\"#3E3550\" font-family=\"Apple SD Gothic Neo, Malgun Gothic, Noto Sans KR, sans-serif\">포근~</text></svg>"}, "sunny": {"name": "맑음", "svg": "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 200 200\"><defs><linearGradient id=\"G\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"1\"><stop offset=\"0\" stop-color=\"#FFFFFF\"/><stop offset=\"1\" stop-color=\"#D9D2F7\"/></linearGradient></defs><g transform=\"translate(100 96) scale(0.8) rotate(0) translate(-100 -100)\"><ellipse cx=\"100\" cy=\"192\" rx=\"50\" ry=\"7\" fill=\"#000\" opacity=\".1\"/><path d=\"M176 30m0 -24v8\" stroke=\"#FFB800\" stroke-width=\"4\" stroke-linecap=\"round\" transform=\"rotate(0 176 30)\"/><path d=\"M176 30m0 -24v8\" stroke=\"#FFB800\" stroke-width=\"4\" stroke-linecap=\"round\" transform=\"rotate(45 176 30)\"/><path d=\"M176 30m0 -24v8\" stroke=\"#FFB800\" stroke-width=\"4\" stroke-linecap=\"round\" transform=\"rotate(90 176 30)\"/><path d=\"M176 30m0 -24v8\" stroke=\"#FFB800\" stroke-width=\"4\" stroke-linecap=\"round\" transform=\"rotate(135 176 30)\"/><path d=\"M176 30m0 -24v8\" stroke=\"#FFB800\" stroke-width=\"4\" stroke-linecap=\"round\" transform=\"rotate(180 176 30)\"/><path d=\"M176 30m0 -24v8\" stroke=\"#FFB800\" stroke-width=\"4\" stroke-linecap=\"round\" transform=\"rotate(225 176 30)\"/><path d=\"M176 30m0 -24v8\" stroke=\"#FFB800\" stroke-width=\"4\" stroke-linecap=\"round\" transform=\"rotate(270 176 30)\"/><path d=\"M176 30m0 -24v8\" stroke=\"#FFB800\" stroke-width=\"4\" stroke-linecap=\"round\" transform=\"rotate(315 176 30)\"/><circle cx=\"176\" cy=\"30\" r=\"12\" fill=\"#FFD84D\" stroke=\"#E89B00\" stroke-width=\"3\"/><circle cx=\"58\" cy=\"112\" r=\"34\" fill=\"#6A5BA8\" stroke=\"#6A5BA8\" stroke-width=\"8\"/><circle cx=\"100\" cy=\"78\" r=\"42\" fill=\"#6A5BA8\" stroke=\"#6A5BA8\" stroke-width=\"8\"/><circle cx=\"144\" cy=\"110\" r=\"34\" fill=\"#6A5BA8\" stroke=\"#6A5BA8\" stroke-width=\"8\"/><circle cx=\"78\" cy=\"142\" r=\"30\" fill=\"#6A5BA8\" stroke=\"#6A5BA8\" stroke-width=\"8\"/><circle cx=\"124\" cy=\"142\" r=\"30\" fill=\"#6A5BA8\" stroke=\"#6A5BA8\" stroke-width=\"8\"/><circle cx=\"100\" cy=\"122\" r=\"44\" fill=\"#6A5BA8\" stroke=\"#6A5BA8\" stroke-width=\"8\"/><circle cx=\"70\" cy=\"82\" r=\"24\" fill=\"#6A5BA8\" stroke=\"#6A5BA8\" stroke-width=\"8\"/><circle cx=\"132\" cy=\"84\" r=\"24\" fill=\"#6A5BA8\" stroke=\"#6A5BA8\" stroke-width=\"8\"/><circle cx=\"58\" cy=\"112\" r=\"34\" fill=\"url(#G)\"/><circle cx=\"100\" cy=\"78\" r=\"42\" fill=\"url(#G)\"/><circle cx=\"144\" cy=\"110\" r=\"34\" fill=\"url(#G)\"/><circle cx=\"78\" cy=\"142\" r=\"30\" fill=\"url(#G)\"/><circle cx=\"124\" cy=\"142\" r=\"30\" fill=\"url(#G)\"/><circle cx=\"100\" cy=\"122\" r=\"44\" fill=\"url(#G)\"/><circle cx=\"70\" cy=\"82\" r=\"24\" fill=\"url(#G)\"/><circle cx=\"132\" cy=\"84\" r=\"24\" fill=\"url(#G)\"/><ellipse cx=\"78\" cy=\"62\" rx=\"14\" ry=\"7\" transform=\"rotate(-20 78 62)\" fill=\"#fff\" opacity=\".9\"/><ellipse cx=\"64\" cy=\"116\" rx=\"10\" ry=\"6\" fill=\"#FF8FB0\" opacity=\".45\"/><ellipse cx=\"136\" cy=\"116\" rx=\"10\" ry=\"6\" fill=\"#FF8FB0\" opacity=\".45\"/><path d=\"M80 85l3 8 8 3-8 3-3 8-3-8-8-3 8-3z\" fill=\"#2B1E16\"/><circle cx=\"80\" cy=\"96\" r=\"2\" fill=\"#fff\"/><path d=\"M120 85l3 8 8 3-8 3-3 8-3-8-8-3 8-3z\" fill=\"#2B1E16\"/><circle cx=\"120\" cy=\"96\" r=\"2\" fill=\"#fff\"/><path d=\"M80 108q20 34 40 0z\" fill=\"#2B1E16\" stroke=\"#2B1E16\" stroke-width=\"3\" stroke-linejoin=\"round\"/><path d=\"M90 124q10 8 20 0q-10-7-20 0z\" fill=\"#FF7B7B\"/><ellipse cx=\"30\" cy=\"64\" rx=\"11\" ry=\"15\" transform=\"rotate(160 30 64)\" fill=\"#EEEAFE\" stroke=\"#6A5BA8\" stroke-width=\"3.5\"/><ellipse cx=\"170\" cy=\"64\" rx=\"11\" ry=\"15\" transform=\"rotate(-160 170 64)\" fill=\"#EEEAFE\" stroke=\"#6A5BA8\" stroke-width=\"3.5\"/></g><rect x=\"61.5\" y=\"166\" width=\"77\" height=\"30\" rx=\"15\" fill=\"#fff\" stroke=\"#6A5BA8\" stroke-width=\"3\"/><text x=\"100\" y=\"187\" text-anchor=\"middle\" font-size=\"18\" font-weight=\"800\" fill=\"#3E3550\" font-family=\"Apple SD Gothic Neo, Malgun Gothic, Noto Sans KR, sans-serif\">맑음!</text></svg>"}, "rain": {"name": "우울", "svg": "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 200 200\"><defs><linearGradient id=\"G\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"1\"><stop offset=\"0\" stop-color=\"#FFFFFF\"/><stop offset=\"1\" stop-color=\"#D9D2F7\"/></linearGradient></defs><g transform=\"translate(100 96) scale(0.8) rotate(0) translate(-100 -100)\"><ellipse cx=\"100\" cy=\"192\" rx=\"50\" ry=\"7\" fill=\"#000\" opacity=\".1\"/><g transform=\"translate(104 2) scale(0.5)\"><path d=\"M40 30h120q16 0 16 -14q0-14-16-14q-6-14-24-12q-10-12-28-6q-16-8-30 4q-20-4-26 10q-16 0-16 14q0 18 4 18z\" fill=\"#B9C3D6\" opacity=\".95\"/><path d=\"M60 44l-4 12M90 46l-4 12M120 44l-4 12M150 46l-4 12\" stroke=\"#5AB8FF\" stroke-width=\"5\" stroke-linecap=\"round\"/></g><circle cx=\"58\" cy=\"112\" r=\"34\" fill=\"#6A5BA8\" stroke=\"#6A5BA8\" stroke-width=\"8\"/><circle cx=\"100\" cy=\"78\" r=\"42\" fill=\"#6A5BA8\" stroke=\"#6A5BA8\" stroke-width=\"8\"/><circle cx=\"144\" cy=\"110\" r=\"34\" fill=\"#6A5BA8\" stroke=\"#6A5BA8\" stroke-width=\"8\"/><circle cx=\"78\" cy=\"142\" r=\"30\" fill=\"#6A5BA8\" stroke=\"#6A5BA8\" stroke-width=\"8\"/><circle cx=\"124\" cy=\"142\" r=\"30\" fill=\"#6A5BA8\" stroke=\"#6A5BA8\" stroke-width=\"8\"/><circle cx=\"100\" cy=\"122\" r=\"44\" fill=\"#6A5BA8\" stroke=\"#6A5BA8\" stroke-width=\"8\"/><circle cx=\"70\" cy=\"82\" r=\"24\" fill=\"#6A5BA8\" stroke=\"#6A5BA8\" stroke-width=\"8\"/><circle cx=\"132\" cy=\"84\" r=\"24\" fill=\"#6A5BA8\" stroke=\"#6A5BA8\" stroke-width=\"8\"/><circle cx=\"58\" cy=\"112\" r=\"34\" fill=\"url(#G)\"/><circle cx=\"100\" cy=\"78\" r=\"42\" fill=\"url(#G)\"/><circle cx=\"144\" cy=\"110\" r=\"34\" fill=\"url(#G)\"/><circle cx=\"78\" cy=\"142\" r=\"30\" fill=\"url(#G)\"/><circle cx=\"124\" cy=\"142\" r=\"30\" fill=\"url(#G)\"/><circle cx=\"100\" cy=\"122\" r=\"44\" fill=\"url(#G)\"/><circle cx=\"70\" cy=\"82\" r=\"24\" fill=\"url(#G)\"/><circle cx=\"132\" cy=\"84\" r=\"24\" fill=\"url(#G)\"/><ellipse cx=\"78\" cy=\"62\" rx=\"14\" ry=\"7\" transform=\"rotate(-20 78 62)\" fill=\"#fff\" opacity=\".9\"/><ellipse cx=\"64\" cy=\"116\" rx=\"10\" ry=\"6\" fill=\"#FF8FB0\" opacity=\".45\"/><ellipse cx=\"136\" cy=\"116\" rx=\"10\" ry=\"6\" fill=\"#FF8FB0\" opacity=\".45\"/><path d=\"M70 84l18-6M130 84l-18-6\" stroke=\"#2B1E16\" stroke-width=\"4.5\" stroke-linecap=\"round\"/><path d=\"M71 94 q9 8 18 0\" stroke=\"#2B1E16\" stroke-width=\"4.5\" fill=\"none\" stroke-linecap=\"round\"/><path d=\"M111 94 q9 8 18 0\" stroke=\"#2B1E16\" stroke-width=\"4.5\" fill=\"none\" stroke-linecap=\"round\"/><path d=\"M73 100q-2 26 4 40\" stroke=\"#5AB8FF\" stroke-width=\"7\" fill=\"none\" stroke-linecap=\"round\" opacity=\".85\"/><path d=\"M127 100q2 26-4 40\" stroke=\"#5AB8FF\" stroke-width=\"7\" fill=\"none\" stroke-linecap=\"round\" opacity=\".85\"/><path d=\"M90 120q10-10 20 0\" stroke=\"#2B1E16\" stroke-width=\"4\" fill=\"none\" stroke-linecap=\"round\"/><ellipse cx=\"38\" cy=\"122\" rx=\"11\" ry=\"15\" transform=\"rotate(25 38 122)\" fill=\"#EEEAFE\" stroke=\"#6A5BA8\" stroke-width=\"3.5\"/><ellipse cx=\"162\" cy=\"122\" rx=\"11\" ry=\"15\" transform=\"rotate(-25 162 122)\" fill=\"#EEEAFE\" stroke=\"#6A5BA8\" stroke-width=\"3.5\"/></g><rect x=\"61.5\" y=\"166\" width=\"77\" height=\"30\" rx=\"15\" fill=\"#fff\" stroke=\"#6A5BA8\" stroke-width=\"3\"/><text x=\"100\" y=\"187\" text-anchor=\"middle\" font-size=\"18\" font-weight=\"800\" fill=\"#3E3550\" font-family=\"Apple SD Gothic Neo, Malgun Gothic, Noto Sans KR, sans-serif\">비와…</text></svg>"}, "love": {"name": "몽글", "svg": "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 200 200\"><defs><linearGradient id=\"G\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"1\"><stop offset=\"0\" stop-color=\"#FFFFFF\"/><stop offset=\"1\" stop-color=\"#D9D2F7\"/></linearGradient></defs><g transform=\"translate(100 96) scale(0.8) rotate(0) translate(-100 -100)\"><ellipse cx=\"100\" cy=\"192\" rx=\"50\" ry=\"7\" fill=\"#000\" opacity=\".1\"/><circle cx=\"58\" cy=\"112\" r=\"34\" fill=\"#6A5BA8\" stroke=\"#6A5BA8\" stroke-width=\"8\"/><circle cx=\"100\" cy=\"78\" r=\"42\" fill=\"#6A5BA8\" stroke=\"#6A5BA8\" stroke-width=\"8\"/><circle cx=\"144\" cy=\"110\" r=\"34\" fill=\"#6A5BA8\" stroke=\"#6A5BA8\" stroke-width=\"8\"/><circle cx=\"78\" cy=\"142\" r=\"30\" fill=\"#6A5BA8\" stroke=\"#6A5BA8\" stroke-width=\"8\"/><circle cx=\"124\" cy=\"142\" r=\"30\" fill=\"#6A5BA8\" stroke=\"#6A5BA8\" stroke-width=\"8\"/><circle cx=\"100\" cy=\"122\" r=\"44\" fill=\"#6A5BA8\" stroke=\"#6A5BA8\" stroke-width=\"8\"/><circle cx=\"70\" cy=\"82\" r=\"24\" fill=\"#6A5BA8\" stroke=\"#6A5BA8\" stroke-width=\"8\"/><circle cx=\"132\" cy=\"84\" r=\"24\" fill=\"#6A5BA8\" stroke=\"#6A5BA8\" stroke-width=\"8\"/><circle cx=\"58\" cy=\"112\" r=\"34\" fill=\"url(#G)\"/><circle cx=\"100\" cy=\"78\" r=\"42\" fill=\"url(#G)\"/><circle cx=\"144\" cy=\"110\" r=\"34\" fill=\"url(#G)\"/><circle cx=\"78\" cy=\"142\" r=\"30\" fill=\"url(#G)\"/><circle cx=\"124\" cy=\"142\" r=\"30\" fill=\"url(#G)\"/><circle cx=\"100\" cy=\"122\" r=\"44\" fill=\"url(#G)\"/><circle cx=\"70\" cy=\"82\" r=\"24\" fill=\"url(#G)\"/><circle cx=\"132\" cy=\"84\" r=\"24\" fill=\"url(#G)\"/><ellipse cx=\"78\" cy=\"62\" rx=\"14\" ry=\"7\" transform=\"rotate(-20 78 62)\" fill=\"#fff\" opacity=\".9\"/><ellipse cx=\"64\" cy=\"116\" rx=\"10\" ry=\"6\" fill=\"#FF8FB0\" opacity=\".45\"/><ellipse cx=\"136\" cy=\"116\" rx=\"10\" ry=\"6\" fill=\"#FF8FB0\" opacity=\".45\"/><path d=\"M80 105 C66 95 71 83 80 91 C89 83 94 95 80 105z\" fill=\"#FF4D6D\" stroke=\"#B3123A\" stroke-width=\"2\"/><path d=\"M120 105 C106 95 111 83 120 91 C129 83 134 95 120 105z\" fill=\"#FF4D6D\" stroke=\"#B3123A\" stroke-width=\"2\"/><path d=\"M90 112q10 10 20 0\" stroke=\"#2B1E16\" stroke-width=\"4\" fill=\"none\" stroke-linecap=\"round\"/><path d=\"M100 176c-24-14-36-26-36-40 0-11 9-18 19-18 8 0 14 5 17 11 3-6 9-11 17-11 10 0 19 7 19 18 0 14-12 26-36 40z\" fill=\"#FF4D6D\" stroke=\"#B3123A\" stroke-width=\"3.5\"/><ellipse cx=\"84\" cy=\"132\" rx=\"6\" ry=\"4\" fill=\"#fff\" opacity=\".6\" transform=\"rotate(-30 84 132)\"/><ellipse cx=\"58\" cy=\"146\" rx=\"11\" ry=\"15\" transform=\"rotate(50 58 146)\" fill=\"#EEEAFE\" stroke=\"#6A5BA8\" stroke-width=\"3.5\"/><ellipse cx=\"142\" cy=\"146\" rx=\"11\" ry=\"15\" transform=\"rotate(-50 142 146)\" fill=\"#EEEAFE\" stroke=\"#6A5BA8\" stroke-width=\"3.5\"/></g><rect x=\"52.0\" y=\"166\" width=\"96\" height=\"30\" rx=\"15\" fill=\"#fff\" stroke=\"#6A5BA8\" stroke-width=\"3\"/><text x=\"100\" y=\"187\" text-anchor=\"middle\" font-size=\"18\" font-weight=\"800\" fill=\"#3E3550\" font-family=\"Apple SD Gothic Neo, Malgun Gothic, Noto Sans KR, sans-serif\">몽글몽글</text></svg>"}, "thanks": {"name": "고마워", "svg": "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 200 200\"><defs><linearGradient id=\"G\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"1\"><stop offset=\"0\" stop-color=\"#FFFFFF\"/><stop offset=\"1\" stop-color=\"#D9D2F7\"/></linearGradient></defs><g transform=\"translate(100 96) scale(0.8) rotate(-10) translate(-100 -100)\"><ellipse cx=\"100\" cy=\"192\" rx=\"50\" ry=\"7\" fill=\"#000\" opacity=\".1\"/><path d=\"M172 40c-6-6-16 0-10 8l10 10 10-10c6-8-4-14-10-8z\" fill=\"#FF4D6D\"/><path d=\"M28 60c-4-4-11 0-7 5l7 7 7-7c4-5-3-9-7-5z\" fill=\"#FF8FA3\"/><circle cx=\"58\" cy=\"112\" r=\"34\" fill=\"#6A5BA8\" stroke=\"#6A5BA8\" stroke-width=\"8\"/><circle cx=\"100\" cy=\"78\" r=\"42\" fill=\"#6A5BA8\" stroke=\"#6A5BA8\" stroke-width=\"8\"/><circle cx=\"144\" cy=\"110\" r=\"34\" fill=\"#6A5BA8\" stroke=\"#6A5BA8\" stroke-width=\"8\"/><circle cx=\"78\" cy=\"142\" r=\"30\" fill=\"#6A5BA8\" stroke=\"#6A5BA8\" stroke-width=\"8\"/><circle cx=\"124\" cy=\"142\" r=\"30\" fill=\"#6A5BA8\" stroke=\"#6A5BA8\" stroke-width=\"8\"/><circle cx=\"100\" cy=\"122\" r=\"44\" fill=\"#6A5BA8\" stroke=\"#6A5BA8\" stroke-width=\"8\"/><circle cx=\"70\" cy=\"82\" r=\"24\" fill=\"#6A5BA8\" stroke=\"#6A5BA8\" stroke-width=\"8\"/><circle cx=\"132\" cy=\"84\" r=\"24\" fill=\"#6A5BA8\" stroke=\"#6A5BA8\" stroke-width=\"8\"/><circle cx=\"58\" cy=\"112\" r=\"34\" fill=\"url(#G)\"/><circle cx=\"100\" cy=\"78\" r=\"42\" fill=\"url(#G)\"/><circle cx=\"144\" cy=\"110\" r=\"34\" fill=\"url(#G)\"/><circle cx=\"78\" cy=\"142\" r=\"30\" fill=\"url(#G)\"/><circle cx=\"124\" cy=\"142\" r=\"30\" fill=\"url(#G)\"/><circle cx=\"100\" cy=\"122\" r=\"44\" fill=\"url(#G)\"/><circle cx=\"70\" cy=\"82\" r=\"24\" fill=\"url(#G)\"/><circle cx=\"132\" cy=\"84\" r=\"24\" fill=\"url(#G)\"/><ellipse cx=\"78\" cy=\"62\" rx=\"14\" ry=\"7\" transform=\"rotate(-20 78 62)\" fill=\"#fff\" opacity=\".9\"/><ellipse cx=\"64\" cy=\"116\" rx=\"10\" ry=\"6\" fill=\"#FF8FB0\" opacity=\".45\"/><ellipse cx=\"136\" cy=\"116\" rx=\"10\" ry=\"6\" fill=\"#FF8FB0\" opacity=\".45\"/><path d=\"M71 98 q9 -10 18 0\" stroke=\"#2B1E16\" stroke-width=\"4.5\" fill=\"none\" stroke-linecap=\"round\"/><path d=\"M111 98 q9 -10 18 0\" stroke=\"#2B1E16\" stroke-width=\"4.5\" fill=\"none\" stroke-linecap=\"round\"/><path d=\"M90 112q5 6 10 0q5 6 10 0\" stroke=\"#2B1E16\" stroke-width=\"3.5\" fill=\"none\" stroke-linecap=\"round\"/><ellipse cx=\"88\" cy=\"150\" rx=\"11\" ry=\"15\" transform=\"rotate(40 88 150)\" fill=\"#EEEAFE\" stroke=\"#6A5BA8\" stroke-width=\"3.5\"/><ellipse cx=\"112\" cy=\"150\" rx=\"11\" ry=\"15\" transform=\"rotate(-40 112 150)\" fill=\"#EEEAFE\" stroke=\"#6A5BA8\" stroke-width=\"3.5\"/></g><rect x=\"61.5\" y=\"166\" width=\"77\" height=\"30\" rx=\"15\" fill=\"#fff\" stroke=\"#6A5BA8\" stroke-width=\"3\"/><text x=\"100\" y=\"187\" text-anchor=\"middle\" font-size=\"18\" font-weight=\"800\" fill=\"#3E3550\" font-family=\"Apple SD Gothic Neo, Malgun Gothic, Noto Sans KR, sans-serif\">고마워</text></svg>"}, "sorry": {"name": "미안", "svg": "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 200 200\"><defs><linearGradient id=\"G\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"1\"><stop offset=\"0\" stop-color=\"#FFFFFF\"/><stop offset=\"1\" stop-color=\"#D9D2F7\"/></linearGradient></defs><g transform=\"translate(100 96) scale(0.8) rotate(6) translate(-100 -100)\"><ellipse cx=\"100\" cy=\"192\" rx=\"50\" ry=\"7\" fill=\"#000\" opacity=\".1\"/><path d=\"M156 40q8 12 4 18q-8 2-8-8z\" fill=\"#7CC8FF\" stroke=\"#3B8FD1\" stroke-width=\"2\"/><circle cx=\"58\" cy=\"112\" r=\"34\" fill=\"#6A5BA8\" stroke=\"#6A5BA8\" stroke-width=\"8\"/><circle cx=\"100\" cy=\"78\" r=\"42\" fill=\"#6A5BA8\" stroke=\"#6A5BA8\" stroke-width=\"8\"/><circle cx=\"144\" cy=\"110\" r=\"34\" fill=\"#6A5BA8\" stroke=\"#6A5BA8\" stroke-width=\"8\"/><circle cx=\"78\" cy=\"142\" r=\"30\" fill=\"#6A5BA8\" stroke=\"#6A5BA8\" stroke-width=\"8\"/><circle cx=\"124\" cy=\"142\" r=\"30\" fill=\"#6A5BA8\" stroke=\"#6A5BA8\" stroke-width=\"8\"/><circle cx=\"100\" cy=\"122\" r=\"44\" fill=\"#6A5BA8\" stroke=\"#6A5BA8\" stroke-width=\"8\"/><circle cx=\"70\" cy=\"82\" r=\"24\" fill=\"#6A5BA8\" stroke=\"#6A5BA8\" stroke-width=\"8\"/><circle cx=\"132\" cy=\"84\" r=\"24\" fill=\"#6A5BA8\" stroke=\"#6A5BA8\" stroke-width=\"8\"/><circle cx=\"58\" cy=\"112\" r=\"34\" fill=\"url(#G)\"/><circle cx=\"100\" cy=\"78\" r=\"42\" fill=\"url(#G)\"/><circle cx=\"144\" cy=\"110\" r=\"34\" fill=\"url(#G)\"/><circle cx=\"78\" cy=\"142\" r=\"30\" fill=\"url(#G)\"/><circle cx=\"124\" cy=\"142\" r=\"30\" fill=\"url(#G)\"/><circle cx=\"100\" cy=\"122\" r=\"44\" fill=\"url(#G)\"/><circle cx=\"70\" cy=\"82\" r=\"24\" fill=\"url(#G)\"/><circle cx=\"132\" cy=\"84\" r=\"24\" fill=\"url(#G)\"/><ellipse cx=\"78\" cy=\"62\" rx=\"14\" ry=\"7\" transform=\"rotate(-20 78 62)\" fill=\"#fff\" opacity=\".9\"/><ellipse cx=\"64\" cy=\"116\" rx=\"10\" ry=\"6\" fill=\"#FF8FB0\" opacity=\".45\"/><ellipse cx=\"136\" cy=\"116\" rx=\"10\" ry=\"6\" fill=\"#FF8FB0\" opacity=\".45\"/><path d=\"M70 84l18-6M130 84l-18-6\" stroke=\"#2B1E16\" stroke-width=\"4.5\" stroke-linecap=\"round\"/><ellipse cx=\"80\" cy=\"96\" rx=\"7.5\" ry=\"9.0\" fill=\"#2B1E16\"/><circle cx=\"82.5\" cy=\"92.5\" r=\"3.0\" fill=\"#fff\"/><ellipse cx=\"120\" cy=\"96\" rx=\"7.5\" ry=\"9.0\" fill=\"#2B1E16\"/><circle cx=\"122.5\" cy=\"92.5\" r=\"3.0\" fill=\"#fff\"/><path d=\"M86 118q4-5 7 0t7 0 7 0 7 0\" stroke=\"#2B1E16\" stroke-width=\"3.5\" fill=\"none\" stroke-linecap=\"round\"/><ellipse cx=\"88\" cy=\"150\" rx=\"11\" ry=\"15\" transform=\"rotate(40 88 150)\" fill=\"#EEEAFE\" stroke=\"#6A5BA8\" stroke-width=\"3.5\"/><ellipse cx=\"112\" cy=\"150\" rx=\"11\" ry=\"15\" transform=\"rotate(-40 112 150)\" fill=\"#EEEAFE\" stroke=\"#6A5BA8\" stroke-width=\"3.5\"/></g><rect x=\"61.5\" y=\"166\" width=\"77\" height=\"30\" rx=\"15\" fill=\"#fff\" stroke=\"#6A5BA8\" stroke-width=\"3\"/><text x=\"100\" y=\"187\" text-anchor=\"middle\" font-size=\"18\" font-weight=\"800\" fill=\"#3E3550\" font-family=\"Apple SD Gothic Neo, Malgun Gothic, Noto Sans KR, sans-serif\">미안해</text></svg>"}, "blank": {"name": "멍", "svg": "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 200 200\"><defs><linearGradient id=\"G\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"1\"><stop offset=\"0\" stop-color=\"#FFFFFF\"/><stop offset=\"1\" stop-color=\"#D9D2F7\"/></linearGradient></defs><g transform=\"translate(100 96) scale(0.8) rotate(0) translate(-100 -100)\"><ellipse cx=\"100\" cy=\"192\" rx=\"50\" ry=\"7\" fill=\"#000\" opacity=\".1\"/><circle cx=\"58\" cy=\"112\" r=\"34\" fill=\"#6A5BA8\" stroke=\"#6A5BA8\" stroke-width=\"8\"/><circle cx=\"100\" cy=\"78\" r=\"42\" fill=\"#6A5BA8\" stroke=\"#6A5BA8\" stroke-width=\"8\"/><circle cx=\"144\" cy=\"110\" r=\"34\" fill=\"#6A5BA8\" stroke=\"#6A5BA8\" stroke-width=\"8\"/><circle cx=\"78\" cy=\"142\" r=\"30\" fill=\"#6A5BA8\" stroke=\"#6A5BA8\" stroke-width=\"8\"/><circle cx=\"124\" cy=\"142\" r=\"30\" fill=\"#6A5BA8\" stroke=\"#6A5BA8\" stroke-width=\"8\"/><circle cx=\"100\" cy=\"122\" r=\"44\" fill=\"#6A5BA8\" stroke=\"#6A5BA8\" stroke-width=\"8\"/><circle cx=\"70\" cy=\"82\" r=\"24\" fill=\"#6A5BA8\" stroke=\"#6A5BA8\" stroke-width=\"8\"/><circle cx=\"132\" cy=\"84\" r=\"24\" fill=\"#6A5BA8\" stroke=\"#6A5BA8\" stroke-width=\"8\"/><circle cx=\"58\" cy=\"112\" r=\"34\" fill=\"url(#G)\"/><circle cx=\"100\" cy=\"78\" r=\"42\" fill=\"url(#G)\"/><circle cx=\"144\" cy=\"110\" r=\"34\" fill=\"url(#G)\"/><circle cx=\"78\" cy=\"142\" r=\"30\" fill=\"url(#G)\"/><circle cx=\"124\" cy=\"142\" r=\"30\" fill=\"url(#G)\"/><circle cx=\"100\" cy=\"122\" r=\"44\" fill=\"url(#G)\"/><circle cx=\"70\" cy=\"82\" r=\"24\" fill=\"url(#G)\"/><circle cx=\"132\" cy=\"84\" r=\"24\" fill=\"url(#G)\"/><ellipse cx=\"78\" cy=\"62\" rx=\"14\" ry=\"7\" transform=\"rotate(-20 78 62)\" fill=\"#fff\" opacity=\".9\"/><ellipse cx=\"64\" cy=\"116\" rx=\"10\" ry=\"6\" fill=\"#FF8FB0\" opacity=\".45\"/><ellipse cx=\"136\" cy=\"116\" rx=\"10\" ry=\"6\" fill=\"#FF8FB0\" opacity=\".45\"/><circle cx=\"80\" cy=\"96\" r=\"4.5\" fill=\"#2B1E16\"/><circle cx=\"120\" cy=\"96\" r=\"4.5\" fill=\"#2B1E16\"/><path d=\"M93 116h14\" stroke=\"#2B1E16\" stroke-width=\"4\" stroke-linecap=\"round\"/><text x=\"146\" y=\"50\" font-size=\"26\" font-weight=\"900\" fill=\"#8A7FC9\" font-family=\"sans-serif\">…</text><ellipse cx=\"38\" cy=\"122\" rx=\"11\" ry=\"15\" transform=\"rotate(25 38 122)\" fill=\"#EEEAFE\" stroke=\"#6A5BA8\" stroke-width=\"3.5\"/><ellipse cx=\"162\" cy=\"122\" rx=\"11\" ry=\"15\" transform=\"rotate(-25 162 122)\" fill=\"#EEEAFE\" stroke=\"#6A5BA8\" stroke-width=\"3.5\"/></g><rect x=\"71.0\" y=\"166\" width=\"58\" height=\"30\" rx=\"15\" fill=\"#fff\" stroke=\"#6A5BA8\" stroke-width=\"3\"/><text x=\"100\" y=\"187\" text-anchor=\"middle\" font-size=\"18\" font-weight=\"800\" fill=\"#3E3550\" font-family=\"Apple SD Gothic Neo, Malgun Gothic, Noto Sans KR, sans-serif\">멍…</text></svg>"}, "lol": {"name": "히히", "svg": "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 200 200\"><defs><linearGradient id=\"G\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"1\"><stop offset=\"0\" stop-color=\"#FFFFFF\"/><stop offset=\"1\" stop-color=\"#D9D2F7\"/></linearGradient></defs><g transform=\"translate(100 96) scale(0.8) rotate(8) translate(-100 -100)\"><ellipse cx=\"100\" cy=\"192\" rx=\"50\" ry=\"7\" fill=\"#000\" opacity=\".1\"/><path d=\"M60 92q-12 6-10 16q6 4 12-4z\" fill=\"#7CC8FF\"/><path d=\"M140 92q12 6 10 16q-6 4-12-4z\" fill=\"#7CC8FF\"/><circle cx=\"58\" cy=\"112\" r=\"34\" fill=\"#6A5BA8\" stroke=\"#6A5BA8\" stroke-width=\"8\"/><circle cx=\"100\" cy=\"78\" r=\"42\" fill=\"#6A5BA8\" stroke=\"#6A5BA8\" stroke-width=\"8\"/><circle cx=\"144\" cy=\"110\" r=\"34\" fill=\"#6A5BA8\" stroke=\"#6A5BA8\" stroke-width=\"8\"/><circle cx=\"78\" cy=\"142\" r=\"30\" fill=\"#6A5BA8\" stroke=\"#6A5BA8\" stroke-width=\"8\"/><circle cx=\"124\" cy=\"142\" r=\"30\" fill=\"#6A5BA8\" stroke=\"#6A5BA8\" stroke-width=\"8\"/><circle cx=\"100\" cy=\"122\" r=\"44\" fill=\"#6A5BA8\" stroke=\"#6A5BA8\" stroke-width=\"8\"/><circle cx=\"70\" cy=\"82\" r=\"24\" fill=\"#6A5BA8\" stroke=\"#6A5BA8\" stroke-width=\"8\"/><circle cx=\"132\" cy=\"84\" r=\"24\" fill=\"#6A5BA8\" stroke=\"#6A5BA8\" stroke-width=\"8\"/><circle cx=\"58\" cy=\"112\" r=\"34\" fill=\"url(#G)\"/><circle cx=\"100\" cy=\"78\" r=\"42\" fill=\"url(#G)\"/><circle cx=\"144\" cy=\"110\" r=\"34\" fill=\"url(#G)\"/><circle cx=\"78\" cy=\"142\" r=\"30\" fill=\"url(#G)\"/><circle cx=\"124\" cy=\"142\" r=\"30\" fill=\"url(#G)\"/><circle cx=\"100\" cy=\"122\" r=\"44\" fill=\"url(#G)\"/><circle cx=\"70\" cy=\"82\" r=\"24\" fill=\"url(#G)\"/><circle cx=\"132\" cy=\"84\" r=\"24\" fill=\"url(#G)\"/><ellipse cx=\"78\" cy=\"62\" rx=\"14\" ry=\"7\" transform=\"rotate(-20 78 62)\" fill=\"#fff\" opacity=\".9\"/><ellipse cx=\"64\" cy=\"116\" rx=\"10\" ry=\"6\" fill=\"#FF8FB0\" opacity=\".45\"/><ellipse cx=\"136\" cy=\"116\" rx=\"10\" ry=\"6\" fill=\"#FF8FB0\" opacity=\".45\"/><path d=\"M71 94l10 5-10 5\" stroke=\"#2B1E16\" stroke-width=\"4.5\" fill=\"none\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M129 94l-10 5 10 5\" stroke=\"#2B1E16\" stroke-width=\"4.5\" fill=\"none\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M80 108q20 34 40 0z\" fill=\"#2B1E16\" stroke=\"#2B1E16\" stroke-width=\"3\" stroke-linejoin=\"round\"/><path d=\"M90 124q10 8 20 0q-10-7-20 0z\" fill=\"#FF7B7B\"/><ellipse cx=\"62\" cy=\"118\" rx=\"11\" ry=\"15\" transform=\"rotate(-20 62 118)\" fill=\"#EEEAFE\" stroke=\"#6A5BA8\" stroke-width=\"3.5\"/><ellipse cx=\"138\" cy=\"118\" rx=\"11\" ry=\"15\" transform=\"rotate(20 138 118)\" fill=\"#EEEAFE\" stroke=\"#6A5BA8\" stroke-width=\"3.5\"/></g><rect x=\"71.0\" y=\"166\" width=\"58\" height=\"30\" rx=\"15\" fill=\"#fff\" stroke=\"#6A5BA8\" stroke-width=\"3\"/><text x=\"100\" y=\"187\" text-anchor=\"middle\" font-size=\"18\" font-weight=\"800\" fill=\"#3E3550\" font-family=\"Apple SD Gothic Neo, Malgun Gothic, Noto Sans KR, sans-serif\">히히</text></svg>"}, "ok": {"name": "좋아", "svg": "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 200 200\"><defs><linearGradient id=\"G\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"1\"><stop offset=\"0\" stop-color=\"#FFFFFF\"/><stop offset=\"1\" stop-color=\"#D9D2F7\"/></linearGradient></defs><g transform=\"translate(100 96) scale(0.8) rotate(0) translate(-100 -100)\"><ellipse cx=\"100\" cy=\"192\" rx=\"50\" ry=\"7\" fill=\"#000\" opacity=\".1\"/><path d=\"M176 30l4 10 10 4-10 4-4 10-4-10-10-4 10-4z\" fill=\"#FFD84D\"/><path d=\"M22 52l3 7 7 3-7 3-3 7-3-7-7-3 7-3z\" fill=\"#FFD84D\"/><circle cx=\"58\" cy=\"112\" r=\"34\" fill=\"#6A5BA8\" stroke=\"#6A5BA8\" stroke-width=\"8\"/><circle cx=\"100\" cy=\"78\" r=\"42\" fill=\"#6A5BA8\" stroke=\"#6A5BA8\" stroke-width=\"8\"/><circle cx=\"144\" cy=\"110\" r=\"34\" fill=\"#6A5BA8\" stroke=\"#6A5BA8\" stroke-width=\"8\"/><circle cx=\"78\" cy=\"142\" r=\"30\" fill=\"#6A5BA8\" stroke=\"#6A5BA8\" stroke-width=\"8\"/><circle cx=\"124\" cy=\"142\" r=\"30\" fill=\"#6A5BA8\" stroke=\"#6A5BA8\" stroke-width=\"8\"/><circle cx=\"100\" cy=\"122\" r=\"44\" fill=\"#6A5BA8\" stroke=\"#6A5BA8\" stroke-width=\"8\"/><circle cx=\"70\" cy=\"82\" r=\"24\" fill=\"#6A5BA8\" stroke=\"#6A5BA8\" stroke-width=\"8\"/><circle cx=\"132\" cy=\"84\" r=\"24\" fill=\"#6A5BA8\" stroke=\"#6A5BA8\" stroke-width=\"8\"/><circle cx=\"58\" cy=\"112\" r=\"34\" fill=\"url(#G)\"/><circle cx=\"100\" cy=\"78\" r=\"42\" fill=\"url(#G)\"/><circle cx=\"144\" cy=\"110\" r=\"34\" fill=\"url(#G)\"/><circle cx=\"78\" cy=\"142\" r=\"30\" fill=\"url(#G)\"/><circle cx=\"124\" cy=\"142\" r=\"30\" fill=\"url(#G)\"/><circle cx=\"100\" cy=\"122\" r=\"44\" fill=\"url(#G)\"/><circle cx=\"70\" cy=\"82\" r=\"24\" fill=\"url(#G)\"/><circle cx=\"132\" cy=\"84\" r=\"24\" fill=\"url(#G)\"/><ellipse cx=\"78\" cy=\"62\" rx=\"14\" ry=\"7\" transform=\"rotate(-20 78 62)\" fill=\"#fff\" opacity=\".9\"/><ellipse cx=\"64\" cy=\"116\" rx=\"10\" ry=\"6\" fill=\"#FF8FB0\" opacity=\".45\"/><ellipse cx=\"136\" cy=\"116\" rx=\"10\" ry=\"6\" fill=\"#FF8FB0\" opacity=\".45\"/><ellipse cx=\"80\" cy=\"96\" rx=\"7.5\" ry=\"9.0\" fill=\"#2B1E16\"/><circle cx=\"82.5\" cy=\"92.5\" r=\"3.0\" fill=\"#fff\"/><path d=\"M111 98 q9 -10 18 0\" stroke=\"#2B1E16\" stroke-width=\"4.5\" fill=\"none\" stroke-linecap=\"round\"/><path d=\"M90 112q10 10 20 0\" stroke=\"#2B1E16\" stroke-width=\"4\" fill=\"none\" stroke-linecap=\"round\"/><ellipse cx=\"38\" cy=\"122\" rx=\"11\" ry=\"15\" transform=\"rotate(25 38 122)\" fill=\"#EEEAFE\" stroke=\"#6A5BA8\" stroke-width=\"3.5\"/><ellipse cx=\"164\" cy=\"84\" rx=\"11\" ry=\"15\" transform=\"rotate(-140 164 84)\" fill=\"#EEEAFE\" stroke=\"#6A5BA8\" stroke-width=\"3.5\"/><circle cx=\"170\" cy=\"66\" r=\"9\" fill=\"#EEEAFE\" stroke=\"#6A5BA8\" stroke-width=\"3.5\"/><circle cx=\"170\" cy=\"66\" r=\"3.5\" fill=\"#fff\" stroke=\"#6A5BA8\" stroke-width=\"2\"/></g><rect x=\"61.5\" y=\"166\" width=\"77\" height=\"30\" rx=\"15\" fill=\"#fff\" stroke=\"#6A5BA8\" stroke-width=\"3\"/><text x=\"100\" y=\"187\" text-anchor=\"middle\" font-size=\"18\" font-weight=\"800\" fill=\"#3E3550\" font-family=\"Apple SD Gothic Neo, Malgun Gothic, Noto Sans KR, sans-serif\">좋아!</text></svg>"}, "song": {"name": "룰루", "svg": "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 200 200\"><defs><linearGradient id=\"G\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"1\"><stop offset=\"0\" stop-color=\"#FFFFFF\"/><stop offset=\"1\" stop-color=\"#D9D2F7\"/></linearGradient></defs><g transform=\"translate(100 96) scale(0.8) rotate(-8) translate(-100 -100)\"><ellipse cx=\"100\" cy=\"192\" rx=\"50\" ry=\"7\" fill=\"#000\" opacity=\".1\"/><circle cx=\"58\" cy=\"112\" r=\"34\" fill=\"#6A5BA8\" stroke=\"#6A5BA8\" stroke-width=\"8\"/><circle cx=\"100\" cy=\"78\" r=\"42\" fill=\"#6A5BA8\" stroke=\"#6A5BA8\" stroke-width=\"8\"/><circle cx=\"144\" cy=\"110\" r=\"34\" fill=\"#6A5BA8\" stroke=\"#6A5BA8\" stroke-width=\"8\"/><circle cx=\"78\" cy=\"142\" r=\"30\" fill=\"#6A5BA8\" stroke=\"#6A5BA8\" stroke-width=\"8\"/><circle cx=\"124\" cy=\"142\" r=\"30\" fill=\"#6A5BA8\" stroke=\"#6A5BA8\" stroke-width=\"8\"/><circle cx=\"100\" cy=\"122\" r=\"44\" fill=\"#6A5BA8\" stroke=\"#6A5BA8\" stroke-width=\"8\"/><circle cx=\"70\" cy=\"82\" r=\"24\" fill=\"#6A5BA8\" stroke=\"#6A5BA8\" stroke-width=\"8\"/><circle cx=\"132\" cy=\"84\" r=\"24\" fill=\"#6A5BA8\" stroke=\"#6A5BA8\" stroke-width=\"8\"/><circle cx=\"58\" cy=\"112\" r=\"34\" fill=\"url(#G)\"/><circle cx=\"100\" cy=\"78\" r=\"42\" fill=\"url(#G)\"/><circle cx=\"144\" cy=\"110\" r=\"34\" fill=\"url(#G)\"/><circle cx=\"78\" cy=\"142\" r=\"30\" fill=\"url(#G)\"/><circle cx=\"124\" cy=\"142\" r=\"30\" fill=\"url(#G)\"/><circle cx=\"100\" cy=\"122\" r=\"44\" fill=\"url(#G)\"/><circle cx=\"70\" cy=\"82\" r=\"24\" fill=\"url(#G)\"/><circle cx=\"132\" cy=\"84\" r=\"24\" fill=\"url(#G)\"/><ellipse cx=\"78\" cy=\"62\" rx=\"14\" ry=\"7\" transform=\"rotate(-20 78 62)\" fill=\"#fff\" opacity=\".9\"/><ellipse cx=\"64\" cy=\"116\" rx=\"10\" ry=\"6\" fill=\"#FF8FB0\" opacity=\".45\"/><ellipse cx=\"136\" cy=\"116\" rx=\"10\" ry=\"6\" fill=\"#FF8FB0\" opacity=\".45\"/><path d=\"M71 98 q9 -10 18 0\" stroke=\"#2B1E16\" stroke-width=\"4.5\" fill=\"none\" stroke-linecap=\"round\"/><path d=\"M111 98 q9 -10 18 0\" stroke=\"#2B1E16\" stroke-width=\"4.5\" fill=\"none\" stroke-linecap=\"round\"/><path d=\"M86 110q14 22 28 0z\" fill=\"#2B1E16\" stroke=\"#2B1E16\" stroke-width=\"3\" stroke-linejoin=\"round\"/><path d=\"M93 120q7 6 14 0q-7-5-14 0z\" fill=\"#FF7B7B\"/><path d=\"M168 26v26a7 6 0 1 1 -4 -5v-21l16-4v22a7 6 0 1 1 -4 -5v-15z\" fill=\"#7A6BD9\"/><ellipse cx=\"62\" cy=\"118\" rx=\"11\" ry=\"15\" transform=\"rotate(-20 62 118)\" fill=\"#EEEAFE\" stroke=\"#6A5BA8\" stroke-width=\"3.5\"/><ellipse cx=\"138\" cy=\"118\" rx=\"11\" ry=\"15\" transform=\"rotate(20 138 118)\" fill=\"#EEEAFE\" stroke=\"#6A5BA8\" stroke-width=\"3.5\"/></g><rect x=\"61.5\" y=\"166\" width=\"77\" height=\"30\" rx=\"15\" fill=\"#fff\" stroke=\"#6A5BA8\" stroke-width=\"3\"/><text x=\"100\" y=\"187\" text-anchor=\"middle\" font-size=\"18\" font-weight=\"800\" fill=\"#3E3550\" font-family=\"Apple SD Gothic Neo, Malgun Gothic, Noto Sans KR, sans-serif\">룰루~</text></svg>"}, "night": {"name": "잘자", "svg": "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 200 200\"><defs><linearGradient id=\"G\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"1\"><stop offset=\"0\" stop-color=\"#FFFFFF\"/><stop offset=\"1\" stop-color=\"#D9D2F7\"/></linearGradient></defs><g transform=\"translate(100 96) scale(0.8) rotate(0) translate(-100 -100)\"><ellipse cx=\"100\" cy=\"192\" rx=\"50\" ry=\"7\" fill=\"#000\" opacity=\".1\"/><text x=\"140\" y=\"44\" font-size=\"22\" font-weight=\"900\" fill=\"#7A8BD9\" font-family=\"sans-serif\">Z</text><text x=\"160\" y=\"30\" font-size=\"16\" font-weight=\"900\" fill=\"#7A8BD9\" font-family=\"sans-serif\">z</text><text x=\"174\" y=\"18\" font-size=\"12\" font-weight=\"900\" fill=\"#7A8BD9\" font-family=\"sans-serif\">z</text><path d=\"M180 14a18 18 0 1 0 8 30a14 14 0 1 1 -8 -30z\" fill=\"#FFE27A\" stroke=\"#D9A400\" stroke-width=\"2.5\"/><path d=\"M24 40l2 5 5 2-5 2-2 5-2-5-5-2 5-2z\" fill=\"#FFE27A\"/><circle cx=\"58\" cy=\"112\" r=\"34\" fill=\"#6A5BA8\" stroke=\"#6A5BA8\" stroke-width=\"8\"/><circle cx=\"100\" cy=\"78\" r=\"42\" fill=\"#6A5BA8\" stroke=\"#6A5BA8\" stroke-width=\"8\"/><circle cx=\"144\" cy=\"110\" r=\"34\" fill=\"#6A5BA8\" stroke=\"#6A5BA8\" stroke-width=\"8\"/><circle cx=\"78\" cy=\"142\" r=\"30\" fill=\"#6A5BA8\" stroke=\"#6A5BA8\" stroke-width=\"8\"/><circle cx=\"124\" cy=\"142\" r=\"30\" fill=\"#6A5BA8\" stroke=\"#6A5BA8\" stroke-width=\"8\"/><circle cx=\"100\" cy=\"122\" r=\"44\" fill=\"#6A5BA8\" stroke=\"#6A5BA8\" stroke-width=\"8\"/><circle cx=\"70\" cy=\"82\" r=\"24\" fill=\"#6A5BA8\" stroke=\"#6A5BA8\" stroke-width=\"8\"/><circle cx=\"132\" cy=\"84\" r=\"24\" fill=\"#6A5BA8\" stroke=\"#6A5BA8\" stroke-width=\"8\"/><circle cx=\"58\" cy=\"112\" r=\"34\" fill=\"url(#G)\"/><circle cx=\"100\" cy=\"78\" r=\"42\" fill=\"url(#G)\"/><circle cx=\"144\" cy=\"110\" r=\"34\" fill=\"url(#G)\"/><circle cx=\"78\" cy=\"142\" r=\"30\" fill=\"url(#G)\"/><circle cx=\"124\" cy=\"142\" r=\"30\" fill=\"url(#G)\"/><circle cx=\"100\" cy=\"122\" r=\"44\" fill=\"url(#G)\"/><circle cx=\"70\" cy=\"82\" r=\"24\" fill=\"url(#G)\"/><circle cx=\"132\" cy=\"84\" r=\"24\" fill=\"url(#G)\"/><ellipse cx=\"78\" cy=\"62\" rx=\"14\" ry=\"7\" transform=\"rotate(-20 78 62)\" fill=\"#fff\" opacity=\".9\"/><ellipse cx=\"64\" cy=\"116\" rx=\"10\" ry=\"6\" fill=\"#FF8FB0\" opacity=\".45\"/><ellipse cx=\"136\" cy=\"116\" rx=\"10\" ry=\"6\" fill=\"#FF8FB0\" opacity=\".45\"/><path d=\"M71 98h18\" stroke=\"#2B1E16\" stroke-width=\"4.5\" stroke-linecap=\"round\"/><path d=\"M111 98h18\" stroke=\"#2B1E16\" stroke-width=\"4.5\" stroke-linecap=\"round\"/><path d=\"M90 112q5 6 10 0q5 6 10 0\" stroke=\"#2B1E16\" stroke-width=\"3.5\" fill=\"none\" stroke-linecap=\"round\"/><ellipse cx=\"88\" cy=\"150\" rx=\"11\" ry=\"15\" transform=\"rotate(40 88 150)\" fill=\"#EEEAFE\" stroke=\"#6A5BA8\" stroke-width=\"3.5\"/><ellipse cx=\"112\" cy=\"150\" rx=\"11\" ry=\"15\" transform=\"rotate(-40 112 150)\" fill=\"#EEEAFE\" stroke=\"#6A5BA8\" stroke-width=\"3.5\"/></g><rect x=\"71.0\" y=\"166\" width=\"58\" height=\"30\" rx=\"15\" fill=\"#fff\" stroke=\"#6A5BA8\" stroke-width=\"3\"/><text x=\"100\" y=\"187\" text-anchor=\"middle\" font-size=\"18\" font-weight=\"800\" fill=\"#3E3550\" font-family=\"Apple SD Gothic Neo, Malgun Gothic, Noto Sans KR, sans-serif\">잘자</text></svg>"}}},
});
const EMOJI_LIST = ["😀", "😄", "😂", "🤣", "😊", "😍", "🥰", "😘", "😎", "🤩", "🥳", "😇", "🙂", "😉", "😋", "😜", "🤔", "🤗", "🤭", "😴", "😪", "😮", "😲", "😱", "😭", "😢", "🥲", "😤", "😡", "🤬", "😳", "🥺", "🙄", "😏", "😬", "🤐", "🤒", "🤧", "😷", "🥶", "🥵", "👍", "👎", "👏", "🙌", "🙏", "💪", "👋", "✌️", "🤞", "👌", "🤙", "❤️", "🧡", "💛", "💚", "💙", "💜", "🖤", "💔", "💕", "💯", "🔥", "✨", "🎉", "🎂", "🎁", "⭐", "🌙", "☀️", "🌈", "☔", "🍕", "🍔", "🍜", "🍰", "☕", "🍺", "⚽", "🎮", "🎵", "📚", "💤", "✅", "❌", "❓", "❗"];

function emoticonOf(id) {
  const [pack, key] = String(id || "").split("/");
  return (EMOTICONS[pack] && EMOTICONS[pack].items[key]) || null;
}

function emoticonImg(id) {
  const emo = emoticonOf(id);
  const img = el("img", "sticker");
  img.alt = emo ? emo.name : "이모티콘";
  if (emo) img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(emo.svg);
  return img;
}

// 이모지만 1~3개 보내면 크게
const ONLY_EMOJI = /^(?:\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic}\uFE0F?)*\s*){1,3}$/u;
function isOnlyEmoji(text) {
  return !!text && ONLY_EMOJI.test(text.trim());
}

let emoPack = "oni";
function toggleEmoPanel(force) {
  const panel = $("emo-panel");
  const open = force !== undefined ? force : panel.classList.contains("hidden");
  panel.classList.toggle("hidden", !open);
  $("emo-btn").classList.toggle("on", open);
  if (open) renderEmoGrid();
  // 폰: 이모티콘 창을 열면 키보드는 내려서 둘이 겹치지 않게
  if (open && phoneKeyboard() && document.activeElement === $("chat-text")) $("chat-text").blur();
}

function renderEmoGrid() {
  document.querySelectorAll(".emo-tabs .emo-tab").forEach((t) => t.classList.toggle("on", t.dataset.pack === emoPack));
  const grid = $("emo-grid");
  grid.classList.toggle("emoji", emoPack === "emoji");
  if (emoPack === "ugc-mine" || emoPack === "ugc-pick") {
    const list = emoPack === "ugc-mine" ? ugcMine : ugcPicked;
    grid.replaceChildren(...ugcPackRows(list, emoPack === "ugc-mine" ? "아직 만든 이모티콘이 없어요. 상점에서 직접 만들 수 있어요!" : "아직 뽑힌 이모티콘이 없어요. 매달 제작자가 멋진 이모티콘을 뽑아요 🏆"));
    ugcLoadLists().then((ok) => { if (ok && emoPack.startsWith("ugc-")) renderEmoGrid(); });
    return;
  }
  if (emoPack === "emoji") {
    grid.replaceChildren(
      ...EMOJI_LIST.map((e) => {
        const b = el("button", "emo-item", e);
        b.type = "button";
        b.addEventListener("click", () => insertEmoji(e));
        return b;
      })
    );
    return;
  }
  if (EMOTICONS[emoPack] && EMOTICONS[emoPack].gift && !ownsPack(emoPack)) emoPack = "oni";
  document.querySelectorAll(".emo-tabs .emo-tab").forEach((t) => t.classList.toggle("on", t.dataset.pack === emoPack));
  const pack = EMOTICONS[emoPack];
  grid.replaceChildren(
    ...Object.entries(pack.items).map(([key, item]) => {
      const b = el("button", "emo-item");
      b.type = "button";
      b.title = item.name;
      b.setAttribute("aria-label", item.name);
      b.appendChild(emoticonImg(emoPack + "/" + key));
      b.addEventListener("click", () => sendEmoticon(emoPack + "/" + key));
      return b;
    })
  );
}

function insertEmoji(e) {
  const ta = $("chat-text");
  if (ta.disabled) return;
  const start = ta.selectionStart ?? ta.value.length;
  const end = ta.selectionEnd ?? ta.value.length;
  ta.value = ta.value.slice(0, start) + e + ta.value.slice(end);
  ta.selectionStart = ta.selectionEnd = start + e.length;
  ta.dispatchEvent(new Event("input"));
}

async function sendEmoticon(id) {
  if (!currentRoom || !currentRoom.loaded || $("chat-text").disabled) return;
  const reply = takeReply();
  const item = { type: "emoticon", emo: id, text: "" };
  if (reply) item.reply = reply;
  await sendItems([item], "😊 이모티콘");
}

$("emo-btn").addEventListener("click", () => toggleEmoPanel());
document.querySelectorAll(".emo-tabs .emo-tab").forEach((t) =>
  t.addEventListener("click", () => {
    emoPack = t.dataset.pack;
    renderEmoGrid();
  })
);

/* ================= 대화 내용 검색 ================= */
let searchQuery = "";
let searchHits = [];   // 찾은 메시지 id (오래된 것 → 최근 것)
let searchIndex = -1;  // 지금 보고 있는 결과
let searchTimer = null;

// 말풍선 글자 중 검색어 부분을 노랗게
function highlight(node, q) {
  const lower = q.toLowerCase();
  const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
  const texts = [];
  while (walker.nextNode()) texts.push(walker.currentNode);
  for (const t of texts) {
    const text = t.nodeValue;
    const low = text.toLowerCase();
    if (!low.includes(lower)) continue;
    const frag = document.createDocumentFragment();
    let i = 0;
    let at;
    while ((at = low.indexOf(lower, i)) !== -1) {
      frag.append(text.slice(i, at), el("mark", "hl", text.slice(at, at + q.length)));
      i = at + q.length;
    }
    frag.append(text.slice(i));
    t.replaceWith(frag);
  }
}

function openSearch() {
  $("msg-search").classList.remove("hidden");
  $("msg-search-input").value = "";
  $("msg-search-count").textContent = "";
  setTimeout(() => $("msg-search-input").focus(), 30);
}

function closeSearch() {
  $("msg-search").classList.add("hidden");
  searchQuery = "";
  searchHits = [];
  searchIndex = -1;
  if (currentRoom) renderMessages(false);
}

$("chat-search-btn").addEventListener("click", () => {
  if ($("msg-search").classList.contains("hidden")) openSearch();
  else closeSearch();
});
$("ms-close").addEventListener("click", closeSearch);
$("msg-search-input").addEventListener("input", () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(runSearch, 250);
});
$("msg-search-input").addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.isComposing) {
    e.preventDefault();
    moveSearch(e.shiftKey ? 1 : -1); // Enter = 더 예전 결과, Shift+Enter = 더 최근
  }
});
$("ms-up").addEventListener("click", () => moveSearch(-1));
$("ms-down").addEventListener("click", () => moveSearch(1));

async function runSearch() {
  const q = $("msg-search-input").value.trim();
  searchQuery = q;
  if (!q || !currentRoom) {
    searchHits = [];
    searchIndex = -1;
    $("msg-search-count").textContent = "";
    renderMessages(false);
    return;
  }
  const roomId = currentRoom.id;
  $("msg-search-count").textContent = "찾는 중";
  // 예전 대화도 찾을 수 있게 남은 대화를 불러옴 (최대 1,000개)
  for (let pages = 0; hasMore && pages < 20; pages++) {
    if (loadingOlder) {
      await new Promise((r) => setTimeout(r, 150));
      continue;
    }
    await loadOlder();
    if (!currentRoom || currentRoom.id !== roomId || searchQuery !== q) return;
  }
  const lower = q.toLowerCase();
  searchHits = visibleMessages()
    .filter((m) => (m.type || "text") === "text" && !m.deleted && (m.text || "").toLowerCase().includes(lower))
    .map((m) => m.id);
  searchIndex = searchHits.length - 1; // 가장 최근 결과부터
  showSearchResult();
}

function moveSearch(step) {
  if (!searchHits.length) return;
  searchIndex = (searchIndex + step + searchHits.length) % searchHits.length;
  showSearchResult();
}

function showSearchResult() {
  const count = $("msg-search-count");
  count.textContent = searchHits.length ? `${searchIndex + 1}/${searchHits.length}` : "0개";
  renderMessages(false);
  const id = searchHits[searchIndex];
  if (!id) return;
  const row = $("msg-list").querySelector(`.msg[data-id="${CSS.escape(id)}"]`);
  if (row) row.scrollIntoView({ block: "center" });
}

/* ================= 메시지 길게 누르기 / 오른쪽 클릭 메뉴 ================= */
const UNSEND_LIMIT = 24 * 3600 * 1000; // 모두에게서 삭제 / 수정은 보낸 뒤 24시간까지
let menuMsg = null;
let longPressed = false;

function attachMessageMenu(node, m) {
  // 컴퓨터: 오른쪽 클릭
  node.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    openMessageMenu(m);
  });
  // 폰: 0.5초 길게 누르기
  let timer = null;
  node.addEventListener("touchstart", () => {
    longPressed = false;
    timer = setTimeout(() => {
      longPressed = true;
      openMessageMenu(m);
    }, 500);
  }, { passive: true });
  const cancel = () => clearTimeout(timer);
  node.addEventListener("touchend", cancel);
  node.addEventListener("touchmove", cancel);
  node.addEventListener("touchcancel", cancel);
  attachSwipeReply(node, m);
  attachMouse(node, m);
}

// 컴퓨터(마우스): ① 0.5초 꾹 누르기 = 메뉴(감정 표현·답장·복사…) ② 오른쪽으로 끌기 = 답장 ③ 마우스를 올리면 ↩ / ☺ 버튼
function attachMouse(node, m) {
  let timer = null, sx = 0, sy = 0, mode = null, row = null, icon = null, hit = false, dx = 0;
  const move = (e) => {
    const x = e.clientX - sx, y = e.clientY - sy;
    if (!mode) {
      if (Math.abs(x) < 6 && Math.abs(y) < 6) return;
      clearTimeout(timer);
      mode = x > 0 && Math.abs(x) > Math.abs(y) * 1.4 && !m.deleted && !$("chat-text").disabled ? "swipe" : "none";
      if (mode === "swipe") {
        row = node.closest(".msg");
        if (!row) { mode = "none"; return; }
        icon = el("div", "swipe-reply-icon", "↩");
        row.style.position = "relative";
        row.appendChild(icon);
        try { window.getSelection().removeAllRanges(); } catch (er) { /* 괜찮음 */ }
      }
    }
    if (mode !== "swipe") return;
    e.preventDefault();
    dx = Math.max(0, Math.min(90, x));
    const pull = dx < 60 ? dx : 60 + (dx - 60) * 0.3;
    row.style.transform = `translateX(${pull}px)`;
    icon.style.opacity = Math.min(1, dx / 60);
    icon.style.transform = `translateY(-50%) scale(${0.6 + Math.min(1, dx / 60) * 0.5})`;
    if (dx >= 60 && !hit) { hit = true; icon.classList.add("hit"); }
    if (dx < 60 && hit) { hit = false; icon.classList.remove("hit"); }
  };
  const up = () => {
    clearTimeout(timer);
    document.removeEventListener("pointermove", move);
    document.removeEventListener("pointerup", up);
    if (mode === "swipe" && row) {
      row.style.transition = "transform 0.2s ease-out";
      row.style.transform = "";
      const r = row, ic = icon;
      setTimeout(() => { r.style.transition = ""; if (ic) ic.remove(); }, 220);
      if (hit) { longPressed = true; setTimeout(() => { longPressed = false; }, 300); setReply(m); }
    }
    mode = null; row = null; icon = null; hit = false;
  };
  node.addEventListener("pointerdown", (e) => {
    if (e.pointerType !== "mouse" || e.button !== 0) return;
    if (e.target.closest("button, a, video, audio, input, textarea")) return;
    sx = e.clientX; sy = e.clientY; mode = null; hit = false; longPressed = false;
    timer = setTimeout(() => {
      if (mode) return;
      longPressed = true;
      setTimeout(() => { longPressed = false; }, 400);
      openMessageMenu(m);
    }, 500);
    document.addEventListener("pointermove", move);
    document.addEventListener("pointerup", up);
  });
  // 마우스를 올리면 작은 버튼 (컴퓨터에서만 보임)
  if (m.deleted || m.type === "system") return;
  const row0 = () => node.closest(".msg");
  node.addEventListener("mouseenter", () => {
    const r = row0();
    if (!r || r.querySelector(".hover-acts")) return;
    const bar = el("div", "hover-acts");
    const rb = el("button", "", "↩");
    rb.type = "button"; rb.title = "답장";
    rb.addEventListener("click", (e) => { e.stopPropagation(); setReply(m); });
    const eb = el("button", "", "☺");
    eb.type = "button"; eb.title = "감정 표현 · 메뉴";
    eb.addEventListener("click", (e) => { e.stopPropagation(); openMessageMenu(m); });
    if ($("chat-text").disabled) rb.classList.add("hidden");
    bar.append(rb, eb);
    r.style.position = "relative";
    r.appendChild(bar);
    r.addEventListener("mouseleave", () => bar.remove(), { once: true });
  });
}

// 말풍선을 오른쪽으로 밀면 답장 (카톡처럼)
function attachSwipeReply(node, m) {
  let sx = 0, sy = 0, dx = 0, mode = null, row = null, icon = null, hit = false;
  node.addEventListener("touchstart", (e) => {
    if (e.touches.length !== 1) return;
    sx = e.touches[0].clientX; sy = e.touches[0].clientY; dx = 0; mode = null; hit = false;
    row = node.closest(".msg");
  }, { passive: true });
  node.addEventListener("touchmove", (e) => {
    if (!row || e.touches.length !== 1) return;
    const x = e.touches[0].clientX - sx, y = e.touches[0].clientY - sy;
    if (!mode) {
      if (Math.abs(x) < 8 && Math.abs(y) < 8) return;
      mode = x > 0 && Math.abs(x) > Math.abs(y) * 1.4 && !m.deleted && !$("chat-text").disabled ? "swipe" : "scroll";
      if (mode === "swipe") {
        icon = el("div", "swipe-reply-icon", "↩");
        row.style.position = "relative";
        row.appendChild(icon);
      }
    }
    if (mode !== "swipe") return;
    dx = Math.max(0, Math.min(90, x));
    const pull = dx < 60 ? dx : 60 + (dx - 60) * 0.3;
    row.style.transform = `translateX(${pull}px)`;
    icon.style.opacity = Math.min(1, dx / 60);
    icon.style.transform = `translateY(-50%) scale(${0.6 + Math.min(1, dx / 60) * 0.5})`;
    if (dx >= 60 && !hit) { hit = true; icon.classList.add("hit"); try { navigator.vibrate && navigator.vibrate(10); } catch (er) { /* 괜찮음 */ } }
    if (dx < 60 && hit) { hit = false; icon.classList.remove("hit"); }
  }, { passive: true });
  const end = () => {
    if (mode === "swipe" && row) {
      row.style.transition = "transform 0.2s ease-out";
      row.style.transform = "";
      const r = row, ic = icon;
      setTimeout(() => { r.style.transition = ""; if (ic) ic.remove(); }, 220);
      if (hit) { longPressed = true; setReply(m); }
    }
    mode = null; row = null; icon = null;
  };
  node.addEventListener("touchend", end);
  node.addEventListener("touchcancel", end);
}

function openMessageMenu(m) {
  menuMsg = m;
  $("mm-reply").classList.toggle("hidden", !!m.deleted || !!(currentRoom && $("chat-text").disabled));
  $("mm-edit").classList.toggle("hidden", !canEdit(m));
  const mine = m.sender === myPhone;
  const isImage = m.type === "image";
  const isEmo = m.type === "emoticon";
  const isVoice = m.type === "voice";
  $("msg-menu-preview").textContent = isImage ? "사진" : isEmo ? "이모티콘" : isVoice ? "🎤 음성 메시지" : m.text;
  $("mm-copy").classList.toggle("hidden", isImage || isEmo || isVoice);
  const vsrc = m.type === "video" && !m.deleted && /^https:\/\/onchat\.joshlee151001\.workers\.dev\/v\//.test(m.video || "") && (m.clientAt || 0) + VIDEO_KEEP > Date.now();
  $("mm-save").classList.toggle("hidden", !(vsrc || (isImage && safeImage(m.image))));
  $("mm-save").textContent = vsrc ? "📥 동영상 저장" : "📥 사진 저장";
  $("mm-unsend").classList.toggle("hidden", !(mine && Date.now() - m.clientAt < UNSEND_LIMIT));
  $("mm-report").classList.toggle("hidden", mine || !!m.deleted || m.type === "system" || !m.sender);
  renderMenuReacts(m);
  if (m.type === "poll") { $("mm-copy").classList.add("hidden"); $("msg-menu-preview").textContent = "📊 " + ((m.poll && m.poll.q) || ""); }
  if (m.type === "rps") { $("mm-copy").classList.add("hidden"); $("msg-menu-preview").textContent = "✊ 가위바위보"; }
  if (m.type === "chess" || m.type === "video" || m.type === "loc" || m.type === "todo") { $("mm-copy").classList.add("hidden"); $("msg-menu-preview").textContent = m.text || ""; }
  openModal("msg-menu");
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
  } catch (e) {
    // 파일로 열었거나 권한이 없을 때 예전 방식으로
    const ta = el("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    document.execCommand("copy");
    ta.remove();
  }
}

/* ---------- 답장 ---------- */
let replyTo = null; // { roomId, id, sender, text }

function replyPreview(m) {
  if (m.deleted) return "삭제된 메시지";
  if (m.type === "image") return m.expired ? "사진 (기간 지남)" : "사진";
  if (m.type === "voice") return `🎤 음성 메시지 (${fmtDur(m.dur || 0)})`;
  if (m.type === "poll") return `📊 투표: ${(m.poll && m.poll.q) || ""}`;
  if (m.type === "emoticon") {
    if (m.ugc) { const v = ugcCache.get(String(m.ugc).split(":")[0]); return v && !(v instanceof Promise) ? `이모티콘 (${v.name})` : "이모티콘"; }
    const emo = emoticonOf(m.emo);
    return emo ? `이모티콘 (${emo.name})` : "이모티콘";
  }
  return String(m.text || "").replace(/\s+/g, " ").slice(0, 80);
}

function setReply(m) {
  replyTo = m && currentRoom ? { roomId: currentRoom.id, id: m.id, sender: m.sender, text: replyPreview(m) } : null;
  if (replyTo && editing) cancelEdit(false);
  renderComposeBar();
  if (replyTo) $("chat-text").focus();
}

// 입력창 위 막대: 답장 중 / 수정 중
function renderComposeBar() {
  const bar = $("reply-bar");
  if (editing) {
    bar.classList.remove("hidden");
    $("reply-name").textContent = "메시지 수정 중";
    $("reply-text").textContent = editing.original;
    return;
  }
  bar.classList.toggle("hidden", !replyTo);
  if (!replyTo) return;
  $("reply-name").textContent = replyTo.sender === myPhone ? "나에게 답장" : `${nameOf(replyTo.sender)}에게 답장`;
  $("reply-text").textContent = replyTo.text;
}

/* ---------- 메시지 수정 (내 글, 24시간 안) ---------- */
let editing = null; // { roomId, id, clientAt, original }

function canEdit(m) {
  return !!m && m.sender === myPhone && m.type === "text" && !m.deleted && Date.now() - m.clientAt < UNSEND_LIMIT
    && !!currentRoom && !$("chat-text").disabled;
}

function startEdit(m) {
  replyTo = null;
  editing = { roomId: currentRoom.id, id: m.id, clientAt: m.clientAt, original: m.text || "" };
  chatText.value = m.text || "";
  autoGrow();
  $("send-btn").disabled = !chatText.value.trim();
  renderComposeBar();
  chatText.focus();
  chatText.setSelectionRange(chatText.value.length, chatText.value.length);
}

function cancelEdit(clearInput = true) {
  if (!editing) return;
  editing = null;
  if (clearInput) {
    chatText.value = "";
    autoGrow();
    $("send-btn").disabled = true;
  }
  renderComposeBar();
}

async function saveEdit(text) {
  const ed = editing;
  const room = currentRoom;
  if (!ed || !room || room.id !== ed.roomId) return cancelEdit();
  if (text === ed.original) return cancelEdit();
  if (Date.now() - ed.clientAt >= UNSEND_LIMIT) {
    cancelEdit();
    toast("보낸 지 24시간이 지나서 수정할 수 없어요");
    return;
  }
  const batch = writeBatch(db);
  batch.update(doc(db, "rooms", room.id, "messages", ed.id), { text, edited: true, editedAt: Date.now() });
  // 마지막 메시지면 채팅 목록 미리보기도 바꿈
  if (room.lastAt === ed.clientAt) batch.update(doc(db, "rooms", room.id), { lastMessage: text.slice(0, 200) });
  cancelEdit();
  try {
    await batch.commit();
    patchLocalMessage(ed.id, { text, edited: true });
  } catch (err) {
    console.error(err);
    toast("수정하지 못했어요");
  }
}

$("mm-edit").addEventListener("click", () => {
  const m = menuMsg;
  closeModal("msg-menu");
  if (!canEdit(m)) {
    toast("보낸 지 24시간이 지나서 수정할 수 없어요");
    return;
  }
  startEdit(m);
});

// 보낼 때 붙일 답장 정보 (다른 방이면 안 붙임)
function takeReply() {
  if (!replyTo || !currentRoom || replyTo.roomId !== currentRoom.id) return null;
  const r = { id: replyTo.id, sender: replyTo.sender, text: replyTo.text };
  setReply(null);
  return r;
}

$("mm-reply").addEventListener("click", () => {
  if (!menuMsg) return;
  closeModal("msg-menu");
  setReply(menuMsg);
});
$("reply-cancel").addEventListener("click", () => {
  if (editing) cancelEdit();
  else setReply(null);
});

// 답장 인용 박스
function makeReplyQuote(reply) {
  const q = el("div", "reply-quote");
  const original = roomMessages.find((x) => x.id === reply.id);
  const who = reply.sender === myPhone ? "나" : nameOf(reply.sender);
  q.appendChild(el("div", "rq-name", `${who}에게 답장`));
  q.appendChild(el("div", "rq-text", original && original.deleted ? "삭제된 메시지" : String(reply.text || "")));
  q.addEventListener("click", () => jumpToMessage(reply.id));
  return q;
}

function jumpToMessage(id) {
  const row = [...$("msg-list").querySelectorAll(".msg")].find((r) => r.dataset.id === id || (r.dataset.ids || "").split(",").includes(id));
  if (!row) {
    toast("예전 메시지라 위에서 '이전 대화 더 보기'를 눌러 주세요");
    return;
  }
  row.scrollIntoView({ block: "center", behavior: "smooth" });
  row.classList.remove("flash");
  void row.offsetWidth;
  row.classList.add("flash");
}

$("mm-copy").addEventListener("click", async () => {
  if (!menuMsg) return;
  await copyText(menuMsg.text || "");
  closeModal("msg-menu");
  toast("복사했어요");
});

$("mm-save").addEventListener("click", () => {
  if (!menuMsg) return;
  const src = menuMsg.type === "video" ? menuMsg.video : safeImage(menuMsg.image);
  if (!src) return;
  closeModal("msg-menu");
  if (menuMsg.type === "video") toast("📥 동영상 받는 중...");
  saveMedia(src, `onchat-${menuMsg.clientAt}`, null);
});

// 모두에게서 삭제: 내용을 지우고 "삭제된 메시지입니다."로 표시
$("mm-unsend").addEventListener("click", async () => {
  const m = menuMsg;
  const room = currentRoom;
  if (!m || !room) return;
  if (Date.now() - m.clientAt >= UNSEND_LIMIT) {
    toast("보낸 지 24시간이 지나서 모두에게서 삭제할 수 없어요");
    closeModal("msg-menu");
    return;
  }
  if (!confirm("모두에게서 삭제할까요? 상대방 화면에서도 지워져요.")) return;

  const batch = writeBatch(db);
  const wipe = { deleted: true, text: "", image: "" };
  if (m.type === "emoticon") { wipe.emo = ""; if (m.ugc) wipe.ugc = ""; }
  if (m.type === "voice") wipe.audio = "";
  if (m.type === "video") { wipe.video = ""; wipe.poster = ""; }
  batch.update(doc(db, "rooms", room.id, "messages", m.id), wipe);
  if (room.lastAt === m.clientAt) {
    // 방 목록 미리보기도 바꿈
    batch.update(doc(db, "rooms", room.id), { lastMessage: "삭제된 메시지입니다." });
  }
  try {
    await batch.commit();
    closeModal("msg-menu");
    patchLocalMessage(m.id, { deleted: true, text: "", image: "", audio: "" });
    if (voicePlaying && voicePlaying.id === m.id) stopVoicePlay();
    if (editing && editing.id === m.id) cancelEdit();
  } catch (err) {
    console.error(err);
    toast("삭제하지 못했어요");
  }
});

// 나에게서 삭제: 내 화면에서만 안 보이게 (다른 기기에서도 안 보임)
$("mm-hide").addEventListener("click", async () => {
  const m = menuMsg;
  if (!m || !currentRoom) return;
  try {
    await updateDoc(doc(db, "rooms", currentRoom.id, "messages", m.id), {
      hiddenFor: arrayUnion(myPhone),
    });
    closeModal("msg-menu");
    patchLocalMessage(m.id, { hiddenFor: [...(m.hiddenFor || []), myPhone] });
  } catch (err) {
    console.error(err);
    toast("삭제하지 못했어요");
  }
});

/* ================= 메시지 보내기 ================= */
const chatText = $("chat-text");

function autoGrow() {
  chatText.style.height = "auto";
  chatText.style.height = Math.min(chatText.scrollHeight, 110) + "px";
  $("send-btn").disabled = chatText.value.trim() === "" || chatText.disabled;
}
chatText.addEventListener("input", () => {
  autoGrow();
  if (chatText.value.trim()) sendTyping();
  else clearTyping();
});

// 컴퓨터: Enter = 보내기, Shift+Enter = 줄바꿈
// 폰: Enter = 줄바꿈 (보내기는 ➤ 버튼) — 카톡처럼
// isComposing: 한글 조합 중 Enter는 무시 (안 그러면 마지막 글자가 한 번 더 보내짐)
chatText.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing && e.keyCode !== 229 && !phoneKeyboard()) {
    e.preventDefault();
    sendText();
  }
});

$("chat-form").addEventListener("submit", (e) => {
  e.preventDefault();
  sendText();
});

async function sendText() {
  const text = chatText.value.trim();
  if (!text || !currentRoom || !currentRoom.loaded) return;
  chatText.value = "";
  autoGrow();
  chatText.focus();
  clearTyping();
  if (editing) {
    await saveEdit(text);
    return;
  }
  const reply = takeReply();
  // 알림(애플워치)에는 짧게: 줄바꿈은 한 칸으로, 60자 넘으면 …
  const short = text.replace(/\s+/g, " ").trim();
  await sendItems([reply ? { type: "text", text, reply } : { type: "text", text }], (reply ? "↩ " : "") + (short.length > 60 ? short.slice(0, 60) + "…" : short));
}

// 사진 보내기 (한 번에 최대 10장)
const MAX_PHOTOS = 10;
$("attach-btn").addEventListener("click", () => $("photo-input").click());

$("photo-input").addEventListener("change", async (e) => {
  let files = [...e.target.files];
  e.target.value = "";
  if (!files.length || !currentRoom) return;
  const room = currentRoom; // 압축하는 동안 다른 방으로 가도 원래 방으로 보냄
  if (files.length > MAX_PHOTOS) {
    toast(`사진은 한 번에 ${MAX_PHOTOS}장까지 보낼 수 있어요`);
    files = files.slice(0, MAX_PHOTOS);
  }

  $("attach-btn").disabled = true;
  toast(files.length > 1 ? `사진 ${files.length}장 보내는 중...` : "사진 보내는 중...");
  try {
    // 여러 장이면 한 번에 보내는 양(10MB)을 넘지 않게 장당 조금 더 작게
    const maxBytes = files.length > 1 ? 450000 : 700000;
    const images = [];
    for (const f of files) {
      images.push(await compressImage(f, { maxSide: 1280, quality: 0.75, maxBytes }));
    }
    const groupId = images.length > 1 ? "g" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6) : null;
    const items = images.map((image) =>
      groupId ? { type: "image", image, text: "", groupId } : { type: "image", image, text: "" }
    );
    await sendItems(items, images.length > 1 ? `📷 사진 ${images.length}장` : "📷 사진", null, room);
  } catch (err) {
    toast(err.message || "사진을 보내지 못했어요");
  } finally {
    $("attach-btn").disabled = chatText.disabled;
  }
});

/* ---------- 실제로 보내기 (실패하면 ! 표시로 남겨둠) ---------- */
const failedSends = new Map(); // 방 번호 → [{ id, items, preview }]
function failedOf(roomId) {
  return failedSends.get(roomId) || [];
}

// 메시지 저장 + 방 정보 갱신을 한 번에 (둘 중 하나만 되는 일 없게)
async function sendItems(items, preview, retryId = null, room = currentRoom) {
  if (!room) return false;

  // 인터넷이 끊겨 있으면 저장해 뒀다가 연결되면 자동으로 보내요
  if (!navigator.onLine) {
    keepFailed(room.id, items, preview, retryId);
    if (!retryId) toast("📶 인터넷이 없어요. 연결되면 자동으로 보낼게요");
    return false;
  }

  const now = Date.now();
  const lastAt = now + items.length - 1;
  const batch = writeBatch(db);
  items.forEach((item, i) => {
    const msgRef = doc(collection(db, "rooms", room.id, "messages")); // 새 메시지 자리 (자동 ID)
    batch.set(msgRef, { ...item, sender: myPhone, clientAt: now + i, createdAt: serverTimestamp() });
  });

  const roomUpdate = {
    lastMessage: preview,
    lastAt,
    lastSender: myPhone,
    [`lastRead.${myPhone}`]: lastAt,
  };
  // 받을 사람: 단톡은 지금 멤버, 1:1은 상대가 나갔어도 다시 불러옴 (카톡 방식)
  let recipients = room.members.filter((p) => p !== myPhone);
  if (!isGroup(room)) {
    const partner = dmPartner(room);
    recipients = [partner];
    if (!room.members.includes(partner)) {
      roomUpdate.members = arrayUnion(partner);
      roomUpdate[`joinedAt.${partner}`] = now;
    }
  }
  recipients.forEach((p) => (roomUpdate[`unread.${p}`] = increment(1)));
  batch.update(doc(db, "rooms", room.id), roomUpdate);

  try {
    await batch.commit();
    if (retryId) dropFailed(room.id, retryId);
    requestPush(room.id, room);
    statBump(items);
    return true;
  } catch (err) {
    console.warn(err);
    keepFailed(room.id, items, preview, retryId);
    if (!retryId) toast("메시지를 보내지 못했어요. 연결이 좋아지면 다시 보낼게요");
    return false;
  }
}

function keepFailed(roomId, items, preview, retryId) {
  if (!retryId) {
    const entry = { id: "f" + Date.now() + Math.random().toString(36).slice(2, 6), items, preview, at: Date.now() };
    failedSends.set(roomId, [...failedOf(roomId), entry]);
  } else {
    const e = failedOf(roomId).find((f) => f.id === retryId);
    if (e) e.tries = (e.tries || 0) + 1;
  }
  saveOutbox();
  if (currentRoom && currentRoom.id === roomId) renderMessages(true);
}

function dropFailed(roomId, id) {
  failedSends.set(roomId, failedOf(roomId).filter((f) => f.id !== id));
  saveOutbox();
  if (currentRoom && currentRoom.id === roomId) renderMessages(false);
}

// 못 보낸 메시지는 폰에 저장 (앱을 껐다 켜도 남아 있어요)
const outboxKey = () => "onchat-outbox-" + myPhone;
function saveOutbox() {
  if (!myPhone) return;
  const obj = {};
  for (const [rid, list] of failedSends) if (list.length) obj[rid] = list;
  try {
    const json = JSON.stringify(obj);
    if (json === "{}") localStorage.removeItem(outboxKey());
    else if (json.length < 3000000) localStorage.setItem(outboxKey(), json);
  } catch (e) { /* 저장 공간이 꽉 차면 이번 실행에서만 기억 */ }
}
function loadOutbox() {
  try {
    const obj = JSON.parse(localStorage.getItem(outboxKey()) || "{}");
    for (const rid of Object.keys(obj)) if (Array.isArray(obj[rid]) && !failedSends.has(rid)) failedSends.set(rid, obj[rid]);
  } catch (e) { /* 괜찮음 */ }
}
let flushing = false;
async function flushOutbox() {
  if (flushing || !navigator.onLine || !myPhone || !roomsLoaded) return;
  flushing = true;
  let sent = 0;
  try {
    for (const [rid, list] of [...failedSends]) {
      const room = allRooms.find((r) => r.id === rid);
      if (!room) continue;
      for (const entry of [...list]) {
        if ((entry.tries || 0) >= 5) continue; // 5번 넘게 실패하면 직접 다시 보내기
        if (await sendItems(entry.items, entry.preview, entry.id, room)) sent++;
        else if (!navigator.onLine) return;
      }
    }
  } finally {
    flushing = false;
    if (sent) toast(`📶 못 보낸 메시지 ${sent}개를 보냈어요`);
  }
}
function updateOffline() {
  $("offline-pill").classList.toggle("hidden", navigator.onLine || !myPhone);
}
window.addEventListener("offline", updateOffline);
window.addEventListener("online", () => { updateOffline(); setTimeout(flushOutbox, 800); });
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") setTimeout(flushOutbox, 1200); });

let failMenuEntry = null;
function openFailMenu(entry) {
  failMenuEntry = entry;
  openModal("fail-menu");
}
$("fm-retry").addEventListener("click", async () => {
  const entry = failMenuEntry;
  closeModal("fail-menu");
  if (entry && currentRoom) await sendItems(entry.items, entry.preview, entry.id);
});
$("fm-delete").addEventListener("click", () => {
  const entry = failMenuEntry;
  closeModal("fail-menu");
  if (entry && currentRoom) dropFailed(currentRoom.id, entry.id);
});

/* ================= 오래된 사진 정리 ================= */
// 무료 저장 공간(1GB)이 차지 않게, 내가 보낸 사진 중 30일 지난 건 사진만 지움 ("기간이 지난 사진이에요")
// 하루에 한 번, 이어서 정리한 위치를 기억해서 같은 메시지를 또 읽지 않음
const PHOTO_KEEP_DAYS = 30;
let cleanupScheduled = false;

async function cleanupOldPhotos(mySession) {
  if (mySession !== session || !myPhone) return;
  const key = "onchat-cleanup:" + myPhone;
  let state = {};
  try { state = JSON.parse(localStorage.getItem(key) || "{}"); } catch (e) { state = {}; }
  if (Date.now() - (state.at || 0) < 24 * 3600 * 1000) return;
  const cutoff = Date.now() - PHOTO_KEEP_DAYS * 24 * 3600 * 1000;
  const done = state.done || {};
  let cleaned = 0;

  for (const room of allRooms) {
    if (mySession !== session) return;
    const join = myJoinOf(room);
    if ((done[room.id] || 0) >= cutoff || (room.lastAt || 0) < join) continue;
    let after = Math.max(done[room.id] || 0, join - 1);
    // 한 방에 최대 300개씩 읽음 (나머지는 다음 날)
    const snap = await getDocs(
      query(
        collection(db, "rooms", room.id, "messages"),
        where("clientAt", ">=", join),
        where("clientAt", "<", cutoff),
        orderBy("clientAt"),
        startAfter(after),
        limit(300)
      )
    );
    if (mySession !== session) return;
    const batch = writeBatch(db);
    let n = 0;
    for (const d of snap.docs) {
      const m = d.data();
      if (m.sender === myPhone && m.type === "image" && m.image) {
        batch.update(doc(db, "rooms", room.id, "messages", d.id), { image: "", expired: true });
        n++;
      }
      after = Math.max(after, m.clientAt || 0);
    }
    if (n) await batch.commit();
    cleaned += n;
    done[room.id] = snap.docs.length === 300 ? after : cutoff;
  }
  try { localStorage.setItem(key, JSON.stringify({ at: Date.now(), done })); } catch (e) { /* 괜찮음 */ }
  if (cleaned) console.log(`오래된 사진 ${cleaned}장 정리`);
}

/* ================= 프로필 실시간 반영 ================= */
const userWatch = new Map(); // 번호 → 감시 끄기
const changedUsers = new Set();
let userFlushTimer = null;

function watchUser(phone) {
  if (!phone || phone === myPhone || userWatch.has(phone)) return;
  const mySession = session;
  const stop = onSnapshot(
    doc(db, "users", phone),
    (snap) => {
      if (mySession !== session || !snap.exists()) return;
      cacheUser(snap.data());
      changedUsers.add(phone);
      clearTimeout(userFlushTimer);
      userFlushTimer = setTimeout(flushUserChanges, 60); // 여러 명 한꺼번에 바뀌면 한 번만 다시 그림
    },
    (e) => console.warn(e)
  );
  userWatch.set(phone, stop);
}

function stopUserWatch() {
  userWatch.forEach((s) => s());
  userWatch.clear();
  changedUsers.clear();
  clearTimeout(userFlushTimer);
}

function rebuildFriends() {
  friends = [...friendSet]
    .map((p) => userInfo.get(p))
    .filter(Boolean)
    .map(withAlias)
    .sort((a, b) => a.nickname.localeCompare(b.nickname, "ko"));
  friends.forEach((f) => watchPresence(f.phone));
  renderFriends();
}

function flushUserChanges() {
  const changed = new Set(changedUsers);
  changedUsers.clear();
  if (!myPhone) return;
  rebuildFriends();
  applyRoomFilter();
  if (currentRoom && currentRoom.loaded && currentRoom.members.some((p) => changed.has(p))) {
    fillTitle($("chat-title"), currentRoom);
    renderMessages(false);
  }
  // 보고 있는 프로필이 바뀌었으면 다시 그림
  if (profileShown && changed.has(profileShown.phone) && !$("profile-modal").classList.contains("hidden")) {
    refreshProfileView();
  }
}

/* ================= 접속 중 / 입력 중 (Realtime Database) ================= */
// Firestore엔 "창 닫히면 자동으로 지우기" 기능이 없어서, 이것만 Realtime Database를 씀
const presence = new Map();      // 번호 → { online, lastSeen }
const presenceWatch = new Map(); // 번호 → 감시 끄기 함수
let presenceStops = [];

// 접속 정보는 계정 ID(uid)로 저장 (Realtime Database 규칙이 전화번호를 모르기 때문)
let myConnRef = null;
let myWatchRef = null;   // presence/{uid}/watch/{이 기기 번호} = 보는 중이면 시간
// 이 기기만의 번호 (알림 서버가 "보는 중인 기기"만 빼고 보내려고)
const DEV_ID = (() => {
  try {
    let d = localStorage.getItem("onchat-dev");
    if (!d || !/^[a-z0-9]{8,20}$/.test(d)) { d = Math.random().toString(36).slice(2, 12).padEnd(10, "0"); localStorage.setItem("onchat-dev", d); }
    return d;
  } catch (e) { return ""; }
})();
let serverOffset = 0;      // 내 폰 시계와 서버 시계 차이
const WATCH_FRESH = 75000; // "보는 중" 표시가 이 시간 안에 새로 찍혀야 진짜 보는 중
// 값: 보는 중이면 서버 시간(30초마다 새로 찍음), 내렸으면 0
// 예전엔 1로 저장했는데, 아이폰은 앱을 내리면 바로 재워서 0으로 못 바꾸고 1이 남음
// → 서버가 "보고 있네" 하고 알림을 안 보내던 문제가 있었음
function lockShown() {
  const el = document.getElementById("lock-screen");
  return !!el && !el.classList.contains("hidden");
}
function presenceValue() {
  // Face ID 잠금 화면이 떠 있으면 메시지를 못 읽으니까 "안 보는 중"으로 침
  // (안 그러면 서버가 "보고 있네" 하고 알림을 안 보냄)
  // 컴퓨터는 창이 다른 창 뒤에 있어도 "visible" 이라서, 진짜 그 창을 쓰는 중(hasFocus)인지도 봄
  // (안 그러면 컴퓨터에 온챗을 띄워만 놔도 폰으로 알림이 하나도 안 감)
  return document.visibilityState === "visible" && document.hasFocus() && !lockShown() ? rtdbNow() : 0;
}
function setPresenceValue() {
  // 연결을 끊었다가 다시 켜는 중이면 새 접속 정보가 따로 만들어짐 (예전 것에 쓰면 안 지워진 채 남음)
  if (myConnRef && !rtdbOff) dbSet(myConnRef, presenceValue()).catch(() => {});
  if (myWatchRef && !rtdbOff) dbSet(myWatchRef, presenceValue()).catch(() => {});
}
document.addEventListener("visibilitychange", setPresenceValue);
window.addEventListener("focus", setPresenceValue);
window.addEventListener("blur", setPresenceValue);
window.addEventListener("pagehide", () => {
  if (myConnRef && !rtdbOff) dbSet(myConnRef, 0).catch(() => {});
  if (myWatchRef && !rtdbOff) dbSet(myWatchRef, 0).catch(() => {});
});
function isWatchingValue(c) {
  // (예전 방식의 1 은 이제 안 봄: 끊긴 접속에 1 이 남아 있으면 알림이 영영 안 갔음)
  return typeof c === "number" && c > 1 && Date.now() + serverOffset - c < WATCH_FRESH;
}

function startPresence() {
  const uid = auth.currentUser && auth.currentUser.uid;
  if (!uid) return;
  let myConn = null;
  const lastSeenRef = dbRef(rtdb, `presence/${uid}/lastSeen`);
  const stop = onValue(dbRef(rtdb, ".info/connected"), async (snap) => {
    if (snap.val() !== true) return;
    try {
      myConn = dbPush(dbRef(rtdb, `presence/${uid}/conns`)); // 기기(창)마다 하나
      await onDisconnect(myConn).remove();
      await onDisconnect(lastSeenRef).set(rtdbNow());
      // 값: 1 = 앱을 보고 있음, 0 = 켜져만 있음 (보고 있으면 서버 알림을 안 받음)
      await dbSet(myConn, presenceValue());
      myConnRef = myConn;
      if (DEV_ID) {
        const w = dbRef(rtdb, `presence/${uid}/watch/${DEV_ID}`);
        await onDisconnect(w).remove();
        await dbSet(w, presenceValue());
        myWatchRef = w;
      }
    } catch (e) {
      console.warn("접속 표시를 저장하지 못했어요 (Realtime Database 규칙 확인)", e);
    }
  });
  const stopOffset = onValue(dbRef(rtdb, ".info/serverTimeOffset"), (s) => { serverOffset = Number(s.val()) || 0; });
  const beat = setInterval(() => { if (document.visibilityState === "visible" && document.hasFocus()) setPresenceValue(); }, 30000);
  presenceStops.push(() => {
    stop();
    stopOffset();
    clearInterval(beat);
    myConnRef = null;
    if (myWatchRef) { dbRemove(myWatchRef).catch(() => {}); myWatchRef = null; }
    if (myConn) {
      dbRemove(myConn).catch(() => {});
      dbSet(lastSeenRef, Date.now()).catch(() => {});
    }
  });
}

function stopPresence() {
  presenceStops.forEach((s) => s());
  presenceStops = [];
  presenceWatch.forEach((s) => s());
  presenceWatch.clear();
  presence.clear();
}

function watchPresence(phone) {
  if (!phone || phone === myPhone || presenceWatch.has(phone)) return;
  const uid = userOf(phone).uid;
  if (!uid) return; // 예전 버전 프로필(계정 연결 전)은 접속 표시 없음
  const stop = onValue(
    dbRef(rtdb, `presence/${uid}`),
    (snap) => {
      const v = snap.val() || {};
      const conns = v.conns ? Object.values(v.conns) : [];
      presence.set(phone, {
        online: conns.length > 0,
        conns, // 보는 중인지는 쓸 때 시간으로 다시 확인 (isWatchingValue)
        lastSeen: v.lastSeen || 0,
      });
      onPresenceChange(phone);
    },
    (e) => console.warn(e)
  );
  presenceWatch.set(phone, stop);
}

function isOnline(phone) {
  return !!(presence.get(phone) && presence.get(phone).online);
}

function onPresenceChange(phone) {
  if (friendSet.has(phone)) renderFriends();
  if (currentRoom && !isGroup(currentRoom) && dmPartner(currentRoom) === phone) renderChatSub();
}

// 1:1 방 제목 아래: "접속 중" / "5분 전 접속"
function renderChatSub() {
  const sub = $("chat-sub");
  if (isSelfRoom(currentRoom)) { sub.classList.remove("on"); sub.textContent = "메모·링크·사진을 나한테만 보내 둬요"; return; }
  if (!currentRoom || isGroup(currentRoom)) {
    sub.textContent = "";
    return;
  }
  const p = presence.get(dmPartner(currentRoom));
  sub.classList.toggle("on", !!(p && p.online));
  if (!p) sub.textContent = "";
  else if (p.online) sub.textContent = "접속 중";
  else if (p.lastSeen) sub.textContent = lastSeenText(p.lastSeen);
  else sub.textContent = "";
}

function lastSeenText(ms) {
  const min = Math.floor((Date.now() - ms) / 60000);
  if (min < 1) return "방금 전 접속";
  if (min < 60) return `${min}분 전 접속`;
  const hours = Math.floor(min / 60);
  if (hours < 24) return `${hours}시간 전 접속`;
  const days = Math.floor(hours / 24);
  return days < 7 ? `${days}일 전 접속` : "접속한 지 오래됨";
}
setInterval(() => {
  if (!document.hidden) renderChatSub();
}, 60000);

// 입력 중: 글자 칠 때 3초에 한 번만 저장, 6초 넘게 소식 없으면 안 보이게
let typingState = {};
let typingStop = null;
let lastTypingSent = 0;

function listenTyping(roomId) {
  typingState = {};
  typingStop = onValue(
    dbRef(rtdb, `typing/${roomId}`),
    (snap) => {
      typingState = snap.val() || {};
      renderTyping();
    },
    (e) => console.warn(e)
  );
}
setInterval(() => {
  // 채팅방 안에서 누가 입력 중일 때만 (입력 표시 지우기용)
  if (!document.hidden && currentRoom && Object.keys(typingState).length) renderTyping();
}, 2000);

function renderTyping() {
  const line = $("typing-line");
  if (!currentRoom || !currentRoom.loaded) {
    line.classList.add("hidden");
    return;
  }
  const now = Date.now();
  const who = Object.values(typingState)
    .filter((v) => v && v.p !== myPhone && now - v.t < 6000 && currentRoom.members.includes(v.p) && !blocked.has(v.p))
    .map((v) => nameOf(v.p));
  if (who.length === 0) {
    line.classList.add("hidden");
    return;
  }
  line.textContent = who.length === 1 ? `${who[0]}님이 입력 중...` : `${who[0]}님 외 ${who.length - 1}명이 입력 중...`;
  line.classList.remove("hidden");
}

function sendTyping() {
  if (!currentRoom || !myPhone) return;
  const now = Date.now();
  if (now - lastTypingSent < 3000) return;
  lastTypingSent = now;
  const uid = auth.currentUser && auth.currentUser.uid;
  if (!uid) return;
  const r = dbRef(rtdb, `typing/${currentRoom.id}/${uid}`);
  dbSet(r, { p: myPhone, t: now }).catch(() => {});
  onDisconnect(r).remove().catch(() => {});
}

function clearTyping(roomId) {
  const id = roomId || (currentRoom && currentRoom.id);
  const uid = auth.currentUser && auth.currentUser.uid;
  if (id && uid && lastTypingSent) {
    dbRemove(dbRef(rtdb, `typing/${id}/${uid}`)).catch(() => {});
  }
  lastTypingSent = 0;
}

/* ================= 톡챗 (보이스톡, WebRTC) ================= */
// 연결 신호(제안/응답/주소)는 Firestore calls/{id} 로 주고받고, 목소리는 두 폰이 직접 주고받음
const CALL_RING_MS = 40000; // 40초 안 받으면 부재중
let call = null;            // 지금 통화 { id, role, partner, roomId, pc, stream, state, ... }
const seenCalls = new Set();

function talkSupported() {
  return !!(window.RTCPeerConnection && navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
}

// 연결 도우미 서버 목록 (알림 서버에 중계(TURN)가 설정돼 있으면 그것도 씀)
// 중계가 없으면: 같은 와이파이·집 인터넷끼리는 되지만, 데이터(LTE/5G)·차 안·학교 와이파이에선 연결이 자주 막혀요
let iceHasTurn = false;
function onCellular() {
  const cn = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
  return !!(cn && cn.type === "cellular");
}
function failHint(c) {
  if (!iceHasTurn) return "📶 와이파이가 아닌 곳(데이터·차 안)에서는 '중계 서버'가 있어야 연결되는데, 지금은 중계 서버가 꺼져 있어요. 둘 다 와이파이에 연결하면 될 수 있어요.";
  if (onCellular()) return "📶 데이터(LTE/5G) 신호가 약해서 연결하지 못했어요. 와이파이에 연결하거나 신호가 좋은 곳에서 다시 걸어 보세요.";
  return "📶 인터넷 연결이 불안정해서 연결하지 못했어요. 와이파이나 데이터 상태를 확인해 주세요.";
}
async function iceServers() {
  const base = [{ urls: ["stun:stun.cloudflare.com:3478", "stun:stun.l.google.com:19302"] }];
  if (!PUSH_URL) return base;
  try {
    const res = await pushApi("/ice", {});
    if (res && res.ok) {
      const j = await res.json();
      if (Array.isArray(j.iceServers) && j.iceServers.length) {
        const list = j.iceServers.map((sv) => ({ ...sv, urls: [].concat(sv.urls).filter((u) => !/:53(\?|$)/.test(u)) }));
        iceHasTurn = list.some((sv) => sv.urls.some((u) => /^turns?:/.test(u)));
        return list;
      }
    }
  } catch (e) { /* 기본값으로 */ }
  return base;
}

/* ---------- 화면 ---------- */
function showCallScreen() {
  const u = userOf(call.partner);
  paintAvatar($("call-avatar"), u);
  $("call-name").textContent = u.nickname;
  $("call-screen").classList.toggle("video", !!call.video);
  $("call-brand").textContent = call.game ? "GAMECHAT · ♟️ 게임챗" : call.video ? "VIDEOCHAT · 비디오챗" : "TALKCHAT · 톡챗";
  $("call-game").classList.toggle("hidden", !call.game);
  if (call.video && call.stream) {
    const vt = call.stream.getVideoTracks()[0];
    if (vt) showLocalVideo(vt, call.facing || "user");
  }
  renderCallScreen();
  $("call-screen").classList.remove("hidden");
}
function renderCallScreen() {
  if (!call) return;
  const incoming = call.role === "callee" && call.state === "ringing";
  $("call-screen").classList.toggle("ringing", call.state === "ringing");
  $("call-accept").classList.toggle("hidden", !incoming);
  $("call-decline").classList.toggle("hidden", !incoming);
  $("call-hang").classList.toggle("hidden", incoming);
  $("call-mute").classList.toggle("hidden", incoming);
  $("call-mute").classList.toggle("on", !!call.muted);
  $("call-speaker").classList.toggle("hidden", incoming);
  $("call-speaker").classList.toggle("on", !!call.speaker && !call.autoFix);
  $("call-cam").classList.toggle("hidden", incoming || !call.video);
  $("call-cam").classList.toggle("on", !!call.camOff);
  $("call-flip").classList.toggle("hidden", incoming || !call.video);
  $("call-screen").classList.toggle("has-remote", !!call.remoteVideo && call.state === "connected");
  const kind = call.game ? "♟️ 게임챗" : call.video ? "비디오챗" : "톡챗";
  let status = "";
  if (call.state === "ringing") status = call.role === "caller" ? `${kind} 거는 중...` : `${kind}이 왔어요`;
  else if (call.state === "connecting") status = "연결 중...";
  else if (call.state === "connected") status = formatDuration(Date.now() - call.connectedAt);
  $("call-status").textContent = status;
}
function formatDuration(ms) {
  const sec = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(sec / 60), ss = String(sec % 60).padStart(2, "0");
  return m >= 60 ? `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}:${ss}` : `${String(m).padStart(2, "0")}:${ss}`;
}

/* ---------- 신호음 ---------- */
let toneTimer = null;
function playTones(kind) {
  stopTones();
  if (!audioCtx) {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (Ctx) audioCtx = new Ctx();
  }
  if (!audioCtx) return;
  clearTimeout(audioSleepTimer);
  audioCtx.resume().catch(() => {});
  const beep = (freqs, len) => {
    const now = audioCtx.currentTime;
    freqs.forEach(([f, start]) => {
      const o = audioCtx.createOscillator(), g = audioCtx.createGain();
      o.type = "sine"; o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, now + start);
      g.gain.exponentialRampToValueAtTime(kind === "ring" ? 0.3 : 0.12, now + start + 0.03);
      g.gain.setValueAtTime(kind === "ring" ? 0.3 : 0.12, now + start + len - 0.05);
      g.gain.exponentialRampToValueAtTime(0.0001, now + start + len);
      o.connect(g).connect(audioCtx.destination);
      o.start(now + start); o.stop(now + start + len + 0.05);
    });
  };
  // ring: 받는 쪽 "띠리링 띠리링", back: 거는 쪽 "뚜─ 뚜─"
  const once = kind === "ring"
    ? () => beep([[1046, 0], [1318, 0.18], [1046, 0.36], [1318, 0.54]], 0.16)
    : () => beep([[425, 0]], 1.0);
  once();
  toneTimer = setInterval(once, kind === "ring" ? 2000 : 3000);
}
function stopTones() {
  clearInterval(toneTimer);
  toneTimer = null;
  sleepAudioSoon();
}

/* ---------- 연결 ---------- */
function sendCandidate(c, cand) {
  setDoc(doc(collection(db, "calls", c.id, "cand")), { from: myPhone, c: cand, at: Date.now() }).catch(() => {});
}
function makePeer(servers) {
  const c = call;
  const pc = new RTCPeerConnection({ iceServers: servers });
  c.outbox = c.outbox || [];
  pc.onicecandidate = (e) => {
    if (!e.candidate || call !== c) return;
    const cand = e.candidate.toJSON();
    // 통화 기록(calls 문서)이 만들어지기 전엔 모아 뒀다가 보냄
    if (c.docReady) sendCandidate(c, cand);
    else c.outbox.push(cand);
  };
  pc.ontrack = (e) => {
    const a = $("call-audio");
    c.remote = e.streams[0] || new MediaStream([e.track]);
    if (e.track.kind === "video") {
      // 상대 얼굴 (소리는 아래 <audio> 로만 내서 두 번 안 나게 muted)
      const v = $("call-remote");
      v.srcObject = c.remote;
      v.muted = true;
      v.play().catch(() => {});
      c.remoteVideo = true;
      renderCallScreen();
      return;
    }
    a.srcObject = c.remote;
    a.play().catch(() => {});
    applySpeaker();
  };
  pc.onconnectionstatechange = () => {
    if (call !== c) return;
    const st = pc.connectionState;
    if (st === "connected") markConnected();
    else if (st === "failed") hangUp("failed");
    else if (st === "disconnected") {
      // 잠깐 끊겼다 돌아올 수 있어서 10초 기다림
      clearTimeout(c.dropTimer);
      c.dropTimer = setTimeout(() => {
        if (call === c && pc.connectionState !== "connected") hangUp("failed");
      }, 10000);
    }
  };
  return pc;
}

// 상대가 보낸 연결 주소 받기 (상대 설명이 들어오기 전 것은 모아 뒀다가)
function listenCandidates() {
  const c = call;
  const seen = new Set();
  c.pending = [];
  const stop = onSnapshot(
    query(collection(db, "calls", c.id, "cand"), where("from", "==", c.partner)),
    (snap) => {
      if (call !== c) return;
      for (const d of snap.docs) {
        if (seen.has(d.id)) continue;
        seen.add(d.id);
        const cand = d.data().c;
        if (c.pc.remoteDescription) c.pc.addIceCandidate(cand).catch(() => {});
        else c.pending.push(cand);
      }
    },
    (e) => console.warn(e)
  );
  c.stops.push(stop);
}
async function flushCandidates() {
  const c = call;
  if (!c) return;
  for (const cand of c.pending.splice(0)) await c.pc.addIceCandidate(cand).catch(() => {});
}

function markConnected() {
  if (call && call.pc && call.video) boostVideo(call.pc);
  if (!call || call.state === "connected") return;
  stopTones();
  call.state = "connected";
  call.connectedAt = Date.now();
  clearTimeout(call.dropTimer);
  clearTimeout(call.ringTimer);
  call.tick = setInterval(renderCallScreen, 1000);
  renderCallScreen();
  const c = call;
  // 비디오챗은 처음부터 스피커, 톡챗은 수화기로 맞춤
  if (c.speaker) { applySpeaker(); renderCallScreen(); return; }
  oldSpeakerFix(c);
}
// 예전 방식: 아이폰은 처음에 소리를 큰 스피커로 내보내는 경우가 있음
// → 신호음이 꺼진 뒤, 스피커 켰다 끄기를 한 번 자동으로 해서 수화기로 돌려놓음
function oldSpeakerFix(c) {
  setTimeout(() => {
    if (call !== c || c.speaker) return;
    c.speaker = true;
    c.autoFix = true;
    applySpeaker();
    setTimeout(() => {
      c.autoFix = false;
      if (call !== c || !c.speaker || c.userSpeaker) return;
      c.speaker = false;
      applySpeaker();
      renderCallScreen();
    }, 400);
  }, 1300);
}

// 스피커: 끄면 귀에 대는 수화기, 켜면 큰 스피커
// 1순위(새 방식): <audio>.setSinkId — 아이폰(iOS 17+ 사파리)은 '' = 큰 스피커, 수화기 장치 id = 수화기
// 2순위(예전 방식): 끄면 <audio>로, 켜면 소리 장치(Web Audio)로 내보냄
let receiverId = null;   // 수화기 장치 id ("" = 못 찾음, null = 아직 안 찾음)
function canSink() { return typeof HTMLMediaElement !== "undefined" && "setSinkId" in HTMLMediaElement.prototype; }
async function findReceiver() {
  if (receiverId !== null) return receiverId;
  try {
    const devs = await navigator.mediaDevices.enumerateDevices();
    const r = devs.find((d) => d.kind === "audiooutput" && /receiver|earpiece|iphone|수화기/i.test(d.label) && !/speaker|스피커/i.test(d.label));
    receiverId = r ? r.deviceId : "";
  } catch (e) { receiverId = ""; }
  return receiverId;
}
// 스피커 켜기
// · 아이폰은 상대 소리(WebRTC)를 담은 <audio> 에 setSinkId 를 해도 무시해요(iOS 26 버그).
//   그래서 상대 소리를 Web Audio 로 한 번 옮겨 담은 "중계 <audio>"(call-relay)를 만들고, 거기에 setSinkId('') 를 해요.
// · setSinkId 가 없는 폰(예전 아이폰 등)은 예전처럼 Web Audio 로 바로 내보내요.
// 스피커 끄기(수화기): 중계를 치우고 원래 <audio> 로 돌아가요. 통화 중 아이폰 기본 출력이 수화기예요.
function relayEl() {
  let r = document.getElementById("call-relay");
  if (!r) {
    r = document.createElement("audio");
    r.id = "call-relay";
    r.autoplay = true;
    r.setAttribute("playsinline", "");
    document.body.append(r);
  }
  return r;
}
function stopRelay(c) {
  if (c.spk) { try { c.spk.disconnect(); } catch (e) { /* 괜찮음 */ } c.spk = null; }
  if (c.relayDest) { c.relayDest = null; }
  // 중계 <audio> 는 버리지 않고(스피커로 정해 둔 길 유지) 잠깐 멈춤
  const r = document.getElementById("call-relay");
  if (r) r.pause();
}
// 손가락으로 누른 순간에 스피커 길을 미리 만들어 둠 (사파리는 누르지 않고 setSinkId 를 부르면 소리가 느려지는 버그가 있음)
let relayPrimed = false;
function primeRelay() {
  if (!canSink()) return;
  const ctx = ensureCtx();
  if (!ctx || !ctx.createMediaStreamDestination) return;
  try {
    if (!primeRelay.dest) primeRelay.dest = ctx.createMediaStreamDestination();
    const r = relayEl();
    if (r.srcObject !== primeRelay.dest.stream) r.srcObject = primeRelay.dest.stream;
    r.setSinkId("").then(() => { relayPrimed = true; }).catch(() => {});
    r.play().catch(() => {});
  } catch (e) { /* 괜찮음 */ }
}
function ensureCtx() {
  if (!audioCtx) {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (Ctx) audioCtx = new Ctx();
  }
  if (audioCtx) { clearTimeout(audioSleepTimer); audioCtx.resume().catch(() => {}); }
  return audioCtx;
}
async function applySpeaker(gesture = false) {
  const c = call;
  if (!c) return;
  const a = $("call-audio");
  if (!c.speaker || !c.remote) {
    stopRelay(c);
    a.muted = false;
    a.play().catch(() => {});
    sleepAudioSoon();
    c.route = "earpiece";
    return;
  }
  const ctx = ensureCtx();
  if (!ctx) return;
  // 크롬은 상대 소리를 어떤 <audio> 에든 틀고 있어야 Web Audio 로 소리가 나와요 → 원래 것은 틀어 두고 소리만 끔
  a.muted = true;
  a.play().catch(() => {});
  if (!c.spk) {
    try { c.spk = ctx.createMediaStreamSource(c.remote); } catch (e) { c.spk = null; a.muted = false; return; }
  }
  try { c.spk.disconnect(); } catch (e) { /* 괜찮음 */ }
  if (canSink() && ctx.createMediaStreamDestination && (gesture || relayPrimed)) {
    try {
      if (!primeRelay.dest) primeRelay.dest = ctx.createMediaStreamDestination();
      c.relayDest = primeRelay.dest;
      c.spk.connect(c.relayDest);
      const r = relayEl();
      if (r.srcObject !== c.relayDest.stream) r.srcObject = c.relayDest.stream;
      if (gesture || !relayPrimed) { await r.setSinkId(""); relayPrimed = true; }
      r.play().catch(() => {});
      c.route = "relay";
      return;
    } catch (e) {
      console.warn("중계 스피커 실패 → 예전 방식", e);
      try { c.spk.disconnect(); } catch (err) { /* 괜찮음 */ }
    }
  }
  c.spk.connect(ctx.destination);
  c.route = "webaudio";
}

// 화질: 1280×720(HD), 초당 30장. 인터넷이 느리면 WebRTC 가 알아서 낮춰요
function camConstraints(facing) {
  return { facingMode: facing || "user", width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30, max: 30 } };
}
// 영상 보내는 속도 상한 (너무 낮으면 흐릿해서 2.5Mbps 까지 허용)
function boostVideo(pc) {
  try {
    pc.getSenders().forEach((sd) => {
      if (!sd.track || sd.track.kind !== "video") return;
      const prm = sd.getParameters();
      if (!prm.encodings || !prm.encodings.length) prm.encodings = [{}];
      prm.encodings[0].maxBitrate = 2500000;
      prm.encodings[0].maxFramerate = 30;
      prm.degradationPreference = "balanced";
      sd.setParameters(prm).catch(() => {});
      try { sd.track.contentHint = "motion"; } catch (e) { /* 괜찮음 */ }
    });
  } catch (e) { /* 괜찮음 */ }
}
async function getMic(video) {
  // 아이폰(iOS 17+): 통화용 소리 설정 (기본은 수화기)
  try { if (navigator.audioSession) navigator.audioSession.type = "play-and-record"; } catch (e) { /* 괜찮음 */ }
  const audio = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };
  if (video) {
    try {
      return await navigator.mediaDevices.getUserMedia({ audio, video: camConstraints("user") });
    } catch (e) {
      toast("카메라를 못 써서 목소리로만 연결해요");
    }
  }
  try {
    return await navigator.mediaDevices.getUserMedia({ audio });
  } catch (e) {
    toast("마이크를 허용해야 통화를 할 수 있어요");
    return null;
  }
}

/* ---------- 걸기 ---------- */
// 톡챗 중에는 화면이 저절로 꺼지지 않게 (아이폰 iOS 18.4 이상)
let wakeLockObj = null;
async function keepAwake(on) {
  try {
    if (on) {
      if (!("wakeLock" in navigator) || wakeLockObj) return;
      wakeLockObj = await navigator.wakeLock.request("screen");
      wakeLockObj.addEventListener("release", () => { wakeLockObj = null; });
    } else if (wakeLockObj) {
      const w = wakeLockObj; wakeLockObj = null; await w.release();
    }
  } catch (e) { /* 지원 안 하면 그냥 넘어가요 */ }
}
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && call) keepAwake(true); });

async function startCall(partner, video = false, game = "") {
  if (!talkSupported()) return toast("이 브라우저는 톡챗을 지원하지 않아요");
  if (call) return toast("이미 톡챗 중이에요");
  if (!partner || partner === myPhone) return;
  if (blocked.has(partner)) return toast("차단한 사람에게는 톡챗을 걸 수 없어요");
  unlockAudio();
  primeRelay();
  keepAwake(true);
  const stream = await getMic(video);
  if (!stream) return;
  const withCam = stream.getVideoTracks().length > 0;
  const ref = doc(collection(db, "calls"));
  const roomId = [myPhone, partner].sort().join("_");
  call = { id: ref.id, role: "caller", partner, roomId, stream, state: "ringing", stops: [], muted: false, startedAt: Date.now(), video: withCam, facing: "user", game: game || "" };
  if (withCam) { call.speaker = true; call.userSpeaker = true; } // 비디오챗은 처음부터 스피커
  const c = call;
  showCallScreen();
  playTones("back");
  try {
    c.pc = makePeer(await iceServers());
    stream.getTracks().forEach((t) => c.pc.addTrack(t, stream));
    const offer = await c.pc.createOffer();
    await c.pc.setLocalDescription(offer);
    if (call !== c) return;
    await setDoc(ref, {
      caller: myPhone,
      callee: partner,
      roomId,
      state: "ringing",
      offer: { type: offer.type, sdp: offer.sdp },
      createdAt: Date.now(),
      video: withCam,
      ...(c.game ? { game: c.game } : {}), // 게임챗: 같이 둘 체스 메시지 번호
    });
    c.docReady = true;
    if (c.game) setGameMode(true);
    c.outbox.splice(0).forEach((cand) => sendCandidate(c, cand));
    requestPush(roomId, { members: [myPhone, partner] }, c.game ? "game" : withCam ? "video" : "call");
    listenCandidates();
    c.stops.push(
      onSnapshot(ref, async (snap) => {
        if (call !== c || !snap.exists()) return;
        const d = snap.data();
        if (d.state === "accepted" && d.answer && !c.pc.currentRemoteDescription) {
          c.state = "connecting";
          renderCallScreen();
          stopTones();
          await c.pc.setRemoteDescription(d.answer).catch((e) => console.warn(e));
          flushCandidates();
        } else if (d.state === "declined") finishCall("declined");
        else if (d.state === "busy") finishCall("busy");
        else if (d.state === "ended") finishCall(d.reason === "failed" ? "failed" : "ended");
      })
    );
    c.ringTimer = setTimeout(() => {
      if (call === c && c.state === "ringing") hangUp("missed");
    }, CALL_RING_MS);
  } catch (err) {
    console.error(err);
    toast("톡챗을 걸지 못했어요");
    finishCall("failed", true);
  }
}

/* ---------- 받기 ---------- */
function listenIncomingCalls(phone) {
  const mySession = session;
  return onSnapshot(
    query(collection(db, "calls"), where("callee", "==", phone), where("state", "==", "ringing")),
    (snap) => {
      if (mySession !== session) return;
      for (const d of snap.docs) {
        if (seenCalls.has(d.id)) continue;
        seenCalls.add(d.id);
        const data = d.data();
        const ref = doc(db, "calls", d.id);
        if (Date.now() - (data.createdAt || 0) > CALL_RING_MS) continue; // 오래된 건 무시
        if (blocked.has(data.caller)) {
          updateDoc(ref, { state: "declined" }).catch(() => {});
          continue;
        }
        if (call) {
          updateDoc(ref, { state: "busy" }).catch(() => {});
          continue;
        }
        showIncoming(d.id, data);
      }
    },
    (e) => console.warn("톡챗 감시 실패", e)
  );
}

async function showIncoming(id, data) {
  await getUser(data.caller);
  if (call) return;
  call = { id, role: "callee", partner: data.caller, roomId: data.roomId, offer: data.offer, state: "ringing", stops: [], muted: false, docReady: true, video: !!data.video, facing: "user", game: typeof data.game === "string" && /^[A-Za-z0-9]{6,40}$/.test(data.game) ? data.game : "" };
  const c = call;
  showCallScreen();
  playTones("ring");
  if (navigator.vibrate) navigator.vibrate([400, 200, 400]);
  // 거는 사람이 끊거나 시간이 지나면 화면 닫기
  c.stops.push(
    onSnapshot(doc(db, "calls", id), (snap) => {
      if (call !== c || !snap.exists()) return;
      const d = snap.data();
      if (d.state === "ended") finishCall(d.reason === "failed" ? "failed" : "ended");
      // 같은 계정의 다른 기기(폰/컴퓨터)에서 받거나 거절하면 여기는 조용히 닫기
      else if (c.state === "ringing" && !c.acceptingHere && (d.state === "accepted" || d.state === "declined" || d.state === "busy"))
        finishCall(d.state === "accepted" ? "elsewhere" : "elsewhereNo");
    })
  );
  c.ringTimer = setTimeout(() => {
    if (call === c && c.state === "ringing") finishCall("missed");
  }, Math.max(1000, CALL_RING_MS - (Date.now() - (data.createdAt || Date.now()))));
}

async function acceptCall() {
  const c = call;
  if (!c || c.role !== "callee" || c.state !== "ringing") return;
  c.acceptingHere = true;
  // 다른 기기에서 먼저 받았는지 확인
  try {
    const cur = await getDoc(doc(db, "calls", c.id));
    if (call !== c) return;
    if (!cur.exists() || cur.data().state !== "ringing") {
      const st = cur.exists() ? cur.data().state : "ended";
      return finishCall(st === "accepted" ? "elsewhere" : st === "declined" ? "elsewhereNo" : "ended");
    }
  } catch (e) { /* 확인 못 하면 그냥 받기 */ }
  stopTones();
  primeRelay();
  keepAwake(true);
  c.state = "connecting";
  renderCallScreen();
  const stream = await getMic(c.video);
  if (call !== c) return stream && stream.getTracks().forEach((t) => t.stop());
  if (!stream) return declineCall();
  c.stream = stream;
  if (c.video) {
    c.speaker = true; c.userSpeaker = true;
    if (stream.getVideoTracks().length) showLocalVideo(stream.getVideoTracks()[0], c.facing || "user");
    else c.camOff = true;
  }
  try {
    c.pc = makePeer(await iceServers());
    stream.getTracks().forEach((t) => c.pc.addTrack(t, stream));
    await c.pc.setRemoteDescription(c.offer);
    const answer = await c.pc.createAnswer();
    await c.pc.setLocalDescription(answer);
    listenCandidates();
    await flushCandidates();
    await updateDoc(doc(db, "calls", c.id), { state: "accepted", answer: { type: answer.type, sdp: answer.sdp }, acceptedAt: Date.now() });
    if (c.game) openGameBoard(c); // 게임챗: 받자마자 체스 판 + 작은 영상 창
    $("call-audio").play().catch(() => {});
    clearTimeout(c.ringTimer);
    c.ringTimer = setTimeout(() => {
      if (call === c && c.state !== "connected") hangUp("failed");
    }, 20000);
  } catch (err) {
    console.error(err);
    toast("톡챗을 연결하지 못했어요");
    hangUp("failed");
  }
}

async function declineCall() {
  const c = call;
  if (!c) return;
  c.acceptingHere = true; // 내가 거절한 거라 '다른 기기' 안내 안 띄움
  updateDoc(doc(db, "calls", c.id), { state: "declined", endedAt: Date.now() }).catch(() => {});
  finishCall("declined", true);
}

/* ---------- 끊기 ---------- */
async function hangUp(reason = "ended") {
  const c = call;
  if (!c) return;
  let why = reason;
  if (c.role === "caller" && c.state === "ringing" && reason === "ended") why = "canceled";
  updateDoc(doc(db, "calls", c.id), { state: "ended", reason: why, endedAt: Date.now() }).catch(() => {});
  finishCall(why, true);
}

function finishCall(reason, byMe = false) {
  const c = call;
  if (!c) return;
  call = null;
  setGameMode(false);
  keepAwake(false);
  stopTones();
  clearTimeout(c.ringTimer);
  clearTimeout(c.dropTimer);
  clearInterval(c.tick);
  c.stops.forEach((s) => s());
  try { c.pc && c.pc.close(); } catch (e) { /* 괜찮음 */ }
  if (c.stream) c.stream.getTracks().forEach((t) => t.stop());
  const a = $("call-audio");
  if (c.spk) { try { c.spk.disconnect(); } catch (e) { /* 괜찮음 */ } }
  a.srcObject = null;
  a.muted = false;
  stopRelay(c);
  $("call-remote").srcObject = null;
  $("call-local").srcObject = null;
  $("call-screen").classList.remove("has-remote");
  try { if (navigator.audioSession) navigator.audioSession.type = "auto"; } catch (e) { /* 괜찮음 */ }
  const talked = c.connectedAt ? Date.now() - c.connectedAt : 0;

  const msg = {
    ended: talked ? `톡챗 ${formatDuration(talked)}` : "톡챗이 끊겼어요",
    canceled: "취소된 톡챗",
    missed: "부재중 톡챗",
    declined: "부재중 톡챗",
    busy: "상대가 통화 중이었어요",
    failed: talked ? `톡챗 ${formatDuration(talked)}` : "톡챗 연결에 실패했어요",
    elsewhere: "다른 기기에서 받았어요",
    elsewhereNo: "다른 기기에서 거절했어요",
  }[reason] || "톡챗이 끊겼어요";
  const shown = c.video ? msg.replace(/톡챗/g, "비디오챗") : msg;
  // 연결 실패: 와이파이가 아닌 곳(데이터, 차 안 등)이 원인인지 알려 줌
  const hint = reason === "failed" && !talked ? failHint(c) : "";
  $("call-hint").textContent = hint;
  $("call-hint").classList.toggle("hidden", !hint);

  $("call-status").textContent = c.role === "callee" && reason === "missed" ? (c.video ? "부재중 비디오챗" : "부재중 톡챗") : shown;
  $("call-screen").classList.remove("ringing");
  ["call-accept", "call-decline", "call-hang", "call-mute", "call-speaker", "call-cam", "call-flip"].forEach((id) => $(id).classList.add("hidden"));
  const quick = reason === "elsewhere" || reason === "elsewhereNo";
  setTimeout(() => { if (!call) { $("call-screen").classList.add("hidden"); $("call-hint").classList.add("hidden"); } }, hint ? 7000 : quick ? 700 : 1200);

  // 통화 기록은 건 사람이 채팅방에 남김
  if (c.role === "caller") logCall(c, (c.video ? "📹 " : "📞 ") + shown);
}

async function logCall(c, text) {
  try {
    let room = (currentRoom && currentRoom.id === c.roomId && currentRoom.loaded && currentRoom) || allRooms.find((r) => r.id === c.roomId);
    if (!room) {
      const snap = await getDoc(doc(db, "rooms", c.roomId));
      if (!snap.exists()) return;
      room = { id: c.roomId, ...snap.data() };
    }
    await sendItems([{ type: "call", text }], text, null, room);
  } catch (e) {
    console.warn(e);
  }
}

$("call-btn").addEventListener("click", () => {
  if (currentRoom && currentRoom.loaded && !isGroup(currentRoom)) startCall(dmPartner(currentRoom));
});
$("video-btn").addEventListener("click", () => {
  if (currentRoom && currentRoom.loaded && !isGroup(currentRoom)) startCall(dmPartner(currentRoom), true);
});
// 카메라 끄기/켜기
$("call-cam").addEventListener("click", () => {
  if (!call || !call.stream) return;
  call.camOff = !call.camOff;
  call.stream.getVideoTracks().forEach((t) => (t.enabled = !call.camOff));
  renderCallScreen();
});
// 앞/뒤 카메라 바꾸기
// · 갤럭시(안드로이드)는 카메라 두 개를 동시에 못 켜요 → 지금 카메라를 먼저 끄고 새 카메라를 켬
//   (예전엔 켜 둔 채로 새 카메라를 열어서 갤럭시에서 실패했음)
// · facingMode 를 "꼭(exact)"으로 먼저 부탁하고, 안 되면 카메라 이름(back/front/후면/전면)으로 찾음
async function openCamera(facing, notId) {
  const md = navigator.mediaDevices;
  const base = camConstraints(facing);
  delete base.facingMode;
  try {
    return await md.getUserMedia({ video: { ...base, facingMode: { exact: facing } }, audio: false });
  } catch (e) {
    if (e && e.name === "NotReadableError") throw e;   // 카메라를 다른 데서 쓰는 중
  }
  try {
    const cams = (await md.enumerateDevices()).filter((d) => d.kind === "videoinput");
    const want = facing === "environment" ? /back|rear|environment|후면|world/i : /front|user|전면|facetime|selfie/i;
    const hit = cams.find((d) => want.test(d.label) && d.deviceId !== notId)
      || (cams.length === 2 ? cams.find((d) => d.deviceId && d.deviceId !== notId) : null);
    if (hit) return await md.getUserMedia({ video: { ...base, deviceId: { exact: hit.deviceId } }, audio: false });
  } catch (e) {
    if (e && e.name === "NotReadableError") throw e;
  }
  return md.getUserMedia({ video: camConstraints(facing), audio: false });
}
function showLocalVideo(track, facing) {
  const v = $("call-local");
  v.srcObject = null;                       // 같은 걸 다시 넣으면 화면이 안 바뀌는 폰이 있어서 비웠다가 새로
  v.srcObject = new MediaStream([track]);
  v.classList.toggle("mirror", facing === "user");
  v.play().catch(() => {});
}
$("call-flip").addEventListener("click", async () => {
  const c = call;
  if (!c || !c.stream || !c.pc || c.flipping) return;
  // 영상을 보내는 칸 (받는 쪽 트랙으로 찾아서, 보내는 트랙이 비어 있어도 찾을 수 있게)
  const tr = c.pc.getTransceivers().find((t) => t.receiver && t.receiver.track && t.receiver.track.kind === "video");
  const sender = (tr && tr.sender) || c.pc.getSenders().find((x) => x.track && x.track.kind === "video");
  if (!sender) return toast("카메라가 켜져 있지 않아서 바꿀 수 없어요");
  c.flipping = true;
  $("call-flip").disabled = true;
  const want = c.facing === "environment" ? "user" : "environment";
  const olds = c.stream.getVideoTracks();
  const oldId = olds[0] && olds[0].getSettings ? olds[0].getSettings().deviceId : "";
  olds.forEach((t) => { t.stop(); c.stream.removeTrack(t); });   // 먼저 끄기
  let s2 = null, got = want;
  try {
    s2 = await openCamera(want, oldId);
  } catch (e) {
    console.warn("카메라 전환 실패", e);
    try { s2 = await openCamera(c.facing, ""); got = c.facing; } catch (e2) { console.warn(e2); }
    toast(s2 ? "다른 카메라를 켜지 못했어요" : "카메라를 다시 켜지 못했어요");
  }
  if (call !== c) { if (s2) s2.getTracks().forEach((t) => t.stop()); return; }
  if (s2) {
    const nt = s2.getVideoTracks()[0];
    nt.enabled = !c.camOff;
    try { await sender.replaceTrack(nt); } catch (e) { console.warn(e); }
    c.stream.addTrack(nt);
    c.facing = got;
    showLocalVideo(nt, got);
  } else {
    c.camOff = true;
    renderCallScreen();
  }
  c.flipping = false;
  $("call-flip").disabled = false;
});
$("call-accept").addEventListener("click", acceptCall);
$("call-decline").addEventListener("click", declineCall);
$("call-hang").addEventListener("click", () => hangUp("ended"));
$("call-speaker").addEventListener("click", () => {
  if (!call) return;
  call.userSpeaker = true;
  call.speaker = !call.speaker;
  applySpeaker(true);
  renderCallScreen();
});
$("call-mute").addEventListener("click", () => {
  if (!call || !call.stream) return;
  call.muted = !call.muted;
  call.stream.getAudioTracks().forEach((t) => (t.enabled = !call.muted));
  renderCallScreen();
});
window.addEventListener("pagehide", () => {
  if (call) hangUp(call.state === "connected" ? "ended" : "ended");
});

/* ================= 배터리 아끼기: 앱이 안 보일 때 ================= */
let sleepTimer = null;
let sleeping = false;
let rtdbOff = false;
document.addEventListener("visibilitychange", () => {
  clearTimeout(sleepTimer);
  if (document.hidden) {
    // 앱을 내리거나 화면을 잠그면 바로 "안 보는 중"으로 (접속 연결을 바로 끊어서 확실하게)
    // → 아이폰이 앱을 멈춰도 "보는 중"으로 남아서 알림이 안 오는 일이 없게
    if (!call) {
      rtdbOff = true;
      myConnRef = null;
      myWatchRef = null;
      try { goOffline(rtdb); } catch (e) { /* 괜찮음 */ }
    }
    sleepTimer = setTimeout(() => {
      if (!document.hidden || call) return;
      sleeping = true;
      // 앱 꺼져도 오는 알림을 켰으면 채팅 실시간 연결도 잠깐 끊음 (알림은 서버가 보내 줌)
      if (pushOn() && PUSH_URL) disableNetwork(db).catch(() => {});
    }, 30000);
  } else {
    wakeUp();
  }
});
// 다시 켜기: 아이폰은 앱으로 돌아와도 "보임" 신호를 가끔 안 줘서, 연결이 꺼진 채로 남으면
// 문자가 안 오고 보내기도 안 됨 → 여러 신호(보임·돌아옴·포커스·인터넷 연결·화면 터치)에서 다 깨워요
function wakeUp() {
  if (document.hidden) return;
  clearTimeout(sleepTimer);
  if (rtdbOff) {
    rtdbOff = false;
    try { goOnline(rtdb); } catch (e) { /* 괜찮음 */ }
  }
  if (sleeping) {
    sleeping = false;
    enableNetwork(db).catch(() => {});
  }
}
window.addEventListener("pageshow", wakeUp);
window.addEventListener("focus", wakeUp);
window.addEventListener("online", wakeUp);
document.addEventListener("pointerdown", wakeUp, { passive: true });

/* ================= 키보드가 올라와도 위쪽(상단바)이 보이게 ================= */
// 아이폰은 키보드가 올라오면 화면 전체를 위로 밀어 올려서 상단바가 가려짐
// → 앱 높이를 "키보드 빼고 보이는 높이"로 맞추고, 밀려 올라간 화면은 제자리로
// 2026-11-29: 키보드가 있을 때 화면을 계속 아래로 끌면 앱 밑의 빈 공간이 보이며 화면이 깨지던 문제
//   → ① 앱이 "보이는 영역"을 따라가게(translateY) ② 키보드가 있을 때 스크롤 안 되는 곳을 끌면 화면이 안 움직이게
(function fitToKeyboard() {
  const vv = window.visualViewport;
  if (!vv) return;
  const appEl = $("app");
  let frame = 0;
  const keyboardOpen = () => vv.scale <= 1.05 && window.innerHeight - vv.height > 120;
  const fit = () => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      if (vv.scale > 1.05) {
        appEl.style.height = ""; // 손가락으로 확대 중이면 건드리지 않음
        appEl.style.transform = "";
        return;
      }
      const box = $("msg-list");
      const stick = box && box.scrollHeight - box.scrollTop - box.clientHeight < 80;
      appEl.style.height = Math.round(vv.height) + "px";
      if (window.scrollY || document.documentElement.scrollTop || document.body.scrollTop) {
        window.scrollTo(0, 0);
        document.body.scrollTop = 0;
      }
      // 보이는 영역이 아래로 밀려 있으면 앱도 같이 내려서 빈 공간이 안 보이게
      const off = Math.max(0, Math.round(vv.offsetTop));
      appEl.style.transform = off ? `translateY(${off}px)` : "";
      if (stick && box) box.scrollTop = box.scrollHeight; // 맨 아래 보고 있었으면 계속 맨 아래
    });
  };
  vv.addEventListener("resize", fit);
  vv.addEventListener("scroll", fit);
  window.addEventListener("scroll", () => {
    if (window.scrollY) fit();
  });
  fit();

  // 키보드가 있을 때: 스크롤할 게 없는 곳(상단바, 입력창 주변 등)을 위아래로 끌면 화면 전체가 끌려가던 것 막기
  let sx = 0, sy = 0;
  document.addEventListener("touchstart", (e) => {
    const t = e.touches[0];
    if (t) { sx = t.clientX; sy = t.clientY; }
  }, { passive: true });
  const scrollableY = (el, dy) => {
    for (let n = el; n && n !== document.body && n !== document.documentElement; n = n.parentElement) {
      if (n.scrollHeight <= n.clientHeight + 1) continue;
      const oy = getComputedStyle(n).overflowY;
      if (oy !== "auto" && oy !== "scroll") continue;
      // 위로 더 갈 수 있거나(손가락을 아래로) 아래로 더 갈 수 있으면(손가락을 위로) 그 칸이 스크롤하게 둠
      if (dy > 0 && n.scrollTop > 0) return true;
      if (dy < 0 && n.scrollTop + n.clientHeight < n.scrollHeight - 1) return true;
      return false; // 끝까지 간 스크롤 칸 → 더 끌면 화면 전체가 끌려가니까 막기
    }
    return false;
  };
  document.addEventListener("touchmove", (e) => {
    if (!keyboardOpen() || e.touches.length !== 1) return;
    const t = e.touches[0];
    const dx = t.clientX - sx, dy = t.clientY - sy;
    if (Math.abs(dy) <= Math.abs(dx)) return; // 옆으로 미는 동작(답장 스와이프, 뒤로가기)은 그대로
    if (!scrollableY(e.target, dy)) e.preventDefault();
  }, { passive: false });
})();

/* ================= 홈 화면에 앱 추가 (PWA) ================= */
const canUseSW = "serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost" || location.hostname === "127.0.0.1");
if (canUseSW) {
  navigator.serviceWorker.register("sw.js").catch((e) => console.warn("서비스 워커 등록 실패", e));
  // 알림을 눌렀을 때 서비스 워커가 보내는 "이 방 열어줘"
  navigator.serviceWorker.addEventListener("message", (e) => {
    if (e.data && e.data.type === "open-room" && e.data.roomId && myPhone) {
      closeAllModals();
      openRoom(e.data.roomId);
    }
  });
}

// 알림을 눌러서 새로 열린 경우: ?room=방번호
let pendingOpenRoom = new URLSearchParams(location.search).get("room");

let installPrompt = null;
window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  installPrompt = e; // 안드로이드/컴퓨터 크롬: 버튼으로 바로 설치 가능
});
const isStandalone = window.matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
if (isStandalone) $("install-row").classList.add("hidden");

$("install-row").addEventListener("click", async () => {
  if (installPrompt) {
    installPrompt.prompt();
    const { outcome } = await installPrompt.userChoice;
    installPrompt = null;
    if (outcome === "accepted") {
      toast("홈 화면에 추가했어요");
      $("install-row").classList.add("hidden");
    }
    return;
  }
  openModal("install-modal");
});
window.addEventListener("appinstalled", () => $("install-row").classList.add("hidden"));

/* ================= 로그아웃 ================= */
// 화면과 실시간 감시를 전부 정리 (로그아웃 때)
function cleanupSession() {
  if (call) hangUp().catch(() => {});
  closeAllModals();
  closeRoom();
  stopListeners.forEach((stop) => stop());
  stopListeners = [];
  rooms = [];
  userCache.clear();
  userInfo.clear();
  renderRooms();
  myPhone = null;
  me = null;
  friends = [];
  friendSet = new Set();
  loginPhone = "";
  blocked = new Map();
  allRooms = [];
  roomsLoaded = false;
  bdayChecked = false;
  seenUnread.clear();
  $("notice").classList.add("hidden");
  updateTitle(0);
  stopPresence();
  stopUserWatch();
  aliases = new Map();
  setReply(null);
  failedSends.clear();
  $("offline-pill").classList.add("hidden");
  blockRanges = new Map();
  olderMessages = [];
  liveMessages = [];
  session++;
}

$("logout-btn").addEventListener("click", async () => {
  await flushLikes().catch(() => {});
  try { localStorage.removeItem("onchat-lock"); updateLockRows(); } catch (e) { /* 괜찮음 */ }
  try { if ("clearAppBadge" in navigator) navigator.clearAppBadge(); } catch (e) { /* 괜찮음 */ }
  lastBadge = -1;
  if (!confirm("로그아웃할까요?")) return;
  // 이 기기로 내 알림이 계속 오지 않게
  // (다시 로그인하면 자동으로 다시 켜지게 "relogin" 으로 적어 둠. 예전엔 "off" 로 적어서
  //  로그아웃 한 번 하면 알림이 영영 꺼진 채였음 → 알림이 안 오던 가장 큰 이유)
  if (pushOn()) {
    await unsubscribePush().catch(() => {});
    setPushChoice("relogin");
  }
  cleanupSession();
  { const pn = document.getElementById("push-nudge"); if (pn) pn.remove(); }
  showWelcome();
  await signOut(auth);
});

/* ================= 🎨 이모티콘 만들기 (온챗 사용자가 직접) =================
 * 한 번 만들면 12개(말은 정해져 있음) · 300코인. 제작자는 무료.
 * ugc/{id} = { owner, nick, name, month:"2026-12", items:[그림 12개(JSON 글자)], at, picked, pickedAt? }
 * - 만든 사람은 바로 자기 채팅에서 쓸 수 있고
 * - 제작자가 한 달에 한 번 골라 주면(picked) 모든 사람이 쓸 수 있어요 (이모티콘 창 🏆 탭)
 * 그림은 "도형 목록"으로 저장하고, 보여 줄 때 SVG 로 그려요 (<img> 로만 보여 줘서 안전)
 */
const UGC_COST = 300;
const UGC_WORDS = ["안녕", "사랑해", "고마워", "미안해", "축하해", "좋아!", "싫어", "화났어", "슬퍼", "졸려", "배고파", "잘자"];
const UGC_MAX_SHAPES = 40;
const UGC_MAX_LEN = 9000;
const UGC_COLORS = ["#FFFFFF", "#2F4858", "#000000", "#FFD43B", "#FF922B", "#FF6B6B", "#F783AC", "#FFC9C9", "#B197FC", "#4DABF7", "#63E6BE", "#51CF66", "#A9E34B", "#C08457", "#ADB5BD", "#FFE8CC"];

// ---------- 행렬 (a b c d e f: x' = a·x + c·y + e, y' = b·x + d·y + f) ----------
const M_ID = [1, 0, 0, 1, 0, 0];
function mMul(A, B) {
  return [A[0] * B[0] + A[2] * B[1], A[1] * B[0] + A[3] * B[1], A[0] * B[2] + A[2] * B[3], A[1] * B[2] + A[3] * B[3],
    A[0] * B[4] + A[2] * B[5] + A[4], A[1] * B[4] + A[3] * B[5] + A[5]];
}
function mInv(m) {
  const det = m[0] * m[3] - m[1] * m[2] || 1e-9;
  return [m[3] / det, -m[1] / det, -m[2] / det, m[0] / det, (m[2] * m[5] - m[3] * m[4]) / det, (m[1] * m[4] - m[0] * m[5]) / det];
}
function mApply(m, x, y) { return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]; }
function mFromP(p) {
  const r = ((p.r || 0) * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r);
  const sx = (p.w || 1) * (p.fx ? -1 : 1), sy = p.h || 1;
  return [c * sx, s * sx, -s * sy, c * sy, p.x || 0, p.y || 0];
}
function mToP(m) {
  const flip = m[0] * m[3] - m[1] * m[2] < 0;
  const a = flip ? -m[0] : m[0], b = flip ? -m[1] : m[1];
  const w = Math.hypot(a, b) || 1;
  const h = Math.abs((m[0] * m[3] - m[1] * m[2]) / w);
  return { x: m[4], y: m[5], w, h, r: (Math.atan2(b, a) * 180) / Math.PI, fx: flip };
}

// ---------- 기본 도형 (가로세로 1 짜리 상자 안, 가운데가 0,0) ----------
const K = 0.5523;
function ugcEllipse() {
  return [["M", 0.5, 0], ["C", 0.5, K / 2, K / 2, 0.5, 0, 0.5], ["C", -K / 2, 0.5, -0.5, K / 2, -0.5, 0],
    ["C", -0.5, -K / 2, -K / 2, -0.5, 0, -0.5], ["C", K / 2, -0.5, 0.5, -K / 2, 0.5, 0], ["Z"]];
}
function ugcPoly(pts) { return [["M", ...pts[0]], ...pts.slice(1).map((p) => ["L", ...p]), ["Z"]]; }
function ugcRegular(n, rot = -90) {
  const pts = [];
  for (let i = 0; i < n; i++) { const a = ((rot + (360 / n) * i) * Math.PI) / 180; pts.push([0.5 * Math.cos(a), 0.5 * Math.sin(a)]); }
  return ugcPoly(pts);
}
function ugcStar(n, inner) {
  const pts = [];
  for (let i = 0; i < n * 2; i++) { const a = ((-90 + (180 / n) * i) * Math.PI) / 180, r = i % 2 ? inner : 0.5; pts.push([r * Math.cos(a), r * Math.sin(a)]); }
  return ugcPoly(pts);
}
function ugcRound(rr) {
  const a = 0.5, b = 0.5 - rr, k = rr * (1 - K);
  return [["M", -b, -a], ["L", b, -a], ["C", b + rr - k, -a, a, -a + k, a, -b], ["L", a, b], ["C", a, b + rr - k, a - k, a, b, a],
    ["L", -b, a], ["C", -b - rr + k, a, -a, a - k, -a, b], ["L", -a, -b], ["C", -a, -b - rr + k, -a + k, -a, -b, -a], ["Z"]];
}
const UGC_SHAPES = {
  circle: { name: "동그라미", d: ugcEllipse() },
  rect: { name: "네모", d: ugcPoly([[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]]) },
  round: { name: "둥근 네모", d: ugcRound(0.2) },
  tri: { name: "세모", d: ugcPoly([[0, -0.5], [0.5, 0.5], [-0.5, 0.5]]) },
  diamond: { name: "마름모", d: ugcPoly([[0, -0.5], [0.5, 0], [0, 0.5], [-0.5, 0]]) },
  penta: { name: "오각형", d: ugcRegular(5) },
  hexa: { name: "육각형", d: ugcRegular(6, 0) },
  star: { name: "별", d: ugcStar(5, 0.21) },
  heart: { name: "하트", d: [["M", 0, 0.45], ["C", -0.15, 0.32, -0.5, 0.1, -0.5, -0.17], ["C", -0.5, -0.38, -0.33, -0.5, -0.22, -0.5], ["C", -0.1, -0.5, -0.02, -0.42, 0, -0.3], ["C", 0.02, -0.42, 0.1, -0.5, 0.22, -0.5], ["C", 0.33, -0.5, 0.5, -0.38, 0.5, -0.17], ["C", 0.5, 0.1, 0.15, 0.32, 0, 0.45], ["Z"]] },
  drop: { name: "물방울", d: [["M", 0, -0.5], ["C", 0.15, -0.25, 0.4, 0, 0.4, 0.18], ["C", 0.4, 0.38, 0.22, 0.5, 0, 0.5], ["C", -0.22, 0.5, -0.4, 0.38, -0.4, 0.18], ["C", -0.4, 0, -0.15, -0.25, 0, -0.5], ["Z"]] },
  moon: { name: "달", d: [["M", 0.2, -0.5], ["C", -0.15, -0.45, -0.5, -0.25, -0.5, 0], ["C", -0.5, 0.27, -0.17, 0.47, 0.2, 0.5], ["C", -0.02, 0.38, -0.12, 0.2, -0.12, 0], ["C", -0.12, -0.2, -0.02, -0.38, 0.2, -0.5], ["Z"]] },
  cloud: { name: "구름", d: [["M", -0.28, 0.32], ["C", -0.52, 0.32, -0.52, 0, -0.3, -0.02], ["C", -0.32, -0.28, -0.05, -0.36, 0.03, -0.18], ["C", 0.1, -0.44, 0.46, -0.36, 0.34, -0.06], ["C", 0.56, -0.04, 0.54, 0.32, 0.3, 0.32], ["Z"]] },
  bubble: { name: "말풍선", d: [["M", -0.4, -0.5], ["L", 0.4, -0.5], ["C", 0.46, -0.5, 0.5, -0.46, 0.5, -0.4], ["L", 0.5, 0.15], ["C", 0.5, 0.21, 0.46, 0.25, 0.4, 0.25], ["L", -0.05, 0.25], ["L", -0.28, 0.5], ["L", -0.2, 0.25], ["L", -0.4, 0.25], ["C", -0.46, 0.25, -0.5, 0.21, -0.5, 0.15], ["L", -0.5, -0.4], ["C", -0.5, -0.46, -0.46, -0.5, -0.4, -0.5], ["Z"]] },
  arrow: { name: "화살표", d: ugcPoly([[-0.5, -0.15], [0.1, -0.15], [0.1, -0.42], [0.5, 0], [0.1, 0.42], [0.1, 0.15], [-0.5, 0.15]]) },
  spark: { name: "반짝", d: [["M", 0, -0.5], ["C", 0.05, -0.1, 0.1, -0.05, 0.5, 0], ["C", 0.1, 0.05, 0.05, 0.1, 0, 0.5], ["C", -0.05, 0.1, -0.1, 0.05, -0.5, 0], ["C", -0.1, -0.05, -0.05, -0.1, 0, -0.5], ["Z"]] },
  half: { name: "반달", d: [["M", -0.5, -0.5], ["L", 0.5, -0.5], ["C", 0.5, 0.05, 0.28, 0.5, 0, 0.5], ["C", -0.28, 0.5, -0.5, 0.05, -0.5, -0.5], ["Z"]] },
  // 선 (색칠 없이 줄만)
  line: { name: "직선", open: true, d: [["M", -0.5, 0], ["L", 0.5, 0]] },
  curve: { name: "곡선", open: true, d: [["M", -0.5, -0.5], ["C", -0.25, 0.5, 0.25, 0.5, 0.5, -0.5]] },
  wave: { name: "물결", open: true, d: [["M", -0.5, 0], ["C", -0.35, -0.5, -0.15, -0.5, 0, 0], ["C", 0.15, 0.5, 0.35, 0.5, 0.5, 0]] },
  zig: { name: "지그재그", open: true, d: [["M", -0.5, 0.5], ["L", -0.25, -0.5], ["L", 0, 0.5], ["L", 0.25, -0.5], ["L", 0.5, 0.5]] },
  zz: { name: "Z", open: true, d: [["M", -0.5, -0.5], ["L", 0.5, -0.5], ["L", -0.5, 0.5], ["L", 0.5, 0.5]] },
};

// ---------- 그림 하나 = { bg, bgs:"r"|"c", cap:{f,t,pos}, items:[...] } ----------
// 도형: { t, x, y, w, h, r, fx, f(채우기), s(테두리), sw(굵기), o(투명도) }
// 묶음: { t:"g", mode:"group"|"union"(합치기)|"cut"(빼기), x,y,w,h,r,fx, f,s,sw,o, kids:[{ ...도형/묶음, m:[행렬] }] }
const UGC_INK = "#2F4858";
function ugcShape(t, x, y, w, h, extra) {
  const open = UGC_SHAPES[t] && UGC_SHAPES[t].open;
  return { t, x, y, w, h, r: 0, f: open ? "none" : "#FFD43B", s: UGC_INK, sw: open ? 4 : 3.5, o: 1, ...(extra || {}) };
}
// 묶음 만들기: kids 는 묶음 상자(-0.5~0.5) 안의 위치로 적음
function ugcGroupOf(kids, x, y, w, h, mode = "group", style) {
  return { t: "g", mode, x, y, w, h, r: 0, f: "#FFD43B", s: UGC_INK, sw: 3.5, o: 1, ...(style || {}), kids: kids.map((k) => { const { x: kx, y: ky, w: kw, h: kh, r: kr, fx: kf, ...rest } = k; return { ...rest, m: mFromP({ x: kx, y: ky, w: kw, h: kh, r: kr, fx: kf }) }; }) };
}
const kid = (t, x, y, w, h, extra) => ({ ...ugcShape(t, x, y, w, h), ...(extra || {}) });
const INK = { f: UGC_INK, s: "" };
const LINE = (sw = 4) => ({ f: "none", s: UGC_INK, sw });
// 얼굴 부품 (눈은 한 쌍으로)
const UGC_PARTS = {
  eyeDot: { name: "점 눈", make: () => ugcGroupOf([kid("circle", -0.38, 0, 0.24, 0.8, INK), kid("circle", 0.38, 0, 0.24, 0.8, INK)], 100, 80, 64, 18) },
  eyeShine: { name: "반짝 눈", make: () => ugcGroupOf([kid("circle", -0.36, 0, 0.28, 1, INK), kid("circle", -0.4, -0.18, 0.1, 0.32, { f: "#fff", s: "" }), kid("circle", 0.36, 0, 0.28, 1, INK), kid("circle", 0.32, -0.18, 0.1, 0.32, { f: "#fff", s: "" })], 100, 80, 70, 22) },
  eyeHappy: { name: "웃는 눈 ^^", make: () => ugcGroupOf([kid("curve", -0.36, 0, 0.28, 1, { ...LINE(4.5), r: 180 }), kid("curve", 0.36, 0, 0.28, 1, { ...LINE(4.5), r: 180 })], 100, 80, 70, 12) },
  eyeLine: { name: "감은 눈 ‒ ‒", make: () => ugcGroupOf([kid("line", -0.36, 0, 0.28, 1, LINE(4.5)), kid("line", 0.36, 0, 0.28, 1, LINE(4.5))], 100, 80, 70, 6) },
  eyeSleep: { name: "졸린 눈", make: () => ugcGroupOf([kid("curve", -0.36, 0, 0.28, 1, LINE(4.5)), kid("curve", 0.36, 0, 0.28, 1, LINE(4.5))], 100, 82, 70, 8) },
  eyeX: { name: "X 눈", make: () => ugcGroupOf([kid("line", -0.36, 0, 0.26, 0.05, { ...LINE(4), r: 45 }), kid("line", -0.36, 0, 0.26, 0.05, { ...LINE(4), r: -45 }), kid("line", 0.36, 0, 0.26, 0.05, { ...LINE(4), r: 45 }), kid("line", 0.36, 0, 0.26, 0.05, { ...LINE(4), r: -45 })], 100, 80, 70, 70) },
  eyeHeart: { name: "하트 눈", make: () => ugcGroupOf([kid("heart", -0.36, 0, 0.3, 1, { f: "#FF6B6B", s: UGC_INK, sw: 2.5 }), kid("heart", 0.36, 0, 0.3, 1, { f: "#FF6B6B", s: UGC_INK, sw: 2.5 })], 100, 80, 72, 22) },
  eyeStar: { name: "별 눈", make: () => ugcGroupOf([kid("star", -0.36, 0, 0.3, 1, { f: "#FFD43B", s: UGC_INK, sw: 2.5 }), kid("star", 0.36, 0, 0.3, 1, { f: "#FFD43B", s: UGC_INK, sw: 2.5 })], 100, 80, 72, 24) },
  eyeCry: { name: "우는 눈 ㅠㅠ", make: () => ugcGroupOf([kid("line", -0.36, -0.35, 0.28, 0.05, LINE(4.5)), kid("rect", -0.36, 0.2, 0.08, 0.9, { f: "#74C0FC", s: "" }), kid("line", 0.36, -0.35, 0.28, 0.05, LINE(4.5)), kid("rect", 0.36, 0.2, 0.08, 0.9, { f: "#74C0FC", s: "" })], 100, 84, 70, 34) },
  browUp: { name: "눈썹", make: () => ugcGroupOf([kid("curve", -0.36, 0, 0.3, 1, { ...LINE(4), r: 180 }), kid("curve", 0.36, 0, 0.3, 1, { ...LINE(4), r: 180 })], 100, 62, 72, 8) },
  browAngry: { name: "화난 눈썹", make: () => ugcGroupOf([kid("line", -0.36, 0, 0.3, 0.05, { ...LINE(4.5), r: 22 }), kid("line", 0.36, 0, 0.3, 0.05, { ...LINE(4.5), r: -22 })], 100, 64, 76, 30) },
  browSad: { name: "슬픈 눈썹", make: () => ugcGroupOf([kid("line", -0.36, 0, 0.3, 0.05, { ...LINE(4.5), r: -22 }), kid("line", 0.36, 0, 0.3, 0.05, { ...LINE(4.5), r: 22 })], 100, 64, 76, 30) },
  mouthSmile: { name: "웃는 입", make: () => ugcShape("curve", 100, 104, 26, 12, LINE(4.5)) },
  mouthBig: { name: "활짝 입", make: () => ugcGroupOf([kid("half", 0, 0, 1, 1, { f: UGC_INK, s: UGC_INK, sw: 3 }), kid("half", 0, 0.28, 0.5, 0.42, { f: "#FF8787", s: "", r: 180 })], 100, 106, 30, 20) },
  mouthFrown: { name: "삐진 입", make: () => ugcShape("curve", 100, 108, 24, 10, { ...LINE(4.5), r: 180 }) },
  mouthO: { name: "O 입", make: () => ugcShape("circle", 100, 106, 14, 18, { f: UGC_INK, s: "" }) },
  mouthCat: { name: "ω 입", make: () => ugcGroupOf([kid("curve", -0.25, 0, 0.5, 1, LINE(4)), kid("curve", 0.25, 0, 0.5, 1, LINE(4))], 100, 104, 30, 9) },
  mouthTongue: { name: "메롱 입", make: () => ugcGroupOf([kid("half", 0.12, 0.25, 0.42, 0.9, { f: "#FF8787", s: UGC_INK, sw: 2.5 }), kid("line", 0, -0.3, 1, 0.05, LINE(4.5))], 100, 106, 30, 18) },
  mouthLine: { name: "일자 입", make: () => ugcShape("line", 100, 106, 22, 4, LINE(4.5)) },
  blush: { name: "볼터치", make: () => ugcGroupOf([kid("circle", -0.4, 0, 0.2, 1, { f: "#FF8FA3", s: "", o: 0.6 }), kid("circle", 0.4, 0, 0.2, 1, { f: "#FF8FA3", s: "", o: 0.6 })], 100, 96, 100, 12) },
  nose: { name: "코", make: () => ugcShape("circle", 100, 94, 10, 7, { f: UGC_INK, s: "" }) },
};
// 꾸미기
const UGC_DECO = {
  tear: { name: "눈물", make: () => ugcShape("drop", 128, 100, 14, 20, { f: "#74C0FC", s: UGC_INK, sw: 2 }) },
  sweat: { name: "땀", make: () => ugcShape("drop", 150, 56, 16, 24, { f: "#D0EBFF", s: "#4DABF7", sw: 2.5 }) },
  anger: { name: "화남 표시", make: () => ugcGroupOf([0, 90, 180, 270].map((r) => ({ ...kid("curve", 0.25 * Math.cos(((r - 45) * Math.PI) / 180), 0.25 * Math.sin(((r - 45) * Math.PI) / 180), 0.42, 0.3, { f: "none", s: "#E03131", sw: 4.5 }), r: r + 135 })), 150, 52, 30, 30) },
  zzz: { name: "Zzz", make: () => ugcGroupOf([kid("zz", -0.3, 0.25, 0.3, 0.3, LINE(3.5)), kid("zz", 0.05, -0.05, 0.24, 0.24, LINE(3)), kid("zz", 0.35, -0.32, 0.18, 0.18, LINE(2.5))], 150, 46, 40, 40) },
  hearts: { name: "하트들", make: () => ugcGroupOf([kid("heart", -0.25, 0.2, 0.5, 0.5, { f: "#FF6B6B", s: UGC_INK, sw: 2 }), kid("heart", 0.28, -0.22, 0.36, 0.36, { f: "#F783AC", s: UGC_INK, sw: 2 })], 152, 50, 40, 40) },
  sparkles: { name: "반짝이들", make: () => ugcGroupOf([kid("spark", -0.2, 0.2, 0.55, 0.55, { f: "#FFD43B", s: "" }), kid("spark", 0.3, -0.25, 0.35, 0.35, { f: "#FFD43B", s: "" })], 50, 50, 36, 36) },
  note: { name: "음표", make: () => ugcGroupOf([kid("circle", -0.15, 0.35, 0.5, 0.3, { f: UGC_INK, s: "", r: -20 }), kid("rect", 0.08, -0.1, 0.08, 0.9, { f: UGC_INK, s: "" }), kid("rect", 0.28, -0.45, 0.4, 0.12, { f: UGC_INK, s: "", r: 20 })], 150, 50, 24, 34) },
  question: { name: "물음표", make: () => ugcGroupOf([kid("curve", 0, -0.25, 0.7, 0.5, { ...LINE(5), r: 180 }), kid("line", 0.1, 0.12, 0.3, 0.05, { ...LINE(5), r: 100 }), kid("circle", 0.05, 0.45, 0.16, 0.12, INK)], 150, 50, 24, 36) },
  bang: { name: "느낌표", make: () => ugcGroupOf([kid("round", 0, -0.12, 0.3, 0.7, { f: "#FF6B6B", s: UGC_INK, sw: 2.5 }), kid("circle", 0, 0.42, 0.3, 0.16, { f: "#FF6B6B", s: UGC_INK, sw: 2.5 })], 150, 50, 16, 40) },
  flower: { name: "꽃", make: () => ugcGroupOf([...[0, 72, 144, 216, 288].map((r) => kid("circle", 0.28 * Math.cos(((r - 90) * Math.PI) / 180), 0.28 * Math.sin(((r - 90) * Math.PI) / 180), 0.42, 0.42, { f: "#F783AC", s: UGC_INK, sw: 2 })), kid("circle", 0, 0, 0.36, 0.36, { f: "#FFD43B", s: UGC_INK, sw: 2 })], 50, 50, 40, 40) },
  speed: { name: "후다닥 줄", make: () => ugcGroupOf([kid("line", 0, -0.4, 1, 0.05, LINE(3)), kid("line", 0.15, 0, 0.7, 0.05, LINE(3)), kid("line", 0, 0.4, 1, 0.05, LINE(3))], 40, 120, 30, 26) },
  food: { name: "밥그릇", make: () => ugcGroupOf([kid("cloud", 0, -0.22, 0.8, 0.5, { f: "#fff", s: UGC_INK, sw: 2.5 }), kid("half", 0, 0.22, 1, 0.56, { f: "#FF922B", s: UGC_INK, sw: 3 })], 150, 130, 44, 36) },
};
// 시작 그림 (캐릭터 바탕)
const UGC_START = {
  face: { name: "동그란 얼굴", make: () => [ugcShape("circle", 100, 88, 120, 112, { f: "#FFD43B" }), UGC_PARTS.eyeShine.make(), UGC_PARTS.mouthSmile.make(), UGC_PARTS.blush.make()] },
  cat: { name: "고양이", make: () => [ugcShape("tri", 62, 44, 34, 36, { f: "#FFC078", r: -14 }), ugcShape("tri", 138, 44, 34, 36, { f: "#FFC078", r: 14 }), ugcShape("circle", 100, 90, 124, 108, { f: "#FFC078" }), UGC_PARTS.eyeDot.make(), { ...UGC_PARTS.mouthCat.make(), y: 102 }, UGC_PARTS.blush.make()] },
  bear: { name: "곰", make: () => [ugcShape("circle", 56, 46, 36, 36, { f: "#C08457" }), ugcShape("circle", 144, 46, 36, 36, { f: "#C08457" }), ugcShape("circle", 100, 90, 124, 112, { f: "#C08457" }), ugcShape("circle", 100, 104, 46, 34, { f: "#FFE8CC" }), UGC_PARTS.eyeDot.make(), { ...UGC_PARTS.nose.make(), y: 98 }, { ...UGC_PARTS.mouthSmile.make(), y: 110, w: 16, h: 8 }] },
  bunny: { name: "토끼", make: () => [ugcShape("circle", 76, 34, 24, 64, { f: "#fff", r: -8 }), ugcShape("circle", 124, 34, 24, 64, { f: "#fff", r: 8 }), ugcShape("circle", 100, 96, 120, 104, { f: "#fff" }), UGC_PARTS.eyeDot.make(), { ...UGC_PARTS.mouthCat.make(), y: 108 }, { ...UGC_PARTS.blush.make(), y: 104 }] },
  blob: { name: "말랑이", make: () => [ugcShape("cloud", 100, 96, 150, 120, { f: "#B2F2BB" }), UGC_PARTS.eyeDot.make(), { ...UGC_PARTS.mouthSmile.make(), y: 102 }, UGC_PARTS.blush.make()] },
};

// ---------- 안전하게 읽기 (남이 만든 그림은 믿지 않음) ----------
const UGC_COLOR_RE = /^#[0-9a-fA-F]{3,8}$/;
function ugcColor(c, dflt) { return c === "none" || c === "" ? c : UGC_COLOR_RE.test(String(c)) ? c : dflt; }
function ugcNum(v, d, lo, hi) { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; }
function ugcCleanItem(it, depth) {
  if (!it || typeof it !== "object") return null;
  const out = { f: ugcColor(it.f, "#FFD43B"), s: ugcColor(it.s, ""), sw: ugcNum(it.sw, 3, 0, 20), o: ugcNum(it.o, 1, 0.05, 1) };
  if (Array.isArray(it.m)) { if (it.m.length !== 6) return null; out.m = it.m.map((v) => ugcNum(v, 0, -5000, 5000)); }
  else Object.assign(out, { x: ugcNum(it.x, 100, -300, 500), y: ugcNum(it.y, 100, -300, 500), w: ugcNum(it.w, 20, 0.5, 600), h: ugcNum(it.h, 20, 0.5, 600), r: ugcNum(it.r, 0, -720, 720), fx: !!it.fx });
  if (it.t === "g") {
    if (depth > 3 || !Array.isArray(it.kids)) return null;
    out.t = "g";
    out.mode = ["group", "union", "cut"].includes(it.mode) ? it.mode : "group";
    out.kids = it.kids.slice(0, UGC_MAX_SHAPES).map((k) => ugcCleanItem(k, depth + 1)).filter(Boolean);
    if (!out.kids.length) return null;
  } else {
    if (!UGC_SHAPES[it.t]) return null;
    out.t = it.t;
  }
  return out;
}
function ugcBlank() { return { bg: "", bgs: "r", cap: { f: "#FFFFFF", t: UGC_INK, pos: "b" }, items: [] }; }
function ugcParse(str) {
  let o = null;
  try { o = typeof str === "string" ? JSON.parse(str) : str; } catch (e) { o = null; }
  const b = ugcBlank();
  if (!o || typeof o !== "object") return b;
  b.bg = ugcColor(o.bg, "") || "";
  b.bgs = o.bgs === "c" ? "c" : "r";
  if (o.cap && typeof o.cap === "object") b.cap = { f: ugcColor(o.cap.f, "#FFFFFF") || "#FFFFFF", t: ugcColor(o.cap.t, UGC_INK) || UGC_INK, pos: o.cap.pos === "t" ? "t" : o.cap.pos === "n" ? "n" : "b" };
  b.items = (Array.isArray(o.items) ? o.items : []).slice(0, UGC_MAX_SHAPES).map((i) => ugcCleanItem(i, 0)).filter(Boolean);
  return b;
}
function ugcPack(spec) {
  const round = (k, v) => (typeof v === "number" ? Math.round(v * 100) / 100 : v);
  return JSON.stringify(spec, round);
}

// ---------- SVG 로 그리기 ----------
const fmtN = (v) => String(Math.round(v * 10) / 10);
function ugcD(segs, m) {
  let d = "";
  for (const s of segs) {
    if (s[0] === "Z") { d += "Z"; continue; }
    d += s[0];
    for (let i = 1; i < s.length; i += 2) { const [x, y] = mApply(m, s[i], s[i + 1]); d += (i > 1 ? " " : "") + fmtN(x) + " " + fmtN(y); }
  }
  return d;
}
function ugcItemM(it, parent) { return mMul(parent, it.m || mFromP(it)); }
// 모든 기본 도형을 [d, 도형, 행렬] 로 펼치기
function ugcFlat(it, M, out) {
  const m = ugcItemM(it, M);
  if (it.t === "g") it.kids.forEach((k) => ugcFlat(k, m, out));
  else out.push({ d: ugcD(UGC_SHAPES[it.t].d, m), it, open: !!UGC_SHAPES[it.t].open });
  return out;
}
function ugcStyle(f, s, sw, open) {
  return `fill="${open ? "none" : f || "none"}" stroke="${s || "none"}" stroke-width="${s ? fmtN(sw) : 0}" stroke-linejoin="round" stroke-linecap="round"`;
}
function ugcRenderItem(it, M, ctx) {
  const m = ugcItemM(it, M);
  const op = it.o < 1 ? ` opacity="${it.o}"` : "";
  if (it.t !== "g") {
    const sh = UGC_SHAPES[it.t];
    return `<path d="${ugcD(sh.d, m)}" ${ugcStyle(it.f, it.s, it.sw, sh.open)}${op}/>`;
  }
  if (it.mode === "group") return `<g${op}>${it.kids.map((k) => ugcRenderItem(k, m, ctx)).join("")}</g>`;
  const parts = [];
  it.kids.forEach((k) => ugcFlat(k, m, parts));
  if (it.mode === "union") {
    // 합치기: 테두리를 먼저 다 그리고 그 위에 색을 칠해서, 겹친 곳 안쪽 선이 사라지게
    const outl = it.s ? parts.map((p) => `<path d="${p.d}" fill="none" stroke="${it.s}" stroke-width="${fmtN(it.sw * 2)}" stroke-linejoin="round" stroke-linecap="round"/>`).join("") : "";
    const fill = parts.filter((p) => !p.open).map((p) => `<path d="${p.d}"/>`).join("");
    return `<g${op}>${outl}<g fill="${it.f || "none"}">${fill}</g></g>`;
  }
  // 빼기: 첫 번째 도형에서 나머지 도형 모양만큼 파냄
  const id = ctx.pre + "k" + ctx.n++;
  const base = ugcFlat(it.kids[0], m, []);
  const cut = it.kids.slice(1).flatMap((k) => ugcFlat(k, m, []));
  const baseD = base.map((p) => p.d).join("");
  const cutD = cut.map((p) => p.d).join("");
  return `<defs><mask id="${id}m" maskUnits="userSpaceOnUse" x="-400" y="-400" width="1000" height="1000"><rect x="-400" y="-400" width="1000" height="1000" fill="#fff"/><path d="${cutD}" fill="#000"/></mask>` +
    `<clipPath id="${id}c"><path d="${baseD}"/></clipPath></defs>` +
    `<g${op}><g mask="url(#${id}m)"><path d="${baseD}" ${ugcStyle(it.f, it.s, it.sw, false)}/></g>` +
    (it.s ? `<g clip-path="url(#${id}c)"><path d="${cutD}" fill="none" stroke="${it.s}" stroke-width="${fmtN(it.sw * 2)}" stroke-linejoin="round"/></g>` : "") + "</g>";
}
function ugcEsc(t) { return String(t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]); }
function ugcCaption(spec, word) {
  if (!word || spec.cap.pos === "n") return "";
  const w = Math.min(190, 34 + [...word].length * 18);
  const y = spec.cap.pos === "t" ? 4 : 166;
  return `<rect x="${fmtN(100 - w / 2)}" y="${y}" width="${w}" height="30" rx="15" fill="${spec.cap.f}" stroke="${spec.cap.t}" stroke-width="3"/>` +
    `<text x="100" y="${y + 21}" text-anchor="middle" font-size="18" font-weight="800" fill="${spec.cap.t}" font-family="Apple SD Gothic Neo, Malgun Gothic, Noto Sans KR, sans-serif">${ugcEsc(word)}</text>`;
}
function ugcBody(spec, pre, wrap) {
  const ctx = { pre: pre || "u", n: 0 };
  let s = "";
  if (spec.bg) s += spec.bgs === "c" ? `<circle cx="100" cy="100" r="96" fill="${spec.bg}"/>` : `<rect x="4" y="4" width="192" height="192" rx="36" fill="${spec.bg}"/>`;
  spec.items.forEach((it, i) => { const one = ugcRenderItem(it, M_ID, ctx); s += wrap ? `<g data-i="${i}">${one}</g>` : one; });
  return s;
}
function ugcSvg(spec, word) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200">${ugcBody(spec, "u")}${ugcCaption(spec, word)}</svg>`;
}
function ugcDataUrl(spec, word) { return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(ugcSvg(spec, word)); }
function ugcKidify(it, inv) {
  const { x, y, w, h, r, fx, ...rest } = it;
  return { ...rest, m: mMul(inv, it.m || mFromP({ x, y, w, h, r, fx })) };
}
function ugcThumb(item, size = 44) {
  // 팔레트 버튼용 작은 그림: 도형을 상자에 꽉 차게
  const bb = ugcBBox([item]);
  const k = 150 / Math.max(bb.w, bb.h, 1);
  const g = { t: "g", mode: "group", x: 100, y: 100, w: bb.w * k, h: bb.h * k, r: 0, o: 1, kids: [ugcKidify(JSON.parse(JSON.stringify(item)), mInv(mFromP({ x: bb.cx, y: bb.cy, w: bb.w, h: bb.h })))] };
  const img = el("img", "ugc-th");
  img.width = size; img.height = size; img.alt = "";
  img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200">${ugcRenderItem(g, M_ID, { pre: "t", n: 0 })}</svg>`);
  return img;
}
// 도형들이 차지하는 상자 (조절점까지 대충 포함)
function ugcBBox(items) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const walk = (it, M) => {
    const m = ugcItemM(it, M);
    if (it.t === "g") return it.kids.forEach((k) => walk(k, m));
    for (const s of UGC_SHAPES[it.t].d) for (let i = 1; i < s.length; i += 2) {
      const [x, y] = mApply(m, s[i], s[i + 1]);
      x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
    }
  };
  items.forEach((it) => walk(it, M_ID));
  if (!Number.isFinite(x0)) return { cx: 100, cy: 100, w: 1, h: 1 };
  return { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, w: Math.max(2, x1 - x0), h: Math.max(2, y1 - y0) };
}

// ---------- 남이 만든 이모티콘 불러오기 (채팅에 보일 때) ----------
const ugcCache = new Map(); // id → { name, nick, owner, picked, month, specs:[12] } | Promise
async function ugcLoad(id) {
  const c = ugcCache.get(id);
  if (c) return c instanceof Promise ? c : c;
  const p = getDoc(doc(db, "ugc", id)).then((snap) => {
    if (!snap.exists()) { ugcCache.set(id, null); return null; }
    const v = ugcFromDoc(snap.id, snap.data());
    ugcCache.set(id, v);
    return v;
  }).catch(() => { ugcCache.delete(id); return null; });
  ugcCache.set(id, p);
  return p;
}
function ugcFromDoc(id, d) {
  return { id, name: String(d.name || "이모티콘").slice(0, 12), nick: String(d.nick || "").slice(0, 12), owner: d.owner, picked: !!d.picked, month: d.month || "", at: tsMillis(d.at), specs: (Array.isArray(d.items) ? d.items : []).slice(0, 12).map(ugcParse) };
}
function ugcRefOk(ref) { return typeof ref === "string" && /^[A-Za-z0-9]{10,40}:([0-9]|1[01])$/.test(ref); }
function ugcImg(ref) {
  const img = el("img", "sticker");
  img.alt = "이모티콘";
  if (!ugcRefOk(ref)) return img;
  const [id, n] = ref.split(":");
  const put = (v) => {
    if (!v || !v.specs[+n]) { img.alt = "없어진 이모티콘"; return; }
    img.alt = `${v.name} ${UGC_WORDS[+n]}`;
    img.src = ugcDataUrl(v.specs[+n], UGC_WORDS[+n]);
  };
  const c = ugcCache.get(id);
  if (c && !(c instanceof Promise)) put(c);
  else { img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200"/>'); ugcLoad(id).then(put); }
  return img;
}
function stickerOf(m) { return m && m.ugc ? ugcImg(m.ugc) : emoticonImg(m.emo); }

// 내가 만든 것 / 뽑힌 것 목록 (이모티콘 창, 상점)
let ugcMine = [];
let ugcPicked = [];
let ugcListAt = 0;
// 진짜로 새로 불러왔을 때만 true (false 면 다시 그리지 않음 → 그리기·불러오기가 끝없이 도는 것 막기)
let ugcLoading = false;
async function ugcLoadLists(force) {
  if (!myPhone || ugcLoading) return false;
  if (!force && Date.now() - ugcListAt < 120000) return false;
  ugcListAt = Date.now();
  ugcLoading = true;
  try {
    const [a, b] = await Promise.all([
      getDocs(query(collection(db, "ugc"), where("owner", "==", myPhone))),
      getDocs(query(collection(db, "ugc"), where("picked", "==", true))),
    ]);
    ugcMine = a.docs.map((d) => ugcFromDoc(d.id, d.data())).sort((x, y) => y.at - x.at);
    ugcPicked = b.docs.map((d) => ugcFromDoc(d.id, d.data())).sort((x, y) => (y.month || "").localeCompare(x.month || "") || y.at - x.at);
    [...ugcMine, ...ugcPicked].forEach((v) => ugcCache.set(v.id, v));
    // 내 이모티콘이 뽑혔으면 한 번 알려 주기
    for (const v of ugcMine) {
      const k = "onchat-ugc-picked-" + v.id;
      try { if (v.picked && !localStorage.getItem(k)) { localStorage.setItem(k, "1"); toast(`🏆 내가 만든 "${v.name}" 이모티콘이 뽑혔어요! 이제 모두가 쓸 수 있어요`); } } catch (e) { /* 괜찮음 */ }
    }
  } catch (err) { console.warn("만든 이모티콘 목록 실패", err); ugcLoading = false; return false; }
  ugcLoading = false;
  return true;
}
function ugcPackRows(list, emptyText) {
  if (!list.length) {
    const box = el("div", "ugc-empty", emptyText);
    const b = el("button", "btn sm", "🎨 이모티콘 만들러 가기");
    b.type = "button";
    b.addEventListener("click", () => { toggleEmoPanel(false); ugcOpenMaker(); });
    box.append(b);
    return [box];
  }
  const out = [];
  for (const v of list) {
    const usable = v.picked || creatorMode; // 제작자가 뽑은 것만 쓸 수 있음 (제작자는 다)
    out.push(el("div", "ugc-pack-h", `${v.picked ? "🏆 " : "⏳ "}${v.name} · ${v.nick}${usable ? "" : " — 제작자가 뽑으면 쓸 수 있어요"}`));
    v.specs.forEach((sp, i) => {
      const b = el("button", "emo-item" + (usable ? "" : " locked"));
      b.type = "button";
      b.title = UGC_WORDS[i];
      b.append(ugcImg(v.id + ":" + i));
      b.addEventListener("click", () => (usable ? sendUgc(v.id + ":" + i) : toast("⏳ 아직 심사 중이에요. 제작자가 뽑으면 모두 쓸 수 있어요!")));
      out.push(b);
    });
  }
  return out;
}
async function sendUgc(ref) {
  if (!currentRoom || !currentRoom.loaded || $("chat-text").disabled) return;
  const reply = takeReply();
  const item = { type: "emoticon", emo: "", ugc: ref, text: "" };
  if (reply) item.reply = reply;
  await sendItems([item], "😊 이모티콘");
}

// ================= 만들기 화면 =================
const UGC_DRAFT = () => "onchat-ugc-draft-" + myPhone;
const ug = { slot: 0, slots: [], name: "", sel: [], multi: false, undo: [], redo: [], tab: "shape", drag: null, saveT: null };
function ugCur() { return ug.slots[ug.slot]; }
function ugSaveDraft() {
  clearTimeout(ug.saveT);
  ug.saveT = setTimeout(() => {
    try { localStorage.setItem(UGC_DRAFT(), JSON.stringify({ name: ug.name, slots: ug.slots.map(ugcPack) })); } catch (e) { /* 너무 크면 못 함 */ }
  }, 300);
}
function ugcOpenMaker() {
  if (!myPhone) return;
  if (banActive(myBan)) return toast("정지된 계정은 이모티콘을 만들 수 없어요");
  let d = null;
  try { d = JSON.parse(localStorage.getItem(UGC_DRAFT()) || "null"); } catch (e) { d = null; }
  ug.slots = UGC_WORDS.map((_, i) => (d && d.slots && d.slots[i] ? ugcParse(d.slots[i]) : ugcBlank()));
  ug.name = (d && d.name) || "";
  ug.slot = 0; ug.sel = []; ug.multi = false; ug.undo = []; ug.redo = [];
  $("ugc-name").value = ug.name;
  $("ugc-done").textContent = creatorMode ? "완성 (제작자 무료)" : `완성 🪙${UGC_COST}`;
  openModal("ugc-maker");
  ugRenderAll();
  if (!d) setTimeout(() => toast("💡 '시작 그림'에서 캐릭터를 고르거나 도형으로 직접 만들어 보세요"), 300);
}
function ugSnap() {
  ug.undo.push({ slot: ug.slot, s: ugcPack(ugCur()) });
  if (ug.undo.length > 60) ug.undo.shift();
  ug.redo = [];
}
function ugChanged() { ugSaveDraft(); ugRenderStage(); ugRenderSlot(ug.slot); ugRenderProps(); }
function ugUndo(redo) {
  const from = redo ? ug.redo : ug.undo, to = redo ? ug.undo : ug.redo;
  const st = from.pop();
  if (!st) return toast(redo ? "다시 할 게 없어요" : "되돌릴 게 없어요");
  to.push({ slot: st.slot, s: ugcPack(ug.slots[st.slot]) });
  ug.slots[st.slot] = ugcParse(st.s);
  ug.slot = st.slot; ug.sel = [];
  ugRenderAll();
  ugSaveDraft();
}
function ugRenderAll() { ugRenderSlots(); ugRenderStage(); ugRenderProps(); ugRenderPalette(); }
function ugRenderSlots() {
  const box = $("ugc-slots");
  box.replaceChildren(...UGC_WORDS.map((w, i) => {
    const b = el("button", "ugc-slot" + (i === ug.slot ? " on" : "") + (ug.slots[i].items.length ? " done" : ""));
    b.type = "button";
    b.dataset.i = i;
    const img = el("img");
    img.alt = w;
    img.src = ugcDataUrl(ug.slots[i], w);
    b.append(img, el("span", "", w));
    b.addEventListener("click", () => { ug.slot = i; ug.sel = []; ugRenderAll(); b.scrollIntoView({ inline: "center", block: "nearest", behavior: "smooth" }); });
    return b;
  }));
  const done = ug.slots.filter((s) => s.items.length).length;
  $("ugc-count").textContent = `${done}/12 완성`;
}
function ugRenderSlot(i) {
  const b = $("ugc-slots").querySelector(`[data-i="${i}"]`);
  if (!b) return;
  b.querySelector("img").src = ugcDataUrl(ug.slots[i], UGC_WORDS[i]);
  b.classList.toggle("done", ug.slots[i].items.length > 0);
  $("ugc-count").textContent = `${ug.slots.filter((s) => s.items.length).length}/12 완성`;
}
const SVGNS = "http://www.w3.org/2000/svg";
function ugRenderStage() {
  const sp = ugCur();
  const svg = $("ugc-svg");
  // 바탕 격자 + 그림 + 말 + 선택 표시
  svg.innerHTML = `<rect x="0" y="0" width="200" height="200" fill="url(#ugc-grid)"/><defs><pattern id="ugc-grid" width="20" height="20" patternUnits="userSpaceOnUse"><path d="M20 0H0V20" fill="none" stroke="rgba(128,128,128,.18)" stroke-width="1"/></pattern></defs>` +
    ugcBody(sp, "e", true) + `<g opacity=".95" pointer-events="none">${ugcCaption(sp, UGC_WORDS[ug.slot])}</g><g id="ugc-ui"></g>`;
  // 가는 선은 손가락으로 잡기 어려워서 투명한 굵은 선을 덧댐
  svg.querySelectorAll("g[data-i] path").forEach((p) => {
    if (p.getAttribute("fill") === "none" && !p.closest("mask") && !p.closest("clipPath")) {
      const fat = p.cloneNode();
      fat.setAttribute("stroke", "transparent");
      fat.setAttribute("stroke-width", "14");
      fat.removeAttribute("opacity");
      p.after(fat);
    }
  });
  ugDrawUi();
}
function ugCorners(it) {
  const m = mFromP(it);
  return [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]].map(([x, y]) => mApply(m, x, y));
}
function ugDrawUi() {
  const ui = $("ugc-svg").querySelector("#ugc-ui");
  if (!ui) return;
  const sp = ugCur();
  let s = "";
  for (const i of ug.sel) {
    const it = sp.items[i];
    if (!it) continue;
    const c = ugCorners(it).map((p) => p.map(fmtN).join(",")).join(" ");
    s += `<polygon points="${c}" fill="none" stroke="#FF9F43" stroke-width="1.2" stroke-dasharray="4 3" pointer-events="none"/>`;
  }
  if (ug.sel.length === 1 && sp.items[ug.sel[0]]) {
    const it = sp.items[ug.sel[0]];
    const m = mFromP(it);
    const r = ((it.r || 0) * Math.PI) / 180;
    const top = mApply(m, 0, it.fx ? -0.5 : -0.5);
    const rot = [top[0] + 18 * Math.sin(r), top[1] - 18 * Math.cos(r)];
    const hs = [["k", ...mApply(m, 0.5, 0.5)], ["k", ...mApply(m, -0.5, -0.5)], ["k", ...mApply(m, 0.5, -0.5)], ["k", ...mApply(m, -0.5, 0.5)],
      ["e", ...mApply(m, 0.5, 0)], ["s", ...mApply(m, 0, 0.5)], ["r", ...rot]];
    s += `<line x1="${fmtN(top[0])}" y1="${fmtN(top[1])}" x2="${fmtN(rot[0])}" y2="${fmtN(rot[1])}" stroke="#FF9F43" stroke-width="1.2" pointer-events="none"/>`;
    for (const [k, x, y] of hs) {
      const fill = k === "r" ? "#4DABF7" : k === "k" ? "#FF9F43" : "#fff";
      s += `<circle data-h="${k}" cx="${fmtN(x)}" cy="${fmtN(y)}" r="13" fill="transparent"/><circle cx="${fmtN(x)}" cy="${fmtN(y)}" r="${k === "k" ? 5 : 4.5}" fill="${fill}" stroke="#F28A24" stroke-width="1.5" pointer-events="none"/>`;
    }
  }
  ui.innerHTML = s;
}
function ugPt(e) {
  const svg = $("ugc-svg");
  const r = svg.getBoundingClientRect();
  return [((e.clientX - r.left) / r.width) * 200, ((e.clientY - r.top) / r.height) * 200];
}
function ugAdd(items) {
  const sp = ugCur();
  if (sp.items.length + items.length > UGC_MAX_SHAPES) return toast(`한 그림에 도형은 ${UGC_MAX_SHAPES}개까지예요`);
  ugSnap();
  const start = sp.items.length;
  sp.items.push(...items);
  ug.sel = items.length === 1 ? [start] : [];
  if (ug.tab !== "shape" || items.length > 1) ug.multi = false;
  ugChanged();
}
function ugSelItems() { const sp = ugCur(); return ug.sel.map((i) => sp.items[i]).filter(Boolean); }
// 묶음 안의 기본 도형까지 전부 색 바꾸기 (그냥 묶음일 때)
function ugSetStyle(key, val) {
  const items = ugSelItems();
  if (!items.length) return;
  ugSnap();
  const apply = (it) => {
    if (it.t === "g" && it.mode === "group") return it.kids.forEach(apply);
    if (key === "f" && it.t !== "g" && UGC_SHAPES[it.t].open) return; // 선은 색칠 안 함
    it[key] = val;
  };
  items.forEach(apply);
  ugChanged();
}
function ugFirstStyle(it) {
  if (!it) return { f: "#FFD43B", s: UGC_INK, sw: 3.5, o: 1 };
  if (it.t === "g" && it.mode === "group") return ugFirstStyle(it.kids.find((k) => k.t === "g" || !UGC_SHAPES[k.t].open) || it.kids[0]);
  return { f: it.f, s: it.s, sw: it.sw, o: it.o };
}
function ugMakeGroup(mode) {
  const sp = ugCur();
  if (ug.sel.length < 2) return toast(mode === "cut" ? "빼기는 도형 2개 이상을 골라야 해요 (처음 고른 것에서 나머지를 빼요)" : "도형을 2개 이상 골라 주세요 ('여러 개 고르기'를 켜고 눌러요)");
  ugSnap();
  const order = mode === "cut" ? ug.sel.slice() : ug.sel.slice().sort((a, b) => a - b);
  const items = order.map((i) => sp.items[i]);
  const bb = ugcBBox(items);
  const st = ugFirstStyle(items[0]);
  const G = { t: "g", mode, x: bb.cx, y: bb.cy, w: bb.w, h: bb.h, r: 0, fx: false, f: st.f === "none" ? "#FFD43B" : st.f, s: st.s, sw: st.sw || 3, o: 1, kids: [] };
  const inv = mInv(mFromP(G));
  G.kids = items.map((it) => ugcKidify(it, inv));
  const at = Math.min(...ug.sel);
  sp.items = sp.items.filter((_, i) => !ug.sel.includes(i));
  sp.items.splice(at, 0, G);
  ug.sel = [at];
  ug.multi = false;
  toast(mode === "union" ? "🔗 합쳤어요 (하나의 모양처럼 테두리가 이어져요)" : mode === "cut" ? "✂️ 뺐어요 (첫 도형에서 나머지 모양을 팠어요)" : "📦 묶었어요");
  ugChanged();
}
function ugUngroup() {
  const sp = ugCur();
  const i = ug.sel[0];
  const g = sp.items[i];
  if (!g || g.t !== "g") return;
  ugSnap();
  const Mg = mFromP(g);
  const out = g.kids.map((k) => {
    const { m, ...rest } = k;
    const p = mToP(mMul(Mg, m));
    const o = { ...rest, ...p };
    if (g.mode !== "group" && o.t !== "g") { o.f = UGC_SHAPES[o.t].open ? "none" : g.f; o.s = g.s; o.sw = g.sw; }
    return o;
  });
  sp.items.splice(i, 1, ...out);
  ug.sel = out.map((_, k) => i + k);
  ugChanged();
}
function ugReorder(dir) {
  const sp = ugCur();
  if (ug.sel.length !== 1) return;
  const i = ug.sel[0];
  const j = dir === "top" ? sp.items.length - 1 : dir === "bottom" ? 0 : i + dir;
  if (j < 0 || j >= sp.items.length || j === i) return;
  ugSnap();
  const [it] = sp.items.splice(i, 1);
  sp.items.splice(j, 0, it);
  ug.sel = [j];
  ugChanged();
}
function ugDuplicate() {
  const items = ugSelItems();
  if (!items.length) return;
  const sp = ugCur();
  if (sp.items.length + items.length > UGC_MAX_SHAPES) return toast(`한 그림에 도형은 ${UGC_MAX_SHAPES}개까지예요`);
  ugSnap();
  const copies = items.map((it) => ({ ...JSON.parse(JSON.stringify(it)), x: it.x + 10, y: it.y + 10 }));
  const start = sp.items.length;
  sp.items.push(...copies);
  ug.sel = copies.map((_, k) => start + k);
  ugChanged();
}
function ugDelete() {
  if (!ug.sel.length) return;
  ugSnap();
  const sp = ugCur();
  sp.items = sp.items.filter((_, i) => !ug.sel.includes(i));
  ug.sel = [];
  ugChanged();
}
function ugFlip() {
  const items = ugSelItems();
  if (!items.length) return;
  ugSnap();
  items.forEach((it) => { it.fx = !it.fx; });
  ugChanged();
}
function ugCenter() {
  const items = ugSelItems();
  if (!items.length) return;
  ugSnap();
  const bb = ugcBBox(items);
  items.forEach((it) => { it.x += 100 - bb.cx; it.y += 90 - bb.cy; });
  ugChanged();
}
function swatches(cur, onPick, withNone) {
  const row = el("div", "ugc-sw");
  if (withNone) {
    const n = el("button", "sw none" + (!cur || cur === "none" ? " on" : ""), "없음");
    n.type = "button";
    n.addEventListener("click", () => onPick(""));
    row.append(n);
  }
  for (const c of UGC_COLORS) {
    const b = el("button", "sw" + (String(cur).toUpperCase() === c ? " on" : ""));
    b.type = "button";
    b.style.background = c;
    b.title = c;
    b.addEventListener("click", () => onPick(c));
    row.append(b);
  }
  // 직접 고르기
  const lab = el("label", "sw pick");
  lab.title = "다른 색";
  lab.textContent = "🎨";
  const inp = el("input");
  inp.type = "color";
  inp.value = UGC_COLOR_RE.test(cur) && cur.length === 7 ? cur : "#ff9f43";
  inp.addEventListener("change", () => onPick(inp.value.toUpperCase()));
  lab.append(inp);
  row.append(lab);
  return row;
}
function slider(label, min, max, step, val, onSet) {
  const wrap = el("label", "ugc-slider");
  wrap.append(el("span", "", label));
  const r = el("input");
  r.type = "range"; r.min = min; r.max = max; r.step = step; r.value = val;
  let snapped = false;
  r.addEventListener("input", () => { if (!snapped) { ugSnap(); snapped = true; } onSet(Number(r.value)); });
  r.addEventListener("change", () => { snapped = false; });
  wrap.append(r);
  return wrap;
}
function abtn(text, fn, cls) {
  const b = el("button", "ugc-ab" + (cls ? " " + cls : ""), text);
  b.type = "button";
  b.addEventListener("click", fn);
  return b;
}
function ugRenderProps() {
  const box = $("ugc-props");
  const items = ugSelItems();
  $("ugc-multi").classList.toggle("on", ug.multi);
  $("ugc-multi").textContent = ug.multi ? `☑️ 여러 개 고르기 (${ug.sel.length})` : "☐ 여러 개 고르기";
  if (!items.length) { box.classList.add("hidden"); return; }
  box.classList.remove("hidden");
  const st = ugFirstStyle(items[0]);
  const isOpenOnly = items.every((it) => it.t !== "g" && UGC_SHAPES[it.t].open);
  const rows = [];
  if (!isOpenOnly) rows.push(el("div", "ugc-pl", "색칠"), swatches(st.f, (c) => ugSetStyle("f", c || "none"), true));
  rows.push(el("div", "ugc-pl", "테두리 · 선"), swatches(st.s, (c) => ugSetStyle("s", c), !isOpenOnly));
  const sl = el("div", "ugc-sliders");
  sl.append(
    slider("굵기", 0, 12, 0.5, st.sw || 0, (v) => { const apply = (it) => { if (it.t === "g" && it.mode === "group") it.kids.forEach(apply); else it.sw = v; }; ugSelItems().forEach(apply); ugSaveDraft(); ugRenderStage(); ugRenderSlot(ug.slot); }),
    slider("진하기", 0.1, 1, 0.05, items[0].o || 1, (v) => { ugSelItems().forEach((it) => { it.o = v; }); ugSaveDraft(); ugRenderStage(); ugRenderSlot(ug.slot); }),
  );
  if (items.length === 1) sl.append(slider("돌리기", -180, 180, 1, Math.round(((items[0].r || 0) + 540) % 360 - 180), (v) => { items[0].r = v; ugSaveDraft(); ugRenderStage(); ugRenderSlot(ug.slot); }));
  rows.push(sl);
  const acts = el("div", "ugc-acts2");
  acts.append(abtn("⬆ 앞으로", () => ugReorder(1)), abtn("⬇ 뒤로", () => ugReorder(-1)), abtn("⏫ 맨 앞", () => ugReorder("top")), abtn("⏬ 맨 뒤", () => ugReorder("bottom")),
    abtn("⇋ 뒤집기", ugFlip), abtn("⊕ 가운데", ugCenter), abtn("⧉ 복제", ugDuplicate), abtn("🗑 지우기", ugDelete, "danger"));
  rows.push(acts);
  const mix = el("div", "ugc-acts2 mix");
  mix.append(abtn("🔗 합치기", () => ugMakeGroup("union")), abtn("✂️ 빼기", () => ugMakeGroup("cut")), abtn("📦 묶기", () => ugMakeGroup("group")));
  if (items.length === 1 && items[0].t === "g") mix.append(abtn("💥 풀기", ugUngroup));
  rows.push(mix);
  if (ug.sel.length < 2) rows.push(el("p", "ugc-tip", "💡 합치기·빼기: '여러 개 고르기'를 켜고 도형을 2개 이상 누른 뒤 눌러요. 빼기는 처음 고른 도형에서 나머지 모양을 파내요."));
  box.replaceChildren(...rows);
}
function ugRenderPalette() {
  document.querySelectorAll("#ugc-tabs button").forEach((b) => b.classList.toggle("on", b.dataset.t === ug.tab));
  const box = $("ugc-palette");
  const cell = (name, preview, fn) => {
    const b = el("button", "ugc-pal");
    b.type = "button";
    b.append(preview, el("span", "", name));
    b.addEventListener("click", fn);
    return b;
  };
  if (ug.tab === "shape") {
    box.replaceChildren(...Object.entries(UGC_SHAPES).map(([t, s]) => {
      const sample = ugcShape(t, 100, 90, s.open ? 50 : 56, t === "line" ? 4 : s.open ? 30 : 56);
      return cell(s.name, ugcThumb(sample), () => ugAdd([sample]));
    }));
  } else if (ug.tab === "face" || ug.tab === "deco") {
    const src = ug.tab === "face" ? UGC_PARTS : UGC_DECO;
    box.replaceChildren(...Object.values(src).map((p) => cell(p.name, ugcThumb(p.make()), () => ugAdd([p.make()]))));
  } else if (ug.tab === "start") {
    box.replaceChildren(...Object.values(UGC_START).map((p) => {
      const sp = { ...ugcBlank(), items: p.make() };
      const img = el("img", "ugc-th");
      img.width = 44; img.height = 44; img.alt = "";
      img.src = ugcDataUrl(sp, "");
      return cell(p.name, img, () => {
        if (ugCur().items.length && !confirm("지금 그림을 지우고 이 그림으로 시작할까요?")) return;
        ugSnap();
        ugCur().items = p.make();
        ug.sel = [];
        ugChanged();
      });
    }));
  } else if (ug.tab === "bg") {
    const sp = ugCur();
    const set = (fn) => { ugSnap(); fn(sp); ugChanged(); ugRenderPalette(); };
    const wrap = el("div", "ugc-bgbox");
    const shapeRow = el("div", "ugc-acts2");
    shapeRow.append(abtn((sp.bgs === "r" ? "✅ " : "") + "둥근 네모 바탕", () => set((s) => { s.bgs = "r"; })), abtn((sp.bgs === "c" ? "✅ " : "") + "동그라미 바탕", () => set((s) => { s.bgs = "c"; })));
    const capRow = el("div", "ugc-acts2");
    capRow.append(abtn((sp.cap.pos === "b" ? "✅ " : "") + "말 아래", () => set((s) => { s.cap.pos = "b"; })), abtn((sp.cap.pos === "t" ? "✅ " : "") + "말 위", () => set((s) => { s.cap.pos = "t"; })), abtn((sp.cap.pos === "n" ? "✅ " : "") + "말 숨기기", () => set((s) => { s.cap.pos = "n"; })));
    wrap.append(el("div", "ugc-pl", "바탕색"), swatches(sp.bg, (c) => set((s) => { s.bg = c; }), true), shapeRow,
      el("div", "ugc-pl", `말 '${UGC_WORDS[ug.slot]}' 상자 색`), swatches(sp.cap.f, (c) => set((s) => { s.cap.f = c || "#FFFFFF"; }), false),
      el("div", "ugc-pl", "말 글자·테두리 색"), swatches(sp.cap.t, (c) => set((s) => { s.cap.t = c || UGC_INK; }), false), capRow,
      el("div", "ugc-pl", "모든 칸에 똑같이"), abtn("📋 이 바탕·말 모양을 12칸 모두에", () => { const src = ugCur(); ug.slots.forEach((s) => { s.bg = src.bg; s.bgs = src.bgs; s.cap = { ...src.cap }; }); ugSaveDraft(); ugRenderSlots(); toast("12칸 모두 바꿨어요"); }));
    box.replaceChildren(wrap);
  }
}
// 손가락으로 옮기기·크기·돌리기
function ugcStagePointer() {
  const svg = $("ugc-svg");
  svg.addEventListener("pointerdown", (e) => {
    const sp = ugCur();
    const p = ugPt(e);
    const h = e.target.getAttribute && e.target.getAttribute("data-h");
    if (h && ug.sel.length === 1) {
      const it = sp.items[ug.sel[0]];
      ug.drag = { kind: h, p0: p, it, start: { ...it }, snap: ugcPack(sp), moved: false };
    } else {
      const g = e.target.closest && e.target.closest("g[data-i]");
      if (g) {
        const i = Number(g.dataset.i);
        if (ug.multi) {
          ug.sel = ug.sel.includes(i) ? ug.sel.filter((k) => k !== i) : [...ug.sel, i];
        } else if (!ug.sel.includes(i)) ug.sel = [i];
        ug.drag = { kind: "move", p0: p, starts: ug.sel.map((k) => ({ it: sp.items[k], x: sp.items[k].x, y: sp.items[k].y })), snap: ugcPack(sp), moved: false };
      } else {
        if (!ug.multi) ug.sel = [];
        ug.drag = null;
      }
      ugDrawUi();
      ugRenderProps();
    }
    if (ug.drag) { try { svg.setPointerCapture(e.pointerId); } catch (err) { /* 괜찮음 */ } }
    e.preventDefault();
  });
  svg.addEventListener("pointermove", (e) => {
    const d = ug.drag;
    if (!d) return;
    const p = ugPt(e);
    const dx = p[0] - d.p0[0], dy = p[1] - d.p0[1];
    if (!d.moved && Math.hypot(dx, dy) < 1.5) return;
    d.moved = true;
    if (d.kind === "move") {
      d.starts.forEach((s) => { s.it.x = Math.round((s.x + dx) * 2) / 2; s.it.y = Math.round((s.y + dy) * 2) / 2; });
    } else {
      const it = d.it, s0 = d.start;
      const cx = s0.x, cy = s0.y;
      if (d.kind === "k") {
        const k = Math.max(0.05, Math.hypot(p[0] - cx, p[1] - cy) / Math.max(1, Math.hypot(d.p0[0] - cx, d.p0[1] - cy)));
        it.w = Math.max(2, s0.w * k); it.h = Math.max(2, s0.h * k);
      } else if (d.kind === "e" || d.kind === "s") {
        const r = ((s0.r || 0) * Math.PI) / 180;
        const lx = (p[0] - cx) * Math.cos(r) + (p[1] - cy) * Math.sin(r);
        const ly = -(p[0] - cx) * Math.sin(r) + (p[1] - cy) * Math.cos(r);
        if (d.kind === "e") it.w = Math.max(2, Math.abs(lx) * 2); else it.h = Math.max(2, Math.abs(ly) * 2);
      } else if (d.kind === "r") {
        let a = (Math.atan2(p[1] - cy, p[0] - cx) * 180) / Math.PI + 90;
        const snapA = Math.round(a / 45) * 45;
        if (Math.abs(a - snapA) < 6) a = snapA; // 45도 근처는 딱 맞춤
        it.r = Math.round(a);
      }
    }
    ugRenderStage();
  });
  const end = () => {
    const d = ug.drag;
    ug.drag = null;
    if (!d || !d.moved) return;
    ug.undo.push({ slot: ug.slot, s: d.snap });
    ug.redo = [];
    ugSaveDraft();
    ugRenderSlot(ug.slot);
    ugRenderProps();
  };
  svg.addEventListener("pointerup", end);
  svg.addEventListener("pointercancel", end);
}
async function ugcSubmit() {
  const name = $("ugc-name").value.trim();
  if (!name) { $("ugc-name").focus(); return toast("이모티콘 이름을 써 주세요"); }
  const empty = ug.slots.map((s, i) => (s.items.length ? null : UGC_WORDS[i])).filter(Boolean);
  if (empty.length) { ug.slot = UGC_WORDS.indexOf(empty[0]); ug.sel = []; ugRenderAll(); return toast(`아직 안 그린 칸이 있어요: ${empty.join(", ")}`); }
  const items = ug.slots.map(ugcPack);
  if (items.some((s) => s.length > UGC_MAX_LEN)) return toast("그림 하나가 너무 복잡해요. 도형을 조금 줄여 주세요");
  if (!creatorMode && (myCoins.n || 0) < UGC_COST) return toast(`🪙 ${UGC_COST - (myCoins.n || 0)}코인이 더 필요해요`);
  if (!confirm(`"${name}" 이모티콘 12개를 ${creatorMode ? "만들까요? (제작자는 무료)" : `${UGC_COST}코인에 만들까요?\n내 코인: ${myCoins.n} → ${myCoins.n - UGC_COST}`}\n\n만든 뒤엔 고칠 수 없어요. 제작자가 뽑으면 그때부터 모두가(나도) 쓸 수 있어요.`)) return;
  const btn = $("ugc-done");
  btn.disabled = true;
  try {
    const ref = doc(collection(db, "ugc"));
    const batch = writeBatch(db);
    batch.set(ref, { owner: myPhone, nick: String((me && me.nickname) || "").slice(0, 12), name: name.slice(0, 12), month: kstMonth(), items, at: serverTimestamp(), picked: false });
    if (!creatorMode) {
      const cref = coinRef(myPhone);
      if (!(await getDoc(cref)).exists()) await setDoc(cref, { n: 0, streak: 0, packs: {} });
      batch.update(cref, { n: increment(-UGC_COST), lastUgc: ref.id });
    }
    await batch.commit();
    try { localStorage.removeItem(UGC_DRAFT()); } catch (e) { /* 괜찮음 */ }
    closeModal("ugc-maker");
    confetti();
    toast(creatorMode ? `🎉 "${name}" 완성! 이모티콘 창 🎨 탭에서 볼 수 있어요` : `🎉 "${name}" 완성! 제작자가 뽑으면 모두가 쓸 수 있어요 🏆`);
    ugcLoadLists(true).then((ok) => { if (ok && shopOpen()) renderShop(); });
  } catch (err) {
    console.warn(err);
    toast("만들지 못했어요 (코인이 부족하거나 Firestore 규칙 확인)");
  }
  btn.disabled = false;
}
function kstMonth(t) { return new Date((t || Date.now()) + 9 * 3600000).toISOString().slice(0, 7); }

$("ugc-close").addEventListener("click", () => { closeModal("ugc-maker"); toast("그리던 건 저장해 뒀어요. 다음에 이어서 그려요"); });
$("ugc-name").addEventListener("input", () => { ug.name = $("ugc-name").value; ugSaveDraft(); });
$("ugc-done").addEventListener("click", ugcSubmit);
$("ugc-undo").addEventListener("click", () => ugUndo(false));
$("ugc-redo").addEventListener("click", () => ugUndo(true));
$("ugc-multi").addEventListener("click", () => { ug.multi = !ug.multi; if (!ug.multi && ug.sel.length > 1) ug.sel = ug.sel.slice(-1); ugDrawUi(); ugRenderProps(); });
$("ugc-copy").addEventListener("click", () => {
  if (ug.slot === 0) return toast("첫 칸이라 가져올 앞 칸이 없어요");
  const prev = ug.slots[ug.slot - 1];
  if (!prev.items.length) return toast("앞 칸이 비어 있어요");
  if (ugCur().items.length && !confirm(`'${UGC_WORDS[ug.slot - 1]}' 그림을 가져올까요? 지금 그림은 바뀌어요 (되돌리기 가능)`)) return;
  ugSnap();
  ug.slots[ug.slot] = ugcParse(ugcPack(prev));
  ug.sel = [];
  ugChanged();
  toast(`'${UGC_WORDS[ug.slot - 1]}' 그림을 가져왔어요. 표정만 바꿔 보세요!`);
});
$("ugc-clear").addEventListener("click", () => {
  if (!ugCur().items.length) return;
  if (!confirm("이 칸 그림을 다 지울까요? (되돌리기 가능)")) return;
  ugSnap();
  ugCur().items = [];
  ug.sel = [];
  ugChanged();
});
document.querySelectorAll("#ugc-tabs button").forEach((b) => b.addEventListener("click", () => { ug.tab = b.dataset.t; ugRenderPalette(); }));
ugcStagePointer();
// 컴퓨터: 지우기·되돌리기 단축키
document.addEventListener("keydown", (e) => {
  if ($("ugc-maker").classList.contains("hidden") || e.target.closest("input, textarea")) return;
  if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); ugDelete(); }
  else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") { e.preventDefault(); ugUndo(e.shiftKey); }
  else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "d") { e.preventDefault(); ugDuplicate(); }
  else if (e.key.startsWith("Arrow") && ug.sel.length) {
    e.preventDefault();
    const step = e.shiftKey ? 5 : 1;
    const [dx, dy] = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
    ugSnap();
    ugSelItems().forEach((it) => { it.x += dx; it.y += dy; });
    ugChanged();
  }
});

// ================= 상점: 이모티콘 만들기 칸 =================
function ugcShopRows() {
  const rows = [el("h4", "shop-h", "🎨 내 이모티콘 만들기")];
  const card = el("div", "shop-item special ugc-card");
  const head = el("div", "head");
  head.append(el("span", "nm", "나만의 이모티콘 12개"), el("span", "tag", "NEW"), el("span", "price", creatorMode ? "제작자 무료" : "🪙 " + UGC_COST));
  const words = el("div", "ugc-words", UGC_WORDS.join(" · "));
  const help = el("p", "oc-help", "도형·눈·입을 골라 붙이고, 색칠하고, 합치고 빼서 직접 그려요. 매달 제작자가 뽑은 이모티콘만 온챗 모두가(만든 사람도) 쓸 수 있어요! 🏆");
  let draft = false;
  try { draft = !!localStorage.getItem(UGC_DRAFT()); } catch (e) { draft = false; }
  const b = el("button", "btn", draft ? "✏️ 그리던 것 이어서 그리기" : "🎨 만들기 시작");
  b.type = "button";
  b.addEventListener("click", ugcOpenMaker);
  card.append(head, words, help, b);
  rows.push(card);
  if (ugcMine.length) {
    rows.push(el("p", "oc-help", "내가 만든 이모티콘"));
    for (const v of ugcMine) {
      const it = el("div", "shop-item");
      const h = el("div", "head");
      h.append(el("span", "nm", v.name), el("span", "tag", v.picked ? "🏆 뽑힘 · 모두가 써요" : "⏳ 심사 기다리는 중"));
      const strip = el("div", "strip");
      strip.replaceChildren(...v.specs.slice(0, 6).map((_, i) => ugcImg(v.id + ":" + i)));
      it.append(h, strip);
      rows.push(it);
    }
  }
  return rows;
}

// ================= 제작자: 이달의 이모티콘 고르기 =================
let ugcReviewMonth = "";
async function ugcOpenReview() {
  if (!creatorMode) return;
  ugcReviewMonth = ugcReviewMonth || kstMonth();
  $("ugc-review-month").value = ugcReviewMonth;
  openModal("ugc-review-modal");
  await ugcLoadReview();
}
async function ugcLoadReview() {
  const box = $("ugc-review-list");
  box.replaceChildren(el("p", "oc-help", "불러오는 중..."));
  try {
    const snap = await getDocs(query(collection(db, "ugc"), where("month", "==", ugcReviewMonth)));
    const list = snap.docs.map((d) => ugcFromDoc(d.id, d.data())).sort((a, b) => Number(b.picked) - Number(a.picked) || b.at - a.at);
    list.forEach((v) => ugcCache.set(v.id, v));
    $("ugc-review-sum").textContent = `${ugcReviewMonth} · 만든 것 ${list.length}개 · 뽑은 것 ${list.filter((v) => v.picked).length}개`;
    if (!list.length) { box.replaceChildren(el("p", "oc-help", "이 달에 만든 이모티콘이 없어요.")); return; }
    box.replaceChildren(...list.map((v) => {
      const card = el("div", "ugc-rv" + (v.picked ? " picked" : ""));
      const h = el("div", "ugc-rv-h");
      h.append(el("b", "", (v.picked ? "🏆 " : "") + v.name), el("span", "", `${v.nick} · ${new Date(v.at || Date.now()).toLocaleDateString("ko-KR")}`));
      const grid = el("div", "ugc-rv-grid");
      grid.replaceChildren(...v.specs.map((sp, i) => { const img = el("img"); img.alt = UGC_WORDS[i]; img.src = ugcDataUrl(sp, UGC_WORDS[i]); return img; }));
      const acts = el("div", "ugc-acts2");
      const pick = abtn(v.picked ? "↩ 뽑기 취소" : "⭐ 뽑기 (모두가 쓰게)", async () => {
        pick.disabled = true;
        try {
          await updateDoc(doc(db, "ugc", v.id), { picked: !v.picked, pickedAt: Date.now() });
          toast(v.picked ? "뽑기를 취소했어요" : `🏆 "${v.name}"을(를) 뽑았어요! 이제 모두가 쓸 수 있어요`);
          ugcListAt = 0;
          ugcLoadReview();
        } catch (err) { console.warn(err); toast("바꾸지 못했어요 (Firestore 규칙 확인)"); pick.disabled = false; }
      }, v.picked ? "" : "primary");
      const del = abtn("🗑 지우기", async () => {
        if (!confirm(`"${v.name}" (${v.nick})을(를) 지울까요? 코인은 돌려주지 않아요.`)) return;
        try { await deleteDoc(doc(db, "ugc", v.id)); ugcCache.delete(v.id); toast("지웠어요"); ugcLoadReview(); } catch (err) { console.warn(err); toast("지우지 못했어요"); }
      }, "danger");
      acts.append(pick, del);
      card.append(h, grid, acts);
      return card;
    }));
  } catch (err) {
    console.warn(err);
    box.replaceChildren(el("p", "oc-help", "불러오지 못했어요 (Firestore 규칙 확인)"));
  }
}
$("ugc-review-row").addEventListener("click", ugcOpenReview);
$("ugc-review-month").addEventListener("change", () => { ugcReviewMonth = $("ugc-review-month").value || kstMonth(); ugcLoadReview(); });

/* ================= 알림 그림: 보낸 사람 프로필 사진 + 테두리 =================
 * 알림 서버가 보내는 알림에 아주 작은 프로필 사진(thumb, 56×56)을 같이 넣어요.
 * 폰(서비스 워커)이 사진을 동그랗게 자르고 테두리를 그려서 알림 그림으로 써요.
 * (아이폰은 웹앱 알림 그림을 못 바꿔서 늘 온챗 마크)
 * users/{번호}.thumb = 작은 사진, thumbFor = 어떤 사진으로 만든 건지 (사진이 바뀌면 다시 만듦)
 */
let thumbBusy = false;
let thumbFailed = null;
function photoSig(photo) { return photo ? `${photo.length}:${photo.slice(-16)}` : ""; }
async function makeThumb(src) {
  const img = new Image();
  img.src = src;
  await img.decode();
  const c = document.createElement("canvas");
  c.width = c.height = 56;
  const g = c.getContext("2d");
  const s = Math.min(img.naturalWidth, img.naturalHeight);
  g.fillStyle = "#fff";
  g.fillRect(0, 0, 56, 56);
  g.drawImage(img, (img.naturalWidth - s) / 2, (img.naturalHeight - s) / 2, s, s, 0, 0, 56, 56);
  for (const q of [0.72, 0.6, 0.5, 0.4, 0.3]) {
    const url = c.toDataURL("image/jpeg", q);
    if (url.length <= 2600) return url;
  }
  return "";
}
async function syncThumb() {
  if (PANE || !me || !myPhone || thumbBusy) return;
  const photo = safeImage(me.photo || "");
  const sig = photoSig(photo);
  if ((me.thumbFor || "") === sig && (!!me.thumb === !!photo)) return;
  if (thumbFailed === sig) return; // 이미 실패한 사진은 다시 안 함 (규칙이 막으면 계속 쓰지 않게)
  thumbBusy = true;
  try {
    const thumb = photo ? await makeThumb(photo) : "";
    await updateDoc(doc(db, "users", myPhone), { thumb, thumbFor: sig });
  } catch (err) { thumbFailed = sig; console.warn("알림용 작은 사진을 못 만들었어요", err); }
  thumbBusy = false;
}

/* ================= ♟️ 체스 =================
 * 메시지 { type:"chess", chess:{ w:백(만든 사람), b:흑, moves:["e2e4",...], st:"wait"|"play"|"end", res, by, at } }
 * 말 규칙(캐슬링·앙파상·승진·체크메이트·스테일메이트)은 앱이 확인하고, 서버 규칙은 차례만 확인해요.
 */
const CH_START = "rnbqkbnrpppppppp" + ".".repeat(32) + "PPPPPPPPRNBQKBNR";
const CH_GLYPH = { K: "♔", Q: "♕", R: "♖", B: "♗", N: "♘", P: "♙", k: "♚", q: "♛", r: "♜", b: "♝", n: "♞", p: "♟" };
const CH_NAME = { q: "퀸", r: "룩", b: "비숍", n: "나이트" };
const chWhite = (p) => p !== "." && p === p.toUpperCase();
const chColor = (p) => (p === "." ? "" : chWhite(p) ? "w" : "b");
const chSq = (s) => (8 - Number(s[1])) * 8 + (s.charCodeAt(0) - 97); // "e2" → 52
const chName = (i) => String.fromCharCode(97 + (i % 8)) + (8 - Math.floor(i / 8));
function chNew() { return { b: CH_START.split(""), turn: "w", cs: { K: 1, Q: 1, k: 1, q: 1 }, ep: -1, half: 0 }; }
function chAttacked(st, sq, by) {
  const r = Math.floor(sq / 8), c = sq % 8, B = st.b;
  const at = (rr, cc) => (rr >= 0 && rr < 8 && cc >= 0 && cc < 8 ? B[rr * 8 + cc] : null);
  const is = (p, t) => p && p !== "." && chColor(p) === by && p.toLowerCase() === t;
  const pr = by === "w" ? r + 1 : r - 1; // 공격하는 폰이 있을 줄
  if (is(at(pr, c - 1), "p") || is(at(pr, c + 1), "p")) return true;
  for (const [dr, dc] of [[1, 2], [2, 1], [-1, 2], [-2, 1], [1, -2], [2, -1], [-1, -2], [-2, -1]]) if (is(at(r + dr, c + dc), "n")) return true;
  for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) if ((dr || dc) && is(at(r + dr, c + dc), "k")) return true;
  const ray = (dirs, kinds) => dirs.some(([dr, dc]) => {
    for (let k = 1; k < 8; k++) {
      const p = at(r + dr * k, c + dc * k);
      if (p === null) return false;
      if (p !== ".") return chColor(p) === by && kinds.includes(p.toLowerCase());
    }
    return false;
  });
  return ray([[1, 0], [-1, 0], [0, 1], [0, -1]], "rq") || ray([[1, 1], [1, -1], [-1, 1], [-1, -1]], "bq");
}
function chKing(st, col) { return st.b.indexOf(col === "w" ? "K" : "k"); }
function chInCheck(st, col) { return chAttacked(st, chKing(st, col), col === "w" ? "b" : "w"); }
function chPseudo(st) {
  const out = [], B = st.b, me = st.turn, op = me === "w" ? "b" : "w";
  const add = (f, t, promo) => out.push({ f, t, promo: promo || "" });
  for (let i = 0; i < 64; i++) {
    const p = B[i];
    if (p === "." || chColor(p) !== me) continue;
    const r = Math.floor(i / 8), c = i % 8, t = p.toLowerCase();
    const go = (rr, cc) => (rr >= 0 && rr < 8 && cc >= 0 && cc < 8 ? rr * 8 + cc : -1);
    if (t === "p") {
      const dir = me === "w" ? -1 : 1, startR = me === "w" ? 6 : 1, lastR = me === "w" ? 0 : 7;
      const one = go(r + dir, c);
      const push = (to) => { if (Math.floor(to / 8) === lastR) "qrbn".split("").forEach((q) => add(i, to, q)); else add(i, to); };
      if (one >= 0 && B[one] === ".") {
        push(one);
        const two = go(r + 2 * dir, c);
        if (r === startR && B[two] === ".") add(i, two);
      }
      for (const dc of [-1, 1]) {
        const to = go(r + dir, c + dc);
        if (to < 0) continue;
        if ((B[to] !== "." && chColor(B[to]) === op) || to === st.ep) push(to);
      }
    } else if (t === "n" || t === "k") {
      const steps = t === "n" ? [[1, 2], [2, 1], [-1, 2], [-2, 1], [1, -2], [2, -1], [-1, -2], [-2, -1]] : [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
      for (const [dr, dc] of steps) { const to = go(r + dr, c + dc); if (to >= 0 && chColor(B[to]) !== me) add(i, to); }
      if (t === "k" && !chAttacked(st, i, op)) {
        // 캐슬링: 사이가 비어 있고, 지나가는 칸이 공격받지 않아야 함
        const home = me === "w" ? 60 : 4;
        if (i === home) {
          const K = me === "w" ? "K" : "k", Q = me === "w" ? "Q" : "q", R = me === "w" ? "R" : "r";
          if (st.cs[K] && B[home + 1] === "." && B[home + 2] === "." && B[home + 3] === R && !chAttacked(st, home + 1, op) && !chAttacked(st, home + 2, op)) add(i, home + 2);
          if (st.cs[Q] && B[home - 1] === "." && B[home - 2] === "." && B[home - 3] === "." && B[home - 4] === R && !chAttacked(st, home - 1, op) && !chAttacked(st, home - 2, op)) add(i, home - 2);
        }
      }
    } else {
      const dirs = t === "r" ? [[1, 0], [-1, 0], [0, 1], [0, -1]] : t === "b" ? [[1, 1], [1, -1], [-1, 1], [-1, -1]] : [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
      for (const [dr, dc] of dirs) for (let k = 1; k < 8; k++) {
        const to = go(r + dr * k, c + dc * k);
        if (to < 0) break;
        if (B[to] === ".") { add(i, to); continue; }
        if (chColor(B[to]) === op) add(i, to);
        break;
      }
    }
  }
  return out;
}
function chApply(st, mv) {
  const n = { b: st.b.slice(), turn: st.turn === "w" ? "b" : "w", cs: { ...st.cs }, ep: -1, half: st.half + 1 };
  const B = n.b, p = B[mv.f], t = p.toLowerCase();
  const cap = B[mv.t] !== "." || (t === "p" && mv.t === st.ep);
  if (t === "p" && mv.t === st.ep) B[mv.t + (st.turn === "w" ? 8 : -8)] = "."; // 앙파상
  B[mv.t] = mv.promo ? (st.turn === "w" ? mv.promo.toUpperCase() : mv.promo) : p;
  B[mv.f] = ".";
  if (t === "k" && Math.abs(mv.t - mv.f) === 2) { // 캐슬링: 룩도 옮김
    if (mv.t > mv.f) { B[mv.t - 1] = B[mv.t + 1]; B[mv.t + 1] = "."; } else { B[mv.t + 1] = B[mv.t - 2]; B[mv.t - 2] = "."; }
  }
  if (t === "p" && Math.abs(mv.t - mv.f) === 16) n.ep = (mv.f + mv.t) / 2;
  if (t === "p" || cap) n.half = 0;
  if (t === "k") { if (st.turn === "w") { n.cs.K = 0; n.cs.Q = 0; } else { n.cs.k = 0; n.cs.q = 0; } }
  const rk = { 63: "K", 56: "Q", 7: "k", 0: "q" };
  if (rk[mv.f]) n.cs[rk[mv.f]] = 0;
  if (rk[mv.t]) n.cs[rk[mv.t]] = 0;
  return n;
}
function chLegal(st) { return chPseudo(st).filter((m) => !chInCheck(chApply(st, m), st.turn)); }
const chUci = (m) => chName(m.f) + chName(m.t) + (m.promo || "");
function chReplay(moves) {
  let st = chNew();
  let last = null;
  for (const u of moves || []) {
    if (!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(u)) break;
    const m = chLegal(st).find((x) => chUci(x) === u);
    if (!m) break; // 이상한 수가 섞이면 거기서 멈춤
    st = chApply(st, m);
    last = m;
  }
  return { st, last };
}
function chOutcome(st) {
  const moves = chLegal(st);
  if (!moves.length) return chInCheck(st, st.turn) ? "mate" : "stale";
  if (st.half >= 100) return "draw50";
  const rest = st.b.filter((p) => p !== "." && p.toLowerCase() !== "k");
  if (!rest.length || (rest.length === 1 && "nbNB".includes(rest[0]))) return "material";
  return "";
}
function chResultText(ch, st, meP) {
  const nm = (p) => (p === meP ? "나" : nameOf(p));
  if (ch.st === "wait") return "상대를 기다리는 중";
  if (ch.res === "cancel") return "판을 닫았어요";
  if (ch.res === "resign") { const win = ch.by === ch.w ? ch.b : ch.w; return `🏳️ ${nm(ch.by)} 기권 → 🏆 ${nm(win)} 승리`; }
  if (ch.res === "mate") { const loser = st.turn === "w" ? ch.w : ch.b; const win = loser === ch.w ? ch.b : ch.w; return `♚ 체크메이트! 🏆 ${nm(win)} 승리`; }
  if (ch.res === "stale") return "🤝 스테일메이트 (비김)";
  if (ch.res === "draw50") return "🤝 50수 동안 잡은 말이 없어서 비김";
  if (ch.res === "material") return "🤝 말이 모자라서 비김";
  const turnP = st.turn === "w" ? ch.w : ch.b;
  return (turnP === meP ? "🟢 내 차례" : `${nm(turnP)} 차례`) + (chInCheck(st, st.turn) ? " · 체크!" : "");
}
function chMiniBoard(st, last, flip) {
  const g = el("div", "ch-mini");
  for (let k = 0; k < 64; k++) {
    const i = flip ? 63 - k : k;
    const cell = el("div", "sq " + (((Math.floor(i / 8) + (i % 8)) % 2) ? "d" : "l") + (last && (last.f === i || last.t === i) ? " hl" : ""));
    const p = st.b[i];
    if (p !== ".") cell.append(el("span", "pc " + chColor(p), CH_GLYPH[p] + "\uFE0E"));
    g.append(cell);
  }
  return g;
}
function chessBubble(m) {
  const ch = m.chess || {};
  const { st, last } = chReplay(ch.moves);
  const box = el("div", "bubble chess");
  box.append(el("div", "ch-title", `♟️ 체스 · ${(ch.moves || []).length}수`));
  const flip = ch.b === myPhone;
  box.append(chMiniBoard(st, last, flip));
  const names = el("div", "ch-names", `♔ 백 ${ch.w === myPhone ? "나" : nameOf(ch.w)}  vs  ♚ 흑 ${ch.b ? (ch.b === myPhone ? "나" : nameOf(ch.b)) : "?"}`);
  box.append(names, el("div", "ch-state", chResultText(ch, st, myPhone)));
  const b = el("button", "btn sm", ch.st === "wait" && ch.w !== myPhone ? "🙋 흑으로 참가" : ch.st === "end" ? "판 보기" : (ch.w === myPhone || ch.b === myPhone) ? "♟️ 두러 가기" : "구경하기");
  b.type = "button";
  b.addEventListener("click", () => { if (ch.st === "wait" && ch.w !== myPhone) chessJoin(m); else chessOpen(m.id); });
  box.append(b);
  return box;
}
$("menu-chess").addEventListener("click", async () => {
  const room = currentRoom;
  if (!room) return;
  if (banActive(myBan)) return toast("정지된 계정은 게임을 만들 수 없어요");
  closeModal("room-menu");
  const partner = isGroup(room) ? "" : room.members.find((p) => p !== myPhone) || room.id.split("_").find((p) => p !== myPhone) || "";
  await sendItems([{ type: "chess", text: "♟️ 체스", chess: { w: myPhone, b: partner, moves: [], st: partner ? "play" : "wait", res: "", by: "", at: Date.now() } }], "♟️ 체스 한 판 할래?", null, room);
  toast(partner ? "♟️ 내가 백(흰색)이에요. 먼저 두세요!" : "♟️ 단톡방에 판을 열었어요. 누군가 참가하면 시작해요");
});
// 판 열기 (실시간으로 상대 수가 들어옴)
const chv = { id: "", roomId: "", m: null, sel: -1, unsub: null, sending: false };
function chessOpen(id, roomId) {
  const rid = roomId || (currentRoom && currentRoom.id);
  if (!rid) return;
  chv.id = id; chv.roomId = rid; chv.sel = -1; chv.m = null;
  if (chv.unsub) chv.unsub();
  chv.unsub = onSnapshot(doc(db, "rooms", rid, "messages", id), (snap) => {
    if (!snap.exists()) return;
    const prevLen = chv.m ? ((chv.m.chess || {}).moves || []).length : -1;
    chv.m = { id: snap.id, ...snap.data() };
    const len = ((chv.m.chess || {}).moves || []).length;
    if (prevLen >= 0 && len > prevLen && !chv.sending) { buzz([60]); }
    chRender();
  }, () => toast("판을 불러오지 못했어요"));
  openModal("chess-modal");
}
function chClose() {
  if (chv.unsub) chv.unsub();
  chv.unsub = null; chv.id = "";
  if (call && call.game) setGameMode(false); // 판을 닫으면 영상은 크게
}
function chRender() {
  const m = chv.m;
  if (!m) return;
  const ch = m.chess || {};
  const { st, last } = chReplay(ch.moves);
  const mine = ch.st === "play" && (st.turn === "w" ? ch.w : ch.b) === myPhone;
  const flip = ch.b === myPhone;
  const legal = mine ? chLegal(st) : [];
  const targets = chv.sel >= 0 ? legal.filter((x) => x.f === chv.sel).map((x) => x.t) : [];
  const board = $("chess-board");
  const cells = [];
  const kingSq = chInCheck(st, st.turn) ? chKing(st, st.turn) : -1;
  for (let k = 0; k < 64; k++) {
    const i = flip ? 63 - k : k;
    const cls = ["sq", ((Math.floor(i / 8) + (i % 8)) % 2) ? "d" : "l"];
    if (last && (last.f === i || last.t === i)) cls.push("hl");
    if (i === chv.sel) cls.push("sel");
    if (i === kingSq) cls.push("incheck");
    const t = targets.includes(i);
    if (t) cls.push(st.b[i] !== "." ? "cap" : "dot");
    const cell = el("button", cls.join(" "));
    cell.type = "button";
    const p = st.b[i];
    if (p !== ".") cell.append(el("span", "pc " + chColor(p), CH_GLYPH[p] + "\uFE0E"));
    // 칸 이름 (가장자리)
    if (k % 8 === 0) cell.append(el("i", "rk", String(8 - Math.floor(i / 8))));
    if (k >= 56) cell.append(el("i", "fl", String.fromCharCode(97 + (i % 8))));
    cell.addEventListener("click", () => chTap(i, st, legal));
    cells.push(cell);
  }
  board.replaceChildren(...cells);
  // 잡은 말
  const count = (s) => { const c = {}; s.forEach((p) => { if (p !== ".") c[p] = (c[p] || 0) + 1; }); return c; };
  const now = count(st.b), init = count(CH_START.split(""));
  const lost = (white) => Object.keys(init).filter((p) => chWhite(p) === white).flatMap((p) => Array(Math.max(0, init[p] - (now[p] || 0))).fill(CH_GLYPH[p] + "\uFE0E")).join("");
  const nm = (p) => (p === myPhone ? "나" : p ? nameOf(p) : "?");
  const top = flip ? { p: ch.w, g: "♔ 백", lost: lost(false) } : { p: ch.b, g: "♚ 흑", lost: lost(true) };
  const bot = flip ? { p: ch.b, g: "♚ 흑", lost: lost(true) } : { p: ch.w, g: "♔ 백", lost: lost(false) };
  // lost(true) = 잃은 백 말(흑이 잡음), lost(false) = 잃은 흑 말(백이 잡음) → 잡은 사람 옆에 보여 줌
  $("chess-top").textContent = `${top.g} ${nm(top.p)} ${top.g.includes("백") ? lost(false) : lost(true)}`;
  $("chess-bot").textContent = `${bot.g} ${nm(bot.p)} ${bot.g.includes("백") ? lost(false) : lost(true)}`;
  $("chess-state").textContent = chResultText(ch, st, myPhone);
  $("chess-state").classList.toggle("mine", mine);
  $("chess-resign").classList.toggle("hidden", !(ch.st === "play" && (ch.w === myPhone || ch.b === myPhone)));
  // 게임챗 버튼: 1:1 판에서 내가 둘 사람이고, 지금 통화가 없을 때
  const opp = ch.w === myPhone ? ch.b : ch.b === myPhone ? ch.w : "";
  $("chess-gamechat").classList.toggle("hidden", !(opp && ch.st !== "end" && talkSupported() && (!call || call.game !== m.id)));
  $("chess-gamechat").dataset.opp = opp;
  $("chess-moves").textContent = (ch.moves || []).map((u, k) => (k % 2 === 0 ? `${k / 2 + 1}. ` : "") + u).join("  ") || "아직 둔 수가 없어요";
}
function chTap(i, st, legal) {
  if (!legal.length) return;
  const p = st.b[i];
  if (chv.sel >= 0) {
    const cand = legal.filter((x) => x.f === chv.sel && x.t === i);
    if (cand.length) {
      if (cand.length > 1) return chPromo(cand, st);
      return chMove(cand[0], st);
    }
  }
  chv.sel = p !== "." && chColor(p) === st.turn && legal.some((x) => x.f === i) ? i : -1;
  chRender();
}
function chPromo(cand, st) {
  const box = $("chess-promo");
  box.replaceChildren(...["q", "r", "b", "n"].map((q) => {
    const b = el("button", "", CH_GLYPH[st.turn === "w" ? q.toUpperCase() : q] + "\uFE0E");
    b.type = "button";
    b.title = CH_NAME[q];
    b.addEventListener("click", () => { box.classList.add("hidden"); chMove(cand.find((x) => x.promo === q), st); });
    return b;
  }));
  box.classList.remove("hidden");
}
async function chMove(mv, st) {
  const m = chv.m;
  if (!m || chv.sending) return;
  const ch = m.chess;
  const after = chApply(st, mv);
  const res = chOutcome(after);
  const next = { ...ch, moves: [...(ch.moves || []), chUci(mv)], st: res ? "end" : "play", res: res || "", by: res ? myPhone : "", at: Date.now() };
  chv.sel = -1;
  chv.sending = true;
  chv.m = { ...m, chess: next };
  chRender();
  buzz([30]);
  try {
    await updateDoc(doc(db, "rooms", chv.roomId, "messages", m.id), { chess: next });
    // 상대에게 알림 (앱이 꺼져 있어도)
    const opp = after.turn === "w" ? ch.w : ch.b;
    const room = allRooms.find((r) => r.id === chv.roomId) || currentRoom;
    const skip = ((room && room.members) || []).filter((p) => p !== opp && p !== myPhone);
    pushApi("/notify", { roomId: chv.roomId, skip, kind: res ? "chessEnd" : "chess", appUrl: location.origin + location.pathname }).catch(() => {});
  } catch (err) {
    console.warn(err);
    chv.m = m;
    chRender();
    toast("두지 못했어요 (상대가 먼저 뒀거나 연결 문제)");
  }
  chv.sending = false;
}
async function chessJoin(m) {
  const ch = m.chess || {};
  if (!confirm("흑(검은색)으로 참가할까요?")) return;
  try {
    await updateDoc(doc(db, "rooms", currentRoom.id, "messages", m.id), { chess: { ...ch, b: myPhone, st: "play", at: Date.now() } });
    chessOpen(m.id);
  } catch (err) { console.warn(err); toast("참가하지 못했어요 (다른 사람이 먼저 참가했을 수도 있어요)"); }
}
$("chess-resign").addEventListener("click", async () => {
  const m = chv.m;
  if (!m || !confirm("정말 기권할까요? 지는 걸로 돼요.")) return;
  try { await updateDoc(doc(db, "rooms", chv.roomId, "messages", m.id), { chess: { ...m.chess, st: "end", res: "resign", by: myPhone, at: Date.now() } }); }
  catch (err) { console.warn(err); toast("기권하지 못했어요"); }
});
$("chess-modal").querySelector("[data-close]").addEventListener("click", chClose);

/* ================= 🎬 동영상 보내기 (3분까지, 7일 보관) =================
 * 영상 파일은 알림 서버(Cloudflare KV)에 올리고, 메시지에는 주소와 작은 미리보기 사진만 넣어요.
 * 고르면 #video-modal: 20초까지는 화질 고르기(원본 포함), 20초가 넘으면 480p 로 자동 압축.
 * 압축: ① js/video-tool.js(WebCodecs, 빠름) ② 안 되면 videoShrink(틀면서 다시 녹화, 영상 길이만큼 걸림)
 * 한 사람 하루 60MB·15개 (서버가 셈, POST /vquota). 7일 뒤 서버가 스스로 지움
 */
const VIDEO_SHORT = 20;   // 이 길이까지는 화질을 고를 수 있음
const VIDEO_SEC = 180;    // 최대 길이 (firestore.rules 의 dur <= 181 과 같이 바꾸기)
const VIDEO_MAX = 20 * 1024 * 1024;
const VIDEO_KEEP = 7 * 86400000;
const VIDEO_Q = {
  high: { name: "고화질", sub: "1080p", edge: 1080, vbps: 4500000 },
  mid: { name: "보통", sub: "720p", edge: 720, vbps: 2000000 },
  low: { name: "작게", sub: "480p", edge: 480, vbps: 900000 },
};
let videoBusy = false;
function videoProbe(url) {
  // 아이폰은 영상 정보를 잘 안 불러와서: load() + 소리 끈 채로 살짝 재생해서 깨우고, 6초 넘으면 포기
  return new Promise((res, rej) => {
    const v = document.createElement("video");
    v.preload = "auto"; v.muted = true; v.playsInline = true;
    v.setAttribute("playsinline", ""); v.setAttribute("muted", "");
    let done = false;
    const ok = () => { if (done) return; done = true; try { v.pause(); } catch (e) { /* 괜찮음 */ } res(v); };
    v.onloadedmetadata = ok;
    v.onerror = () => { if (!done) { done = true; rej(new Error("이 영상은 읽을 수 없어요 (다른 영상으로 해 보세요)")); } };
    v.src = url;
    try { v.load(); } catch (e) { /* 괜찮음 */ }
    setTimeout(() => { if (!done) v.play().then(() => v.pause()).catch(() => {}); }, 1200);
    setTimeout(() => { if (!done) { done = true; rej(new Error("영상 정보를 못 읽었어요. 다시 해 보세요")); } }, 6000);
  });
}
async function videoPoster(v) {
  try {
    await new Promise((res) => { v.onseeked = res; v.currentTime = Math.min(0.5, (v.duration || 1) / 3); setTimeout(res, 1500); });
    // 그 장면이 진짜로 준비될 때까지 잠깐 더 기다림 (안 그러면 미리보기가 까맣게 나올 때가 있음)
    for (let k = 0; k < 15 && v.readyState < 2; k++) await new Promise((r) => setTimeout(r, 100));
    await new Promise((r) => (v.requestVideoFrameCallback ? (v.requestVideoFrameCallback(() => r()), setTimeout(r, 300)) : setTimeout(r, 60)));
    const w = 320, h = Math.round((320 * (v.videoHeight || 180)) / (v.videoWidth || 320));
    const c = document.createElement("canvas");
    c.width = w; c.height = Math.min(h, 568);
    c.getContext("2d").drawImage(v, 0, 0, c.width, c.height);
    for (const q of [0.6, 0.45, 0.3]) { const u = c.toDataURL("image/jpeg", q); if (u.length < 58000) return u; }
  } catch (e) { /* 미리보기 없이 */ }
  return "";
}
// 큰 영상을 줄이기: 캔버스에 그리면서 다시 녹화 (소리도 같이)
async function videoShrink(url, maxSec, q, job, onPct) {
  if (!window.MediaRecorder || !HTMLCanvasElement.prototype.captureStream) throw new Error("이 폰은 영상 줄이기를 못 해요");
  const v = document.createElement("video");
  v.src = url; v.playsInline = true; v.muted = false; v.crossOrigin = "anonymous";
  await new Promise((r, j) => { v.onloadedmetadata = r; v.onerror = () => j(new Error("영상을 못 읽었어요")); });
  const scale = Math.min(1, q.edge / Math.min(v.videoWidth, v.videoHeight));
  const c = document.createElement("canvas");
  c.width = Math.round((v.videoWidth * scale) / 2) * 2; c.height = Math.round((v.videoHeight * scale) / 2) * 2;
  const g = c.getContext("2d");
  const stream = c.captureStream(30);
  let ac = null;
  try {
    ac = new (window.AudioContext || window.webkitAudioContext)();
    const src = ac.createMediaElementSource(v);
    const dest = ac.createMediaStreamDestination();
    src.connect(dest);
    dest.stream.getAudioTracks().forEach((t) => stream.addTrack(t));
  } catch (e) { /* 소리 없이 */ }
  const types = ["video/mp4;codecs=avc1", "video/mp4", "video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm"];
  const mime = types.find((t) => MediaRecorder.isTypeSupported(t)) || "";
  const rec = new MediaRecorder(stream, { mimeType: mime || undefined, videoBitsPerSecond: q.vbps, audioBitsPerSecond: 96000 });
  const chunks = [];
  rec.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
  const done = new Promise((r) => { rec.onstop = r; });
  const end = Math.min(v.duration || maxSec, maxSec);
  let raf = 0, stuck = 0, lastT = -1, fail = null;
  const stop = (err) => { fail = fail || err || null; v.pause(); if (rec.state !== "inactive") rec.stop(); };
  job.cancel = () => stop(new Error("취소했어요"));
  const draw = () => {
    g.drawImage(v, 0, 0, c.width, c.height);
    onPct(Math.min(99, Math.round((v.currentTime / end) * 100)));
    if (v.currentTime >= end || v.ended) return stop();
    raf = requestAnimationFrame(draw);
  };
  // 10초 동안 영상이 안 움직이면(화면을 껐거나 멈춤) 끝없이 기다리지 않고 그만둠
  const watch = setInterval(() => {
    if (v.currentTime !== lastT) { lastT = v.currentTime; stuck = 0; } else if (++stuck >= 10) stop(new Error("압축이 멈췄어요. 화면을 켜 둔 채로 다시 해 보세요"));
  }, 1000);
  try {
    rec.start(500);
    await v.play();
    draw();
    await done;
  } finally {
    clearInterval(watch);
    cancelAnimationFrame(raf);
    stream.getTracks().forEach((t) => t.stop());
    if (ac) ac.close().catch(() => {});
  }
  if (fail) throw fail;
  return { blob: new Blob(chunks, { type: (mime || "video/webm").split(";")[0] }), width: c.width, height: c.height };
}
// 압축하기: 빠른 방법 먼저, 안 되면 느린 방법
async function videoCompress(file, url, sec, q, job, onText) {
  const max = Math.min(sec, VIDEO_SEC);
  // 20MB 안에 들어가게 화질을 길이에 맞춤 (소리 몫 200kbps 를 빼고)
  const fit = Math.floor((18 * 1024 * 1024 * 8) / Math.max(1, max)) - 200000;
  let vbps = Math.min(q.vbps, fit);
  try {
    const tool = await import("./video-tool.js?b=20261228a");
    const t0 = Date.now();
    for (let k = 0; k < 2; k++) {
      const opt = { maxSec: max, edge: q.edge, vbps, onStart: (c) => { job.cancel = c; },
        onPct: (p) => { const el2 = (Date.now() - t0) / 1000; onText(`🎬 압축하는 중 ${p}%` + (k === 0 && p >= 8 && el2 > 3 ? ` · 약 ${Math.max(1, Math.round((el2 * (100 - p)) / p))}초 남음` : "")); } };
      let r;
      try { r = await tool.compress(file, opt); }
      catch (err) { // 빠른 칩(하드웨어)으로 안 되는 기기는 보통 방식으로 한 번 더
        if (job.stopped) throw err;
        console.warn("하드웨어 압축 실패 → 보통 방식", err);
        r = await tool.compress(file, { ...opt, soft: true });
      }
      if (job.stopped) throw new Error("취소했어요");
      if (r.blob.size <= VIDEO_MAX) return r;
      vbps = Math.floor(vbps * 0.65); // 생각보다 크게 나오면 한 번 더 작게
    }
    throw new Error("20MB 안으로 못 줄였어요");
  } catch (err) {
    if (job.stopped) throw new Error("취소했어요");
    console.warn("빠른 압축 실패 → 틀면서 압축", err);
  }
  job.cancel = null;
  return videoShrink(url, max, { ...q, vbps: Math.min(q.vbps, fit) }, job, (p) => onText(`🎬 압축하는 중 ${p}% (이 기기는 영상 길이만큼 걸려요)`));
}
async function videoUpload(blob, job, onPct) {
  const token = await auth.currentUser.getIdToken();
  return new Promise((res, rej) => {
    try {
      const x = new XMLHttpRequest();
      x.open("POST", PUSH_URL + "/vup");
      x.setRequestHeader("Authorization", "Bearer " + token);
      x.setRequestHeader("X-Video-Type", (blob.type || "video/mp4").split(";")[0]);
      x.upload.onprogress = (e) => { if (e.lengthComputable) onPct(Math.round((e.loaded / e.total) * 100)); };
      x.onload = () => {
        if (x.status >= 200 && x.status < 300) { try { res(JSON.parse(x.responseText)); } catch (e) { rej(new Error("서버 답이 이상해요")); } }
        else if (x.status === 429 || x.status === 507 || x.status === 413) rej(new Error(String(x.responseText).slice(0, 120))); // 용량 안내는 그대로
        else rej(new Error(`올리지 못했어요 (${x.status}) ${String(x.responseText || "").slice(0, 120)}`));
      };
      x.onerror = () => rej(new Error("인터넷 연결을 확인해 주세요"));
      x.onabort = () => rej(new Error("취소했어요"));
      job.cancel = () => x.abort();
      x.send(blob);
    } catch (e) { rej(e); }
  });
}
function videoStatus(text) {
  const s = $("video-status");
  if (!text) { s.classList.add("hidden"); return; }
  $("video-status-text").textContent = text;
  s.classList.remove("hidden");
}
$("menu-video").addEventListener("click", () => {
  if (!currentRoom) return;
  if (banActive(myBan)) return toast("정지된 계정은 보낼 수 없어요");
  closeModal("room-menu");
  if (videoBusy) return toast("🎬 다른 동영상을 보내는 중이에요. 끝나면 다시 해 주세요");
  $("video-input").value = "";
  $("video-input").click();
});
const fmtMB = (b) => (b < 1048576 ? Math.max(1, Math.round(b / 1024)) + "KB" : (b / 1048576).toFixed(1) + "MB");
let videoPick = null; // { file, url, room, sec(보낼 길이), long, poster, w, h, q, left }
let videoJob = null;
function videoPickClear() {
  if (videoPick) URL.revokeObjectURL(videoPick.url);
  videoPick = null;
}
$("video-input").addEventListener("change", async () => {
  const file = $("video-input").files && $("video-input").files[0];
  const room = currentRoom;
  if (!file || !room || videoBusy) return;
  videoPickClear();
  const url = URL.createObjectURL(file);
  $("video-status-cancel").classList.add("hidden");
  videoStatus("🎬 영상 읽는 중...");
  try {
    const v = await videoProbe(url);
    let dur = v.duration;
    if (!Number.isFinite(dur)) { // 길이가 안 적힌 영상: 끝으로 보내서 알아냄
      await new Promise((r) => { v.ontimeupdate = () => { v.ontimeupdate = null; r(); }; v.currentTime = 1e7; setTimeout(r, 3000); });
      dur = Number.isFinite(v.duration) ? v.duration : v.currentTime || VIDEO_SEC;
    }
    const poster = await videoPoster(v);
    const vw = v.videoWidth || 0, vh = v.videoHeight || 0;
    try { v.removeAttribute("src"); v.load(); } catch (e) { /* 읽기용 영상은 놓아줌 (메모리) */ }
    const okType = /^video\/(mp4|quicktime|webm|x-m4v|3gpp)$/.test(file.type);
    const long = dur > VIDEO_SHORT + 0.5;
    videoPick = { file, url, room, dur, sec: Math.min(dur, VIDEO_SEC), long, poster, w: vw, h: vh, canRaw: okType && file.size <= VIDEO_MAX, q: long ? "low" : "mid", left: null, leftN: null };
    // 이미 충분히 작은 mp4 는 압축할 필요가 없어요 → 바로 올려서 훨씬 빠름
    const small = videoPick.canRaw && file.type === "video/mp4" && dur <= VIDEO_SEC + 0.5 && file.size <= Math.max(6 * 1048576, videoSizeOf("low") * 1.3);
    if (small) { videoPick.q = "raw"; videoPick.small = true; }
    videoStatus("");
    renderVideoPick();
    openModal("video-modal");
    const me0 = videoPick;
    const res = await pushApi("/vquota", {}).catch(() => null);
    const u = res && res.ok ? await res.json().catch(() => null) : null;
    if (u && videoPick === me0) { videoPick.left = u.left; videoPick.leftN = u.maxCount - u.count; videoPick.max = u.max; renderVideoPick(); }
    else if (videoPick === me0) $("video-quota").textContent = "📦 동영상은 한 사람이 하루 60MB, 15개까지 보낼 수 있어요"; // 남은 용량을 못 물어봤을 때
  } catch (err) {
    videoStatus("");
    console.warn(err);
    if (!videoPick) URL.revokeObjectURL(url);
    toast("🎬 " + (err.message || "영상을 읽지 못했어요"));
  }
});
function videoSizeOf(key) {
  const p = videoPick;
  if (key === "raw") return p.file.size;
  const guess = ((Math.min(VIDEO_Q[key].vbps, Math.floor((18 * 1024 * 1024 * 8) / Math.max(1, p.sec)) - 200000) + 130000) * p.sec) / 8;
  return Math.min(guess, VIDEO_MAX);
}
function renderVideoPick() {
  const p = videoPick;
  if (!p) return;
  const pic = $("video-pick-pic");
  pic.classList.toggle("hidden", !p.poster);
  if (p.poster) pic.src = p.poster;
  $("video-pick-info").textContent = `길이 ${fmtDur(p.dur)} · 원본 ${fmtMB(p.file.size)}`;
  $("video-pick-cut").textContent = p.dur > VIDEO_SEC + 0.5 ? `✂️ 3분까지 보낼 수 있어서 앞 3분만 보내요` : "";
  // 20초까지: 화질 고르기 / 넘으면: 자동 압축
  const keys = p.long ? [] : ["raw", "high", "mid", "low"];
  $("video-q-title").textContent = p.long && p.small ? `⚡ 이미 작은 영상이라 압축 없이 바로 보내요 (${fmtMB(p.file.size)})` : p.long ? `🗜️ 20초가 넘어서 자동으로 압축해서 보내요 (480p, 약 ${fmtMB(videoSizeOf("low"))})` : "화질 고르기";
  $("video-q-list").replaceChildren(...keys.map((k) => {
    const b = el("button", "vq" + (p.q === k ? " on" : ""));
    b.type = "button";
    b.disabled = k === "raw" && !p.canRaw;
    b.append(el("b", "", k === "raw" ? "원본 그대로" : `${VIDEO_Q[k].name} (${VIDEO_Q[k].sub})`),
      el("span", "", b.disabled ? "20MB가 넘어서 못 보내요" : k === "raw" ? `${fmtMB(p.file.size)} · 압축 안 함` : `약 ${fmtMB(videoSizeOf(k))}`));
    b.addEventListener("click", () => { p.q = k; renderVideoPick(); });
    return b;
  }));
  $("video-raw-tip").classList.toggle("hidden", p.q !== "raw" || !!p.small);
  const need = videoSizeOf(p.q);
  const noRoom = p.left !== null && (p.leftN <= 0 || need > p.left);
  $("video-quota").textContent = p.left === null ? "📦 하루 60MB, 15개까지 보낼 수 있어요" : `📦 오늘 남은 용량 ${fmtMB(p.left)} / ${Math.round(p.max / 1048576)}MB · ${Math.max(0, p.leftN)}개 더 보낼 수 있어요`;
  $("video-quota").classList.toggle("over", noRoom);
  const send = $("video-send");
  // 예상 크기라서, 정말 하나도 못 보낼 때만 막고 나머지는 압축한 뒤 다시 확인
  send.disabled = p.left !== null && (p.leftN <= 0 || p.left < 200000 || (p.q === "raw" && need > p.left));
  send.textContent = send.disabled ? "오늘 용량을 다 썼어요" : "보내기";
  if (p.q === "raw" && send.disabled && p.leftN > 0 && p.left >= 200000) send.textContent = "용량이 모자라요 (화질을 낮춰 주세요)";
}
$("video-modal").querySelector("[data-close]").addEventListener("click", videoPickClear);
$("video-status-cancel").addEventListener("click", () => {
  if (!videoJob) return;
  videoJob.stopped = true;
  if (videoJob.cancel) Promise.resolve(videoJob.cancel()).catch(() => {});
});
$("video-send").addEventListener("click", async () => {
  const p = videoPick;
  if (!p || videoBusy) return;
  videoBusy = true;
  videoPick = null;
  const job = (videoJob = { stopped: false, cancel: null });
  const reply = currentRoom && currentRoom.id === p.room.id ? takeReply() : null;
  closeModal("video-modal");
  $("video-status-cancel").classList.remove("hidden");
  let lock = null;
  try { lock = await navigator.wakeLock.request("screen"); } catch (e) { /* 화면 안 꺼지게 (안 되는 기기도 있음) */ }
  try {
    let out = { blob: p.file, width: p.w, height: p.h };
    if (p.q !== "raw") {
      videoStatus("🎬 압축 준비 중...");
      try {
        out = await videoCompress(p.file, p.url, p.sec, VIDEO_Q[p.q], job, videoStatus);
        if (!out.blob || out.blob.size < 1000) throw new Error("압축한 영상이 비어 있어요");
      } catch (err) {
        if (job.stopped) throw err;
        console.warn("압축 실패", err);
        // 압축을 못 하는 기기: 3분·20MB 안이면 원본 그대로
        if (!p.canRaw || p.dur > VIDEO_SEC + 0.5) throw new Error(`이 기기에선 이 영상을 압축할 수 없어요 (${err.message || ""})`);
        out = { blob: p.file, width: p.w, height: p.h };
      }
    }
    if (job.stopped) throw new Error("취소했어요");
    if (out.blob.size > VIDEO_MAX) throw new Error("영상이 너무 커요 (20MB까지)");
    videoStatus("⬆️ 올리는 중 0%");
    const up = await videoUpload(out.blob, job, (k) => videoStatus(`⬆️ 올리는 중 ${k}%`));
    const item = { type: "video", text: "🎬 동영상", video: up.url, poster: p.poster, dur: Math.round(p.sec * 10) / 10, w: out.width || p.w, h: out.height || p.h };
    if (reply) item.reply = reply;
    if (await sendItems([item], "🎬 동영상", null, p.room)) toast("🎬 동영상을 보냈어요. 7일 뒤 자동으로 삭제돼요");
  } catch (err) {
    console.warn(err);
    toast("🎬 " + ((err && err.message) || "보내지 못했어요"));
  } finally {
    videoStatus("");
    if (lock) lock.release().catch(() => {});
    URL.revokeObjectURL(p.url);
    videoJob = null;
    videoBusy = false;
  }
});
// 새 문자가 오면 대화창을 다시 그리는데, 그때 보던 영상이 처음으로 돌아가지 않게 <video> 는 그대로 다시 씀
const videoEls = new Map(); // 메시지 번호 → <video>
function videoStopAll() {
  for (const v of videoEls.values()) { try { v.pause(); } catch (e) { /* 괜찮음 */ } }
  videoEls.clear();
}
function videoLeftText(at) {
  const left = at + VIDEO_KEEP - Date.now();
  if (left <= 0) return "";
  const days = left > 86400000 ? Math.ceil(left / 86400000) : 0, hours = Math.max(1, Math.floor(left / 3600000));
  return days >= 1 ? `🗑️ ${days}일 뒤 자동 삭제` : `🗑️ ${hours}시간 뒤 자동 삭제`;
}
function videoBubble(m) {
  const box = el("div", "bubble video-b");
  const at = m.clientAt || Date.now();
  const left = videoLeftText(at);
  if (!left) {
    videoEls.delete(m.id);
    box.append(el("div", "video-gone", "🗑️ 보관 기간(7일)이 지나서 삭제된 동영상이에요"));
    return box;
  }
  const src = /^https:\/\/onchat\.joshlee151001\.workers\.dev\/v\/[A-Za-z0-9_-]{20,40}$/.test(m.video || "") ? m.video : "";
  let v = m.id && videoEls.get(m.id);
  if (!v || v.dataset.src !== src) {
    v = document.createElement("video");
    v.controls = true; v.playsInline = true; v.preload = "none";
    v.setAttribute("playsinline", "");
    v.dataset.src = src;
    if (m.poster && /^data:image\/jpeg;base64,/.test(m.poster)) v.poster = m.poster;
    if (src) v.src = src;
    if (m.w && m.h) v.style.aspectRatio = `${m.w} / ${m.h}`;
    if (m.id) {
      videoEls.set(m.id, v);
      if (videoEls.size > 40) { const [k, old] = videoEls.entries().next().value; if (old.paused) videoEls.delete(k); }
    }
  }
  const playing = v.isConnected && !v.paused && !v.ended;
  const note = el("div", "video-note", left);
  v.onerror = () => { note.textContent = "⚠️ 재생하지 못했어요 (인터넷을 확인하거나 다른 기기에서 열어 보세요)"; };
  if (v.error) v.onerror();
  const foot = el("div", "video-foot");
  const save = el("button", "video-save", "📥 저장");
  save.type = "button";
  save.addEventListener("click", (e) => { e.stopPropagation(); saveMedia(src, `onchat-${at}`, save); });
  const big = el("button", "video-save", "⛶ 크게");
  big.type = "button";
  big.addEventListener("click", (e) => { e.stopPropagation(); openVideoBig(v, src, at); });
  const btns = el("div", "video-btns");
  btns.append(big, save);
  foot.append(note, btns);
  box.append(v, el("div", "video-dur", `🎬 ${fmtDur(Math.round(m.dur || 0))}`), foot);
  if (playing) setTimeout(() => { if (v.isConnected && v.paused) v.play().catch(() => {}); }, 0); // 옮기면 멈춰서 이어서 틀기
  return box;
}

/* ================= 📍 위치 보내기 ================= */
$("menu-loc").addEventListener("click", () => {
  const room = currentRoom;
  if (!room) return;
  closeModal("room-menu");
  if (!navigator.geolocation) return toast("이 기기는 위치를 알 수 없어요");
  if (!confirm("지금 내 위치를 이 채팅방에 보낼까요?")) return;
  toast("📍 위치 찾는 중...");
  navigator.geolocation.getCurrentPosition(async (pos) => {
    const lat = Math.round(pos.coords.latitude * 1e6) / 1e6, lng = Math.round(pos.coords.longitude * 1e6) / 1e6;
    const item = { type: "loc", text: "📍 위치", loc: { lat, lng, acc: Math.round(pos.coords.accuracy || 0) } };
    await sendItems([item], "📍 위치", null, room);
  }, (err) => {
    toast(err && err.code === 1 ? "📍 위치 권한을 허락해 주세요 (설정 → 개인정보 → 위치)" : "📍 위치를 찾지 못했어요. 잠시 뒤 다시 해 보세요");
  }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 30000 });
});
// 지도: 오픈스트리트맵 그림 한 장(256칸) 위에 빨간 핀
function locTile(lat, lng, z) {
  const n = 2 ** z;
  const x = ((lng + 180) / 360) * n;
  const r = (lat * Math.PI) / 180;
  const y = ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n;
  return { tx: Math.floor(x), ty: Math.floor(y), px: (x % 1) * 256, py: (y % 1) * 256 };
}
function locBubble(m) {
  const { lat, lng, acc } = m.loc || {};
  const box = el("div", "bubble loc-b");
  if (typeof lat !== "number" || typeof lng !== "number") { box.textContent = "📍 위치"; return box; }
  const z = 16;
  const t = locTile(lat, lng, z);
  const map = el("div", "loc-map");
  // 핀이 가운데 오도록 3×3 타일을 깔고 옮김
  const inner = el("div", "loc-inner");
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
    const img = el("img");
    img.alt = ""; img.loading = "lazy"; img.referrerPolicy = "strict-origin-when-cross-origin";
    img.src = `https://tile.openstreetmap.org/${z}/${t.tx + dx}/${t.ty + dy}.png`;
    img.style.left = (dx + 1) * 256 + "px"; img.style.top = (dy + 1) * 256 + "px";
    inner.append(img);
  }
  inner.style.transform = `translate(${-(256 + t.px) + 120}px, ${-(256 + t.py) + 75}px)`;
  map.append(inner, el("div", "loc-pin", "📍"), el("div", "loc-copy", "© OpenStreetMap"));
  const links = el("div", "loc-links");
  const a1 = el("a", "", "카카오맵"); a1.href = `https://map.kakao.com/link/map/${encodeURIComponent((m.sender === myPhone ? "내" : nameOf(m.sender) + "님") + " 위치")},${lat},${lng}`;
  const a2 = el("a", "", "구글 지도"); a2.href = `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`;
  [a1, a2].forEach((a) => { a.target = "_blank"; a.rel = "noopener"; });
  links.append(a1, a2);
  box.append(map, el("div", "loc-sub", `📍 ${m.sender === myPhone ? "내" : nameOf(m.sender) + "님"} 위치${acc ? ` (오차 약 ${acc < 1000 ? acc + "m" : Math.round(acc / 100) / 10 + "km"})` : ""}`), links);
  return box;
}

/* ================= 📝 나와의 채팅 =================
 * 1:1 방 번호를 "내번호_내번호" 로 만들면 상대가 나 자신인 방이 돼요 (규칙 그대로 통과).
 * 알림·읽음 숫자는 받을 사람이 없어서 저절로 안 생겨요.
 */
function openSelfChat() {
  if (!myPhone) return;
  openDm({ ...(me || {}), phone: myPhone });
}
$("self-chat-btn").addEventListener("click", openSelfChat);

/* ================= 🪟 컴퓨터: 채팅방 여러 개 같이 보기 (최대 3개) =================
 * 설정 → "채팅방 여러 개 같이 보기" 를 켠 컴퓨터 화면에서만.
 * 첫 번째 방은 원래 채팅 화면, 두 번째·세 번째는 오른쪽에 칸(iframe)으로 띄워요. 칸마다 ✕ 로 닫기.
 */
const PANE_MAX = 2; // 원래 화면 1 + 옆 칸 2 = 3개
var panes = []; // [{ id, wrap, frame }]  (var: 화면 크기 설정이 먼저 불러도 괜찮게)
function multiOn() {
  if (PANE || currentLayout() === "phone") return false; // 아이패드·컴퓨터 화면에서
  try { return localStorage.getItem("onchat-multi") === "1"; } catch (e) { return false; }
}
function renderMultiRow() {
  const on = multiOn();
  $("multi-value").textContent = (on ? "켜짐" : "꺼짐") + " ›";
  document.body.classList.toggle("multi-on", on);
}
function layoutPanes() {
  const n = panes.length;
  document.body.style.setProperty("--panes", String(n));
  document.body.classList.toggle("has-panes", n > 0);
  $("pane-box").replaceChildren(...panes.map((p) => p.wrap));
}
function openRoomSmart(id) {
  if (!multiOn()) return openRoom(id);
  if (currentRoom && currentRoom.id === id) return;
  const open = panes.find((p) => p.id === id);
  if (open) { open.wrap.classList.remove("flash"); void open.wrap.offsetWidth; open.wrap.classList.add("flash"); return; }
  if (!currentRoom) return openRoom(id); // 첫 칸이 비어 있으면 원래 화면에
  if (panes.length >= PANE_MAX) {
    const old = panes.shift();
    toast("채팅방은 3개까지 같이 볼 수 있어서, 가장 먼저 연 옆 칸을 바꿨어요");
    old.wrap.remove();
  }
  const wrap = el("div", "pane");
  const frame = document.createElement("iframe");
  frame.src = `${location.pathname}?room=${encodeURIComponent(id)}&pane=1`;
  frame.title = "채팅방";
  frame.setAttribute("allow", "camera; microphone; geolocation; clipboard-write; autoplay; fullscreen; web-share");
  wrap.append(frame);
  panes.push({ id, wrap, frame });
  layoutPanes();
  // 방 목록의 안 읽음 숫자는 그 칸이 읽음 처리해요
}
function closePane(id) {
  const i = panes.findIndex((p) => p.id === id);
  if (i < 0) return;
  panes[i].wrap.remove();
  panes.splice(i, 1);
  layoutPanes();
}
function closeAllPanes() { if (!panes || !panes.length) return; panes.forEach((p) => p.wrap.remove()); panes = []; layoutPanes(); }
window.addEventListener("message", (e) => {
  if (e.origin !== location.origin || !e.data || e.data.type !== "oc-pane-close") return;
  // 보낸 칸 찾기 (방 번호보다 창으로 찾는 게 확실)
  const p = panes.find((x) => x.frame.contentWindow === e.source) || panes.find((x) => x.id === e.data.id);
  if (p) closePane(p.id);
});
$("multi-row").addEventListener("click", () => {
  const next = !multiOn();
  // 핸드폰 화면이면 목록과 채팅방이 겹쳐서 옆 칸을 못 띄움 → 컴퓨터 화면으로 같이 바꿈
  if (next && currentLayout() === "phone") {
    try { localStorage.setItem("onchat-layout", "desktop"); } catch (e) { /* 괜찮음 */ }
    try { localStorage.setItem("onchat-multi", "1"); } catch (e) { /* 괜찮음 */ }
    applyLayout();
  }
  try { localStorage.setItem("onchat-multi", next ? "1" : "0"); } catch (e) { /* 괜찮음 */ }
  if (!next) closeAllPanes();
  renderMultiRow();
  toast(next ? "🪟 켰어요! 채팅방을 열어 둔 채로 목록에서 다른 방을 누르면 옆에 같이 떠요 (최대 3개)" : "🪟 껐어요");
});
renderMultiRow();

/* ================= ♟️ 게임챗 = 체스 + 비디오챗 =================
 * 체스 판을 보면서 상대 얼굴을 작은 창으로 보고 말해요.
 * 통화 문서에 game(체스 메시지 번호)을 넣어서, 받는 쪽도 받자마자 같은 판이 열려요.
 */
function setGameMode(on) {
  const cs = $("call-screen");
  cs.classList.toggle("game-mode", !!on);
  document.body.classList.toggle("gamechat", !!on); // 영상 띠 + 체스 판을 한 화면으로
  $("call-game").classList.toggle("on", !!on);
  if (chv.m && !$("chess-modal").classList.contains("hidden")) chRender(); // 게임챗 버튼 보이기/숨기기
}
// 받는 쪽: 그 방 체스 판 열기
function openGameBoard(c) {
  if (!c || !c.game || !c.roomId) return;
  if (PANE) return;
  chessOpen(c.game, c.roomId);
  setGameMode(true);
}
// 1:1 에서 게임챗 시작: 아직 안 끝난 판이 있으면 그 판, 없으면 새 판
async function startGameChat(partner) {
  if (!talkSupported()) return toast("이 브라우저는 게임챗(영상 통화)을 지원하지 않아요");
  if (call) return toast("이미 통화 중이에요");
  if (!partner || partner === myPhone) return;
  if (blocked.has(partner)) return toast("차단한 사람과는 게임챗을 할 수 없어요");
  const roomId = [myPhone, partner].sort().join("_");
  if (!currentRoom || currentRoom.id !== roomId) await openDm(await getUser(partner));
  // 방 정보와 대화가 다 불러와질 때까지 잠깐 기다림 (최대 6초)
  for (let k = 0; k < 40 && !(currentRoom && currentRoom.id === roomId && currentRoom.loaded && !roomFirstLoad); k++) await new Promise((r) => setTimeout(r, 150));
  const room = currentRoom;
  if (!room || room.id !== roomId || !room.loaded) return toast("채팅방을 열지 못했어요");
  let game = [...roomMessages].reverse().find((m) => m.type === "chess" && m.chess && m.chess.st === "play" && [m.chess.w, m.chess.b].includes(myPhone) && [m.chess.w, m.chess.b].includes(partner));
  let id = game && game.id;
  if (!id) {
    const before = new Set(roomMessages.map((m) => m.id));
    await sendItems([{ type: "chess", text: "♟️ 체스", chess: { w: myPhone, b: partner, moves: [], st: "play", res: "", by: "", at: Date.now() } }], "♟️ 게임챗 한 판!", null, room);
    // 방금 보낸 체스 메시지 번호 찾기
    for (let k = 0; k < 20 && !id; k++) {
      const m = roomMessages.find((x) => !before.has(x.id) && x.type === "chess" && x.sender === myPhone);
      if (m) id = m.id; else await new Promise((r) => setTimeout(r, 150));
    }
  }
  if (!id) return toast("체스 판을 만들지 못했어요");
  chessOpen(id, roomId);
  await startCall(partner, true, id);
}
$("chess-gamechat").addEventListener("click", () => {
  const opp = $("chess-gamechat").dataset.opp;
  if (!opp || call) return;
  startCall(opp, true, chv.id);
});
$("call-game").addEventListener("click", () => {
  if (!call || !call.game) return;
  const on = !$("call-screen").classList.contains("game-mode");
  if (on && chv.id !== call.game) chessOpen(call.game, call.roomId);
  setGameMode(on);
});
$("game-chat-btn").addEventListener("click", () => {
  if (!currentRoom || isGroup(currentRoom) || isSelfRoom(currentRoom)) return;
  startGameChat(dmPartner(currentRoom));
});
$("chess-exit").addEventListener("click", () => { closeModal("chess-modal"); chClose(); });
// 프로필 버튼이 많으면 두 줄로 (개수의 절반씩)
(() => {
  const box = $("pf-actions");
  const fit = () => {
    const n = box.children.length;
    box.style.setProperty("--cols", String(n > 4 ? Math.ceil(n / 2) : Math.max(1, n)));
    box.classList.toggle("two-rows", n > 4);
  };
  new MutationObserver(fit).observe(box, { childList: true });
  fit();
})();

/* ================= 🥚 이스터에그 & 숨은 업적 =================
 * ① 설정 맨 아래 버전 글자를 빠르게 7번 → 비밀 방(온챗팀 소개 + 숨은 업적)
 * ③ 채팅 목록에서 폰 흔들기 → 채팅방들이 우수수 떨어졌다 돌아옴
 * ④ 마법 단어 → 보내는 사람·받는 사람 둘 다 화면 효과
 * ⑧ 찾을 때마다 코인 (코인 문서 first.{eggVer7 …} = true, 규칙 firstBonus 와 같은 방식, 한 번씩만)
 */
const EGGS = {
  eggVer7: { name: "🔍 탐험가", hint: "설정 맨 아래 버전을 7번 눌렀어요", amt: 5 },
  eggShake: { name: "📳 지진 발생", hint: "채팅 목록에서 폰을 흔들었어요", amt: 5 },
  eggMagic: { name: "✨ 마법사", hint: "마법 단어를 처음 보냈어요", amt: 5 },
  eggAll: { name: "🧙 대마법사", hint: "마법 단어 5개를 다 보냈어요", amt: 15 },
};
let eggBusy = false;
async function claimEgg(k) {
  if (PANE || !myPhone || !EGGS[k] || !myCoins.loaded || gotFirst(k) || eggBusy || firstFailed.has(k)) return;
  eggBusy = true;
  try {
    const ref = coinRef(myPhone);
    if (!(await getDoc(ref)).exists()) await setDoc(ref, { n: 0, streak: 0, packs: {} });
    await updateDoc(ref, { n: increment(EGGS[k].amt), ["first." + k]: true });
    const found = Object.keys(EGGS).filter((x) => x === k || gotFirst(x)).length;
    toast(`🥚 숨은 업적 "${EGGS[k].name}" 발견! 🪙 +${EGGS[k].amt} (${found}/${Object.keys(EGGS).length})`);
    confetti();
  } catch (err) { console.warn(err); firstFailed.add(k); }
  eggBusy = false;
}

// ---------- ① 버전 7번 → 비밀 방 ----------
let verTaps = 0, verTimer = null;
$("app-version").addEventListener("click", () => {
  clearTimeout(verTimer);
  verTimer = setTimeout(() => { verTaps = 0; }, 1500);
  verTaps++;
  if (verTaps >= 4 && verTaps < 7) toast(`🤫 비밀까지 ${7 - verTaps}번...`);
  if (verTaps >= 7) { verTaps = 0; openSecretRoom(); claimEgg("eggVer7"); }
});
function openSecretRoom() {
  const list = $("egg-list");
  list.replaceChildren(...Object.entries(EGGS).map(([k, e]) => {
    const got = gotFirst(k) || k === "eggVer7";
    const r = el("div", "egg-row" + (got ? " got" : ""));
    r.append(el("span", "en", got ? e.name : "❓ ???"), el("span", "eh", got ? e.hint : "아직 비밀이에요"), el("span", "ea", `🪙 ${e.amt}`));
    return r;
  }));
  openModal("egg-modal");
  setTimeout(confetti, 200);
}

// ---------- ③ 폰 흔들기 → 채팅방이 우수수 ----------
let lastShake = 0, prevAcc = null, motionOn = false;
function onMotion(e) {
  const a2 = e.accelerationIncludingGravity;
  if (!a2 || a2.x == null) return;
  if (prevAcc) {
    const d = Math.abs(a2.x - prevAcc.x) + Math.abs(a2.y - prevAcc.y) + Math.abs(a2.z - prevAcc.z);
    if (d > 32 && Date.now() - lastShake > 2500) { lastShake = Date.now(); shakeRooms(); }
  }
  prevAcc = { x: a2.x, y: a2.y, z: a2.z };
}
function startMotion() {
  if (motionOn || PANE || typeof DeviceMotionEvent === "undefined") return;
  motionOn = true;
  window.addEventListener("devicemotion", onMotion);
}
function shakeRooms() {
  // 채팅 목록이 보일 때만
  if (!$("chat-screen").classList.contains("hidden") || $("main-screen").classList.contains("hidden")) return;
  const tab = document.querySelector("#tab-chats");
  if (!tab || tab.classList.contains("hidden")) return;
  const rows = [...document.querySelectorAll("#room-list > *")].slice(0, 30);
  if (!rows.length) return;
  rows.forEach((r, i) => {
    r.style.setProperty("--fall-rot", (Math.random() * 50 - 25).toFixed(0) + "deg");
    r.style.setProperty("--fall-x", (Math.random() * 60 - 30).toFixed(0) + "px");
    r.style.animationDelay = (i * 0.04).toFixed(2) + "s";
    r.classList.remove("egg-fall"); void r.offsetWidth; r.classList.add("egg-fall");
  });
  buzz([80, 40, 80]);
  setTimeout(() => rows.forEach((r) => { r.classList.remove("egg-fall"); r.style.animationDelay = ""; }), 2600);
  claimEgg("eggShake");
}
// 흔들기 허용: 갑자기 묻지 않아요. 설정 → 카메라·마이크·흔들기 허용에서 한 번 허용하면
// 그다음부터는 앱을 켤 때 화면을 처음 누르는 순간 조용히 다시 켜요 (이미 허용했으면 다시 안 물어봄)
const MOTION_NEEDS_ASK = typeof DeviceMotionEvent !== "undefined" && typeof DeviceMotionEvent.requestPermission === "function";
function motionOk() { try { return localStorage.getItem("onchat-motion-ok") === "1"; } catch (e) { return false; } }
async function askMotion() {
  if (!MOTION_NEEDS_ASK) { startMotion(); return "granted"; }
  try {
    const s = await DeviceMotionEvent.requestPermission();
    if (s === "granted") { startMotion(); try { localStorage.setItem("onchat-motion-ok", "1"); } catch (e) { /* 괜찮음 */ } }
    else { try { localStorage.removeItem("onchat-motion-ok"); } catch (e) { /* 괜찮음 */ } }
    return s;
  } catch (e) { return "unknown"; }
}
if (!MOTION_NEEDS_ASK) startMotion();
else if (motionOk() || !isIOS()) document.addEventListener("pointerdown", () => { askMotion(); }, { once: true }); // 아이폰이 아닌 기기는 묻지 않고 바로 허용돼요

// ---------- ④ 마법 단어 ----------
const MAGIC = [
  { id: "xmas", test: (t) => /메리\s*크리스마스|merry\s*christmas/i.test(t), run: () => magicRain(["❄️", "❅", "❆", "⛄"], "down", 46) },
  { id: "bday", test: (t) => /생일\s*축하/.test(t), run: () => magicRain(["🎈", "🎈", "🎉", "🎂"], "up", 30) },
  { id: "love", test: (t) => /사랑해/.test(t), run: () => magicRain(["💖", "💕", "❤️", "💗"], "up", 34) },
  { id: "lol", test: (t) => /ㅋ{10,}/.test(t), run: magicLaugh },
  { id: "best", test: (t) => /온챗\s*최고/.test(t), run: magicRainbow },
];
let magicBusy = 0;
function magicCheck(text, mine) {
  const hit = MAGIC.find((x) => x.test(text));
  if (!hit || Date.now() - magicBusy < 3500) return;
  magicBusy = Date.now();
  hit.run();
  if (!mine || PANE) return;
  claimEgg("eggMagic");
  const key = "onchat-magic-" + myPhone;
  let used = [];
  try { used = JSON.parse(localStorage.getItem(key) || "[]"); } catch (e) { used = []; }
  if (!used.includes(hit.id)) { used.push(hit.id); try { localStorage.setItem(key, JSON.stringify(used)); } catch (e) { /* 괜찮음 */ } }
  if (MAGIC.every((x) => used.includes(x.id))) setTimeout(() => claimEgg("eggAll"), 2500);
}
function magicRain(chars, dir, n) {
  const box = el("div", "magic-fx " + dir);
  for (let i = 0; i < n; i++) {
    const s = el("span", "", chars[i % chars.length]);
    s.style.left = Math.random() * 100 + "%";
    s.style.fontSize = 18 + Math.random() * 22 + "px";
    s.style.animationDuration = 3 + Math.random() * 2.5 + "s";
    s.style.animationDelay = Math.random() * 1.6 + "s";
    s.style.setProperty("--sway", (Math.random() * 80 - 40).toFixed(0) + "px");
    box.append(s);
  }
  document.body.append(box);
  setTimeout(() => box.remove(), 7000);
}
function magicLaugh() {
  const scr = $("chat-screen");
  scr.classList.remove("magic-shake"); void scr.offsetWidth; scr.classList.add("magic-shake");
  setTimeout(() => scr.classList.remove("magic-shake"), 1300);
  const box = el("div", "magic-fx pop");
  for (let i = 0; i < 14; i++) {
    const s = el("span", "", ["ㅋ", "ㅋㅋ", "😂", "🤣"][i % 4]);
    s.style.left = 8 + Math.random() * 84 + "%";
    s.style.top = 15 + Math.random() * 65 + "%";
    s.style.animationDelay = Math.random() * 0.8 + "s";
    s.style.fontSize = 22 + Math.random() * 20 + "px";
    box.append(s);
  }
  document.body.append(box);
  buzz([40, 30, 40, 30, 40]);
  setTimeout(() => box.remove(), 2600);
}
function magicRainbow() {
  const box = el("div", "magic-fx rainbow");
  box.append(el("div", "arc"), el("div", "rb-text", "🌈 온챗 최고! 🌈"));
  document.body.append(box);
  setTimeout(() => box.remove(), 4200);
}

/* ================= 🎤📷 카메라·마이크 허용 =================
 * 허락을 "기억"하는 건 앱이 아니라 폰 브라우저가 해요. 여기서는
 *  ① 지금 상태를 보여 주고 ② 한 번에 허용을 받아 두고 ③ "항상 허용"으로 바꾸는 법을 기기별로 알려 줘요.
 * (아이폰 홈 화면 앱은 애플 제한 때문에 앱을 다시 켜면 또 물어볼 수 있어요)
 */
async function permState(name) {
  try { return (await navigator.permissions.query({ name })).state; } catch (e) { return "unknown"; }
}
const PERM_TXT = { granted: "✅ 허용됨", denied: "⛔ 막힘", prompt: "❔ 쓸 때마다 물어봄", unknown: "❔ 알 수 없음" };
async function renderPerm() {
  const [cam, mic] = await Promise.all([permState("camera"), permState("microphone")]);
  const mot = !MOTION_NEEDS_ASK ? (typeof DeviceMotionEvent === "undefined" ? "none" : "granted") : (motionOn || motionOk()) ? "granted" : "prompt";
  $("perm-state").replaceChildren(
    el("div", "perm-line", `📷 카메라: ${PERM_TXT[cam] || cam}`),
    el("div", "perm-line", `🎤 마이크: ${PERM_TXT[mic] || mic}`),
    el("div", "perm-line", `📳 움직임(흔들기): ${mot === "none" ? "이 기기엔 없어요" : PERM_TXT[mot] || mot}`),
  );
  $("perm-sub").textContent = cam === "granted" && mic === "granted" ? "✅ 카메라·마이크 허용돼 있어요" : "한 번 허용해 두면 계속 써요";
  const ios = isIOS(), android = /android/i.test(navigator.userAgent);
  const steps = ios ? [
    "① 위 '지금 한 번에 허용하기'를 누르고 둘 다 '허용'",
    "② 아이폰 설정 앱 → 앱 → Safari → 카메라 · 마이크 → '허용'으로 바꾸기 ('묻기'가 아니라)",
    "③ Safari 로 온챗을 열었다면: 주소창의 '가가'(aA) → 웹 사이트 설정 → 카메라 · 마이크 '허용'",
    "⚠️ 홈 화면에 추가한 온챗은 애플이 막아 둔 부분이 있어서, 앱을 완전히 껐다 켜면 한 번 더 물어볼 수 있어요. 앱을 켜 둔 동안에는 다시 안 물어봐요.",
  ] : android ? [
    "① 위 '지금 한 번에 허용하기'를 누르고, 물어보면 '이번만 허용'이 아니라 '앱 사용 중에 허용' / '허용'을 고르기",
    "② 예전에 '이번만'을 골랐다면: 크롬으로 온챗 주소를 열기 → 주소창 왼쪽 아이콘 → 권한 → 카메라 · 마이크 '허용'",
    "③ 그래도 계속 물어보면: 폰 설정 → 애플리케이션 → Chrome(또는 삼성 인터넷) → 권한 → 카메라 · 마이크 '항상 허용' 또는 '앱 사용 중에만 허용'",
  ] : [
    "① 위 '지금 한 번에 허용하기'를 누르고 '허용' (크롬은 '이 사이트를 방문하는 동안 허용')",
    "② 주소창 왼쪽 아이콘(자물쇠 모양) → 사이트 설정 → 카메라 · 마이크 '허용'",
  ];
  $("perm-guide").replaceChildren(el("p", "ugc-pl", "항상 허용으로 바꾸는 법"), ...steps.map((s) => el("p", "perm-step", s)));
}
$("perm-row").addEventListener("click", () => { openModal("perm-modal"); renderPerm(); });
$("perm-ask").addEventListener("click", async () => {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return toast("이 브라우저는 카메라·마이크를 못 써요");
  // 흔들기 허락은 버튼을 누른 바로 그 순간에 물어야 해서 먼저
  const mres = await askMotion();
  try {
    const s = await navigator.mediaDevices.getUserMedia({ audio: true, video: true });
    s.getTracks().forEach((t) => t.stop()); // 허락만 받고 바로 끔
    toast(mres === "granted" ? "✅ 카메라·마이크·흔들기를 허용했어요" : "✅ 카메라·마이크를 허용했어요");
  } catch (err) {
    toast(err && err.name === "NotAllowedError" ? "⛔ 막혀 있어요. 아래 방법으로 '허용'으로 바꿔 주세요" : "카메라·마이크를 켜지 못했어요 (다른 앱이 쓰는 중일 수 있어요)");
  }
  renderPerm();
});

/* ================= 🔐 새 기기 로그인 = 다른 기기에서 승인 =================
 * devices/{번호} = { list: { 기기번호: { name, at } }, revoked: { 기기번호: 시간 } }
 * loginReq/{id}  = { phone, dev, name, at, state: "wait" | "ok" | "no", hash(숫자 지문), by(숫자를 만든 기기) }
 * - 비밀번호를 쳐서 로그인했는데, 이미 믿는 기기가 있고 이 기기는 처음이면 → 숫자 입력 화면
 * - 원래 쓰던 기기(온챗이 켜져 있으면 바로, 꺼져 있으면 알림)에 숫자 4자리가 나옴 → 새 기기에 그 숫자를 입력하면 들어감
 * - 원래 로그인돼 있던 기기, 새로 가입한 기기, 믿는 기기가 하나도 없을 때는 그냥 들어감
 * - 010-0000-0000(시험용)은 승인 없이
 * ⚠️ 앱이 하는 잠금이라, 코드를 고쳐서 우회하는 해커까지 막지는 못해요 (보통 사람이 남의 비밀번호로 들어오는 건 막음)
 */
const TEST_PHONE = "01000000000";
let freshLogin = false;
function devName() {
  const ua = navigator.userAgent;
  const os = /iPhone/.test(ua) ? "아이폰" : /iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1) ? "아이패드" : /SM-|Galaxy|SAMSUNG/i.test(ua) ? "갤럭시" : /Android/.test(ua) ? "안드로이드 폰" : /Windows/.test(ua) ? "윈도우 컴퓨터" : /Macintosh/.test(ua) ? "맥" : /Linux|CrOS/.test(ua) ? "컴퓨터" : "기기";
  const br = /SamsungBrowser/.test(ua) ? "삼성 인터넷" : /Edg\//.test(ua) ? "엣지" : /CriOS|Chrome\//.test(ua) ? "크롬" : /Safari\//.test(ua) ? "사파리" : /Firefox|FxiOS/.test(ua) ? "파이어폭스" : "";
  const app = window.matchMedia && matchMedia("(display-mode: standalone)").matches ? " 앱" : br ? ` ${br}` : "";
  return (os + app).slice(0, 30);
}
async function trustThisDevice(phone) {
  if (!DEV_ID || phone === TEST_PHONE) return;
  await setDoc(doc(db, "devices", phone), { list: { [DEV_ID]: { name: devName(), at: Date.now() } }, revoked: { [DEV_ID]: deleteField() } }, { merge: true });
}
async function deviceGate(phone, fresh) {
  if (PANE || phone === TEST_PHONE || !DEV_ID) return enterMain(phone);
  let d = {};
  try {
    const snap = await getDoc(doc(db, "devices", phone));
    d = snap.exists() ? snap.data() : {};
  } catch (err) {
    console.warn("기기 목록을 못 읽음 (규칙을 아직 안 붙였을 수 있음)", err);
    return enterMain(phone); // 규칙이 없으면 예전처럼
  }
  const list = d.list || {}, revoked = d.revoked || {};
  // 다른 기기에서 "로그아웃 시키기"를 당한 기기가 자동 로그인하려는 경우 → 이번만 로그아웃 (표시는 지워서 다음엔 다시 로그인 가능)
  if (!fresh && revoked[DEV_ID]) {
    await updateDoc(doc(db, "devices", phone), { [`revoked.${DEV_ID}`]: deleteField() }).catch(() => {});
    await signOut(auth);
    showWelcome();
    showLoginMsg("이 기기는 다른 기기에서 로그아웃됐어요. 다시 로그인해 주세요.");
    return;
  }
  if (list[DEV_ID]) { // 믿는 기기
    if (Date.now() - (list[DEV_ID].at || 0) > 86400000) trustThisDevice(phone).catch(() => {}); // 하루에 한 번 '마지막 사용' 갱신
    return enterMain(phone);
  }
  const others = Object.keys(list).filter((k) => k !== DEV_ID && !revoked[k]);
  if (!fresh || !others.length) { // 원래 로그인돼 있던 기기 · 믿는 기기가 없음 → 이 기기를 믿는 기기로
    await trustThisDevice(phone).catch(() => {});
    return enterMain(phone);
  }
  return waitApproval(phone);
}
let gateStop = null, gateTimer = null, gateReq = "", gateHash = "", gateTries = 0, gatePhone = "";
// 숫자는 원래 기기만 알고, 서버엔 "숫자+요청번호"를 섞어 만든 지문(SHA-256)만 저장 → 새 기기는 미리 못 봄
async function codeHash(code, id) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`onchat-login:${id}:${code}`));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
async function waitApproval(phone) {
  gatePhone = phone; gateHash = ""; gateTries = 0;
  $("dev-gate-name").textContent = devName();
  $("dev-gate-input").value = "";
  $("dev-gate-msg").textContent = "원래 기기에 숫자가 나오길 기다리는 중... (온챗을 열어 주세요)";
  $("dev-gate-lost").classList.add("hidden");
  $("dev-gate").classList.remove("hidden");
  hideSplash();
  try {
    const ref = await addDoc(collection(db, "loginReq"), { phone, dev: DEV_ID, name: devName(), at: Date.now(), state: "wait" });
    gateReq = ref.id;
    pushApi("/loginping", { name: devName() }).catch(() => {}); // 꺼져 있는 다른 기기에 알림
    gateStop = onSnapshot(ref, async (snap) => {
      const r = snap.exists() ? snap.data() : null;
      const s = r ? r.state : "gone";
      if (r && r.hash && r.hash !== gateHash) {
        gateHash = r.hash;
        $("dev-gate-msg").textContent = "✅ 원래 기기에 숫자가 나왔어요. 그 숫자를 입력해 주세요";
        setTimeout(() => $("dev-gate-input").focus(), 50);
      }
      if (s === "no" || s === "gone") {
        closeGate(true);
        await signOut(auth);
        showWelcome();
        showLoginMsg(s === "no" ? "원래 기기에서 거절했어요. 내가 한 게 아니라면 비밀번호를 바꿔 주세요." : "로그인 요청이 없어졌어요. 다시 해 주세요.");
      }
    });
    gateTimer = setTimeout(async () => { // 5분 지나면 끝
      closeGate(true);
      await signOut(auth);
      showWelcome();
      showLoginMsg("5분 안에 숫자를 입력하지 못했어요. 다시 로그인해 주세요.");
    }, 5 * 60000);
  } catch (err) {
    console.warn("승인 요청을 못 만듦 (규칙 확인)", err);
    closeGate(false);
    enterMain(phone); // 규칙이 아직 없으면 예전처럼 들어감
  }
}
// 새 기기: 숫자 입력 → 맞으면 들어감 (5번 틀리면 끝)
$("dev-gate-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const code = $("dev-gate-input").value.replace(/\D/g, "");
  if (code.length !== 4) return ($("dev-gate-msg").textContent = "숫자 4자리를 입력해 주세요");
  if (!gateHash) return ($("dev-gate-msg").textContent = "아직 원래 기기에 숫자가 안 나왔어요. 원래 기기에서 온챗을 열어 주세요");
  if ((await codeHash(code, gateReq)) !== gateHash) {
    gateTries++;
    $("dev-gate-input").value = "";
    if (gateTries >= 5) {
      closeGate(true);
      await signOut(auth);
      showWelcome();
      showLoginMsg("숫자를 5번 틀렸어요. 처음부터 다시 로그인해 주세요.");
      return;
    }
    $("dev-gate-msg").textContent = `❌ 숫자가 달라요 (${5 - gateTries}번 남음)`;
    buzz([60, 40, 60]);
    return;
  }
  const id = gateReq, phone = gatePhone;
  try { await updateDoc(doc(db, "loginReq", id), { state: "ok" }); } catch (err) { /* 원래 기기 창만 안 닫힘 */ }
  closeGate(false);
  await trustThisDevice(phone).catch(() => {});
  setTimeout(() => deleteDoc(doc(db, "loginReq", id)).catch(() => {}), 4000); // 원래 기기가 '들어왔어요'를 본 뒤 지움
  toast("🔐 확인됐어요! 환영해요");
  enterMain(phone);
});
$("dev-gate-input").addEventListener("input", () => {
  const v = $("dev-gate-input").value.replace(/\D/g, "").slice(0, 4);
  $("dev-gate-input").value = v;
  if (v.length === 4) $("dev-gate-form").requestSubmit();
});
function closeGate(deleteReq) {
  if (gateStop) gateStop();
  gateStop = null;
  clearTimeout(gateTimer);
  if (deleteReq && gateReq) deleteDoc(doc(db, "loginReq", gateReq)).catch(() => {});
  gateReq = ""; gateHash = "";
  $("dev-gate").classList.add("hidden");
}
$("dev-gate-cancel").addEventListener("click", async () => {
  closeGate(true);
  await signOut(auth);
  showWelcome();
});
$("dev-gate-lost-btn").addEventListener("click", () => $("dev-gate-lost").classList.toggle("hidden"));

// ---------- 원래 쓰던 기기: 숫자 보여 주기 ----------
const shownReq = new Set();
let approveId = "", approveStop = null;
function startLoginWatch(phone) {
  if (PANE || phone === TEST_PHONE) return () => {};
  return onSnapshot(query(collection(db, "loginReq"), where("phone", "==", phone)), (snap) => {
    for (const d of snap.docs) {
      const r = d.data();
      if (r.state !== "wait" || r.dev === DEV_ID || Date.now() - (r.at || 0) > 5 * 60000 || shownReq.has(d.id)) continue;
      shownReq.add(d.id);
      showApprove(d.id, r);
    }
  }, (err) => console.warn("승인 요청 감시 실패", err));
}
async function showApprove(id, r) {
  approveId = id;
  $("approve-name").textContent = r.name || "새 기기";
  $("approve-time").textContent = new Date(r.at || Date.now()).toLocaleTimeString("ko-KR", { hour: "numeric", minute: "2-digit" });
  $("approve-status").textContent = "";
  // 다른 기기가 이미 숫자를 만들었으면 그 기기에서 보라고 (숫자는 그 기기만 알아요)
  if (r.hash && r.by && r.by !== DEV_ID) {
    $("approve-code").textContent = "····";
    $("approve-help").textContent = "다른 기기에 숫자가 나와 있어요. 그 기기에서 확인해 주세요.";
  } else {
    const code = String(Math.floor(1000 + Math.random() * 9000));
    $("approve-code").textContent = code;
    $("approve-help").textContent = "새 기기 화면에 이 숫자를 입력하면 들어와요. 내가 하는 게 맞을 때만 알려 주세요!";
    try { await updateDoc(doc(db, "loginReq", id), { hash: await codeHash(code, id), by: DEV_ID }); }
    catch (err) { console.warn(err); $("approve-status").textContent = "숫자를 보내지 못했어요 (요청 시간이 지났을 수 있어요)"; }
  }
  openModal("approve-modal");
  buzz([120, 60, 120]);
  playDing();
  // 새 기기가 숫자를 맞히면 이 창을 닫아 줌
  if (approveStop) approveStop();
  approveStop = onSnapshot(doc(db, "loginReq", id), (snap) => {
    const s = snap.exists() ? snap.data().state : "gone";
    if (s === "ok") { toast(`🔐 ${r.name || "새 기기"}가 들어왔어요`); closeApprove(); }
    else if (s !== "wait") closeApprove();
  }, () => {});
}
function closeApprove() {
  if (approveStop) approveStop();
  approveStop = null; approveId = "";
  closeModal("approve-modal");
}
$("approve-no").addEventListener("click", async () => {
  const id = approveId;
  closeApprove();
  if (!id) return;
  try {
    await updateDoc(doc(db, "loginReq", id), { state: "no" });
    toast("🚫 거절했어요. 내가 한 게 아니면 비밀번호를 바꿔 주세요");
  } catch (err) { console.warn(err); toast("거절하지 못했어요 (요청 시간이 지났을 수 있어요)"); }
});
$("approve-ok").addEventListener("click", closeApprove);

// ---------- 설정: 로그인한 기기 (다른 기기 로그아웃 시키기) ----------
function startDeviceWatch(phone) {
  if (PANE || phone === TEST_PHONE) return () => {};
  return onSnapshot(doc(db, "devices", phone), (snap) => {
    const d = snap.exists() ? snap.data() : {};
    myDevices = d;
    if ((d.revoked || {})[DEV_ID]) { // 다른 기기에서 이 기기를 로그아웃 시킴 → 이번만 (표시를 지우고 나감, 다시 로그인 가능)
      toast("이 기기는 다른 기기에서 로그아웃됐어요. 다시 로그인하면 숫자 확인 후 들어올 수 있어요");
      updateDoc(doc(db, "devices", phone), { [`revoked.${DEV_ID}`]: deleteField() }).catch(() => {}).finally(() => setTimeout(() => signOut(auth), 800));
    }
    if (!$("devices-modal").classList.contains("hidden")) renderDevices();
  }, () => {});
}
let myDevices = {};
function renderDevices() {
  // 목록 = 믿는 기기 + 아직 안 나간 '로그아웃 대기 중' 기기
  const all = { ...(myDevices.list || {}) };
  for (const k of Object.keys(myDevices.revoked || {})) if (!all[k]) all[k] = { name: "로그아웃 시킨 기기", at: myDevices.revoked[k] };
  const list = Object.entries(all).sort((a2, b2) => (b2[1].at || 0) - (a2[1].at || 0));
  $("devices-list").replaceChildren(...(list.length ? list : [[DEV_ID, { name: devName(), at: Date.now() }]]).map(([k, v]) => {
    const row = el("div", "dev-row");
    const me2 = k === DEV_ID;
    row.append(el("span", "dn", (me2 ? "📍 " : "📱 ") + (v.name || "기기") + (me2 ? " (이 기기)" : "")), el("span", "dt", "마지막 사용 " + timeAgo(v.at || Date.now())));
    if (!me2) {
      const kicked = !!(myDevices.revoked || {})[k];
      const b = el("button", "btn sm ghost", kicked ? "로그아웃 대기 중" : "로그아웃 시키기");
      b.type = "button";
      b.disabled = kicked;
      b.addEventListener("click", async () => {
        if (!confirm(`'${v.name || "기기"}'를 로그아웃 시킬까요?\n그 기기에서 다시 로그인하려면 이 기기에 나오는 숫자를 입력해야 해요.`)) return;
        try {
          // 믿는 기기 목록에서 빼고(다시 들어오려면 숫자 입력), 그 기기에 '나가' 표시
          await updateDoc(doc(db, "devices", myPhone), { [`list.${k}`]: deleteField(), [`revoked.${k}`]: Date.now() });
          toast("로그아웃 시켰어요 (그 기기가 켜지는 순간 나가요)");
        } catch (err) { console.warn(err); toast("하지 못했어요"); }
      });
      row.append(b);
    }
    return row;
  }));
}
$("devices-row").addEventListener("click", () => { renderDevices(); openModal("devices-modal"); });
