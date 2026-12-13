// Live proof of the four Design canvas fixes (findings 5, 7, 8 and 9 of
// docs/handoff/supplement-2026-12-13-shared-stage-layout.md). It makes one throwaway project with two
// pages, so run it against a local build with its own SPEKIN_DATA, never the live address:
//   node tools/e2e/live/design-canvas-defects-proof.mjs [base url]
// 5: a batch upload is refused with the limit named (or accepted within it); 7: Preview fits a 1280 px
// page to the work area at 1440x900 and 390x844; 8: a thumbnail is as tall as its page; 9: a frame is
// named by the page's <title>; 13: the Preview frame picker stays one row with 12 frames; 14: images
// uploaded under before/ are listed under the board and open with their path. Every view: 0 page errors, 0 console errors, no sideways scroll.
import { randomUUID } from "node:crypto";
import { chromium } from "playwright";

const BASE = (process.argv[2] || "http://127.0.0.1:5273").replace(/\/$/, "");
let fails = 0;
const ok = (c, m) => {
  console.log((c ? "PASS " : "FAIL ") + m);
  if (!c) fails++;
};

const TALL = 2400;
const TITLE = "Planning · shared stage layout";
const tall = `<!doctype html><html><head><meta charset="utf-8"><title>
  Planning &middot; shared stage layout
</title><style>body{margin:0;width:1280px;font-family:sans-serif}.l,.r{position:absolute;top:0;width:8px;height:${TALL}px;background:red}.l{left:0}.r{left:1272px}main{height:${TALL}px}</style></head>
<body><div class="l"></div><div class="r"></div><main><h1 style="margin:0">Top of the page</h1></main></body></html>`;
const bare =
  '<!doctype html><html><head><meta charset="utf-8"></head><body style="margin:0;width:1280px;height:900px"><h1 style="margin:0">No title</h1></body></html>';

// Show scrollbars as a desktop browser does: Playwright hides them by default, which hid the
// finding 7 defect (a page that scrolls inside its frame loses width to its scrollbar).
const browser = await chromium.launch({ ignoreDefaultArgs: ["--hide-scrollbars"] });
const errs = [];
// On an address behind the S62 sign-in (the live site), sign each context in through the gate with a
// person the owner added for this run: PROOF_EMAIL and PROOF_CODE (never printed). Local builds need none.
async function signedIn(options) {
  const ctx = await browser.newContext(options);
  if (!process.env.PROOF_EMAIL) return ctx;
  const p = await ctx.newPage();
  await p.goto(BASE + "/", { waitUntil: "networkidle" });
  await p.getByLabel("E-mail").fill(process.env.PROOF_EMAIL);
  await p.getByLabel("Code").fill(process.env.PROOF_CODE || "");
  await p.getByRole("button", { name: "Sign in", exact: true }).click();
  let me = null;
  for (let i = 0; i < 20 && !me?.signedIn; i++) {
    await p.waitForTimeout(500);
    me = await p.evaluate(async () => (await fetch("/__spekin/me")).json()).catch(() => null);
  }
  if (!me?.signedIn) throw new Error("sign-in to " + BASE + " failed");
  await p.close();
  return ctx;
}
// The seed page sends two uploads that must be refused: the browser logs each 400, and only those.
const watch = (p, refusals = 0) => {
  let expected = refusals;
  p.on("pageerror", (e) => errs.push("pageerror: " + e.message));
  p.on("console", (m) => {
    if (m.type() !== "error") return;
    if (expected > 0 && /status of 400/.test(m.text())) return void expected--;
    errs.push("console: " + m.text());
  });
};

