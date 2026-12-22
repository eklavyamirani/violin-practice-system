// Music search for Claude: works and their files on IMSLP (imslp.org), the free score library (DECISIONS.md, 2026-12-21).
// Only IMSLP's public api.php is called, on a fixed host, slowly and with a short cache; only the search words leave this
// server. It lists files with each one's copyright tag and never downloads one: robots.txt keeps the files from robots, and
// whether a file may be downloaded depends on the player's country, which is theirs to judge on the page.
const HOST = "https://imslp.org", MAX_BYTES = 6 * 1024 * 1024, GAP_MS = 2000, KEEP_MS = 3600000, KEEP = 40;
const cut = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
const plain = (html) => html.replace(/<[^>]*>/g, "").replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, e) => (e[0] === "#" ? String.fromCodePoint(Math.min(0x10ffff, e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : +e.slice(1)) || 32) : ENT[e] ?? m)).replace(/\s+/g, " ").trim();
export const pageUrl = (title) => `${HOST}/wiki/${encodeURIComponent(title.replace(/ /g, "_")).replace(/%2C/g, ",").replace(/%3A/g, ":")}`;

export class SearchError extends Error {}

// The rendered page → { about, files }. The tags are only in the rendered page: the page's own source says "Public Domain"
// for files that IMSLP marks as still protected in the United States.
export function readWork(html) {
  const about = {};
  const info = html.slice(Math.max(0, html.search(/class="[^"]*wi_body/)));
  for (const [, h, v] of (html.includes("wi_body") ? info.slice(0, 20000) : "").matchAll(/<tr>\s*<th[^>]*>([\s\S]*?)<\/th>\s*<td[^>]*>([\s\S]*?)<\/td>/g)) {
    const k = plain(h.replace(/<span class="ms555">[\s\S]*?<\/span>/g, "")), text = cut(plain(v.replace(/<br\s*\/?>/g, " ")), 300);
    const to = { "Work Title": "title", "Alternative Title": "alternativeTitle", Composer: "composer", "Opus/Catalogue Number": "opus", Key: "key", "Movements/Sections": "movements", "First Publication": "firstPublished", "Average Duration": "duration", Instrumentation: "instrumentation", "Extra Information": "extra" }[k];
    if (to && text && !about[to]) about[to] = text;
  }
  // Files come in blocks that share one Copyright row, which follows them
  const files = []; let open = [];
  for (const m of html.matchAll(/<div id="IMSLP(\d+)"([\s\S]*?)(?=<div id="IMSLP\d+"|$)/g)) {
    const [, id, body] = m;
    const f = {
      id: `#${id}`, what: cut(plain((/title="Download this file">([\s\S]*?)<\/a>/.exec(body) || [])[1] || ""), 160),
      format: ((/\/wiki\/File:[^"]*\.(\w{2,8})"/.exec(body) || [])[1] || "").toLowerCase() || null,
      size: (/<\/a>\s*-\s*([\d.]+MB(?:, \d+ pp\.)?)/.exec(body) || [])[1] || null,
    };
    files.push(f); open.push(f);
    const row = (name) => { const r = new RegExp(`<th[^>]*>\\s*(?:<span[^>]*>)?${name}[\\s\\S]*?</th>\\s*<td[^>]*>([\\s\\S]*?)</td>`).exec(body); return r ? cut(plain(r[1].replace(/<small>[\s\S]*?<\/small>/g, "")), 200) : null; };
    const right = row("Copyright");
    if (right) { const by = row("Pub"); for (const x of open) { x.copyright = right; if (by) x.edition = by; } open = []; }
  }
  for (const f of files) {
    if (!f.copyright) f.copyright = "not shown: check the page";
    if (/Non-PD US/i.test(f.copyright)) f.unitedStates = "IMSLP marks this file as probably still protected by copyright in the United States";
  }
  return { about, files };
}

export function musicSearch({ fetch = globalThis.fetch, now = Date.now, wait = (ms) => new Promise((ok) => setTimeout(ok, ms)) } = {}) {
  const cache = new Map();
  let line = Promise.resolve(), last = -Infinity, queued = 0;
  async function get(params) {
    const url = `${HOST}/api.php?${new URLSearchParams({ ...params, format: "json" })}`;
    let r;
    try {
      r = await fetch(url, { headers: { "User-Agent": "fingerboard-coach-music-search/1.0", Accept: "application/json" }, redirect: "error", signal: AbortSignal.timeout(20000) });
    } catch { throw new SearchError("IMSLP didn't answer. Try again in a minute, or open imslp.org."); }
    if (!r.ok) throw new SearchError(`IMSLP answered with an error (${r.status}). Try again later, or open imslp.org.`);
    const parts = []; let size = 0;
    for await (const c of r.body) { size += c.length; if (size > MAX_BYTES) throw new SearchError("That page is too large to read here. Open it on imslp.org."); parts.push(c); }
    try { return JSON.parse(Buffer.concat(parts).toString("utf8")); } catch { throw new SearchError("IMSLP's answer couldn't be read. Open imslp.org instead."); }
  }
  // One request at a time, two seconds apart, as IMSLP's robots.txt asks
  function ask(params) {
    const key = JSON.stringify(params), hit = cache.get(key);
    if (hit && now() - hit.t < KEEP_MS) return Promise.resolve(hit.v);
    if (queued >= 5) return Promise.reject(new SearchError("Too many searches at once. Try again in a few seconds."));
    queued++;
    const p = line.then(async () => {
      const gap = last + GAP_MS - now();
      if (gap > 0) await wait(gap);
      last = now();
      return get(params);
    }).then((v) => { cache.delete(key); cache.set(key, { t: now(), v }); if (cache.size > KEEP) cache.delete(cache.keys().next().value); return v; }).finally(() => { queued--; });
    line = p.catch(() => {});
    return p;
  }

  return {
    async search(query, limit = 8) {
      const j = await ask({ action: "query", list: "search", srsearch: query, srlimit: "20" });
      const works = ((j.query && j.query.search) || []).filter((x) => x.ns === 0 && !/^#REDIRECT/i.test(x.snippet || "")).slice(0, limit)
        .map((x) => ({ page: String(x.title), url: pageUrl(String(x.title)) }));
      return {
        query, works,
        next: works.length ? "Call find_music with one of these as page to see its files, their formats and their copyright tags."
          : "Nothing found. IMSLP needs the composer's own spelling, accents included (Küchler, Dvořák, Fauré), and matches whole words: try that, or fewer words.",
      };
    },
    async work(page) {
      const j = await ask({ action: "parse", prop: "text", page, redirects: "1" });
      const html = j.parse && j.parse.text && j.parse.text["*"];
      if (!html) return { page, found: false, next: "No such page. Search first and use a page name exactly as it comes back." };
      const title = String(j.parse.title || page), { about, files } = readWork(html), us = files.filter((f) => f.unitedStates).length;
      return {
        page: title, found: true, url: pageUrl(title), about, files: files.slice(0, 60), ...(files.length > 60 ? { moreFiles: files.length - 60 } : {}),
        copyright: `${us ? `${us} of ${files.length} files are tagged Non-PD US: tell the player so plainly before anything else. ` : ""}Each file's tag is IMSLP's view, and copyright depends on the country. Whether to download one is the player's decision, made on the page. Don't download files for them.`,
        next: "Give the player the page's link. If they have or may download the music: a MusicXML (.musicxml, .mxl) or MIDI file opens in the app (My drills → Add a piece); a PDF they attach to this chat, and you read it and call add_piece. If they own a printed copy, a photo or scan of that works the same way. Never write the notes from memory.",
      };
    },
  };
}
