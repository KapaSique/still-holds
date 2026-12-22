-- Still Holds: every number and every verdict in the app comes from this file.
-- Plain Postgres. Facts are append-only; "session" is the version of what the family knew.

create table if not exists event (
  id          text primary key,
  session     int  not null,
  happened_on date not null,
  title       text not null
);

create table if not exists fact (
  id             text primary key,
  kind           text not null,
  person         text,
  label          text,
  value          numeric,
  starts_on      date,
  ends_on        date,
  stale_after    date,
  shared_by      text not null,
  wording        text not null,
  supersedes     text,
  session        int  not null,
  event_id       text not null references event (id),
  meko_memory_id text
);

create table if not exists recommendation (
  kind    text not null,
  session int  not null,
  amount  numeric,
  status  text not null check (status in ('active', 'closed', 'declined')),
  primary key (kind, session)
);

create table if not exists family_decision (
  kind       text not null,
  session    int  not null,
  choice     text not null check (choice in ('accepted', 'declined')),
  reason     text not null,
  decided_by text not null,
  primary key (kind, session)
);

create table if not exists review (
  session        int  not null,
  as_of          date not null,
  kind           text not null,
  position       int  not null,
  verdict        text not null,
  amount_before  numeric,
  amount_after   numeric,
  metric         text,
  value_before   numeric,
  value_after    numeric,
  cause_fact_ids text[] not null,
  primary key (session, kind)
);

create table if not exists review_session (
  session int primary key,
  as_of   date not null
);

-- What the agents said about each verdict, and the Meko turn that holds the trace.
-- "summary" is the coordinator's. No message_id means the trace is not saved in Meko.
create table if not exists advice_note (
  session         int  not null,
  kind            text not null,
  agent           text not null,
  body            text not null,
  written_by      text not null check (written_by in ('model', 'template')),
  datapack_id     text,
  conversation_id text,
  message_id      text,
  primary key (session, kind)
);

-- One artifact per session. Each names the hash of the one before it.
create table if not exists plan_version (
  session      int primary key,
  content_hash text    not null,
  saved        boolean not null default false
);

-- Learnings the family turned down. A person's own declined card is not kept: even that it existed is private.
create table if not exists declined_learning (
  id text primary key
);

-- Names this household's conversations in Meko, so that a restart finds the same ones.
create table if not exists app_run (
  id text primary key
);

-- What each piece of advice rests on. Within a group all premises must hold; one group is enough.
--   reason  why the advice makes sense at all
--   done    when its goal is reached
--   refusal what a family's "no" rests on; when this breaks, the advice may come back
create table if not exists premise (
  kind      text not null,
  role      text not null check (role in ('reason', 'done', 'refusal')),
  grp       int  not null,
  ord       int  not null,
  metric    text not null,
  op        text not null check (op in ('>=', '<', '=')),
  threshold numeric not null,
  primary key (kind, role, grp, ord)
);

create table if not exists catalogue (
  kind     text primary key,
  position int  not null,
  title    text not null
);

insert into catalogue (kind, position, title) values
  ('card_extra',      1, 'Pay extra on the credit card'),
  ('baby_fund',       2, 'Save for the baby''s first costs'),
  ('buffer_3m',       3, 'Build a 3-month buffer'),
  ('buffer_6m',       4, 'Build a 6-month buffer'),
  ('house',           5, 'Put money toward the house'),
  ('trip',            6, 'Take the summer trip'),
  ('flex_cap',        7, 'Keep flexible spending where it is'),
  ('flex_cut',        8, 'Halve flexible spending'),
  ('childcare_slot',  9, 'Start childcare when leave ends'),
  ('childcare_delay', 10, 'Postpone childcare'),
  ('car_refi',        11, 'Refinance the car loan')
on conflict (kind) do update set position = excluded.position, title = excluded.title;

