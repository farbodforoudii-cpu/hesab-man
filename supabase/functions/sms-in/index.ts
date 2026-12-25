// Blu SMS drop box. Backwards compatible with iPhone Shortcut POST {k,t}.
// Only the normalized bank movement is persisted; the message and key are not.
import postgres from 'npm:postgres@3.4.5';
import { createSmsHandler } from './ingress.mjs';
const sql = postgres(Deno.env.get('SUPABASE_DB_URL')!, { prepare: false, max: 1 });

Deno.serve(createSmsHandler({
  async lookup(hash: string) {
    // Limit two rather than picking an arbitrary space if a hash is ambiguous.
    return await sql`select space_id, app from public.eco_items
      where app = 'hesab' and kind = 'dropkey' and id = 'h:dropkey:main'
      and (data->>'deleted') is distinct from 'true'
      and data->'value'->>'hash' = ${hash} limit 2`;
  },
  async insert(spaceId: string, rec: { id: string }) {
    const rows = await sql`insert into public.eco_items (space_id, id, app, kind, data)
      values (${spaceId}, ${rec.id}, 'hesab', 'sms', ${sql.json(rec)})
      on conflict (space_id, id) do nothing returning id`;
    return rows.length === 1;
  },
}));
