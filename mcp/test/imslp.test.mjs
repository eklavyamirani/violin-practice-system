// The IMSLP search against a stand-in for its API: what is asked, how fast, and what comes back. The page below is made up
// in the shape of a real one.
import test from "node:test";
import assert from "node:assert/strict";
import { musicSearch, readWork, pageUrl } from "../imslp.mjs";

const file = (id, what, ext, rows = "") => `<div id="IMSLP${id}" class="we_file_first"><p><b><a href="https://imslp.org/wiki/Special:ImagefromIndex/${id}"><span title="Download this file"><span class="x">&#160;</span>${what}</span></a></b><br />
<a href="/wiki/File:Some_name.${ext}" title="File:Some name.${ext}">#${id}</a> - 0.24MB, 4 pp. <span>x</span></p></div>${rows}`;
const rows = (c) => `<table><tr><th><span class="mh555">Pub</span>lisher. Info.</th><td>Anytown: A Press, 1937.</td></tr><tr>
<th>Copyright
</th><td><a href="/x">${c}</a>&#160;<small>[tag]</small></td></tr></table>`;
const PAGE = `${file(1, "Complete Score", "pdf")}${file(2, "Violin Part &amp; bowings", "pdf", rows(`Public Domain</a>&#160;- <b><span style="color:red">Non-PD US</span></b><a>`))}${file(3, "Typeset", "mxl", rows("Creative Commons Attribution 4.0"))}${file(4, "Odd one", "pdf")}
<div class="wi_body"><table><tr><th class="wi_head">Work Title
</th><td>A Little Concertino</td></tr><tr><th>Key
</th><td>D major</td></tr></table></div>`;

const reply = (v, ok = true, status = 200) => ({ ok, status, body: [Buffer.from(typeof v === "string" ? v : JSON.stringify(v))] });
function stub(answer) {
  const asked = []; let t = 0; const waits = [];
  const m = musicSearch({ fetch: async (url, o) => { asked.push({ url: new URL(url), o }); return answer(new URL(url)); }, now: () => t, wait: async (ms) => { waits.push(ms); t += ms; } });
  return { m, asked, waits };
}
const SEARCH = { query: { search: [{ ns: 0, title: "Concertino, Op.1 (Müller, A.)", snippet: "x" }, { ns: 0, title: "Old name", snippet: "#REDIRECT [[x]]" }, { ns: 2, title: "User:x", snippet: "" }] } };

test("files get the copyright tag of their block, and a US warning where IMSLP has one", () => {
  const { about, files } = readWork(PAGE);
  assert.deepEqual(about, { title: "A Little Concertino", key: "D major" });
  assert.deepEqual(files.map((f) => f.format), ["pdf", "pdf", "mxl", "pdf"]);
  assert.equal(files[1].what, "Violin Part & bowings");
  assert.match(files[0].copyright, /Public Domain.*Non-PD US/);
  assert.ok(files[0].unitedStates && files[1].unitedStates && !files[2].unitedStates);
  assert.equal(files[3].copyright, "not shown: check the page", "never guessed");
});

test("search: works only, from the fixed host, with nothing about the player", async () => {
  const { m, asked } = stub(() => reply(SEARCH));
  const r = await m.search("Müller Concertino");
  assert.deepEqual(r.works, [{ page: "Concertino, Op.1 (Müller, A.)", url: "https://imslp.org/wiki/Concertino,_Op.1_(M%C3%BCller,_A.)" }]);
  assert.equal(asked[0].url.origin + asked[0].url.pathname, "https://imslp.org/api.php");
  assert.deepEqual(Object.keys(asked[0].o.headers).sort(), ["Accept", "User-Agent"]);
  assert.equal(asked[0].o.redirect, "error");
});

test("a work: its files and what to do next, never a download", async () => {
  const { m, asked } = stub(() => reply({ parse: { title: "Concertino", text: { "*": PAGE } } }));
  const r = await m.work("Concertino");
  assert.equal(r.files.length, 4);
  assert.match(r.copyright, /^2 of 4 files are tagged Non-PD US/);
  assert.ok(!/ImagefromIndex|\/images\//.test(JSON.stringify(r)));
  assert.ok(asked.every((a) => a.url.pathname === "/api.php"));
  const none = await stub(() => reply({ error: { code: "missingtitle" } })).m.work("Nope");
  assert.equal(none.found, false);
});

test("two seconds apart, and the same question is asked once", async () => {
  const { m, asked, waits } = stub(() => reply(SEARCH));
  await Promise.all([m.search("a b"), m.search("c d")]);
  await m.search("a b");
  assert.equal(asked.length, 2);
  assert.deepEqual(waits, [2000]);
});

test("nothing found, an error, and nonsense all say what to do", async () => {
  assert.match((await stub(() => reply({ query: { search: [] } })).m.search("Kuchler")).next, /accents included/);
  await assert.rejects(stub(() => reply("", false, 503)).m.search("x y"), /error \(503\)/);
  await assert.rejects(stub(() => reply("<html>")).m.search("x y"), /couldn't be read/);
  await assert.rejects(stub(() => { throw new Error("ECONNREFUSED 10.0.0.1"); }).m.search("x y"), (e) => /didn't answer/.test(e.message) && !/10\.0/.test(e.message));
});

test("page links keep commas readable and escape the rest", () => {
  assert.equal(pageUrl('A "b" (C, D)'), "https://imslp.org/wiki/A_%22b%22_(C,_D)");
});