insert into premise (kind, role, grp, ord, metric, op, threshold) values
  ('card_extra',      'reason',  1, 1, 'steady_surplus',     '>=', 0),
  ('card_extra',      'reason',  1, 2, 'card_apr',           '>=', 10),
  ('card_extra',      'done',    1, 1, 'card_balance',       '<',  1),
  ('baby_fund',       'reason',  1, 1, 'dated_left',         '>=', 1),
  ('baby_fund',       'done',    1, 1, 'dated_left',         '<',  1),
  ('baby_fund',       'done',    1, 2, 'dated_goal',         '=',  1),
  ('buffer_3m',       'reason',  1, 1, 'dependents',         '=',  0),
  ('buffer_3m',       'reason',  1, 2, 'earners',            '>=', 2),
  ('buffer_3m',       'done',    1, 1, 'buffer_months',      '>=', 3),
  ('buffer_6m',       'reason',  1, 1, 'dependents',         '>=', 1),
  ('buffer_6m',       'reason',  2, 1, 'earners',            '=',  1),
  ('buffer_6m',       'done',    1, 1, 'buffer_months',      '>=', 6),
  ('house',           'reason',  1, 1, 'dated_need_monthly', '=',  0),
  ('house',           'reason',  1, 2, 'steady_surplus',     '>=', 0),
  ('house',           'done',    1, 1, 'house_left',         '<',  1),
  ('trip',            'reason',  1, 1, 'dated_need_monthly', '=',  0),
  ('trip',            'reason',  1, 2, 'steady_surplus',     '>=', 0),
  ('trip',            'reason',  1, 3, 'trip_ahead',         '=',  1),
  ('flex_cap',        'reason',  1, 1, 'steady_surplus',     '>=', 0),
  ('flex_cut',        'reason',  1, 1, 'steady_surplus',     '<',  0),
  ('childcare_slot',  'reason',  1, 1, 'childcare_planned',  '=',  1),
  ('childcare_slot',  'reason',  1, 2, 'adult_at_home',      '=',  0),
  ('childcare_delay', 'reason',  1, 1, 'childcare_planned',  '=',  1),
  ('childcare_delay', 'reason',  1, 2, 'adult_at_home',      '>=', 1),
  ('car_refi',        'reason',  1, 1, 'car_saving',         '>=', 1),
  ('car_refi',        'refusal', 1, 1, 'steady_surplus',     '>=', 0)
on conflict (kind, role, grp, ord) do update
  set metric = excluded.metric, op = excluded.op, threshold = excluded.threshold;

create or replace function floor10(numeric) returns numeric language sql immutable as
$$ select case when $1 is not null then greatest(0, floor($1 / 10) * 10) end $$;

-- "least" skips an unknown value; this one stays unknown.
create or replace function lower_of(numeric, numeric) returns numeric language sql immutable as
$$ select case when $1 is not null and $2 is not null then least($1, $2) end $$;

-- Does a measured value satisfy a premise? NULL when the value is unknown.
create or replace function meets(p_value numeric, p_op text, p_threshold numeric) returns boolean language sql immutable as
$$ select case p_op when '>=' then p_value >= p_threshold when '<' then p_value < p_threshold else p_value = p_threshold end $$;

-- Every fact known by p_session, replaced ones too. p_overlay adds, replaces ("supersedes")
-- or removes ("removed": true) facts without writing anything; "what if" and cause-finding use it.
-- "edit": true says that the old fact had been like this from the start, not that it changes one day.
create or replace function known_facts(p_as_of date, p_session int, p_overlay jsonb default '[]')
returns table (id text, kind text, person text, label text, value numeric, starts_on date, ends_on date, supersedes text, session int, is_edit boolean)
language sql stable as $$
  with overlay as (
    select e ->> 'id' as id, e ->> 'kind' as kind, e ->> 'person' as person, e ->> 'label' as label,
           (e ->> 'value')::numeric as value, (e ->> 'starts_on')::date as starts_on, (e ->> 'ends_on')::date as ends_on,
           e ->> 'supersedes' as supersedes, coalesce((e ->> 'removed')::boolean, false) as removed,
           coalesce((e ->> 'edit')::boolean, false) as is_edit
      from jsonb_array_elements(p_overlay) e
  )
  select f.id, f.kind, f.person, f.label,
         case when f.stale_after < p_as_of then null else f.value end,
         f.starts_on, f.ends_on, f.supersedes, f.session, false
    from fact f
   where f.session <= p_session and not exists (select 1 from overlay o where o.id = f.id)
  union all
  select o.id, o.kind, o.person, o.label, o.value, o.starts_on, o.ends_on, o.supersedes, p_session + 1, o.is_edit
    from overlay o
   where not exists (select 1 from overlay r where r.id = o.id and r.removed)
$$;

-- The newest version of every fact known by p_session.
create or replace function live_facts(p_as_of date, p_session int, p_overlay jsonb default '[]')
returns table (id text, kind text, person text, label text, value numeric, starts_on date, ends_on date, session int)
language sql stable as $$
  with known as materialized (
    select * from known_facts(p_as_of, p_session, p_overlay)
  )
  select k.id, k.kind, k.person, k.label, k.value, k.starts_on, k.ends_on, k.session
    from known k
   where not exists (select 1 from known newer where newer.supersedes = k.id)