// ── Seed: one project, two pages (through the app's own routes, from the page) ──
const seedCtx = await signedIn({
  viewport: { width: 1440, height: 900 },
});
const seed = await seedCtx.newPage();
watch(seed, 2);
await seed.goto(BASE + "/", { waitUntil: "networkidle" });
const id = randomUUID();
const made = await seed.evaluate(
  async ({ id, tall, bare }) => {
    const post = (url, body) =>
      fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      }).then((r) => r.status);
    const a = await post("/od/api/projects", {
      id,
      name: "Canvas fixes proof",
      pendingPrompt: "Proof pages",
      metadata: { kind: "prototype" },
      skipDiscoveryBrief: true,
    });
    const b = await post("/api/projects/" + id + "/init", {
      name: "Canvas fixes proof",
      domain: "dashboard",
      idea: "Proof pages for the Design canvas fixes",
    });
    const c = await post("/od/api/projects/" + id + "/files", {
      name: "01-planning.html",
      content: tall,
    });
    const d = await post("/od/api/projects/" + id + "/files", {
      name: "02-bare.html",
      content: bare,
    });
    // Ten more pages: twelve frames in all (finding 13).
    const more = [];
    for (let n = 3; n <= 12; n++) {
      const nn = String(n).padStart(2, "0");
      more.push(
        await post("/od/api/projects/" + id + "/files", {
          name: nn + "-stage.html",
          content:
            "<!doctype html><html><head><title>Stage " +
            nn +
            ' of the layout</title></head><body style="margin:0;width:1280px;height:900px"><h1 style="margin:0">Stage ' +
            nn +
            "</h1></body></html>",
        }),
      );
    }
    // Two real screenshots under before/ (finding 14), through the batch upload route.
    const png = (color) =>
      new Promise((done) => {
        const c = document.createElement("canvas");
        c.width = 320;
        c.height = 200;
        const g = c.getContext("2d");
        g.fillStyle = color;
        g.fillRect(0, 0, 320, 200);
        c.toBlob(done, "image/png");
      });
    const form = new FormData();
    form.append("dir", "before");
    form.append("files", await png("steelblue"), "review-board.png");
    form.append("files", await png("darkorange"), "review-preview.png");
    const e = (
      await fetch("/od/api/projects/" + id + "/upload", {
        method: "POST",
        body: form,
      })
    ).status;
    return [a, b, c, d, ...more, e];
  },
  { id, tall, bare },
);
ok(
  made.every((s) => s === 200),
  "seed project and two pages: " + made.join(","),
);

