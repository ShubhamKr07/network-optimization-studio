import { sql } from "drizzle-orm";
import { db, WATBOT_MESSAGE_TYPES } from "@workspace/db";
import type { WatBotBlock } from "@workspace/db";
import type { AdminRange } from "./adminRange.js";
import { base } from "./adminMetrics.js";

export const CELL_TYPES: readonly string[] = [...WATBOT_MESSAGE_TYPES, "unrecorded"];
const text = (b: WatBotBlock[]) => b.map(x => x.text).join(" ").trim();
type Row = {
  at: Date; q_blocks: WatBotBlock[]; a_blocks: WatBotBlock[] | null;
  helped: boolean | null; reason: string | null; note: string | null;
};

const inCell = (messageType: string) => sql`q.role = 'student' AND q.status = 'answered' AND ${messageType === "unrecorded" ? sql`q.message_type IS NULL` : sql`q.message_type = ${messageType}`}`;

// Same base and filter as the heatmap's matrix count (student rows, status 'answered'), so total equals the cell number.
export const cellTotalQuery = (r: AdminRange, messageType: string) => sql`
  WITH b AS (${base(r)}) SELECT count(*) AS total FROM b q WHERE ${inCell(messageType)}`;

// The newest 100 questions are cut first; only those get the reply and rating lookup. The reply is the first tutor row
// after the question and before the next student row, bounded by created_at to use IDX_watbot_messages_conversation.
// ids are used inside the query and never selected.
export const cellQuery = (r: AdminRange, messageType: string) => sql`
  WITH b AS (${base(r)}),
  q AS (SELECT q.id, q.conversation_id, q.created_at, q.blocks FROM b q WHERE ${inCell(messageType)} ORDER BY q.created_at DESC, q.id DESC LIMIT 100)
  SELECT q.created_at AS at, q.blocks AS q_blocks, a.blocks AS a_blocks, f.helped, f.reason, f.note
  FROM q
  LEFT JOIN LATERAL (
    SELECT t.id, t.blocks FROM watbot_messages t
    WHERE t.conversation_id = q.conversation_id AND t.role = 'tutor' AND t.created_at >= q.created_at AND t.id > q.id
      AND NOT EXISTS (SELECT 1 FROM watbot_messages s WHERE s.conversation_id = q.conversation_id AND s.role = 'student'
        AND s.created_at >= q.created_at AND s.id > q.id AND s.id < t.id)
    ORDER BY t.created_at, t.id LIMIT 1) a ON true
  LEFT JOIN watbot_feedback f ON f.message_id = a.id
  ORDER BY q.created_at DESC, q.id DESC`;

export async function getAdminCellQuestions(r: AdminRange, messageType: string) {
  const [rows, [t]] = await Promise.all([
    db.execute(cellQuery(r, messageType)).then(x => x.rows as Row[]),
    db.execute(cellTotalQuery(r, messageType)).then(x => x.rows as { total: string }[]),
  ]);
  const total = Number(t?.total ?? 0);
  return {
    total, truncated: total > rows.length,
    items: rows.map(x => ({
      at: new Date(x.at).toISOString(), question: text(x.q_blocks),
      answer: x.a_blocks ? { text: text(x.a_blocks), citations: [...new Set(x.a_blocks.flatMap(b => b.citations.map(c => c.label)))] } : null,
      rating: x.helped == null ? null : { helped: x.helped, reason: x.reason, note: x.note },
    })),
  };
}