$$;

-- What still runs although a newer fact replaces it, because the newer one starts later: "from May
-- I earn less" leaves April's pay alone. A fact that had not begun itself was only moved, not outlived.
create or replace function outgoing_facts(p_as_of date, p_session int, p_overlay jsonb default '[]')
returns table (id text, kind text, person text, label text, value numeric, starts_on date, ends_on date, session int)
language sql stable as $$
  with recursive known as materialized (
    select * from known_facts(p_as_of, p_session, p_overlay)
  ), back as (
    select newer.starts_on as next_on, newer.is_edit as is_skipped, old.*
      from known newer join known old on old.id = newer.supersedes
     where newer.starts_on > p_as_of and not exists (select 1 from known k where k.supersedes = newer.id)
    union all
    select back.next_on, false, old.* from back join known old on old.id = back.supersedes where back.starts_on > p_as_of or back.is_skipped
  )
  select id, kind, person, label, value, starts_on,
         -- a month split between the two belongs to the old income, or to the new cost; two leaves both touch it
         least(ends_on, case when kind in ('income', 'benefit')
                             then (date_trunc('month', (next_on - 1)::timestamp) + interval '1 month')::date - 1
                             when kind = 'leave' then next_on - 1
                             else date_trunc('month', next_on::timestamp)::date - 1 end),
         session
    from back
   where coalesce(starts_on, p_as_of) <= p_as_of and not is_skipped
$$;

