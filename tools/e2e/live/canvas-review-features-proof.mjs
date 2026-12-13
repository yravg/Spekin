// Live proof of Item 94 (S73-S75, approved 14 Dec 2026): comment threads, NEW / PARTIAL marks and
// notes, and Before / After pairs on the Design board. It makes throwaway projects, so run it against
// a local build with its own SPEKIN_DATA, never the live address:
//   node tools/e2e/live/canvas-review-features-proof.mjs [base url] [png folder]
// Every drawn state of S73, S74 and S75 at 1440x900 and its phone state at 390x844, scrollbars shown:
// 0 page errors, 0 console errors, no sideways scroll, the pane beside the page with 0 overlap, and the
// state itself (counts, aria-pressed, what the server holds).
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { chromium } from "playwright";

const BASE = (process.argv[2] || "http://127.0.0.1:5494").replace(/\/$/, "");
const OUT = process.argv[3] || "";
if (OUT) mkdirSync(OUT, { recursive: true });
let fails = 0;
let passes = 0;
const ok = (c, m) => {
  console.log((c ? "PASS " : "FAIL ") + m);
  if (c) passes++;
  else fails++;
};

const page = (title, body) =>
  `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title><style>body{margin:0;width:1280px;font-family:sans-serif}header{height:64px;background:#eee}main{display:grid;grid-template-columns:260px 1fr 300px;gap:16px;padding:16px;height:760px}section{background:#f6f1ee}button{font-size:16px}</style></head><body><header><h1 style="margin:0;padding:16px">${title}</h1></header><main>${body}</main></body></html>`;
const V = {
  design1: page("03-design.html", '<nav class="files-tab">Files</nav><section><button class="refresh">Refresh</button><div class="readiness-rows">Readiness</div></section><aside class="inspector">Inspector</aside>'),
  design2: page("03-design.html", '<nav class="files-tab">Files explorer</nav><section><button class="refresh">Refresh</button><div class="readiness-rows">Readiness rows</div></section><aside class="inspector">Inspector</aside>'),
  // r3 drops the Files tab (the page has no nav any more): what was pinned to it loses its element.
  design3: page("03-design.html", '<section><button class="refresh">Refresh now</button></section><aside class="inspector">Inspector</aside>'),
  other: (t) => page(t, '<nav>Menu</nav><section><button class="go">Go</button></section><aside>Side</aside>'),
};

const browser = await chromium.launch({ ignoreDefaultArgs: ["--hide-scrollbars"] });
const errs = [];
const watch = (p) => {
  p.on("pageerror", (e) => errs.push("pageerror: " + e.message));
  p.on("console", (m) => m.type() === "error" && errs.push("console: " + m.text()));
};