// ── 5: uploads ──
const uploads = await seed.evaluate(async (id) => {
  const form = (field, n) => {
    const f = new FormData();
    f.append("dir", "upload-test");
    for (let i = 0; i < n; i++)
      f.append(
        field,
        new Blob(["x" + i], { type: "image/png" }),
        "shot-" + i + ".png",
      );
    return f;
  };
  const send = async (path, field, n) => {
    const r = await fetch("/od/api/projects/" + id + path, {
      method: "POST",
      body: form(field, n),
    });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  return {
    filesBatch: await send("/files", "files", 32),
    uploadBatch: await send("/upload", "files", 32),
    uploadTwelve: await send("/upload", "files", 12),
  };
}, id);
ok(
  uploads.filesBatch.status === 400 &&
    /at most 1 file per upload/.test(uploads.filesBatch.body?.error?.message),
  '32 files to POST …/files: 400 "' +
    uploads.filesBatch.body?.error?.message +
    '"',
);
ok(
  uploads.uploadBatch.status === 400 &&
    /at most 12 files per upload/.test(
      uploads.uploadBatch.body?.error?.message,
    ) &&
    uploads.uploadBatch.body?.error?.details?.mostFiles === 12,
  '32 files to POST …/upload: 400 "' +
    uploads.uploadBatch.body?.error?.message +
    '" mostFiles=' +
    uploads.uploadBatch.body?.error?.details?.mostFiles,
);
ok(
  uploads.uploadTwelve.status === 200 &&
    uploads.uploadTwelve.body?.files?.length === 12,
  "12 files to POST …/upload: " +
    uploads.uploadTwelve.status +
    ", " +
    uploads.uploadTwelve.body?.files?.length +
    " kept",
);
await seedCtx.close();

const noSideways = (p) =>
  p.evaluate(() => [document.documentElement.scrollWidth, innerWidth]);

// ── 1440x900: titles, thumbnails, Preview ──
{
  const ctx = await signedIn({
    viewport: { width: 1440, height: 900 },
  });
  // A click grants the clipboard in a real browser; headless needs it granted.
  await ctx.grantPermissions(["clipboard-read", "clipboard-write"], {
    origin: BASE,
  });
  const p = await ctx.newPage();
  watch(p);
  await p.goto(BASE + "/p/" + id + "/design", { waitUntil: "networkidle" });
  await p.waitForSelector('.can-fr[data-frame="01-planning.html"]');
  const titles = await p.$$eval(".can-fr", (els) =>
    els.map((e) => [
      e.getAttribute("data-frame"),
      e.querySelector(".can-fh b")?.textContent,
      e.querySelector(".can-fh .t")?.textContent ?? null,
    ]),
  );
  ok(
    titles[0]?.[1] === TITLE && titles[0]?.[2] === "01-planning.html",
    "9: frame title from <title>: " + JSON.stringify(titles[0]),
  );
  ok(
    titles[1]?.[1] === "02-bare.html",
    "9: no <title> falls back to the file name: " + JSON.stringify(titles[1]),
  );
  await p
    .waitForFunction(
      () =>
        document
          .querySelector('.can-fr[data-frame="01-planning.html"]')
          ?.getAttribute("data-page-height") !== "900",
      null,
      { timeout: 15000 },
    )
    .catch(() => {});
  const thumb = await p.$eval(
    '.can-fr[data-frame="01-planning.html"]',
    (fr) => {
      const fb = fr.querySelector(".can-fb").getBoundingClientRect();
      const page = fr.querySelector("iframe").getBoundingClientRect();
      return {
        said: Number(fr.getAttribute("data-page-height")),
        fb: [fb.width, fb.height],
        page: [page.width, page.height],
      };
    },
  );
  ok(thumb.said === TALL, "8: page says its height: " + thumb.said);
  ok(
    Math.abs(thumb.fb[1] - TALL / 4) <= 1 &&
      Math.abs(thumb.page[1] - TALL / 4) <= 1 &&
      Math.abs(thumb.fb[0] - 320) <= 1,
    "8: thumbnail shows the whole page, scaled: box " +
      thumb.fb.join("x") +
      ", page " +
      thumb.page.join("x") +
      " (want 320x" +
      TALL / 4 +
      ")",
  );
  const bareH = await p.$eval(
    '.can-fr[data-frame="02-bare.html"] .can-fb',
    (e) => e.getBoundingClientRect().height,
  );
  ok(
    Math.abs(bareH - 225) <= 1,
    "8: a one-screen page keeps a 225 px thumbnail: " + bareH,
  );
  const overlap = await p.$$eval(".can-fr", (els) => {
    const r = els.map((e) => e.getBoundingClientRect());
    return r.some((a, i) =>
      r.some(
        (b, j) =>
          i < j &&
          a.left < b.right &&
          b.left < a.right &&
          a.top < b.bottom &&
          b.top < a.bottom,
      ),
    );
  });
  ok(!overlap, "8: frames do not overlap");
  await p.screenshot({
    path: process.env.PROOF_OUT
      ? process.env.PROOF_OUT + "/canvas-1440.png"
      : "/dev/null",
  });
  let [sw, iw] = await noSideways(p);
  ok(
    sw <= iw + 2,
    "canvas @1440: no sideways scroll (" + sw + " <= " + iw + ")",
  );

  // 14: the images under before/ are listed under the board, apart from the frames.
  const tiles = await p.$$eval(".ap-live-image", (els) =>
    els.map((e) => ({
      path: e.getAttribute("data-image"),
      name: e.querySelector(".nm")?.textContent,
      folder: e.querySelector(".fd")?.textContent,
    })),
  );
  const before = tiles.filter((t) => t.folder === "before/");
  ok(
    before.length === 2 && before[0].name === "review-board.png",
    "14: images under before/ listed with name and folder: " +
      JSON.stringify(before),
  );
  ok(
    (await p.$$eval(".can-fr", (els) => els.length)) === 12,
    "14: images are not frames (12 frames on the board)",
  );
  await p
    .locator('.ap-live-image[data-image="before/review-board.png"]')
    .scrollIntoViewIfNeeded();
  await p
    .waitForFunction(
      () =>
        [
          ...document.querySelectorAll(
            '.ap-live-image[data-image^="before/"] img',
          ),
        ].every((i) => i.complete && i.naturalWidth > 0),
      null,
      { timeout: 10000 },
    )
    .catch(() => {});
  const loaded = await p.$$eval(
    '.ap-live-image[data-image^="before/"] img',
    (els) => els.map((i) => i.naturalWidth),
  );
  ok(
    loaded.length === 2 && loaded.every((w) => w === 320),
    "14: before/ thumbnails load (natural widths " + loaded.join(", ") + ")",
  );
  await p.click('button[aria-label="Open image before/review-board.png"]');
  const dialog = p.locator(
    '[role="dialog"][aria-label="Image before/review-board.png"]',
  );
  await dialog.waitFor();
  const viewer = await dialog.evaluate((d) => {
    const r = d.getBoundingClientRect();
    const img = d.querySelector(".bd img");
    const top = document.elementFromPoint(
      r.left + r.width / 2,
      r.top + r.height / 2,
    );
    return {
      path: d.querySelector("code")?.textContent,
      inside:
        r.left >= 0 &&
        r.top >= 0 &&
        r.right <= innerWidth &&
        r.bottom <= innerHeight,
      onTop: d.contains(top),
      img: img?.naturalWidth,
    };
  });
  ok(
    viewer.path === "before/review-board.png" &&
      viewer.inside &&
      viewer.onTop &&
      viewer.img === 320,
    "14: the image opens whole with its path, inside the window: " +
      JSON.stringify(viewer),
  );
  await p.screenshot({
    path: process.env.PROOF_OUT
      ? process.env.PROOF_OUT + "/image-1440.png"
      : "/dev/null",
  });
  await dialog.getByRole("button", { name: "Copy path" }).click();
  const clip = await p
    .evaluate(() => navigator.clipboard.readText())
    .catch((e) => "unreadable: " + e.message);
  ok(
    (await dialog.getByRole("button", { name: "Path copied" }).isVisible()) &&
      clip === "before/review-board.png",
    "14: Copy path says Path copied, clipboard: " + clip,
  );
  await dialog.getByRole("button", { name: "Close" }).click();
  ok(
    (await p.locator(".ap-live-imgview").count()) === 0,
    "14: Close shuts the viewer",
  );

  await p.click('button[aria-label="Select ' + TITLE + '"]');
  await p.getByRole("button", { name: "Preview", exact: true }).click();
  await p.waitForSelector(".ap-live-preview iframe");
  await p.waitForTimeout(500);
  // 7: the page is told to say its size; wait for it, then measure.
  await p
    .waitForFunction(() => document.querySelector(".ap-live-preview")?.getAttribute("data-page-height") === "2400", null, { timeout: 15000 })
    .catch(() => {});
  const measure = () =>
    p.evaluate(() => {
      const box = document.querySelector(".ap-live-preview");
      const scroll = box.querySelector(".ap-live-scroll");
      const f = box.querySelector("iframe");
      const view = scroll.getBoundingClientRect();
      const page = f.getBoundingClientRect();
      return {
        scale: Number(box.getAttribute("data-scale")),
        expected: scroll.clientWidth / 1280,
        pageH: Number(box.getAttribute("data-page-height")),
        pageW: Number(box.getAttribute("data-page-width")),
        pageView: Number(box.getAttribute("data-page-view")),
        frameH: parseFloat(f.style.height),
        scrollW: scroll.scrollWidth,
        clientW: scroll.clientWidth,
        edges: [Math.round(page.left), Math.round(page.right), Math.round(view.left), Math.round(view.right)],
      };
    });
  const fit = await measure();
  ok(Math.abs(fit.scale - fit.expected) < 0.001 && fit.scale < 1, "7: fit to width @1440: scale " + fit.scale + " = work area " + fit.clientW + " / 1280");
  ok(fit.scrollW <= fit.clientW + 1, "7: no horizontal scrollbar in the work area @1440: scrollWidth " + fit.scrollW + " <= clientWidth " + fit.clientW);
  ok(fit.edges[0] >= fit.edges[2] - 1 && fit.edges[1] <= fit.edges[3] + 1, "7: both page edges inside the work area @1440: page " + fit.edges[0] + ".." + fit.edges[1] + " within " + fit.edges[2] + ".." + fit.edges[3]);
  ok(fit.frameH >= fit.pageH && fit.pageW <= fit.pageView && fit.pageView === 1280, "7: the page never scrolls inside its frame: frame " + fit.frameH + " px tall for a " + fit.pageH + " px page, page scrollWidth " + fit.pageW + " <= its viewport " + fit.pageView);
  await p.screenshot({ path: process.env.PROOF_OUT ? process.env.PROOF_OUT + "/preview-fit-1440.png" : "/dev/null" });
  await p.getByRole("button", { name: "100 %", exact: true }).click();
  await p.waitForTimeout(300);
  const actual = await measure();
  ok(actual.scale === 1 && actual.scrollW >= 1280 && actual.scrollW > actual.clientW, "7: 100 % shows the page at its own size and scrolls sideways: scale " + actual.scale + ", scrollWidth " + actual.scrollW + " > " + actual.clientW);
  await p.screenshot({ path: process.env.PROOF_OUT ? process.env.PROOF_OUT + "/preview-100-1440.png" : "/dev/null" });
  await p.getByRole("button", { name: "Fit width", exact: true }).click();
  await p.waitForTimeout(300);
  ok(Math.abs((await measure()).scale - fit.expected) < 0.001, "7: Fit width again");

  // 13: twelve frames stay one row that scrolls sideways; the page keeps its height.
  const row = await p.$eval(".ap-live-pick", (r) => {
    const tops = new Set(
      [...r.children].map((c) => Math.round(c.getBoundingClientRect().top)),
    );
    const b = r.getBoundingClientRect();
    const on = r.querySelector('[aria-pressed="true"]').getBoundingClientRect();
    return {
      buttons: r.children.length,
      rows: tops.size,
      height: b.height,
      scrolls: r.scrollWidth > r.clientWidth,
      onVisible: on.left >= b.left - 1 && on.right <= b.right + 1,
    };
  });
  ok(
    row.buttons === 12 &&
      row.rows === 1 &&
      row.height < 56 &&
      row.scrolls &&
      row.onVisible,
    "13: picker with 12 frames is one row that scrolls: " + JSON.stringify(row),
  );
  await p.click(".ap-live-pick button:last-child");
  await p.waitForTimeout(300);
  const last = await p.$eval(".ap-live-pick", (r) => {
    const b = r.getBoundingClientRect();
    const on = r.querySelector('[aria-pressed="true"]').getBoundingClientRect();
    return {
      text: r.querySelector('[aria-pressed="true"]').textContent,
      visible: on.left >= b.left - 1 && on.right <= b.right + 1,
    };
  });
  ok(
    last.visible && /Stage 12/.test(last.text),
    "13: the last frame, once chosen, is in view: " + JSON.stringify(last),
  );
  await p.screenshot({
    path: process.env.PROOF_OUT
      ? process.env.PROOF_OUT + "/preview-1440.png"
      : "/dev/null",
  });
  [sw, iw] = await noSideways(p);
  ok(
    sw <= iw + 2,
    "preview @1440: no sideways scroll (" + sw + " <= " + iw + ")",
  );
  await ctx.close();
}

// ── 390x844: the single-frame viewer ──
{
  const ctx = await signedIn({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  const p = await ctx.newPage();
  watch(p);
  await p.goto(BASE + "/p/" + id + "/design", { waitUntil: "networkidle" });
  await p.locator("[data-frame] button.go").first().waitFor({ timeout: 15000 });
  ok(
    (await p.locator("[data-frame] button.go").count()) >= 12,
    "13 @390: twelve frames listed as rows (" +
      (await p.locator("[data-frame] button.go").count()) +
      "), no chip row: " +
      ((await p.locator(".ap-live-pick").count()) === 0),
  );
  // 14 @390: the uploaded images are listed under the frames too, with the same viewer.
  const phoneTiles = p.locator('.ap-live-images.in-list .ap-live-image[data-image^="before/"]');
  await phoneTiles.first().scrollIntoViewIfNeeded();
  await p.waitForFunction(() => [...document.querySelectorAll('.ap-live-images.in-list .ap-live-image[data-image^="before/"] img')].every((i) => i.complete && i.naturalWidth > 0), null, { timeout: 10000 }).catch(() => {});
  const phoneList = await p.$$eval('.ap-live-images.in-list .ap-live-image[data-image^="before/"]', (els) =>
    els.map((e) => {
      const r = e.getBoundingClientRect();
      return { path: e.getAttribute('data-image'), folder: e.querySelector('.fd')?.textContent, img: e.querySelector('img')?.naturalWidth, inside: r.left >= 0 && r.right <= innerWidth };
    }),
  );
  ok(phoneList.length === 2 && phoneList.every((t) => t.folder === 'before/' && t.img === 320 && t.inside), '14 @390: before/ images listed under the frames, inside the screen: ' + JSON.stringify(phoneList));
  let [psw, piw] = await noSideways(p);
  ok(psw <= piw + 2, '14 @390: list with images has no sideways scroll (' + psw + ' <= ' + piw + ')');
  await phoneTiles.first().click();
  const phoneDialog = p.locator('[role="dialog"][aria-label="Image before/review-board.png"]');
  await phoneDialog.waitFor();
  const phoneView = await phoneDialog.evaluate((d) => {
    const r = d.getBoundingClientRect();
    const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return { path: d.querySelector('code')?.textContent, inside: r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight, onTop: d.contains(top), img: d.querySelector('.bd img')?.naturalWidth };
  });
  ok(phoneView.path === 'before/review-board.png' && phoneView.inside && phoneView.onTop && phoneView.img === 320, '14 @390: the image opens whole with its path: ' + JSON.stringify(phoneView));
  await p.waitForTimeout(300);
  await p.screenshot({ path: process.env.PROOF_OUT ? process.env.PROOF_OUT + '/image-390.png' : '/dev/null' });
  [psw, piw] = await noSideways(p);
  ok(psw <= piw + 2, '14 @390: viewer has no sideways scroll (' + psw + ' <= ' + piw + ')');
  await phoneDialog.getByRole('button', { name: 'Close' }).click();
  await p.evaluate(() => scrollTo(0, 0));
  const row = p.locator('[data-frame="01-planning.html"] button.go').first();
  await row.waitFor({ timeout: 15000 });
  const rowText = await row.textContent();
  ok(
    rowText?.includes(TITLE),
    '9 @390: the frame row is named by <title>: "' + rowText?.trim() + '"',
  );
  await row.click();
  await p.waitForTimeout(800);
  await p
    .waitForFunction(() => document.querySelector(".mod-pvw")?.getAttribute("data-page-height") === "2400", null, { timeout: 15000 })
    .catch(() => {});
  const view = await p.evaluate(() => {
    const box = document.querySelector(".mod-pvw");
    const r = box.getBoundingClientRect();
    const f = box.querySelector("iframe").getBoundingClientRect();
    return { scale: Number(box.getAttribute("data-scale")), expected: box.clientWidth / 1280, pageH: Number(box.getAttribute("data-page-height")), boxH: Math.round(r.height), edges: [Math.round(f.left), Math.round(f.right), innerWidth] };
  });
  ok(Math.abs(view.scale - view.expected) < 0.001 && view.edges[0] >= -1 && view.edges[1] <= view.edges[2] + 1, "7 @390: fit to width: scale " + view.scale + ", page " + view.edges[0] + ".." + view.edges[1] + " within 0.." + view.edges[2]);
  ok(view.pageH === 2400 && Math.abs(view.boxH - Math.round(2400 * view.scale)) <= 1, "7 @390: the viewer is as tall as the page (" + view.boxH + " px = 2400 x " + view.scale + "), no scroll inside it");
  await p.screenshot({
    path: process.env.PROOF_OUT
      ? process.env.PROOF_OUT + "/preview-390.png"
      : "/dev/null",
  });
  const [sw, iw] = await noSideways(p);
  ok(
    sw <= iw + 2,
    "viewer @390: no sideways scroll (" + sw + " <= " + iw + ")",
  );
  await ctx.close();
}

await browser.close();
ok(
  errs.length === 0,
  "0 page errors and 0 console errors" +
    (errs.length ? ": " + errs.slice(0, 5).join(" | ") : ""),
);
console.log(fails ? fails + " FAILED" : "ALL PASS");
console.log("seeded project " + id + " (delete it after a run on a shared server)");
process.exit(fails ? 1 : 0);