-- Every measured value the advice depends on. NULL means "we don't know", never zero.
create or replace function metrics(p_as_of date, p_session int, p_overlay jsonb default '[]')
returns table (metric text, value numeric, fact_ids text[])
language sql stable as $$
  with f as materialized (
    select * from live_facts(p_as_of, p_session, p_overlay)
  ), flow_fact as (
    select * from f where kind in ('income', 'benefit', 'leave', 'essential', 'flexible', 'commitment', 'debt_min')
    union all
    select * from outgoing_facts(p_as_of, p_session, p_overlay)
     where kind in ('income', 'benefit', 'leave', 'essential', 'flexible', 'commitment', 'debt_min')
  ), total as (
    -- one unknown part makes the whole sum unknown; "sum" alone would skip it
    select kind, label, case when count(*) = count(value) then sum(value) end as value, array_agg(id) as ids from f group by kind, label
  ), start as (
    select (date_trunc('month', p_as_of::timestamp) + interval '1 month')::date as next_m
  ), span as (
    -- steady_m is the first month after every change we already know about
    select next_m, greatest(next_m,
             (select max((date_trunc('month', (starts_on - 1)::timestamp) + interval '1 month')::date) from flow_fact),
             (select max((date_trunc('month', ends_on::timestamp) + interval '1 month')::date) from flow_fact)) as steady_m
      from start
  ), month as (
    select g::date as m, (g + interval '1 month')::date as next
      from span, generate_series(next_m::timestamp, steady_m::timestamp, interval '1 month') g
  ), line as (
    -- Money in counts only for full months, money out for any part of a month.
    select m, id,
           case when kind = 'income' then value *
                  (select case when count(*) = 0 then 1 when count(*) = count(l.value) then min(l.value) / 100 end from flow_fact l
                    where l.kind = 'leave' and l.person = x.person
                      and coalesce(l.starts_on, m) < next and coalesce(l.ends_on, m) >= m)
                when kind = 'benefit' then value
                else -value end as amount
      from month cross join flow_fact x
     where kind <> 'leave'
       and case when kind in ('income', 'benefit')
                then coalesce(starts_on, m) <= m and coalesce(ends_on, next) >= next - 1
                else coalesce(starts_on, m) < next and coalesce(ends_on, m) >= m end
  ), flow as (
    select month.m, case when bool_or(line.id is not null and line.amount is null) then null
                         else coalesce(sum(line.amount), 0) end as amount
      from month left join line using (m)
     group by month.m
  ), needs as (
    -- what one ordinary month costs once things settle, without flexible spending
    select case when bool_or(value is null) then null else sum(value) end as amount, array_agg(id) as ids
      from flow_fact, span
     where kind in ('essential', 'commitment', 'debt_min')
       and coalesce(starts_on, steady_m) <= steady_m and coalesce(ends_on, steady_m) >= steady_m
  ), people as (
    select count(*) filter (where kind = 'adult') as adults,
           count(*) filter (where kind = 'child') as children,
           (select count(distinct i.person) from f i, span
             where i.kind = 'income' and coalesce(i.starts_on, steady_m) <= steady_m
               and coalesce(i.ends_on, steady_m) >= steady_m) as earners,
           array_agg(id) filter (where kind = 'child') as child_ids,
           array_agg(id) filter (where kind = 'income') as income_ids
      from f
  ), cash as (
    select case when bool_or(value is null) then null else coalesce(sum(value), 0) end as amount, array_agg(id) as ids
      from f where kind = 'balance'
  ), cost as (
    select id, label, value, starts_on, sum(value) over w as so_far, bool_or(value is null) over w as is_open
      from f where kind = 'one_off' and value is distinct from 0
    window w as (partition by label order by starts_on, id)
  ), dated as (
    -- one dated goal, the earliest that is not paid yet; payments under its label go to the earliest cost first
    select * from (
      select c.id, c.starts_on as due_on, date_trunc('month', c.starts_on::timestamp)::date as due_m,
             case when p.kind is null then c.value
                  when p.value is not null and not c.is_open then greatest(0, least(c.value, c.so_far - p.value)) end as to_pay,
             case when b.kind is null then 0 else b.value end as saved
        from cost c
        left join total p on p.kind = 'paid' and p.label = c.label
        left join total b on b.kind = 'balance' and b.label = c.label) each_cost
     order by coalesce(to_pay = 0, false), due_on, id limit 1
  ), dated_left as (
    -- what is still to pay, plus the months of leave the family cannot cover, minus what is saved
    select d.id, d.due_m,
           case when d.to_pay = 0 then 0
                when d.due_on is null or d.due_on < p_as_of then null
                when d.to_pay - d.saved + short.amount is not null then greatest(0, d.to_pay - d.saved + short.amount) end as amount
      from dated d cross join lateral (
        select case when count(*) = count(flow.amount) then coalesce(sum(-flow.amount) filter (where flow.amount < 0), 0) end as amount
          from flow, span where flow.m >= d.due_m and flow.m < steady_m) short
  ), dated_month as (
    select case when not exists (select 1 from dated_left) then 0
                else (select ceil(amount / greatest(1,
                        (extract(year from due_m) - extract(year from next_m)) * 12
                        + extract(month from due_m) - extract(month from next_m)) / 10) * 10
                        from dated_left, span) end as amount
  ), before_steady as (
    -- from the first unknown month on, nobody knows what is left
    select case when not bool_or(flow.amount is null) over w then cash.amount + sum(flow.amount) over w end as cash_left,
           row_number() over w as n
      from flow, cash, span where flow.m < steady_m
    window w as (order by flow.m)
  ), runway as (
    -- the first month, counted from next month, in which the cash is gone
    select case
             when (select min(n) from before_steady where cash_left < 0) is not null
               then (select min(n) from before_steady where cash_left < 0)
             when exists (select 1 from before_steady where cash_left is null) then null
             when steady.amount < 0
               then coalesce((select max(n) from before_steady), 0) + 1
                    + floor(coalesce((select cash_left from before_steady order by n desc limit 1), cash.amount) / -steady.amount)
           end as month_no
      from cash, span, flow steady where steady.m = span.steady_m
  ), v as (
    select (select amount from flow, span where flow.m = next_m) as surplus,
           (select amount from flow, span where flow.m = steady_m) as steady_surplus,
           (select amount from dated_month) as dated_need,
           (select array_agg(id) from flow_fact) as flow_ids
  )
  select 'surplus', surplus, flow_ids from v
  union all select 'steady_surplus', steady_surplus, flow_ids from v
  union all select 'months_until_empty', month_no::numeric, flow_ids || cash.ids from runway, v, cash
  union all select 'dated_need_monthly', dated_need, (select array_agg(id) from dated_left) || flow_ids from v
  union all select 'room_after_dated', surplus - dated_need, (select array_agg(id) from dated_left) || flow_ids from v
  union all select 'dated_left', coalesce(d.amount, case when d.id is null then 0 end),
                   case when d.id is not null then array[d.id] end from (select 1) one left join dated_left d on true
  union all select 'dated_goal', (select count(*) from dated_left), (select array_agg(id) from dated_left)
  union all select 'buffer_months', trunc(b.value / nullif(needs.amount, 0), 2), needs.ids || b.ids
              from needs left join total b on b.kind = 'balance' and b.label = 'buffer'
  union all select 'buffer_target_3m', amount * 3, ids from needs
  union all select 'buffer_target_6m', amount * 6, ids from needs
  union all select 'house_left', g.value - b.value, g.ids || b.ids
              from (select 1) one left join total g on g.kind = 'goal' and g.label = 'house' left join total b on b.kind = 'balance' and b.label = 'house'
  union all select 'trip_ahead', least(count(*) filter (where starts_on > p_as_of), 1), array_agg(id) from f where kind = 'goal' and label = 'trip'
  union all select 'trip_cost', g.value, g.ids from (select 1) one left join total g on g.kind = 'goal' and g.label = 'trip'
  union all select 'flexible', case when count(*) = count(value) then sum(value) end, array_agg(id) from f where kind = 'flexible'
  union all select 'card_apr', case when count(*) = count(value) then max(value) end, array_agg(id) from f where kind = 'debt_apr' and label = 'card'
  union all select 'card_balance', c.value, c.ids from (select 1) one left join total c on c.kind = 'debt_balance' and c.label = 'card'
  union all select 'car_payment', q.value, q.ids from (select 1) one left join total q on q.kind = 'quote' and q.label = 'car'
  -- without a loan or an offer there is nothing to free; with an outdated offer nobody knows
  union all select 'car_saving', case when q.kind is null or d.kind is null then 0 else d.value - q.value end, q.ids || d.ids
              from (select 1) one left join total q on q.kind = 'quote' and q.label = 'car' left join total d on d.kind = 'debt_min' and d.label = 'car'
  -- $0 is how "not now" is written down; an unknown price is still a plan
  union all select 'childcare_cost', case when c.kind is null then 0 else c.value end, c.ids
              from (select 1) one left join total c on c.kind = 'essential' and c.label = 'childcare'
  union all select 'childcare_planned', least(count(*) filter (where value is distinct from 0), 1), array_agg(id) from f where kind = 'essential' and label = 'childcare'
  union all select 'dependents', children, child_ids from people
  union all select 'earners', earners, income_ids from people
  union all select 'adult_at_home', adults - earners, income_ids from people
