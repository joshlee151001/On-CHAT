// OnChat 서비스 워커: 홈 화면 앱으로 열리게 하고, 알림을 누르면 그 채팅방을 열어 줌
const CACHE = "onchat-v54"; // 빨리 열리게 (파일을 바꾸면 숫자 올리기)
const LIB = "onchat-lib-13.1.0"; // Firebase 프로그램 (버전이 주소에 있어서 안 바뀜)
const BUILD = "20261222b"; // index.html 의 ?b= 값과 똑같이
const SHELL = ["./", "./index.html", "./manifest.json", "./icon-192.png", "./icon-512.png",
  "./css/style.css?b=" + BUILD, "./js/app.js?b=" + BUILD, "./js/emoticons.js?b=" + BUILD];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE && k !== LIB && k !== "onchat-badge").map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET") return;
  if (url.href.startsWith("https://www.gstatic.com/firebasejs/13.1.0/")) {
    e.respondWith(
      caches.open(LIB).then(async (c) => {
        const hit = await c.match(e.request);
        if (hit) return hit;
        const res = await fetch(e.request);
        if (res.ok) c.put(e.request, res.clone());
        return res;
      })
    );
    return;
  }
  if (url.origin !== location.origin) return;
  // 빨리 열리게:
  // ① 주소에 ?b=버전 이 붙은 파일(app.js·style.css·emoticons.js)은 버전이 바뀌면 주소도 바뀌니까 → 저장해 둔 걸 바로 씀
  // ② 첫 화면(index.html)은 인터넷을 0.8초만 기다리고, 늦으면 저장해 둔 걸 먼저 보여 줌 (새 버전은 뒤에서 받아 두고 다음에 열 때)
  const versioned = url.searchParams.has("b");
  e.respondWith(
    (async () => {
      const cached = await caches.match(e.request);
      if (versioned && cached) return cached;
      const net = fetch(e.request).then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(e.request, copy));
        }
        return res;
      });
      if (!cached) return net.catch(() => caches.match("./index.html"));
      e.waitUntil(net.catch(() => {}));
      const slow = new Promise((r) => setTimeout(() => r(cached), 800));
      return Promise.race([net.catch(() => cached), slow]);
    })()
  );
});

self.addEventListener("push", (e) => {
  let data = {};
  try {
    data = e.data ? e.data.json() : {};
  } catch (err) {
    data = { body: e.data ? e.data.text() : "" };
  }
  e.waitUntil(
    (async () => {
      const list = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const watching = list.some((c) => c.visibilityState === "visible" && c.focused);
      const ios = /iPhone|iPad|iPod/.test(self.navigator.userAgent);
      if (watching && !ios && !data.force) return; // force = 알림 점검에서 보낸 것 (보고 있어도 띄움)
      if (ios && data.web_push === 8030 && e.notification) return;
      // 홈 화면 아이콘 숫자 +1 (앱을 열면 정확한 숫자로 다시 맞춰요)
      try {
        const bc = await caches.open("onchat-badge");
        const old = await bc.match("/badge");
        const n = (old ? parseInt(await old.text(), 10) || 0 : 0) + 1;
        await bc.put("/badge", new Response(String(n)));
        if (self.navigator.setAppBadge) await self.navigator.setAppBadge(n);
      } catch (err) { /* 지원 안 하는 기기 */ }
      const opts = {
        body: data.body || "새 메시지가 왔어요",
        tag: (data.roomId || "onchat") + "-" + Date.now(),
        data: { roomId: data.roomId },
      };
      // 아이폰: 꼭 필요한 것만 넣음. silent·vibrate 같은 걸 넣으면 아이폰이 소리 없이 띄울 수 있어서 뺌 (2026-11-29 실험)
      if (!ios) Object.assign(opts, { renotify: true, silent: false, vibrate: [200, 100, 200], timestamp: Date.now(), icon: "icon-192.png", badge: "icon-192.png" });
      // 갤럭시·컴퓨터: 보낸 사람 프로필 사진 + 테두리를 알림 그림으로 (아이폰은 늘 앱 아이콘이라 안 함)
      if (!ios && data.thumb) {
        try { const ic = await avatarIcon(data.thumb, data.frame); if (ic) opts.icon = ic; } catch (err) { /* 못 그리면 온챗 마크 */ }
      }
      await self.registration.showNotification(data.title || "OnChat", opts);
    })()
  );
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const roomId = e.notification.data && e.notification.data.roomId;
  e.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
      for (const c of list) {
        if ("focus" in c) {
          c.postMessage({ type: "open-room", roomId });
          return c.focus();
        }
      }
      return self.clients.openWindow("./" + (roomId ? "?room=" + encodeURIComponent(roomId) : ""));
    })
  );
});

// ---------- 알림 그림 만들기: 작은 프로필 사진을 둥근 네모로 자르고 테두리 ----------
const FRAME_COLORS = {
  leaf: ["#C9F59B", "#3DBE6B", "#C9F59B"],
  ice: ["#E6F8FF", "#5AB8F5", "#BDEBFF", "#5AB8F5"],
  rose: ["#FFB3D1", "#FF4F8B", "#FFB3D1"],
  xmas: ["#E5383B", "#FFFFFF", "#2B9348", "#FFFFFF", "#E5383B"],
  gold: ["#FFF1A8", "#F5A623", "#FFE27A", "#D98A00", "#FFF1A8"],
  rainbow: ["#FF5E5E", "#FFB44A", "#FFE84A", "#5EDC7A", "#4AB8FF", "#8A6BFF", "#FF6BD0"],
};
function roundRectPath(g, x, y, w, h, r) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}
async function avatarIcon(thumb, frame) {
  if (typeof OffscreenCanvas === "undefined" || !/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(thumb) || thumb.length > 3000) return "";
  const bmp = await createImageBitmap(await (await fetch(thumb)).blob());
  const S = 128;
  const c = new OffscreenCanvas(S, S);
  const g = c.getContext("2d");
  const cols = FRAME_COLORS[frame];
  const pad = cols ? 10 : 4;
  if (cols) {
    const grad = g.createLinearGradient(0, 0, S, S);
    cols.forEach((col, i) => grad.addColorStop(i / (cols.length - 1), col));
    g.fillStyle = grad;
    roundRectPath(g, 0, 0, S, S, 46);
    g.fill();
  }
  g.save();
  roundRectPath(g, pad, pad, S - pad * 2, S - pad * 2, 46 - pad * 0.8);
  g.clip();
  g.drawImage(bmp, pad, pad, S - pad * 2, S - pad * 2);
  g.restore();
  const blob = await c.convertToBlob({ type: "image/png" });
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let bin = "";
  for (let i = 0; i < bytes.length; i += 8192) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192));
  return "data:image/png;base64," + btoa(bin);
}
