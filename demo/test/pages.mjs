// Run: npm --prefix demo ci; npm --prefix mcp ci; node demo/test/pages.mjs [--engine webkit] [--shots <dir>]
// Pages of sheet music, end to end, with the platform's real storage server (demo/test/devices.mjs has the setup):
//  1. A photo added to a piece: smaller, upright, without what the camera wrote into it; it's on the server and the other device.
//  2. A marked copy added on the other device: opening the pages here finds it.
//  3. Claude can't get at the pages: its sign-in is refused by the storage.
//  4. Turning pages, a closer look, Escape; no run starts behind an open page.
//  5. Deleted on one device: gone on the other and from the server. A piece takes its pages with it.
//  6. Offline and signed out; what isn't a picture; someone else sees none of it.
import fs from "node:fs";
import path from "node:path";
import { setUp } from "./devices.mjs";

const args = process.argv.slice(2), opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; };
const SHOTS = opt("--shots"), engine = opt("--engine") || "chromium";
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
const { tmp, DIR, wav, check, failed, world, srv, idp, device: open, audioFiles, close } = await setUp("pages", { engine });
const QUIET = wav("quiet", [{ midi: 69, cents: 0, sec: 1 }]);
const note = (n) => ({ note: n, string: "A", ...(n === "A4" ? { finger: 0 } : { finger: 1, position: 1 }) });
const PIECE = (title, n) => JSON.stringify({ format: "fingerboard-coach/piece@1", title, composer: "Nobody", passages: [{ title: "Opening", bars: "1–2", drills: [{ title: `${title} · bars 1–2`, key: "D major", notes: [note("A4"), note(n)] }] }] });