$$;

-- For each piece of advice: is it done, does its reason hold, does a refusal still stand, how much.
-- true / false / NULL (unknown). metric and measured point at the premise that decided it.
create or replace function evaluate(p_as_of date, p_session int, p_overlay jsonb default '[]')
returns table (kind text, done boolean, reason boolean, refusal boolean, amount numeric,
               done_metric text, reason_metric text, refusal_metric text, amount_metric text)
language sql stable as $$
  with m as materialized (
    select * from metrics(p_as_of, p_session, p_overlay)
  ), checked as (
    select p.*, meets(m.value, p.op, p.threshold) as ok
      from premise p left join m on m.metric = p.metric
  ), grouped as (
    select c.kind, c.role, c.grp,
           case when bool_or(not c.ok) then false when bool_or(c.ok is null) then null else true end as ok,
           -- the premise that failed first, else the unknown one, else the leading one
           (array_agg(c.metric order by case when c.ok then 2 when c.ok is null then 1 else 0 end, c.ord))[1] as metric
      from checked c group by c.kind, c.role, c.grp
  ), role as (
    select g.kind, g.role,
           case when bool_or(g.ok) then true when bool_or(g.ok is null) then null else false end as ok,
           (array_agg(g.metric order by case when g.ok then 0 when g.ok is null then 1 else 2 end, g.grp))[1] as metric
      from grouped g group by g.kind, g.role
  ), state as (
    select c.kind, d.role is not null as has_done, d.ok as done, r.ok as reason, x.ok as refusal,
           d.metric as done_metric, r.metric as reason_metric, x.metric as refusal_metric
      from catalogue c
      join role r on r.kind = c.kind and r.role = 'reason'
      left join role d on d.kind = c.kind and d.role = 'done'
      left join role x on x.kind = c.kind and x.role = 'refusal'
  ), v as (
    select max(value) filter (where metric = 'surplus') as surplus,
           max(value) filter (where metric = 'room_after_dated') as room,
           max(value) filter (where metric = 'dated_need_monthly') as dated,
           max(value) filter (where metric = 'card_balance') as card,
           max(value) filter (where metric = 'house_left') as house_left,
           max(value) filter (where metric = 'trip_cost') as trip,
           max(value) filter (where metric = 'flexible') as flexible,
           max(value) filter (where metric = 'childcare_cost') as childcare,
           max(value) filter (where metric = 'car_payment') as car_payment
      from m
  ), share as (
    -- free money: 60% to expensive debt, 25% to the buffer, the rest to the house; a dated goal comes first
    select v.*,
           case when not s.card_on then 0 when s.card_on then lower_of(floor10(case when dated > 0 then room when dated = 0 then surplus * 0.60 end), card) end as card_extra,
           case when not s.buffer_on or dated > 0 then 0 when s.buffer_on and dated = 0 then floor10(surplus * 0.25) end as buffer
      from v, (select bool_or(is_on) filter (where kind = 'card_extra') as card_on,
                      case when bool_or(is_on) filter (where kind like 'buffer%') then true
                           when bool_or(is_on is null) filter (where kind like 'buffer%') then null else false end as buffer_on
                 from (select state.kind, reason and not case when has_done then done else false end as is_on from state) x) s
  )
  select s.kind, case when s.has_done then s.done else false end, s.reason, s.refusal,
         case s.kind
           when 'card_extra' then share.card_extra
           when 'baby_fund' then share.dated
           when 'buffer_3m' then share.buffer
           when 'buffer_6m' then share.buffer
           when 'house' then case when share.dated > 0 then 0
                else lower_of(floor10(share.surplus - share.card_extra - share.buffer), share.house_left) end
           when 'trip' then share.trip
           when 'flex_cap' then share.flexible
           when 'flex_cut' then floor10(share.flexible * 0.5)
           when 'childcare_slot' then share.childcare
           when 'childcare_delay' then share.childcare
           when 'car_refi' then share.car_payment
         end,
         s.done_metric, s.reason_metric, s.refusal_metric,
         case s.kind
           when 'card_extra' then case when share.dated is null then 'dated_need_monthly' when share.dated > 0 then 'room_after_dated' else 'surplus' end
           when 'baby_fund' then 'dated_need_monthly'
           when 'buffer_3m' then case when share.dated is null then 'dated_need_monthly' else 'surplus' end
           when 'buffer_6m' then case when share.dated is null then 'dated_need_monthly' else 'surplus' end
           when 'house' then 'surplus'
           when 'trip' then 'trip_cost' when 'flex_cap' then 'flexible' when 'flex_cut' then 'flexible'
           when 'childcare_slot' then 'childcare_cost' when 'childcare_delay' then 'childcare_cost'
           when 'car_refi' then 'car_payment'
         end
    from state s, share
