-- Stricter name matching for the assistant (Phase 8).
-- A name is picked on its own only when every word the user said is found in it (or it is an exact
-- code/name match). Otherwise the likely names are offered as choices, so a half-matching name
-- (e.g. "ali garments" vs "Multan Garments Ltd") is never used without asking.
drop function public._ai_match(text, text);

create or replace function public._ai_match(p_kind text, p_q text)
returns table (id uuid, code text, name text, score real, confident boolean)
language sql stable security invoker set search_path = public, extensions as $$
  with q as (select lower(trim(p_q)) as q, public.current_shop_id() as shop),
  words as (select w from q, regexp_split_to_table(q.q, '\s+') w where length(w) >= 2),
  src as (
    select i.id, i.code, i.name from public.items i, q where p_kind = 'item' and i.is_active and i.shop_id = q.shop
    union all
    select s.id, s.code, s.name from public.suppliers s, q where p_kind = 'supplier' and s.is_active and s.shop_id = q.shop
    union all
    select c.id, c.code, c.name from public.customers c, q where p_kind = 'customer' and c.is_active and c.shop_id = q.shop
    union all
    select g.id, g.code, g.name from public.godowns g, q
     where p_kind = 'godown' and g.is_active and g.shop_id = q.shop and public.can_use_godown(g.id)
  ),
  scored as (
    select s.id, s.code, s.name,
      case when lower(s.code) = q.q or lower(s.name) = q.q then 1.0::real
           else least(0.99::real, greatest(similarity(lower(s.name), q.q), word_similarity(q.q, lower(s.name)), similarity(lower(s.code), q.q),
                         case when lower(s.name) like '%' || q.q || '%' then 0.6::real else 0::real end)) end as score,
      -- Confident only when every word the user said is found (loosely) in the name or code.
      lower(s.code) = q.q or coalesce((select bool_and(greatest(word_similarity(w.w, lower(s.name)), word_similarity(w.w, lower(s.code))) >= 0.6)
                                       from words w), false) as confident
    from src s, q
    where q.q <> ''
  )
  select id, code, name, score, confident from scored where score >= 0.3 order by confident desc, score desc, code limit 6
$$;

-- {status:'ok', id, code, name} | {status:'ambiguous', kind, query, choices} | {status:'not_found', kind, query}
create or replace function public._ai_resolve(p_kind text, p_q text)
returns jsonb language plpgsql stable security invoker set search_path = public as $$
declare
  v jsonb;
  n int;
  nc int;
  s1 real;
  s2 real;
begin
  if p_q is null or trim(p_q) = '' then
    return jsonb_build_object('status', 'missing', 'kind', p_kind);
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'code', m.code, 'name', m.name, 'score', round(m.score::numeric, 2),
                                               'confident', m.confident) order by m.confident desc, m.score desc, m.code), '[]'::jsonb),
         count(*), count(*) filter (where m.confident)
    into v, n, nc from public._ai_match(p_kind, p_q) m;
  if n = 0 then
    return jsonb_build_object('status', 'not_found', 'kind', p_kind, 'query', p_q);
  end if;
  s1 := (v -> 0 ->> 'score')::real;
  s2 := coalesce((v -> 1 ->> 'score')::real, 0);
  -- Pick one only when it is clearly the one meant: an exact match, or the only (or clearly best) name containing every word said.
  if (s1 >= 1 and s2 < 1) or (nc = 1) or (nc > 1 and s1 - (v -> 1 ->> 'score')::real >= 0.2) then
    return jsonb_build_object('status', 'ok', 'id', v -> 0 -> 'id', 'code', v -> 0 -> 'code', 'name', v -> 0 -> 'name');
  end if;
  -- Otherwise list the likely ones and let the user choose ("did you mean …?").
  return jsonb_build_object('status', 'ambiguous', 'kind', p_kind, 'query', p_q,
    'choices', (select jsonb_agg(e - 'id' - 'score' - 'confident') from jsonb_array_elements(v) e
                where case when nc > 0 then (e ->> 'confident')::boolean and (e ->> 'score')::real >= s1 - 0.2 else true end));
end $$;

revoke execute on function public._ai_match(text, text) from public, anon;
grant execute on function public._ai_match(text, text) to authenticated;