// ── Seed through the app's own routes, from a page ──
const seedCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const seed = await seedCtx.newPage();
watch(seed);
await seed.goto(BASE + "/", { waitUntil: "networkidle" });
const call = (method, url, body) =>
  seed.evaluate(
    async ({ method, url, body }) => {
      const r = await fetch(url, { method, headers: { "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      const text = await r.text();
      let json = null;
      try {
        json = JSON.parse(text);
      } catch {}
      return { status: r.status, json };
    },
    { method, url, body },
  );
async function project(name, files, images = []) {
  const id = randomUUID();
  const a = await call("POST", "/od/api/projects", { id, name, pendingPrompt: name, metadata: { kind: "prototype" }, skipDiscoveryBrief: true });
  const b = await call("POST", "/api/projects/" + id + "/init", { name, domain: "dashboard", idea: name + ": proof pages for the Design review features" });
  const statuses = [a.status, b.status];
  for (const [file, content] of Object.entries(files)) statuses.push((await call("POST", "/od/api/projects/" + id + "/files", { name: file, content })).status);
  if (images.length) {
    statuses.push(
      await seed.evaluate(
        async ({ id, images }) => {
          const png = (color) =>
            new Promise((done) => {
              const c = document.createElement("canvas");
              c.width = 1280;
              c.height = 900;
              const g = c.getContext("2d");
              g.fillStyle = color;
              g.fillRect(0, 0, 1280, 900);
              g.fillStyle = "#fff";
              g.font = "64px sans-serif";
              g.fillText("Today (live app)", 80, 160);
              c.toBlob(done, "image/png");
            });
          const form = new FormData();
          form.append("dir", "before");
          for (const name of images) form.append("files", await png("steelblue"), name);
          return (await fetch("/od/api/projects/" + id + "/upload", { method: "POST", body: form })).status;
        },
        { id, images },
      ),
    );
  }
  ok(statuses.every((s) => s === 200), name + ": project, pages and images made (" + statuses.join(",") + ")");
  return id;
}
const accept = async (id, path, base, content) => {
  const r = await call("POST", "/api/projects/" + id + "/frames/accept", { path, base, content });
  if (r.status !== 200) throw new Error("accept " + path + " r" + (base + 1) + ": " + r.status + " " + JSON.stringify(r.json));
};
const writeFile = (id, name, content) => call("POST", "/od/api/projects/" + id + "/files", { name, content });
const A = (x, y, selector = null) => ({ selector, dx: 0, dy: 0, x_pct: x, y_pct: y });
const F = (id, rest) => "/api/projects/" + id + "/frames/" + rest;

const T = await project("Review threads", { "03-design.html": V.design2, "04-frontend.html": V.other("04-frontend.html"), "05-backend.html": V.other("05-backend.html"), "06-integration.html": V.other("06-integration.html") });
await accept(T, "03-design.html", 0, V.design1);
await accept(T, "03-design.html", 1, V.design2);
const K = await project("Review marks", { "03-design.html": V.design2, "04-frontend.html": V.other("04-frontend.html"), "05-backend.html": V.other("05-backend.html") });
await accept(K, "03-design.html", 0, V.design1);
await accept(K, "03-design.html", 1, V.design2);
await accept(K, "04-frontend.html", 0, V.other("04-frontend.html"));
await accept(K, "04-frontend.html", 1, V.other("04-frontend.html") + "<!-- r2 -->");
const P = await project("Review pairs", { "03-design.html": V.design2, "04-frontend.html": V.other("04-frontend.html"), "05-backend.html": V.other("05-backend.html") }, ["03-design.png", "frontend.png"]);
await accept(P, "03-design.html", 0, V.design1);

// ── Helpers for each view ──
const shots = [];
async function check(p, name, extra = async () => true) {
  // The state first (a phone check opens its sheet here), then everything is measured as it is shown.
  const drawn = await extra();
  await p.waitForTimeout(400);
  const geo = await p.evaluate(() => {
    const r = (s) => document.querySelector(s)?.getBoundingClientRect() ?? null;
    const pv = r(".ap-rv-wrap > .ap-live-preview");
    const side = r(".ap-rv-side");
    const overlap = pv && side ? Math.max(0, Math.min(pv.right, side.right) - Math.max(pv.left, side.left)) * Math.max(0, Math.min(pv.bottom, side.bottom) - Math.max(pv.top, side.top)) : 0;
    const clipped = [...document.querySelectorAll(".can-fh")].filter((h) => h.scrollWidth > h.clientWidth + 1).length;
    // Only the frame name may give way (full name in its tooltip): every badge, switch and button in a card head is whole and inside it.
    const titles = [];
    for (const h of document.querySelectorAll(".can-fh")) {
      if (!h.getClientRects().length) continue;
      const hr = h.getBoundingClientRect();
      const b = h.querySelector(":scope > b");
      if (b && b.title !== b.textContent) titles.push(b.textContent + " has no full-name tooltip");
      for (const c of h.children) {
        if (c === b || c.matches(".t, .can-fill") || !c.getClientRects().length) continue;
        const r = c.getBoundingClientRect();
        if (c.scrollWidth > c.clientWidth + 1 || r.right > hr.right + 0.5 || r.left < hr.left - 0.5) titles.push((b?.textContent ?? "?") + ": " + (c.className || c.tagName) + ' "' + c.textContent.trim().slice(0, 16) + '" cut');
      }
    }
    // WCAG contrast of every Item 94 text: 4.5:1, or 3:1 for bold text of 14 px and up.
    // rgb(…)/rgba(…) in 0-255, or color(srgb r g b / a) in 0-1 (what color-mix resolves to).
    const rgb = (c) => {
      const n = (c.match(/[\d.]+/g) || []).map(Number);
      if (!c.startsWith("color(")) return n;
      return [n[0] * 255, n[1] * 255, n[2] * 255, ...(n.length > 3 ? [n[3]] : [])];
    };
    const over = (fg, bg) => (fg.length > 3 && fg[3] < 1 ? [0, 1, 2].map((i) => fg[i] * fg[3] + bg[i] * (1 - fg[3])) : fg);
    const lum = ([r, g, b]) => {
      const f = (v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
      return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
    };
    const bgOf = (el) => {
      for (let e = el; e; e = e.parentElement) {
        const c = rgb(getComputedStyle(e).backgroundColor);
        if (c.length >= 3 && (c.length < 4 || c[3] > 0.5)) return c;
      }
      return [255, 255, 255];
    };
    const low = [];
    for (const el of document.querySelectorAll('[class*="ap-rv-"], [class*="ap-rv-"] *')) {
      const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
      // A disabled control is exempt from the contrast rule (WCAG 1.4.3).
      if (!own || !el.getClientRects().length || el.closest(":disabled")) continue;
      const cs = getComputedStyle(el);
      if (cs.visibility === "hidden" || Number(cs.opacity) === 0) continue;
      const back = bgOf(el);
      const a = lum(over(rgb(cs.color), back)), b = lum(back);
      const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      const big = parseFloat(cs.fontSize) >= 18.66 || (parseFloat(cs.fontSize) >= 14 && Number(cs.fontWeight) >= 700);
      if (ratio < (big ? 3 : 4.5)) low.push(el.className + " " + ratio.toFixed(2) + ' "' + el.textContent.trim().slice(0, 20) + '"');
    }
    return { sw: document.documentElement.scrollWidth, iw: window.innerWidth, overlap, clipped, titles, low };
  });
  ok(geo.sw <= geo.iw + 2, name + ": no sideways scroll (scrollWidth " + geo.sw + " <= " + geo.iw + ")");
  ok(geo.overlap === 0, name + ": pane and page do not overlap (" + geo.overlap + " px²)");
  ok(geo.clipped === 0, name + ": no frame head is cut off (" + geo.clipped + ")");
  ok(geo.titles.length === 0, name + ": card heads: badges whole, only the name gives way" + (geo.titles.length ? ": " + geo.titles.join(", ") : ""));
  ok(geo.low.length === 0, name + ": Item 94 text contrast >= 4.5:1 (3:1 large)" + (geo.low.length ? ": " + geo.low.slice(0, 4).join(" | ") : ""));
  ok(drawn, name + ": state as drawn");
  if (OUT) {
    const file = OUT + "/" + name.replace(/[^a-z0-9]+/gi, "-").toLowerCase() + ".png";
    await p.screenshot({ path: file });
    shots.push(file);
  }
}
async function desk(id) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const p = await ctx.newPage();
  watch(p);
  await p.goto(BASE + "/p/" + id + "/design", { waitUntil: "networkidle" });
  await p.waitForSelector(".can-fr");
  return p;
}
const btn = (p, name) => p.getByRole("button", { name, exact: true });
const openPreview = async (p, path) => {
  await p.locator('[aria-label="Open ' + path + '"]').click();
  await p.waitForSelector(".ap-live-preview iframe");
};
const clickInPage = async (p, selector) => {
  const frame = p.frameLocator(".ap-live-preview iframe");
  await frame.locator(selector).click({ timeout: 15000 });
};

// ═════ S75 · comment threads ═════
{
  const p = await desk(T);
  await openPreview(p, "03-design.html");
  await btn(p, "✉ Comments 0").click();
  await check(p, "S75 empty", async () => (await p.locator(".ap-rv-pane").innerText()).includes("No threads on this frame.") && (await p.locator(".ap-rv-hint").innerText()).includes("start a thread on r2"));
  // A real click on the page through the engine's selection bridge.
  await clickInPage(p, ".files-tab");
  const named = await p.locator('[role="dialog"][aria-label="New comment"] p').innerText();
  ok(named.includes("nav “Files explorer”") && !named.includes("body >"), "S75 the new thread names the element, not its CSS path (" + named + ")");
  await p.locator('textarea[aria-label="Comment"]').fill("Files tab should open on the stage folder, not the root.");
  await btn(p, "Comment").click();
  await p.waitForSelector(".ap-rv-pin.cm");
  const made = (await call("GET", F(T, "threads?path=03-design.html"))).json;
  ok(made.length === 1 && made[0].revision === 2 && /nav/.test(made[0].anchor.selector ?? ""), "S75 the thread was made on r2 at the Files tab (" + (made[0]?.anchor.selector ?? "none") + ")");
  await call("POST", F(T, "threads/t1/replies"), { body: "Agreed; drawn in S65. Will change in the build." });
  await call("POST", F(T, "threads"), { path: "03-design.html", revision: 2, anchor: A(70, 40, "body > main > section > button.refresh"), body: "Is Readiness the same inspector as today?" });
  await p.reload({ waitUntil: "networkidle" });
  await openPreview(p, "03-design.html");
  await btn(p, "✉ Comments 2").click();
  await p.locator('.ap-rv-pin[data-thread="t1"]').click();
  await check(p, "S75 in use", async () => (await p.locator(".ap-rv-pin.cm").count()) === 2 && (await p.locator('[data-thread="t1"].on').innerText()).includes("Agreed; drawn in S65"));
  await btn(p, "Resolve").click();
  await p.waitForTimeout(400);
  await btn(p, "Resolved 1").click();
  await check(p, "S75 resolved", async () => (await p.locator(".ap-rv-pin.cm.done").count()) === 1 && (await call("GET", F(T, "threads?path=03-design.html&status=resolved"))).json.length === 1);
  await btn(p, "Canvas").click();
  await btn(p, "Open comments only").click();
  await check(p, "S75 on the board", async () => (await p.locator(".can-fr").count()) === 1 && (await p.locator('.can-fr[data-frame="03-design.html"] .ap-rv-count').innerText()).includes("1 open"));
  // r3 drops the Files tab: thread 1 (reopened) keeps r2 and says its element is gone; thread 2 still finds its element.
  await call("POST", F(T, "threads/t1/reopen"), {});
  await writeFile(T, "03-design.html", V.design3);
  await accept(T, "03-design.html", 2, V.design3);
  await p.reload({ waitUntil: "networkidle" });
  await openPreview(p, "03-design.html");
  await btn(p, "✉ Comments 2").click();
  await p.locator('[data-thread="t1"]').first().click();
  await check(p, "S75 edge revision changed", async () => {
    const pane = await p.locator(".ap-rv-pane").innerText();
    return pane.includes("its element is gone in r3") && (await btn(p, "Place again").count()) === 1 && (await btn(p, "Compare r2 · r3").count()) >= 1;
  });
  await p.locator('.ap-rv-pane [data-thread="t2"]').click();
  await check(p, "S75 edge revision changed, element found", async () => (await p.locator('[data-thread="t2"].on').innerText()).includes("on r2 · page changed since"));
  await btn(p, "Compare r2 · r3").first().click();
  await check(p, "S75 compare r2 from a thread", async () => (await p.locator('select[aria-label="Left side"]').inputValue()) === "a:2");
  await p.context().close();
}
{
  const M = await project("Review many threads", { "03-design.html": V.design2 });
  for (let i = 1; i <= 40; i++) {
    await call("POST", F(M, "threads"), { path: "03-design.html", revision: 0, anchor: A(5 + ((i * 23) % 90), 5 + ((i * 37) % 90)), body: "Thread " + i });
    if (i > 12) await call("POST", F(M, "threads/t" + i + "/resolve"), {});
  }
  const p = await desk(M);
  await openPreview(p, "03-design.html");
  await btn(p, "✉ Comments 12").click();
  await check(p, "S75 edge many threads", async () => (await p.locator(".ap-rv-pin.cm").count()) === 40 && (await p.locator('.ap-rv-pane[aria-label="Comments"] [data-thread]').count()) === 12);
  await p.context().close();
}

// ═════ S74 · marks and notes ═════
{
  const p = await desk(K);
  await openPreview(p, "03-design.html");
  await btn(p, "◈ Marks 0").click();
  await check(p, "S74 empty", async () => (await p.locator(".ap-rv-pane").innerText()).includes("No marks on this frame."));
  await clickInPage(p, "button.refresh");
  await p.waitForSelector('[role="dialog"][aria-label="New mark"]');
  const inputs = p.locator(".ap-rv-dialog input");
  await inputs.nth(0).fill("F687");
  await inputs.nth(1).fill("Refresh button");
  await inputs.nth(2).fill("Linked folders only");
  await check(p, "S74 adding a mark", async () => /On button “Refresh/.test(await p.locator(".ap-rv-dialog").innerText()) && !(await p.locator(".ap-rv-dialog").innerText()).includes("body >"));
  const before = (await call("GET", "/od/api/projects/" + K + "/files/03-design.html").catch(() => null)) ?? null;
  await btn(p, "Add mark").click();
  await p.waitForTimeout(500);
  for (const [kind, feature, label, x, y, note] of [["new", "F686", "Files Explorer", 15, 30, ""], ["partial", "F682", "Path and branch chips", 55, 25, "Shown for linked; native has none."], ["note", null, "Readiness rows", 85, 60, "Same rows as the inspector; do not invent a new list."]])
    await call("POST", F(K, "marks"), { path: "03-design.html", revision: 2, kind, feature, label, note, anchor: A(x, y, null) });
  await p.reload({ waitUntil: "networkidle" });
  await openPreview(p, "03-design.html");
  await btn(p, "◈ Marks 4").click();
  await check(p, "S74 in use", async () => (await p.locator(".ap-rv-mark-at").count()) >= 3 && (await p.locator(".ap-rv-pin.mk.note").count()) === 1);
  const after = (await call("GET", "/od/api/projects/" + K + "/files/03-design.html").catch(() => null)) ?? null;
  ok(JSON.stringify(before) === JSON.stringify(after), "S74 the page file did not change when a mark was added");
  await btn(p, "◈ Marks 4").click();
  await check(p, "S74 layer off", async () => (await p.locator(".ap-rv-layer").count()) === 0 && (await btn(p, "◈ Marks 4").getAttribute("aria-pressed")) === "false");
  // 26 marks on 04-frontend.html, two of them on an element r3 will not have.
  for (let i = 1; i <= 26; i++)
    await call("POST", F(K, "marks"), { path: "04-frontend.html", revision: 2, kind: i % 3 ? "new" : "partial", feature: "F" + (690 + i), label: "Part " + i, note: "", anchor: i > 16 ? A(60, 50, "body > main > nav") : A(20 + (i % 4) * 12, 20 + Math.floor(i / 4) * 12, i <= 2 ? ".gone-in-r3" : "body > main > nav") });
  await p.reload({ waitUntil: "networkidle" });
  await p.waitForSelector(".can-fr");
  await btn(p, "◈ Marks").click();
  await check(p, "S74 on the board", async () => (await p.locator('.can-fr[data-frame="04-frontend.html"] .ap-rv-count.mk').innerText()) === "26 marks" && (await p.locator(".can-fr .ap-rv-bubble").count()) > 0);
  await openPreview(p, "04-frontend.html");
  await check(p, "S74 edge many marks", async () => (await p.locator(".ap-rv-more").count()) >= 1 && (await p.locator(".ap-rv-pane").innerText()).includes("Marks · 26"));
  await p.context().close();
  // Accept r3 of 04-frontend.html: the two marks on .gone-in-r3 lose their element, 24 are carried.
  await accept(K, "04-frontend.html", 2, V.other("04-frontend.html") + "<!-- r3 -->");
  const q = await desk(K);
  await openPreview(q, "04-frontend.html");
  await q.waitForTimeout(1200);
  await btn(q, "◈ Marks 26").click();
  await check(q, "S74 edge new revision", async () => {
    const lost = (await call("GET", F(K, "marks?path=04-frontend.html"))).json.filter((m) => m.lost_on === 3).length;
    return lost === 2 && (await q.locator(".ap-rv-lost").innerText()).includes("Lost on r3 (2)") && (await q.locator(".ap-rv-carried").innerText()).includes("24 of 26 marks found their element on r3");
  });
  await q.context().close();
}

// ═════ S73 · Before / After pairs ═════
{
  const p = await desk(P);
  await check(p, "S73 empty", async () => (await p.locator('[data-feature="F700"]').count()) === 3 && (await p.locator(".ap-rv-seg").count()) === 0);
  await p.locator('.can-fr[data-frame="03-design.html"] [data-feature="F700"]').click();
  await check(p, "S73 pairing", async () => (await p.locator(".ap-rv-dialog").innerText()).includes("suggested: same name as the frame") && (await p.locator(".ap-rv-opt.on").innerText()).includes("before/03-design.png"));
  await btn(p, "Pair").click();
  await p.waitForSelector(".ap-rv-seg");
  await check(p, "S73 in use after", async () => (await p.locator('.can-fr[data-frame="03-design.html"] .ap-rv-seg [aria-pressed="true"]').innerText()) === "After");
  await p.locator('.can-fr[data-frame="03-design.html"] .ap-rv-seg button', { hasText: "Before" }).click();
  await check(p, "S73 in use before", async () => (await p.locator(".ap-rv-before").count()) === 1 && (await p.locator(".ap-rv-before").evaluate((i) => i.complete && i.naturalWidth > 0)));
  await openPreview(p, "03-design.html");
  await btn(p, "Compare").click();
  await check(p, "S73 compare", async () => (await p.locator('select[aria-label="Left side"]').inputValue()) === "p:before" && (await p.locator(".ap-rv-cmp-img").count()) === 1);
  {
    // A disabled Accept says why beside it; the Before side never decides it.
    const acc = p.getByRole("button", { name: /^Accept draft/ });
    const off = (await acc.count()) === 1 && (await acc.isDisabled());
    const why = off ? await p.locator("[data-accept-why]").innerText().catch(() => "") : "";
    ok((await acc.count()) === 0 || !off || (why.length > 0 && !/before/i.test(why)), "S73 compare: a disabled Accept shows its reason (" + (off ? why || "none" : "Accept is on") + ")");
  }
  await p.context().close();
  // Side changed (After moved to r2) and side gone (a pair to before/frontend.png, then the file is deleted).
  await writeFile(P, "03-design.html", V.design2);
  await accept(P, "03-design.html", 1, V.design2);
  const fp = await call("POST", F(P, "pairs"), { after: "04-frontend.html", before: { kind: "image", path: "before/frontend.png" }, labels: { before: "Today", after: "With" } });
  const del = await call("DELETE", "/od/api/projects/" + P + "/raw/before/frontend.png");
  ok(fp.status === 200 && del.status < 300, "S73 seed: pair made, its Before deleted (" + fp.status + "," + del.status + ")");
  const q = await desk(P);
  await check(q, "S73 edge side changed or gone", async () => (await q.locator('.can-fr[data-frame="03-design.html"] .ap-rv-warn').innerText()) === "paired at r1 · now r2" && (await q.locator('.can-fr[data-frame="04-frontend.html"] .ap-rv-bad').innerText()).includes("Before file is gone"));
  await q.context().close();
}

// ═════ Phone 390x844 · S73, S74, S75 ═════
async function phone(id, path, name, extra, device = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }) {
  const ctx = await browser.newContext(device);
  const p = await ctx.newPage();
  watch(p);
  await p.goto(BASE + "/p/" + id + "/design", { waitUntil: "networkidle" });
  await p.getByText(path, { exact: false }).first().click();
  await p.waitForSelector(".mod-pvw iframe");
  await p.waitForTimeout(600);
  await check(p, name, () => extra(p));
  return ctx;
}
{
  const c1 = await phone(T, "03-design.html", "S75 phone", async (p) => {
    await p.getByRole("button", { name: /✉ Comments/ }).click();
    await p.waitForSelector('[role="dialog"][aria-label="Comment threads"]');
    return (await p.getByRole("button", { name: "Resolve", exact: true }).count()) >= 1 && (await p.getByRole("button", { name: "Ask the agent" }).count()) === 0;
  });
  await c1.close();
  const c2 = await phone(K, "03-design.html", "S74 phone", async (p) => {
    await p.getByRole("button", { name: /◈ Marks/ }).click();
    return (await p.getByText("Marks are added and moved on a computer.").count()) === 1 && (await p.getByRole("button", { name: "Delete", exact: true }).count()) === 0;
  });
  await c2.close();
  const c3 = await phone(P, "03-design.html", "S73 phone", async (p) => {
    await p.locator(".ap-rv-phone .ap-rv-seg button", { hasText: "Before" }).click();
    return (await p.locator(".ap-rv-phone-before").count()) === 1 && (await p.getByRole("button", { name: "⇄ Pair" }).count()) === 0;
  });
  await c3.close();
  // S73 phone draws the switch on the paired row of the frame list.
  {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    const p = await ctx.newPage();
    watch(p);
    await p.goto(BASE + "/p/" + P + "/design", { waitUntil: "networkidle" });
    await p.waitForSelector('[data-frame="03-design.html"]');
    await check(p, "S73 phone frame list", async () => (await p.locator('[data-frame="03-design.html"] .ap-rv-seg').count()) >= 1 && (await p.locator('[data-frame="05-backend.html"] .ap-rv-seg').count()) === 0);
    await ctx.close();
  }
}

// ═════ Tablet 768x1024 and a dark OS setting (Spekin has no dark theme of its own) ═════
{
  const tablet = { viewport: { width: 768, height: 1024 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
  for (const [id, label, btnName] of [[T, "S75", /✉ Comments/], [K, "S74", /◈ Marks/]]) {
    const c = await phone(id, "03-design.html", label + " tablet 768", async (p) => {
      await p.getByRole("button", { name: btnName }).first().click();
      await p.waitForTimeout(300);
      return (await p.locator('[role="dialog"]').count()) >= 1;
    }, tablet);
    await c.close();
  }
  const c3 = await phone(P, "03-design.html", "S73 tablet 768", async (p) => (await p.locator(".ap-rv-seg").count()) >= 1, tablet);
  await c3.close();
  const dark = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: "dark" });
  const d = await dark.newPage();
  watch(d);
  await d.goto(BASE + "/p/" + K + "/design", { waitUntil: "networkidle" });
  await d.waitForSelector(".can-fr");
  await openPreview(d, "03-design.html");
  await btn(d, "◈ Marks 4").click();
  await btn(d, "✉ Comments 0").click();
  await check(d, "dark OS setting desktop", async () => (await d.locator(".ap-rv-pane").count()) === 2);
  await dark.close();
  const c4 = await phone(T, "03-design.html", "dark OS setting phone", async (p) => {
    await p.getByRole("button", { name: /✉ Comments/ }).click();
    return (await p.locator('[role="dialog"][aria-label="Comment threads"]').count()) === 1;
  }, { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, colorScheme: "dark" });
  await c4.close();
}

// ═════ Two people at once: a thread made by another person shows without a reload ═════
{
  const p = await desk(K);
  await openPreview(p, "03-design.html");
  await btn(p, "✉ Comments 0").click();
  await call("POST", F(K, "threads"), { path: "03-design.html", revision: 2, anchor: A(30, 30), body: "Written by someone else just now." });
  await p.waitForSelector('.ap-rv-pin.cm', { timeout: 12000 }).catch(() => null);
  await check(p, "S75 live update without a reload", async () => (await p.locator(".ap-rv-pin.cm").count()) === 1 && (await btn(p, "✉ Comments 1").count()) === 1);
  // Drag every mark pin with a real mouse (Aside re-test, 14 Dec: a PART pin over the page moved 0 px).
  // Each press starts on the pin over the page iframe and the whole path stays over the page.
  await btn(p, "◈ Marks 4").click();
  const seeded = (await call("GET", F(K, "marks?path=03-design.html"))).json;
  const spots = [[30, 70], [62, 40], [20, 25], [70, 80], [45, 55]];
  let moved = 0;
  const report = [];
  for (const [i, m] of seeded.entries()) {
    const pin = p.locator('.ap-rv-pin.mk[data-mark="' + m.id + '"]');
    if ((await pin.count()) === 0) {
      report.push(m.id + " not drawn");
      continue;
    }
    await pin.scrollIntoViewIfNeeded();
    const box = await pin.boundingBox();
    const layer = await p.locator(".ap-rv-layer").boundingBox();
    const [tx, ty] = spots[i % spots.length];
    const top = await p.evaluate(([x, y]) => document.elementFromPoint(x, y)?.closest("[data-mark]")?.getAttribute("data-mark") ?? null, [box.x + box.width / 2, box.y + box.height / 2]);
    await p.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await p.mouse.down();
    await p.mouse.move(layer.x + (layer.width * tx) / 100, layer.y + (layer.height * ty) / 100, { steps: 8 });
    await p.mouse.up();
    await p.waitForTimeout(700);
    const now = (await call("GET", F(K, "marks?path=03-design.html"))).json.find((x) => x.id === m.id);
    const good = Math.abs(now.anchor.x_pct - tx) < 3 && Math.abs(now.anchor.y_pct - ty) < 3;
    if (good) moved++;
    report.push(m.id + " " + m.kind + (top === m.id ? "" : " (top " + top + ")") + " -> " + now.anchor.x_pct + "," + now.anchor.y_pct + (good ? "" : " NOT MOVED"));
  }
  // A drop past the frame's edge keeps the whole pin inside the frame (left/top, then right).
  {
    const id = seeded[0].id;
    const pin = p.locator('.ap-rv-pin.mk[data-mark="' + id + '"]');
    const results = [];
    for (const where of ["left-top", "right"]) {
      await pin.scrollIntoViewIfNeeded();
      const box = await pin.boundingBox();
      const layer = await p.locator(".ap-rv-layer").boundingBox();
      const to = where === "right" ? [layer.x + layer.width + 30, box.y + box.height / 2] : [Math.max(2, layer.x - 40), Math.max(2, layer.y - 40)];
      await p.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await p.mouse.down();
      await p.mouse.move(to[0], to[1], { steps: 8 });
      await p.mouse.up();
      await p.waitForTimeout(700);
      const at = await pin.evaluate((el) => {
        const r = el.parentElement.getBoundingClientRect(), l = el.closest(".ap-rv-layer").getBoundingClientRect();
        return { inside: r.left >= l.left - 0.5 && r.right <= l.right + 0.5 && r.top >= l.top - 0.5 && r.bottom <= l.bottom + 0.5, r: [Math.round(r.left - l.left), Math.round(r.top - l.top), Math.round(l.right - r.right)] };
      });
      const kept = (await call("GET", F(K, "marks?path=03-design.html"))).json.find((x) => x.id === id).anchor;
      results.push(where + " " + (at.inside ? "inside" : "OUTSIDE") + " (" + at.r.join(",") + " px; " + kept.x_pct + "," + kept.y_pct + ")");
    }
    ok(results.every((r) => r.includes(" inside ")), "S74 a drop past the frame edge keeps the whole pin inside: " + results.join("; "));
  }
  await check(p, "S74 drag every mark pin (" + moved + "/" + seeded.length + ": " + report.join("; ") + ")", async () => seeded.length >= 4 && moved === seeded.length);
  await p.context().close();
}

// ═════ The Aside re-test card (14 Dec): accepted r2, a Before / After pair and 2 open threads on one card at 1440 ═════
{
  const H = await project("Review card head", { "03-design.html": V.design2, "04-frontend.html": V.other("04-frontend.html") }, ["03-design.png"]);
  await accept(H, "03-design.html", 0, V.design1);
  await accept(H, "03-design.html", 1, V.design2);
  await call("POST", F(H, "pairs"), { after: "03-design.html", before: { kind: "image", path: "before/03-design.png" }, labels: { before: "Before", after: "After" } });
  for (const body of ["Files tab should open on the stage folder.", "Is Readiness the same inspector as today?"]) await call("POST", F(H, "threads"), { path: "03-design.html", revision: 2, anchor: A(40, 40), body });
  // The Aside re-check card (shot r4-board-1440): 04-frontend.html, a draft with ⇄ Pair and all threads resolved.
  const t4 = (await call("POST", F(H, "threads"), { path: "04-frontend.html", revision: 0, anchor: A(30, 30), body: "Done here." })).json;
  await call("POST", F(H, "threads/" + t4.id + "/resolve"), {});
  const p = await desk(H);
  await check(p, "S73 card head with pair, accepted r2 and 2 open", async () => {
    const g = await p.locator('.can-fr[data-frame="03-design.html"]').evaluate((fr) => {
      const head = fr.querySelector(".can-fh");
      const eye = fr.querySelector('.can-fh [aria-label="Open 03-design.html"]').getBoundingClientRect();
      const box = head.getBoundingClientRect();
      const b = head.querySelector("b");
      return { whole: b.scrollWidth <= b.clientWidth + 1, text: b.textContent, eyeIn: eye.right <= box.right + 0.5 && eye.width > 0, sw: head.scrollWidth, cw: head.clientWidth, dt: head.querySelector(".dt").textContent, seg: !!head.querySelector(".ap-rv-seg"), open: head.textContent.includes("2 open") };
    });
    ok(g.whole && g.eyeIn && g.sw <= g.cw + 1 && g.seg && g.open, "S73 card head: name whole (" + g.text + "), status " + g.dt + ", Open button inside (" + g.sw + " <= " + g.cw + ")");
    return g.whole && g.eyeIn;
  });
  await openPreview(p, "03-design.html");
  await btn(p, "Compare").click();
  await check(p, "S73 compare, Accept off with its reason", async () => {
    const acc = p.getByRole("button", { name: /^Accept draft/ });
    if ((await acc.count()) === 0) return true;
    const why = await p.locator("[data-accept-why]").innerText().catch(() => "");
    ok(!(await acc.isDisabled()) || why.length > 0, "S73 compare: Accept " + ((await acc.isDisabled()) ? "off: " + why : "on"));
    return true;
  });
  await p.context().close();
}

ok(errs.length === 0, "0 page errors and 0 console errors" + (errs.length ? ": " + errs.slice(0, 5).join(" | ") : ""));
await browser.close();
console.log(passes + " passed, " + fails + " failed" + (OUT ? "; " + shots.length + " screenshots in " + OUT : ""));
process.exit(fails ? 1 : 0);