$$;

-- Compares the advice given so far with what is known in p_session. Writes nothing.
create or replace function review_advice(p_as_of date, p_session int, p_overlay jsonb default '[]')
returns table (kind text, "position" int, verdict text, amount_before numeric, amount_after numeric,
               metric text, value_before numeric, value_after numeric, cause_fact_ids text[])
language sql stable as $$
  with prev as (
    -- a what-if on top of session N compares with session N itself
    select session, as_of from review_session
     where session < p_session or jsonb_array_length(p_overlay) > 0 and session <= p_session
     order by session desc limit 1
  ), latest as (
    select distinct on (r.kind) r.kind, r.status, r.amount
      from recommendation r, prev where r.session <= prev.session order by r.kind, r.session desc
  ), now as materialized (
    select * from evaluate(p_as_of, p_session, p_overlay)
  ), judged as (
    select n.*, l.status, l.amount as was,
           case
             when l.status = 'active' and l.amount is not null then case
               when n.done then 'done'
               when n.reason is null or n.done is null then 'needs_answer'
               when not n.reason then 'no_longer_holds'
               when n.amount is null then 'needs_answer'
               when abs(n.amount - l.amount) >= 10 then 'holds_new_amount'
               else 'holds' end
             when n.done or n.reason is distinct from true then null
             when l.status = 'declined' then case when n.refusal = false and n.done is not null and n.amount is not null then 'reopened' end
             when n.done is null or n.amount is null then 'needs_answer'
             else 'new'
           end as verdict
      from now n left join latest l on l.kind = n.kind
  ), told as (
    select j.*, case j.verdict
             when 'done' then j.done_metric
             when 'needs_answer' then case when j.reason is null then j.reason_metric when j.done is null then j.done_metric else j.amount_metric end
             when 'reopened' then j.refusal_metric
             when 'holds' then null
             when 'holds_new_amount' then j.amount_metric
             else j.reason_metric end as key_metric
      from judged j where j.verdict is not null
  ), new_fact as (
    select f.id from prev, live_facts(p_as_of, p_session, p_overlay) f where f.session > prev.session
  ), without as materialized (
    -- the same evaluation with one new fact taken back
    select nf.id as fact_id, e.*
      from new_fact nf
     cross join lateral evaluate(p_as_of, p_session, p_overlay || jsonb_build_array(jsonb_build_object('id', nf.id, 'removed', true))) e
  ), cause as (
    select t.kind, w.fact_id, abs(w.amount - t.was) as distance
      from told t join without w on w.kind = t.kind
     where case t.verdict
             when 'done' then w.done is distinct from true
             when 'needs_answer' then w.reason is not null and w.done is not null and w.amount is not null
             when 'no_longer_holds' then w.reason
             when 'holds_new_amount' then abs(w.amount - t.was) < abs(t.amount - t.was)
             when 'new' then w.reason is distinct from true
             when 'reopened' then w.refusal
             else false end
  )
  select t.kind, c.position, t.verdict, t.was,
         case when t.verdict not in ('done', 'no_longer_holds', 'needs_answer') then t.amount end, t.key_metric, before.value, after.value,
         case when t.verdict in ('holds', 'needs_answer') or exists (select 1 from cause where cause.kind = t.kind)
              then coalesce((select array_agg(x.fact_id order by case when t.verdict = 'holds_new_amount' then x.distance end, x.fact_id) from cause x where x.kind = t.kind), '{}')
              -- no single fact explains it: show all of them
              else coalesce((select array_agg(id order by id) from new_fact), '{}') end
    from told t
    join catalogue c on c.kind = t.kind
    left join metrics(p_as_of, p_session, p_overlay) after on after.metric = t.key_metric
    left join lateral (select m.value from prev, metrics(prev.as_of, prev.session) m where m.metric = t.key_metric) before on true
   order by c.position
