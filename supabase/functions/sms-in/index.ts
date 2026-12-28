// Blu SMS drop box. Backwards compatible with iPhone Shortcut POST {k,t}.
// Inbox and eligible ledger entry are committed in the same transaction.
import postgres from 'npm:postgres@3.4.5';
import { createSmsHandler } from './ingress.mjs';
import { receiveAndPost } from './posting.mjs';
const sql = postgres(Deno.env.get('SUPABASE_DB_URL')!, { prepare: false, max: 1 });

Deno.serve(createSmsHandler({
  async lookup(hash: string) {
    return await sql`select space_id, app from public.eco_items
      where app = 'hesab' and kind = 'dropkey' and id = 'h:dropkey:main'
      and (data->>'deleted') is distinct from 'true'
      and data->'value'->>'hash' = ${hash} limit 2`;
  },
  async insert(spaceId: string, rec: { id: string }) {
    return await sql.begin(async db => {
      // Serialize concurrent ingress for this space; stable ledger IDs also
      // deduplicate concurrent phone intake and repeated network deliveries.
      await db`select pg_advisory_xact_lock(hashtext(${spaceId}))`;
      return await receiveAndPost(rec, {
        async insertInbox(item: { id: string }) {
          const rows = await db`insert into public.eco_items (space_id,id,app,kind,data)
            values (${spaceId},${item.id},'hesab','sms',${db.json(item)})
            on conflict (space_id,id) do nothing returning id`;
          return rows.length === 1;
        },
        async settings() {
          const rows = await db`select data->'value' as v from public.eco_items
            where space_id=${spaceId} and app='hesab' and kind='kv' and id='h:kv:settings'
            and (data->>'deleted') is distinct from 'true' limit 1`;
          return rows[0]?.v ?? null;
        },
        async transactions() {
          const rows = await db`select data->'value' as v from public.eco_items
            where space_id=${spaceId} and app='hesab' and kind='tx'
            and (data->>'deleted') is distinct from 'true'`;
          return rows.map(row => row.v).filter(Boolean);
        },
        async insertLedger(item: { id: string }) {
          await db`insert into public.eco_items (space_id,id,app,kind,data)
            values (${spaceId},${item.id},'hesab','tx',${db.json(item)})
            on conflict (space_id,id) do nothing`;
        }
      });
    });
  },
}));