async function device(sub, o) {
  const page = await open(sub, QUIET, o);
  page.setDefaultTimeout(10000);
  page.pages = async (work) => { if (await page.isVisible("#pages")) await page.click('[data-pg="close"]'); await page.click('.tabs button[data-tab="practice"]'); if (work) await page.evaluate((t) => openWork(DB.works.find((w) => w.title === t)), work); await page.click('#workInfo [data-w="pages"]'); };
  page.list = () => page.evaluate(() => Pages.list().map((x) => ({ ...x, piece: (DB.works.find((w) => String(w.id) === x.work) || {}).title })));
  page.at = () => page.evaluate(() => [$("#pgTitle").textContent, $("#pgName").textContent, $("#pgAt").textContent, $("#pgNote").textContent]);
  page.shown = async (w) => { await page.waitForFunction((w) => { const i = $("#pgBox img"); return i && i.complete && i.naturalWidth && (!w || i.naturalWidth === w); }, w); return page.evaluate(() => { // where the red corner is, and what size the picture has
    const i = $("#pgBox img"), c = document.createElement("canvas"); c.width = i.naturalWidth; c.height = i.naturalHeight;
    const g = c.getContext("2d"); g.drawImage(i, 0, 0);
    const red = (x, y) => { const p = g.getImageData(x, y, 1, 1).data; return p[0] > 180 && p[1] < 90; };
    return { w: c.width, h: c.height, corner: red(20, 20) ? "top left" : red(c.width - 20, 20) ? "top right" : red(20, c.height - 20) ? "bottom left" : "none", wide: i.getBoundingClientRect().width / $("#pgBox").clientWidth };
  }); };
  page.shot = async (name) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${engine}-${name}.png`) }); };
  return page;
}

// Made-up sheet music as a picture: staves with random dots, a red corner at the top left, and Claude's rings if asked
const draw = async (page, { w, h, rings = false, type = "image/jpeg" }) => Buffer.from(await page.evaluate(async ({ w, h, rings, type }) => {
  const c = document.createElement("canvas"), g = c.getContext("2d"), u = w / 100;
  c.width = w; c.height = h;
  g.fillStyle = "#fbf8ee"; g.fillRect(0, 0, w, h); g.fillStyle = "#d22"; g.fillRect(0, 0, 6 * u, 6 * u);
  g.fillStyle = g.strokeStyle = "#222"; g.lineWidth = u / 6; g.font = `${4 * u}px serif`; g.fillText("Made-up March", 34 * u, 10 * u);
  for (let y = 18; y < (100 * h) / w - 12; y += 16) {
    for (let k = 0; k < 5; k++) { g.beginPath(); g.moveTo(6 * u, (y + k * 1.6) * u); g.lineTo(94 * u, (y + k * 1.6) * u); g.stroke(); }
    for (let x = 10; x < 92; x += 5) { const v = y + ((x * 7 + y * 3) % 9) * 0.8; g.beginPath(); g.ellipse(x * u, v * u, 1.1 * u, 0.8 * u, -0.3, 0, 7); g.fill(); g.fillRect((x + 0.9) * u, (v - 5) * u, u / 4, 5 * u); }
  }
  if (rings) { g.strokeStyle = "#06c"; g.fillStyle = "#06c"; g.lineWidth = u / 2; for (const [x, y] of [[30, 20], [65, 52]]) { g.beginPath(); g.ellipse(x * u, y * u, 9 * u, 6 * u, 0, 0, 7); g.stroke(); } g.fillText("shift: arm first", 40 * u, 32 * u); }
  return [...new Uint8Array(await (await new Promise((r) => c.toBlob(r, type, 0.9))).arrayBuffer())];
}, { w, h, rings, type }));
// As a camera writes it: turned on its side (orientation 6: the top is on the right), with a place in it
function asCamera(jpeg) {
  const t = Buffer.alloc(26 + 24), PLACE = "MADE-UP PLACE 12.345"; // a TIFF header with one entry, then the text
  t.write("II*\0", 0, "latin1"); t.writeUInt32LE(8, 4); t.writeUInt16LE(1, 8); t.writeUInt16LE(0x0112, 10); t.writeUInt16LE(3, 12); t.writeUInt32LE(1, 14); t.writeUInt16LE(6, 18); t.write(PLACE, 26, "latin1");
  const exif = Buffer.concat([Buffer.from("Exif\0\0", "latin1"), t]), head = Buffer.from([0xff, 0xe1, 0, 0]);
  head.writeUInt16BE(exif.length + 2, 2);
  return Buffer.concat([jpeg.subarray(0, 2), head, exif, jpeg.subarray(2)]);
}
const stored = () => audioFiles("pages");

try {
  const ipad = await device("me");
  await ipad.evaluate((t) => { for (const x of t) addWork(x); }, [PIECE("Made-up Waltz", "B4"), PIECE("Made-up March", "B4")]);
  await ipad.sync();
  const mac = await device("me");
  await mac.sync();

  // 1
  await ipad.pages("Made-up March");
  check("1. no pages yet: it says what to do", /No pages yet/.test(await ipad.innerText("#pgBox")) && !(await ipad.isVisible('[data-pg="del"]')));
  const photo = asCamera(await draw(ipad, { w: 4032, h: 3024 }));
  await ipad.setInputFiles("#pgFile", { name: "IMG_1.jpg", mimeType: "image/jpeg", buffer: photo });
  const a = await ipad.shown();
  check("1. the photo is there, upright and smaller", a.w === 1800 && a.h === 2400 && a.corner === "top right", a);
  await ipad.sync();
  const [one] = await ipad.list();
  check("1. it's on the server", stored().join() === String(one.id), stored());
  const kept = fs.readFileSync(path.join(DIR, fs.readdirSync(DIR, { recursive: true }).find((f) => f.endsWith(".data") && f.includes(`${one.id}`))));
  check("1. without what the camera wrote into it", photo.includes("MADE-UP PLACE") && !kept.includes("MADE-UP PLACE"));
  if (kept.includes("Exif")) console.log(`     (this browser writes a header of its own: ${JSON.stringify(kept.subarray(0, kept.indexOf(Buffer.from([0xff, 0xdb]))).toString("latin1").replace(/[^ -~]+/g, " "))})`);
  check("1. and it says so", /also on the server/.test((await ipad.at())[3]), await ipad.at());
  await mac.sync();
  await mac.pages("Made-up March");
  check("1. the other device has it", JSON.stringify([await mac.list(), await mac.shown()]) === JSON.stringify([await ipad.list(), a]), await mac.list());

  // 2
  const marked = await draw(ipad, { w: 1500, h: 2000, rings: true });
  await ipad.click('[data-pg="close"]');
  await mac.setInputFiles("#pgFile", { name: "from the chat.png", mimeType: "image/png", buffer: await draw(ipad, { w: 1500, h: 2000, rings: true, type: "image/png" }) });
  await mac.waitForFunction(() => Pages.list().length === 2);
  await mac.sync();
  check("2. the marked copy is on the server", stored().length === 2, stored());
  await ipad.pages("Made-up March"); // no sync asked for: opening the pages looks for new ones
  await ipad.waitForFunction(() => Pages.list().length === 2);
  check("2. the piece says how many pages it has", (await ipad.textContent('#workInfo [data-w="pages"]')) === "Pages (2)");
  await ipad.click('[data-pg="next"]');
  await ipad.waitForFunction(() => $("#pgAt").textContent === "2 of 2");
  const b = await ipad.shown(1500);
  check("2. and shows it, with the day it was added", b.w === 1500 && b.h === 2000 && b.corner === "top left" && /^Added .*\d/.test((await ipad.at())[1]), [b, await ipad.at()]);
  await ipad.shot("2-marked-copy");

  // 3
  const token = { Authorization: `Bearer ${await idp.token({ sub: "me", aud: `${srv.url}mcp` })}` }, page = await idp.token({ sub: "me", aud: "violin" });
  const tries = await Promise.all([["GET", "files"], ["GET", `files/pages/${one.id}`], ["PUT", "files/pages/1?t=1"], ["DELETE", `files/pages/${one.id}?t=${Date.now() + 1e6}`]].map(([method, p]) => fetch(srv.url + p, { method, headers: { ...token, ...(method === "PUT" ? { "Content-Type": "image/jpeg" } : {}) }, ...(method === "PUT" ? { body: marked } : {}) }).then((r) => r.status)));
  check("3. the storage refuses Claude: list, open, add, delete", tries.join() === "401,401,401,401", tries);
  check("3. (and takes the app's own sign-in)", (await fetch(`${srv.url}files/pages/${one.id}`, { headers: { Authorization: `Bearer ${page}` } })).status === 200);

  // 4
  await ipad.click('[data-pg="big"]');
  const big = await ipad.shown();
  check("4. larger: twice the width, to scroll in", big.wide > 1.8 && (await ipad.evaluate(() => $("#pgBox").scrollHeight > $("#pgBox").clientHeight * 1.5)), big);
  await ipad.shot("4-larger");
  await ipad.keyboard.press("ArrowLeft");
  await ipad.waitForFunction(() => $("#pgAt").textContent === "1 of 2");
  await ipad.keyboard.press("Space");
  await ipad.evaluate(() => { DB.settings.handsFree = true; });
  check("4. no run starts behind it", await ipad.evaluate(() => !run && hfCands() === null));
  await ipad.keyboard.press("Escape");
  check("4. Escape closes it", !(await ipad.isVisible("#pages")));

  // 5
  await ipad.pages("Made-up March");
  await ipad.click('[data-pg="del"]');
  await ipad.waitForFunction(() => Pages.list().length === 1);
  check("5. it asked first, and shows the next page", /on your other devices/.test(ipad.asked) && (await ipad.shown(1500)).w === 1500, [ipad.asked, await ipad.at()]);
  await ipad.sync(); await mac.sync();
  check("5. deleted on the server and the other device", stored().length === 1 && (await mac.list()).length === 1, [stored(), await mac.list()]);
  await mac.evaluate(() => { if (pg) closePages(); });
  await mac.click('.tabs button[data-tab="drills"]');
  await mac.click('#workList .drow:has-text("Made-up March") [data-act="del"]');
  check("5. deleting the piece says that its page goes", /with 1 page of sheet music\?/.test(mac.asked), mac.asked);
  await mac.sync(); await ipad.sync();
  check("5. gone everywhere, and an open page closes", stored().length === 0 && !(await ipad.list()).length && !(await mac.list()).length && !(await ipad.isVisible("#pages")), [stored(), await ipad.list()]);

  // 6
  await ipad.pages("Made-up Waltz");
  await ipad.setInputFiles("#pgFile", [{ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("not a picture") }, { name: "scan.png", mimeType: "image/png", buffer: await draw(ipad, { w: 900, h: 1200, type: "image/png" }) }]);
  await ipad.waitForFunction(() => Pages.list().length === 1);
  await ipad.waitForFunction(() => /notes\.txt/.test($("#pgNote").textContent));
  check("6. what isn't a picture is refused by name, the rest is added", (await ipad.shown()).w === 900, await ipad.at());
  await ipad.sync();
  await ipad.context().setOffline(true);
  await ipad.pages("Made-up Waltz");
  check("6. offline, it's there", (await ipad.shown()).w === 900);
  await ipad.context().setOffline(false);
  await ipad.waitForTimeout(300); await ipad.sync();
  ipad.leaving = true; await ipad.reload(); ipad.leaving = false; await ipad.waitForFunction(() => typeof Pages === "object" && Pages.list().length === 1);
  check("6. and after a reload", true);
  const other = await device("someone");
  await other.sync();
  check("6. someone else sees none of it", !(await other.list()).length && !(await other.evaluate(() => DB.works.length)));
  const out = await device(null);
  await out.evaluate((t) => addWork(t), PIECE("Made-up March", "B4"));
  await out.pages();
  await out.setInputFiles("#pgFile", { name: "a.jpg", mimeType: "image/jpeg", buffer: marked });
  await out.shown();
  check("6. signed out: on this device only, and it says so", /Pages are on this device only/.test((await out.at())[3]) && stored().length === 1, [await out.at(), stored()]);
  await out.shot("6-signed-out");
} catch (e) { check("the test ran to its end", false, e.stack); }
await close();
console.log(failed() ? `\n${failed()} failed` : "\nall passed");
process.exit(failed() ? 1 : 0);