$$;

create or replace function insert_facts(p_event_id text, p_session int, p_facts jsonb) returns void language sql as $$
  insert into fact (id, kind, person, label, value, starts_on, ends_on, stale_after, shared_by, wording, supersedes, session, event_id)
  select f ->> 'id', f ->> 'kind', f ->> 'person', f ->> 'label', (f ->> 'value')::numeric,
         (f ->> 'starts_on')::date, (f ->> 'ends_on')::date, (f ->> 'stale_after')::date,
         f ->> 'shared_by', f ->> 'wording', f ->> 'supersedes', p_session, p_event_id
    from jsonb_array_elements(p_facts) f
$$;

-- Stores an event once. Sending the same event again changes nothing and returns false.
create or replace function apply_event(p_event jsonb) returns boolean language plpgsql as $$
begin
  if exists (select 1 from event where id = p_event ->> 'id') then
    return false;
  end if;
  if exists (select 1 from review_session where session >= (p_event ->> 'session')::int) then
    raise exception 'session % is already reviewed; add the event to a later one', p_event ->> 'session';
  end if;
  insert into event (id, session, happened_on, title)
  values (p_event ->> 'id', (p_event ->> 'session')::int, (p_event ->> 'date')::date, p_event ->> 'title')
  on conflict (id) do nothing;
  if not found then
    return false;
  end if;
  perform insert_facts(p_event ->> 'id', (p_event ->> 'session')::int, p_event -> 'facts');
  return true;
end
$$;

-- Adds one approved fact to an event whose session is still open, and may give the event its headline.
create or replace function add_fact(p_event_id text, p_fact jsonb, p_title text default null) returns void language plpgsql as $$
declare
  v_session int;
begin
  select session into v_session from event where id = p_event_id;
  if v_session is null then
    raise exception 'no event "%"', p_event_id;
  end if;
  if exists (select 1 from review_session where session >= v_session) then
    raise exception 'session % is already reviewed; add the fact to a later one', v_session;
  end if;
  perform insert_facts(p_event_id, v_session, jsonb_build_array(p_fact));
  update event set title = p_title where id = p_event_id and p_title is not null;
end
$$;

-- Reviews a session and remembers the result. A session is reviewed once; later calls change nothing.
create or replace function record_review(p_as_of date, p_session int) returns void language plpgsql as $$
begin
  insert into review_session (session, as_of) values (p_session, p_as_of) on conflict (session) do nothing;
  if not found then
    return;
  end if;
  insert into review (session, as_of, kind, position, verdict, amount_before, amount_after, metric, value_before, value_after, cause_fact_ids)
  select p_session, p_as_of, r.kind, r.position, r.verdict, r.amount_before, r.amount_after, r.metric, r.value_before, r.value_after, r.cause_fact_ids
    from review_advice(p_as_of, p_session) r;
  insert into recommendation (kind, session, amount, status)
  select r.kind, p_session, coalesce(r.amount_after, r.amount_before),
         case when r.verdict in ('done', 'no_longer_holds') then 'closed' else 'active' end
    from review r where r.session = p_session;
end
$$;

