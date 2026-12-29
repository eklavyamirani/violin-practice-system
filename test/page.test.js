// index.html is one script: a second function with the same name silently replaces the first.
const fs = require("fs"), path = require("path");
const page = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
const names = [...page.matchAll(/^(?:async )?function\*? (\w+)/gm)].map((m) => m[1]);
const twice = [...new Set(names.filter((n, i) => names.indexOf(n) !== i))];
if (!names.length || twice.length) { console.error(`FAIL functions declared twice in index.html: ${twice.join(", ") || "none found at all"}`); process.exit(1); }
console.log(`ok   ${names.length} functions in index.html, each declared once`);
