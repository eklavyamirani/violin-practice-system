// The MCP server's tools (DECISIONS.md, 2026-12-12). Each call reads the caller's synced progress
// afresh and answers from it with the app's own logic (tools.mjs). All are read-only but
// add_drills, which saves drills to My drills the way the app's Import does.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import * as T from "./tools.mjs";

const READ = { readOnlyHint: true, idempotentHint: true, openWorldHint: false };
const WRITE = { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false };
const json = (v) => ({ content: [{ type: "text", text: JSON.stringify(v) }] });

// loadDoc(): the caller's progress document (or null); updateDoc(change): runs change(doc) ->
// { doc, result } on the latest document, saves doc and returns result; now(): the time in ms
export function buildServer({ loadDoc, updateDoc, now = Date.now }) {
  const server = new McpServer(
    { name: "fingerboard-coach", version: "1.0.0" },
    { instructions: "The player's violin practice from the Fingerboard Coach app: drill runs scored note by note, the app's coach notes, imported drills, piece recordings, the practice plan and ear training. Start with get_overview. Intonation is in cents (+ sharp, − flat) where the finger first landed. To give the player a drill, write it in the drill format from get_formats and add it with add_drills; it shows in My drills on their devices after the next sync. A practice plan is written in the plan format from get_formats and the player imports it in the app. Times are the player's local time." },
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
    "The app's drill format and practice plan format, to write a drill or a plan the player can import.",
    {}, () => T.formats());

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

  server.registerTool("add_drills", {
    description: "Add drills to the player's My drills, exactly as the app's My drills → Import does: the text is validated with the app's own check (any error: nothing is added), and a drill with the same title as one already there replaces it (its runs and medals stay). Write drills in the format from get_formats. They appear on the player's devices at the next sync.",
    inputSchema: {
      text: z.string().min(2).max(200000).describe("One drill, a list of drills, or {\"drills\": [...]}, as JSON in the drill format (the same text the player would paste into Import)"),
    },
    annotations: WRITE,
  }, async (args) => {
    const r = await updateDoc((doc) => T.addDrills(doc, args, now()));
    return { ...json(r), ...(r.errors && r.errors.length ? { isError: true } : {}) };
  });

  return server;
}