create or replace function record_decision(p jsonb) returns void language plpgsql as $$
begin
  update recommendation set status = case when p ->> 'choice' = 'declined' then 'declined' else 'active' end
   where kind = p ->> 'kind' and session = (p ->> 'session')::int and status <> 'closed';
  if not found then
    raise exception 'no open advice "%" in session %', p ->> 'kind', p ->> 'session';
  end if;
  insert into family_decision (kind, session, choice, reason, decided_by)
  values (p ->> 'kind', (p ->> 'session')::int, p ->> 'choice', p ->> 'reason', p ->> 'decided_by')
  on conflict (kind, session) do update
    set choice = excluded.choice, reason = excluded.reason, decided_by = excluded.decided_by;
end
$$;

-- What following a piece of advice would change, as an overlay for metrics(). It goes on top of p_overlay.
drop function if exists advice_effect(date, int, text[]);
create or replace function advice_effect(p_as_of date, p_session int, p_kinds text[], p_overlay jsonb default '[]') returns jsonb
language sql stable as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', 'advice:' || t.id, 'supersedes', t.id, 'kind', t.kind, 'person', t.person, 'label', t.label,
           'starts_on', t.starts_on, 'ends_on', t.ends_on, 'edit', true,
           -- an amount for several facts is split between them as they stand now
           'value', case when t.advice = 'childcare_delay' or t.total = 0 then 0 else round(t.amount * t.value / t.total, 2) end)), '[]')
    from (select f.*, e.kind as advice, e.amount, sum(f.value) over (partition by e.kind) as total
            from live_facts(p_as_of, p_session, p_overlay) f
            join evaluate(p_as_of, p_session, p_overlay) e
              on e.kind = any (p_kinds)
             and ((e.kind = 'childcare_delay' and f.kind = 'essential' and f.label = 'childcare')
               or (e.kind = 'flex_cut' and f.kind = 'flexible')
               or (e.kind = 'car_refi' and f.kind = 'debt_min' and f.label = 'car'))) t
$$;

-- Everything the "Why?" panel shows for one verdict, read from stored facts only.
create or replace function why_card(p_kind text, p_session int) returns jsonb language sql stable as $$
  with r as (
    select * from review where kind = p_kind and session = p_session
  ), prev as (
    select session, as_of from review_session where session < p_session order by session desc limit 1
  ), now_m as materialized (
    select m.* from r, metrics(r.as_of, r.session) m
  ), prev_m as materialized (
    select m.* from prev, metrics(prev.as_of, prev.session) m
  ), fact_json as (
    select f.id, jsonb_build_object('id', f.id, 'wording', f.wording, 'shared_by', f.shared_by, 'session', f.session,
                                    'happened_on', e.happened_on, 'meko_memory_id', f.meko_memory_id) as j
      from fact f join event e on e.id = f.event_id
  )
  select jsonb_build_object(
      'kind', r.kind, 'title', c.title, 'verdict', r.verdict, 'as_of', r.as_of,
      'amount_before', r.amount_before, 'amount_after', r.amount_after,
      'saving_before', case when r.kind = 'car_refi' then (select value from prev_m where metric = 'car_saving') end,
      'saving_after', case when r.kind = 'car_refi' then (select value from now_m where metric = 'car_saving') end,
      'metric', r.metric, 'value_before', r.value_before, 'value_after', r.value_after,
      'premises', (select jsonb_agg(jsonb_build_object('role', p.role, 'group', p.grp, 'metric', p.metric, 'op', p.op, 'threshold', p.threshold,
                                                       'before', b.value, 'after', n.value,
                                                       'held', meets(b.value, p.op, p.threshold), 'holds', meets(n.value, p.op, p.threshold)) order by p.role, p.grp, p.ord)
                     from premise p left join now_m n on n.metric = p.metric left join prev_m b on b.metric = p.metric
                    where p.kind = r.kind),
      'causes', (select coalesce(jsonb_agg(fj.j order by u.ord), '[]')
                   from unnest(r.cause_fact_ids) with ordinality u(id, ord) join fact_json fj on fj.id = u.id),
      'facts', (select coalesce(jsonb_agg(fj.j order by fj.id), '[]')
                  from now_m n join fact_json fj on fj.id = any (n.fact_ids) where n.metric = r.metric),
      'refusal', (select jsonb_build_object('reason', d.reason, 'decided_by', d.decided_by, 'session', d.session)
                    from family_decision d
                   where d.kind = r.kind and d.choice = 'declined' and d.session < r.session order by d.session desc limit 1))
    from r join catalogue c on c.kind = r.kind
$$;
