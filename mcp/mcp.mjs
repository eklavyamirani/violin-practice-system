// The MCP server's tools (DECISIONS.md, 2026-12-12). Each call reads the caller's synced progress
// afresh and answers from it with the app's own logic (tools.mjs). All are read-only but
// add_drills, add_piece and set_practice_plan, which save what the app's own imports would.
// find_music looks at IMSLP, not at the player's progress (imslp.mjs).
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import * as T from "./tools.mjs";
import { musicSearch, SearchError } from "./imslp.mjs";

const READ = { readOnlyHint: true, idempotentHint: true, openWorldHint: false };
const WRITE = { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false };
const OUTSIDE = { readOnlyHint: true, idempotentHint: true, openWorldHint: true };
const MAX_TEXT = 400000;
const json = (v) => ({ content: [{ type: "text", text: JSON.stringify(v) }] });

// loadDoc(): the caller's progress document (or null); updateDoc(change): runs change(doc) ->
// { doc, result } on the latest document, saves doc and returns result; now(): the time in ms;
// music: the IMSLP search, one for the process so its cache and its pace are shared
const sharedMusic = musicSearch();
export function buildServer({ loadDoc, updateDoc, now = Date.now, music = sharedMusic }) {
  const server = new McpServer(
    { name: "fingerboard-coach", version: "1.0.0" },
    { instructions: "The player's violin practice from the Fingerboard Coach app: drill runs scored note by note, the app's coach notes, the piece they're learning, imported drills, piece recordings, the practice plan and ear training. Start with get_overview. Intonation is in cents (+ sharp, − flat) where the finger first landed. To give the player a drill, write it in the drill format from get_formats and add it with add_drills; it shows in My drills on their devices after the next sync. A piece the player is learning is their home view: get_my_pieces shows where each passage stands, and add_piece adds one, cut into passages in order, from music you can read in this chat. find_music looks a piece up on IMSLP when they have no copy. set_practice_plan loads a plan written in the plan format. When they ask what to practise, start from the piece: one passage, one spot in it, then the passage again. Encourage by what changed, never by what was missed. Times are the player's local time." },
  );
  const tool = (name, description, inputSchema, run) =>
    server.registerTool(name, { description, inputSchema, annotations: READ }, async (args) => json(run(await loadDoc(), args || {}, now())));

  tool("get_overview",
    "What the app has for the player: last practice, practice days and streak, how much history is kept, the plan, the latest piece and ear training. Call this first.",
    {}, (doc, a, t) => T.overview(doc, t));

  tool("get_recent_sessions",
    "Recent practice sessions, newest first: each run with its drill, mode, score, average miss in cents and the app's coach notes.",
    { limit: z.number().int().min(1).max(50).optional().describe("How many sessions (default 10)") },
    (doc, a) => T.recentSessions(doc, a));

  tool("get_practice_log",
    "The app's practice log for Claude across every drill: overview with an earlier/later trend, patterns (after shifts, by finger, position and string, direction, after accidentals), the worst spots, common wrong notes, timing, fixes, and before/after for each imported drill. Use it to find habits and check whether drills helped.",
    {
      range: z.enum(["session", "today", "3", "7", "14", "30", "all"]).optional().describe("session = the latest session; 3–30 = days; all = everything kept (90 days). Default 7."),
      detail: z.boolean().optional().describe("Include every run's landings note by note (large). Default: only for session and today."),
    },
    (doc, a, t) => T.practiceLog(doc, { ...a, now: t }));

  tool("get_coach_notes",
    "The app's coach notes from drill runs and piece recordings over the last N days, newest first, optionally for one drill or piece.",
    {
      days: z.number().int().min(1).max(90).optional().describe("Default 14"),
      drill: z.string().max(120).optional().describe("Part of a drill's or piece's name"),
    },
    (doc, a, t) => T.coachNotes(doc, { ...a, now: t }));

  tool("list_drills",
    "The player's drills: those imported into My drills (from Claude or a drill pack) with goal, medal, runs and last result, and built-in drills that have a kept report.",
    {}, (doc) => T.listDrills(doc));

  tool("get_drill_report",
    "One drill's report, as the app's Copy report gives it: the drill itself, its last 5 runs note by note (cents, shifts, wrong notes, timing) with coach notes, and each note's trend across all practice.",
    { drill: z.string().min(1).max(120).describe("The drill's title or name, as list_drills shows it") },
    (doc, a) => T.drillReport(doc, a));

  tool("get_formats",
    "The app's drill, piece and practice plan formats, to write one for add_drills, add_piece or set_practice_plan.",
    {}, () => T.formats());

  tool("get_my_pieces",
    "The pieces the player is learning, passage by passage in order: clean, being worked on or new, the tempo each is clean at, its drills with medals and last practice, and which passage comes next. (Recordings of whole performances are in get_piece_reports.)",
    { title: z.string().max(120).optional().describe("Part of the piece's title") },
    (doc, a, t) => T.myPieces(doc, { ...a, now: t }));

  tool("get_piece_reports",
    "Reports of recorded pieces (the Piece tab): intonation and timing summary, consistently sharp or flat notes, moments worth hearing again, coach notes, and earlier performances of the same piece.",
    {
      title: z.string().max(120).optional().describe("Part of the piece's title"),
      limit: z.number().int().min(1).max(10).optional().describe("Default 3"),
      notes: z.boolean().optional().describe("Include every note of the recording (large). Default false."),
    },
    (doc, a) => T.pieceReports(doc, a));

  tool("get_practice_plan",
    "The current practice plan: its sessions and steps, today's session, the calendar of the last and next 7 days, the streak, and minutes practised per step over the last 4 weeks.",
    {}, (doc, a, t) => T.practicePlan(doc, { now: t }));

  tool("get_ear_training",
    "Ear training progress: Flat or sharp (how small a mistuning the player hears, by stage and scale degree) and Which string (telling strings apart from recordings of their own violin), with recent answers.",
    { recent: z.number().int().min(0).max(300).optional().describe("How many recent answers (default 30)") },
    (doc, a) => T.earTraining(doc, a));

  tool("get_note_history",
    "The history of one note across every drill: by day, by fingering and overall (average cents, in-tune rate, wrong notes first).",
    {
      note: z.string().min(2).max(5).describe("Like F#4, Bb3 or C6"),
      string: z.enum(["G", "D", "A", "E"]).optional(),
      days: z.number().int().min(1).max(90).optional().describe("Default 90"),
    },
    (doc, a, t) => T.noteHistory(doc, { ...a, now: t }));

  const write = (name, description, text, change) =>
    server.registerTool(name, { description, inputSchema: { text: z.string().min(2).max(MAX_TEXT).describe(text) }, annotations: WRITE }, async (args) => {
      const r = await updateDoc((doc) => change(doc, args, now()));
      return { ...json(r), ...(r.errors && r.errors.length ? { isError: true } : {}) };
    });

  write("add_drills",
    "Add drills to the player's My drills, exactly as the app's My drills → Import does: the text is validated with the app's own check (any error: nothing is added), and a drill with the same title as one already there replaces it (its runs and medals stay). Write drills in the format from get_formats. They appear on the player's devices at the next sync.",
    "One drill, a list of drills, or {\"drills\": [...]}, as JSON in the drill format (the same text the player would paste into Import)", T.addDrills);

  write("add_piece",
    "Add a piece the player is learning, as passages in order with their drills, in the piece format from get_formats. It becomes their home view. Any error: nothing is added. The same title and composer replaces the piece; medals stay. Write only notes you can read from music the player shared in this chat (a PDF, a photo, a score file), never from memory, and show them your reading of any unclear bar before you add it.",
    "The piece as JSON in the piece format", T.addPiece);

  write("set_practice_plan",
    "Load a practice plan, in the plan format from get_formats, exactly as the app's Plan tab → Import does. It REPLACES the current plan (get_practice_plan shows it; practice history stays), so show the player the plan and get their yes first. Any error: nothing changes.",
    "The plan as JSON in the plan format", T.setPlan);

  server.registerTool("find_music", {
    description: "Look a piece up on IMSLP, the free score library. With query: works that match. With page (a result's name): that work's files, formats, editions and copyright tags, with the link to give the player. It never downloads a score. Use the composer's own spelling with accents (Küchler, not Kuchler).",
    inputSchema: {
      query: z.string().min(2).max(120).optional().describe("Composer and title words, e.g. Küchler Concertino"),
      page: z.string().min(2).max(250).optional().describe("A work's page name from an earlier search"),
    },
    annotations: OUTSIDE,
  }, async ({ query, page }) => {
    if (!query === !page) return { ...json({ error: "Give either query or page." }), isError: true };
    try { return json(await (page ? music.work(page) : music.search(query))); } catch (e) {
      if (!(e instanceof SearchError)) throw e;
      return { ...json({ error: e.message }), isError: true };
    }
  });

  return server;
}
