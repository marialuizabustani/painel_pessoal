-- =============================================================================
-- Salão — plataforma de agendamento (cliente + painel da cabeleireira)
--
-- Princípios:
--   * Nenhuma tabela é legível pelo público. Clientes usam apenas RPCs (SECURITY DEFINER)
--     que devolvem o mínimo necessário (horários ocupados SEM identificar o motivo).
--   * A cabeleireira (salon_admins) acessa tudo via RLS com autenticação Supabase.
--   * Dupla reserva é impossível: salon_occupancy tem EXCLUDE constraint sobre o tempo.
--   * Serviços/preços/durações são sempre resolvidos NO SERVIDOR e gravados como snapshot.
-- Horários: data (date) + minutos desde 00:00 no fuso do salão (salon_settings.timezone).
-- =============================================================================

create table if not exists salon_admins (user_id uuid primary key, created_at timestamptz not null default now());

create or replace function salon_is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select auth.uid() is not null and exists (select 1 from salon_admins where user_id = auth.uid())
$$;

-- O primeiro usuário autenticado vira administradora; depois disso ninguém mais consegue (desative o cadastro público no Auth).
create or replace function salon_claim_admin() returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  if exists (select 1 from salon_admins) then return exists (select 1 from salon_admins where user_id = auth.uid()); end if;
  insert into salon_admins(user_id) values (auth.uid());
  return true;
end $$;

create table if not exists salon_settings (
  id int primary key default 1 check (id = 1),
  salon_name text not null default 'Meu Salão', tagline text default '', about text default '',
  professional_name text default '', professional_bio text default '', address text default '',
  phone text default '', whatsapp text default '', instagram text default '', accent_color text default '#9b4d68',
  logo_url text default '', hero_url text default '', gallery jsonb not null default '[]',
  slot_step_min int not null default 30 check (slot_step_min between 5 and 120),
  buffer_min int not null default 0 check (buffer_min >= 0),
  min_advance_hours int not null default 2 check (min_advance_hours >= 0),
  max_advance_days int not null default 60 check (max_advance_days >= 0),
  daily_limit int check (daily_limit is null or daily_limit > 0),
  optimize_agenda boolean not null default false,
  processing_stages_enabled boolean not null default false,
  require_manual_approval boolean not null default false,
  cancellation_policy text not null default '',
  cancel_limit_hours int not null default 24, reschedule_limit_hours int not null default 24, reschedule_max int not null default 2,
  reminders_enabled boolean not null default true, reminder_hours jsonb not null default '[24,2]',
  messages jsonb not null default '{}', features jsonb not null default '{}', loyalty jsonb not null default '{}',
  review_url text default '', pix_key text default '', pix_instructions text default '',
  whatsapp_mode text not null default 'manual' check (whatsapp_mode in ('manual','api')),
  notification_prefs jsonb not null default '{}',
  waitlist_priority text not null default 'fifo' check (waitlist_priority in ('fifo','returning_first')),
  timezone text not null default 'America/Sao_Paulo',
  deposit_hold_minutes int not null default 120,
  updated_at timestamptz not null default now()
);
insert into salon_settings(id) values (1) on conflict do nothing;

create table if not exists salon_weekly_hours (
  weekday int primary key check (weekday between 0 and 6), open boolean not null default false,
  open_min int not null default 540, close_min int not null default 1080, breaks jsonb not null default '[]'
);
insert into salon_weekly_hours(weekday, open, open_min, close_min, breaks)
select d, d between 2 and 6, 540, case when d = 6 then 840 else 1080 end,
       case when d between 2 and 5 then '[{"start":750,"end":810,"label":"Almoço"}]'::jsonb else '[]'::jsonb end
from generate_series(0, 6) d on conflict do nothing;

create table if not exists salon_exceptions (
  date date primary key, closed boolean not null default false, open_min int, close_min int,
  breaks jsonb not null default '[]', note text default ''  -- note é privada
);

create table if not exists salon_blocks (
  id uuid primary key default gen_random_uuid(),
  date_start date not null, date_end date, start_min int, end_min int,
  weekdays int[], reason text default '',               -- reason é privado
  created_at timestamptz not null default now(),
  check (date_end is null or date_end >= date_start),
  check ((start_min is null and end_min is null) or (start_min is not null and end_min > start_min))
);

create table if not exists salon_services (
  id uuid primary key default gen_random_uuid(),
  name text not null, description text default '', category text default '', photo_url text default '',
  price numeric(10,2), price_type text not null default 'fixed' check (price_type in ('fixed','estimate','from')),
  duration_min int not null check (duration_min > 0), buffer_after_min int not null default 0,
  needs_evaluation boolean not null default false, requires_manual_approval boolean not null default false,
  deposit_type text not null default 'none' check (deposit_type in ('none','fixed','percent')), deposit_value numeric(10,2) not null default 0,
  combinable boolean not null default true, incompatible_with uuid[] not null default '{}',
  variants jsonb not null default '[]', stages jsonb not null default '[]',
  available_weekdays int[], available_from_min int, available_to_min int,
  prep_notes text default '', post_notes text default '', maintenance_days int,
  active boolean not null default true, sort int not null default 0,
  created_at timestamptz not null default now()
);

create table if not exists salon_clients (
  id uuid primary key default gen_random_uuid(),
  name text not null, phone text not null unique, email text default '', birthday date,
  preferences text default '', hair_history text default '', products text default '', formulas text default '',
  private_notes text default '', photos jsonb not null default '[]',
  marketing_consent boolean not null default false, consent_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists salon_appointments (
  id uuid primary key default gen_random_uuid(),
  client_id uuid references salon_clients(id) on delete set null, client_name text not null default '', client_phone text not null default '',
  date date not null, start_min int not null, end_min int not null, duration_min int not null,
  status text not null default 'pending' check (status in ('pending','confirmed','in_progress','completed','canceled','no_show')),
  approval_required boolean not null default false,
  items jsonb not null default '[]', occupancy jsonb not null default '[]',
  estimated_total numeric(10,2) not null default 0, discount numeric(10,2) not null default 0, final_total numeric(10,2),
  deposit_required numeric(10,2) not null default 0, payment_status text not null default 'none' check (payment_status in ('none','pending','partial','paid','refunded')),
  hold_expires_at timestamptz,
  source text not null default 'online', notes text default '', private_notes text default '', reference_photos jsonb not null default '[]',
  coupon_code text, manage_token text not null unique default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
  presence_confirmed_at timestamptz, policy_accepted_at timestamptz,
  canceled_at timestamptz, canceled_by text, cancel_reason text default '', reschedule_count int not null default 0,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  check (end_min > start_min)
);
create index if not exists salon_appt_date_idx on salon_appointments(date);
create index if not exists salon_appt_client_idx on salon_appointments(client_id);

-- Ocupação: uma linha por intervalo que exige a presença dela. O EXCLUDE impede sobreposição.
create table if not exists salon_occupancy (
  id bigint generated always as identity primary key,
  appointment_id uuid not null references salon_appointments(id) on delete cascade,
  date date not null, start_min int not null, end_min int not null check (end_min > start_min),
  during int4range not null,
  constraint salon_no_double_booking exclude using gist (during with &&)
);
create index if not exists salon_occ_date_idx on salon_occupancy(date);

create table if not exists salon_payments (
  id uuid primary key default gen_random_uuid(),
  appointment_id uuid not null references salon_appointments(id) on delete cascade,
  amount numeric(10,2) not null check (amount >= 0),
  kind text not null check (kind in ('deposit','balance','full','refund')),
  method text not null default 'pix' check (method in ('pix','card','cash','transfer','giftcard','other')),
  status text not null default 'pending' check (status in ('pending','confirmed','failed')),
  confirmed_by text check (confirmed_by in ('provider','manual')),   -- origem explícita da confirmação
  provider text, provider_ref text, note text default '',
  created_at timestamptz not null default now(), confirmed_at timestamptz,
  check (status <> 'confirmed' or confirmed_by is not null)
);
create unique index if not exists salon_pay_provider_ref on salon_payments(provider, provider_ref) where provider_ref is not null;

create table if not exists salon_waitlist (
  id uuid primary key default gen_random_uuid(),
  client_name text not null, phone text not null, service_ids uuid[] not null,
  date_from date not null, date_to date not null, periods text[] not null default '{}', weekdays int[],
  flexible boolean not null default false, notes text default '',
  status text not null default 'waiting' check (status in ('waiting','notified','booked','expired','canceled')),
  notified_at timestamptz, booked_appointment_id uuid references salon_appointments(id) on delete set null,
  created_at timestamptz not null default now()
);

-- Fila de saída. "Enviado" só é gravado com confirmação do provedor ou marcação manual explícita.
create table if not exists salon_notifications (
  id uuid primary key default gen_random_uuid(),
  audience text not null check (audience in ('admin','client')),
  kind text not null, channel text not null default 'inapp' check (channel in ('inapp','whatsapp','email')),
  appointment_id uuid references salon_appointments(id) on delete cascade, waitlist_id uuid references salon_waitlist(id) on delete cascade,
  client_id uuid references salon_clients(id) on delete cascade, meta jsonb not null default '{}',
  status text not null default 'pending' check (status in ('unread','read','pending','sent','failed','manual_sent','dismissed')),
  error text, provider_id text, created_at timestamptz not null default now(), sent_at timestamptz
);
create index if not exists salon_notif_status_idx on salon_notifications(audience, status);
create unique index if not exists salon_notif_once on salon_notifications(appointment_id, kind) where audience = 'client' and kind in ('reminder_24h','reminder_2h','satisfaction','post_care','pre_care','presence_request');

create table if not exists salon_coupons (
  id uuid primary key default gen_random_uuid(), code text not null unique, type text not null check (type in ('percent','fixed')),
  value numeric(10,2) not null, active boolean not null default true, max_uses int, uses int not null default 0, valid_until date
);
create table if not exists salon_giftcards (
  id uuid primary key default gen_random_uuid(), code text not null unique, balance numeric(10,2) not null check (balance >= 0),
  buyer_name text default '', recipient_name text default '', created_at timestamptz not null default now()
);
create table if not exists salon_feedback (
  id uuid primary key default gen_random_uuid(), appointment_id uuid not null unique references salon_appointments(id) on delete cascade,
  rating int not null check (rating between 1 and 5), comment text default '', created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------- triggers
create or replace function salon_touch() returns trigger language plpgsql security definer set search_path = public as $$
begin
  new.updated_at := now(); return new;
end $$;
drop trigger if exists salon_appt_touch on salon_appointments;
create trigger salon_appt_touch before update on salon_appointments for each row execute function salon_touch();
drop trigger if exists salon_settings_touch on salon_settings;
create trigger salon_settings_touch before update on salon_settings for each row execute function salon_touch();

create or replace function salon_sync_occupancy() returns trigger language plpgsql security definer set search_path = public as $$
declare base int := (new.date - date '2000-01-01') * 1440;
begin
  delete from salon_occupancy where appointment_id = new.id;
  if new.status in ('pending','confirmed','in_progress','completed') then
    insert into salon_occupancy(appointment_id, date, start_min, end_min, during)
    select new.id, new.date, (x->>0)::int, (x->>1)::int, int4range(base + (x->>0)::int, base + (x->>1)::int)
    from jsonb_array_elements(case when jsonb_array_length(new.occupancy) > 0 then new.occupancy else jsonb_build_array(jsonb_build_array(new.start_min, new.end_min)) end) x;
  end if;
  return null;
end $$;
drop trigger if exists salon_appt_occ on salon_appointments;
create trigger salon_appt_occ after insert or update of date, start_min, end_min, status, occupancy on salon_appointments for each row execute function salon_sync_occupancy();

-- Aviso em tempo real (Supabase Realtime broadcast) SEM dados pessoais: o cliente só recarrega os horários.
create or replace function salon_broadcast() returns trigger language plpgsql security definer set search_path = public as $$
begin
  begin perform realtime.send('{}'::jsonb, 'changed', 'salon-agenda', false); exception when others then null; end;
  return null;
end $$;
do $$ declare t text; begin
  foreach t in array array['salon_appointments','salon_blocks','salon_exceptions','salon_weekly_hours','salon_settings','salon_services'] loop
    execute format('drop trigger if exists %I on %I', t || '_bc', t);
    execute format('create trigger %I after insert or update or delete on %I for each statement execute function salon_broadcast()', t || '_bc', t);
  end loop;
end $$;

-- ------------------------------------------------------------ helpers de regra
create or replace function salon_today() returns record language sql stable set search_path = public as $$
  select (now() at time zone s.timezone)::date as d, (extract(hour from now() at time zone s.timezone) * 60 + extract(minute from now() at time zone s.timezone))::int as m from salon_settings s where id = 1
$$;

create or replace function salon_windows(p_date date) returns table (w_start int, w_end int)
language plpgsql stable security definer set search_path = public as $$
declare ex salon_exceptions; wh salon_weekly_hours; o int; c int; br jsonb; cur int; b record;
begin
  select * into ex from salon_exceptions where date = p_date;
  if found and ex.closed then return; end if;
  if found and ex.open_min is not null and ex.close_min is not null then o := ex.open_min; c := ex.close_min; br := ex.breaks;
  else
    select * into wh from salon_weekly_hours where weekday = extract(dow from p_date)::int;
    if not found or not wh.open then return; end if;
    o := wh.open_min; c := wh.close_min; br := wh.breaks;
  end if;
  if c <= o then return; end if;
  cur := o;
  for b in select (x->>'start')::int as s, (x->>'end')::int as e from jsonb_array_elements(coalesce(br, '[]')) x order by 1 loop
    if b.e <= cur then continue; end if;
    if b.s >= c then exit; end if;
    if b.s > cur then w_start := cur; w_end := b.s; return next; end if;
    cur := greatest(cur, b.e);
  end loop;
  if cur < c then w_start := cur; w_end := c; return next; end if;
end $$;

create or replace function salon_block_hits(b salon_blocks, p_date date) returns boolean language sql immutable as $$
  select p_date >= b.date_start
     and (coalesce(b.date_end, case when coalesce(cardinality(b.weekdays),0) > 0 then null else b.date_start end) is null
          or p_date <= coalesce(b.date_end, case when coalesce(cardinality(b.weekdays),0) > 0 then null else b.date_start end))
     and (coalesce(cardinality(b.weekdays),0) = 0 or extract(dow from p_date)::int = any (b.weekdays))
$$;

-- Intervalos ocupados do dia (agendamentos + bloqueios, sem distinção).
create or replace function salon_busy_for(p_date date, p_ignore uuid default null) returns table (b_start int, b_end int)
language sql stable security definer set search_path = public as $$
  select o.start_min, o.end_min from salon_occupancy o join salon_appointments a on a.id = o.appointment_id
   where o.date = p_date and a.id is distinct from p_ignore
  union all
  select coalesce(b.start_min, 0), coalesce(b.end_min, 1440) from salon_blocks b where salon_block_hits(b, p_date)
$$;

-- Libera sinais não pagos cuja reserva temporária expirou.
create or replace function salon_expire_holds() returns void language sql security definer set search_path = public as $$
  update salon_appointments set status = 'canceled', canceled_at = now(), canceled_by = 'system', cancel_reason = 'Sinal não confirmado a tempo'
   where status = 'pending' and payment_status = 'pending' and approval_required = false and hold_expires_at is not null and hold_expires_at < now()
$$;

create or replace function salon_resolve_items(p_sel jsonb) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare r jsonb := '[]'; s jsonb; sv salon_services; v jsonb;
begin
  if jsonb_typeof(p_sel) <> 'array' or jsonb_array_length(p_sel) = 0 or jsonb_array_length(p_sel) > 8 then raise exception 'invalid_services'; end if;
  for s in select * from jsonb_array_elements(p_sel) loop
    select * into sv from salon_services where id = (s->>'service_id')::uuid and active;
    if not found then raise exception 'service_unavailable'; end if;
    v := null;
    if jsonb_array_length(sv.variants) > 0 then
      select x into v from jsonb_array_elements(sv.variants) x where x->>'id' = s->>'variant_id' limit 1;
      if v is null then raise exception 'variant_required'; end if;
    end if;
    r := r || jsonb_build_array(jsonb_build_object(
      'service_id', sv.id, 'name', sv.name, 'variant_id', v->>'id', 'variant_label', v->>'label',
      'duration_min', coalesce((v->>'duration_min')::int, sv.duration_min), 'price', coalesce((v->>'price')::numeric, sv.price),
      'price_type', sv.price_type, 'buffer_after_min', sv.buffer_after_min, 'stages', sv.stages,
      'needs_evaluation', sv.needs_evaluation, 'manual_approval', sv.requires_manual_approval or coalesce((v->>'manual_approval')::boolean, false),
      'deposit_type', sv.deposit_type, 'deposit_value', sv.deposit_value, 'prep_notes', sv.prep_notes, 'post_notes', sv.post_notes,
      'available_weekdays', to_jsonb(sv.available_weekdays), 'available_from_min', sv.available_from_min, 'available_to_min', sv.available_to_min,
      'combinable', sv.combinable, 'incompatible_with', to_jsonb(sv.incompatible_with)));
  end loop;
  -- combinações permitidas
  if jsonb_array_length(r) > 1 then
    if exists (select 1 from jsonb_array_elements(r) i where (i->>'combinable')::boolean = false) then raise exception 'not_combinable'; end if;
    if exists (select 1 from jsonb_array_elements(r) i, jsonb_array_elements(r) j
               where i <> j and (i->'incompatible_with') @> to_jsonb(j->>'service_id')) then raise exception 'not_combinable'; end if;
  end if;
  return r;
end $$;

-- Duração total + intervalos que exigem presença (espelha planFor em availability.js).
create or replace function salon_plan(p_items jsonb) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare st salon_settings; it jsonb; stg jsonb; t int := 0; ex jsonb := '[]'; buf int; n int; sum_st int; use_st boolean; mins int; last_end int;
begin
  select * into st from salon_settings where id = 1;
  buf := st.buffer_min;
  for it in select * from jsonb_array_elements(p_items) loop
    buf := greatest(buf, coalesce((it->>'buffer_after_min')::int, 0));
    select coalesce(sum((x->>'minutes')::int), 0) into sum_st from jsonb_array_elements(coalesce(it->'stages', '[]')) x;
    use_st := st.processing_stages_enabled and jsonb_array_length(coalesce(it->'stages', '[]')) > 0 and sum_st = (it->>'duration_min')::int;
    for stg in select * from jsonb_array_elements(case when use_st then it->'stages' else jsonb_build_array(jsonb_build_object('minutes', (it->>'duration_min')::int, 'exclusive', true)) end) loop
      mins := (stg->>'minutes')::int;
      if coalesce((stg->>'exclusive')::boolean, true) then
        n := jsonb_array_length(ex);
        if n > 0 and (ex->(n-1)->>1)::int = t then
          ex := jsonb_set(ex, array[(n-1)::text, '1'], to_jsonb(t + mins));
        else ex := ex || jsonb_build_array(jsonb_build_array(t, t + mins)); end if;
      end if;
      t := t + mins;
    end loop;
  end loop;
  n := jsonb_array_length(ex);
  if n > 0 then last_end := (ex->(n-1)->>1)::int; ex := jsonb_set(ex, array[(n-1)::text, '1'], to_jsonb(last_end + buf)); end if;
  return jsonb_build_object('duration', t, 'exclusive', ex, 'buffer', buf);
end $$;

-- Valida um horário no servidor (as mesmas regras do motor no navegador).
create or replace function salon_check_slot(p_date date, p_start int, p_plan jsonb, p_items jsonb, p_ignore uuid default null, p_enforce_advance boolean default true) returns void
language plpgsql stable security definer set search_path = public as $$
declare st salon_settings; td record; dur int := (p_plan->>'duration')::int; w record; ok boolean := false; iv jsonb; b record; cnt int; it jsonb;
begin
  select * into st from salon_settings where id = 1;
  select * into td from salon_today() as t(d date, m int);
  if p_date < td.d then raise exception 'slot_unavailable'; end if;
  if p_enforce_advance then
    if (p_date - td.d) > st.max_advance_days then raise exception 'slot_unavailable'; end if;
    if ((p_date - td.d) * 1440 + p_start) < (td.m + st.min_advance_hours * 60) then raise exception 'slot_unavailable'; end if;
  end if;
  for w in select * from salon_windows(p_date) loop
    if p_start >= w.w_start and p_start + dur <= w.w_end and (p_start - w.w_start) % st.slot_step_min = 0 then ok := true; end if;
  end loop;
  if not ok then raise exception 'slot_unavailable'; end if;
  if st.daily_limit is not null then
    select count(*) into cnt from salon_appointments where date = p_date and status in ('pending','confirmed','in_progress','completed') and id is distinct from p_ignore;
    if cnt >= st.daily_limit then raise exception 'slot_unavailable'; end if;
  end if;
  for it in select * from jsonb_array_elements(p_items) loop
    if jsonb_typeof(it->'available_weekdays') = 'array' and jsonb_array_length(it->'available_weekdays') > 0
       and not (it->'available_weekdays') @> to_jsonb(extract(dow from p_date)::int) then raise exception 'slot_unavailable'; end if;
    if (it->>'available_from_min') is not null and p_start < (it->>'available_from_min')::int then raise exception 'slot_unavailable'; end if;
    if (it->>'available_to_min') is not null and p_start + dur > (it->>'available_to_min')::int then raise exception 'slot_unavailable'; end if;
  end loop;
  for iv in select * from jsonb_array_elements(p_plan->'exclusive') loop
    for b in select * from salon_busy_for(p_date, p_ignore) loop
      if p_start + (iv->>0)::int < b.b_end and b.b_start < p_start + (iv->>1)::int then raise exception 'slot_unavailable'; end if;
    end loop;
  end loop;
end $$;

create or replace function salon_abs_occupancy(p_plan jsonb, p_start int) returns jsonb language sql immutable as $$
  select coalesce(jsonb_agg(jsonb_build_array((x->>0)::int + p_start, (x->>1)::int + p_start)), '[]') from jsonb_array_elements(p_plan->'exclusive') x
$$;

create or replace function salon_notify_admin(p_kind text, p_appt uuid) returns void language plpgsql security definer set search_path = public as $$
declare st salon_settings; pref jsonb;
begin
  select * into st from salon_settings where id = 1;
  pref := coalesce(st.notification_prefs->p_kind, '{"inapp":true}');
  if coalesce((pref->>'inapp')::boolean, true) then insert into salon_notifications(audience, kind, channel, appointment_id, status) values ('admin', p_kind, 'inapp', p_appt, 'unread'); end if;
  if coalesce((pref->>'whatsapp')::boolean, false) and st.whatsapp_mode = 'api' then insert into salon_notifications(audience, kind, channel, appointment_id, status) values ('admin', p_kind, 'whatsapp', p_appt, 'pending'); end if;
end $$;

create or replace function salon_client_msg(p_kind text, p_appt uuid) returns void language sql security definer set search_path = public as $$
  insert into salon_notifications(audience, kind, channel, appointment_id, status) values ('client', p_kind, 'whatsapp', p_appt, 'pending')
$$;

create or replace function salon_norm_phone(p text) returns text language sql immutable as $$
  select case when length(regexp_replace(coalesce(p,''), '\D', '', 'g')) between 10 and 11 then '55' || regexp_replace(p, '\D', '', 'g') else regexp_replace(coalesce(p,''), '\D', '', 'g') end
$$;

-- Visão pública de um agendamento (nunca expõe dados internos).
create or replace function salon_public_view(a salon_appointments) returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', a.id, 'status', a.status, 'date', a.date, 'start_min', a.start_min, 'end_min', a.end_min, 'duration_min', a.duration_min,
    'items', a.items, 'estimated_total', a.estimated_total, 'discount', a.discount, 'deposit_required', a.deposit_required, 'payment_status', a.payment_status,
    'approval_required', a.approval_required, 'client_name', a.client_name, 'presence_confirmed_at', a.presence_confirmed_at,
    'reschedule_count', a.reschedule_count, 'manage_token', a.manage_token, 'hold_expires_at', a.hold_expires_at, 'notes', a.notes, 'rated', exists (select 1 from salon_feedback f where f.appointment_id = a.id))
$$;

-- ---------------------------------------------------------------- RPCs públicas
create or replace function salon_public_config() returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'settings', (select to_jsonb(s) - 'notification_prefs' - 'messages' - 'id' - 'updated_at' from salon_settings s where id = 1),
    'services', (select coalesce(jsonb_agg(to_jsonb(v) order by v.sort, v.name), '[]') from salon_services v where active),
    'weekly_hours', (select coalesce(jsonb_agg(to_jsonb(w) order by weekday), '[]') from salon_weekly_hours w),
    'exceptions', (select coalesce(jsonb_agg(jsonb_build_object('date', e.date, 'closed', e.closed, 'open_min', e.open_min, 'close_min', e.close_min, 'breaks', e.breaks)), '[]') from salon_exceptions e where e.date >= current_date - 1),
    'server_now', (select jsonb_build_object('date', t.d, 'min', t.m) from salon_today() as t(d date, m int)))
$$;

create or replace function salon_public_busy(p_from date, p_to date) returns jsonb
language plpgsql security definer set search_path = public as $$
declare d date; res jsonb := '{}'; cnt jsonb := '{}'; ivs jsonb; n int;
begin
  if p_to - p_from > 400 then raise exception 'range_too_large'; end if;
  perform salon_expire_holds();
  for d in select generate_series(p_from, p_to, interval '1 day')::date loop
    select coalesce(jsonb_agg(jsonb_build_array(b_start, b_end)), '[]') into ivs from salon_busy_for(d);
    if jsonb_array_length(ivs) > 0 then res := res || jsonb_build_object(d::text, ivs); end if;
    select count(*) into n from salon_appointments where date = d and status in ('pending','confirmed','in_progress','completed');
    if n > 0 then cnt := cnt || jsonb_build_object(d::text, n); end if;
  end loop;
  return jsonb_build_object('busy', res, 'counts', cnt);
end $$;

create or replace function salon_book(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  st salon_settings; items jsonb; plan jsonb; dur int; v_date date := (p->>'date')::date; v_start int := (p->>'start_min')::int;
  v_phone text := salon_norm_phone(p->>'phone'); nm text := btrim(coalesce(p->>'name', '')); cl salon_clients; a salon_appointments;
  subtotal numeric := 0; known boolean := true; it jsonb; dep numeric := 0; disc numeric := 0; total numeric; cp salon_coupons; v_coupon text;
  need_appr boolean; status_ text; hold timestamptz; src text := coalesce(nullif(p->>'source', ''), 'online'); photos jsonb := coalesce(p->'reference_photos', '[]');
begin
  select * into st from salon_settings where id = 1;
  perform salon_expire_holds();
  perform pg_advisory_xact_lock(hashtext('salon-book-' || v_date::text));
  if not coalesce((p->>'accepted_policy')::boolean, false) then raise exception 'policy_required'; end if;
  if length(nm) < 3 or length(nm) > 120 then raise exception 'invalid_name'; end if;
  if v_phone !~ '^55[0-9]{10,11}$' then raise exception 'invalid_phone'; end if;
  if src not in ('online','instagram','whatsapp') then src := 'online'; end if;   -- origem declarada pelo link; o público nunca grava canais internos
  if jsonb_typeof(photos) <> 'array' or jsonb_array_length(photos) > 3 then raise exception 'too_many_photos'; end if;
  items := salon_resolve_items(p->'items');
  plan := salon_plan(items); dur := (plan->>'duration')::int;
  perform salon_check_slot(v_date, v_start, plan, items);

  for it in select * from jsonb_array_elements(items) loop
    if (it->>'price') is null then known := false; else subtotal := subtotal + (it->>'price')::numeric; end if;
    if it->>'deposit_type' = 'fixed' then dep := dep + (it->>'deposit_value')::numeric;
    elsif it->>'deposit_type' = 'percent' and (it->>'price') is not null then dep := dep + round((it->>'price')::numeric * (it->>'deposit_value')::numeric) / 100; end if;
  end loop;
  if nullif(p->>'coupon', '') is not null and coalesce((st.features->>'coupons')::boolean, false) then
    select * into cp from salon_coupons where upper(code) = upper(p->>'coupon') and active
       and (valid_until is null or valid_until >= (select d from salon_today() as t(d date, m int))) and (max_uses is null or uses < max_uses);
    if not found then raise exception 'invalid_coupon'; end if;
    disc := least(round(case when cp.type = 'percent' then subtotal * cp.value / 100 else cp.value end, 2), subtotal);
    update salon_coupons set uses = uses + 1 where id = cp.id; v_coupon := cp.code;
  end if;
  total := subtotal - disc; dep := least(dep, total);

  need_appr := st.require_manual_approval
    or exists (select 1 from jsonb_array_elements(items) i where (i->>'needs_evaluation')::boolean or (i->>'manual_approval')::boolean);
  status_ := case when need_appr or dep > 0 then 'pending' else 'confirmed' end;
  hold := case when dep > 0 and not need_appr then now() + make_interval(mins => st.deposit_hold_minutes) end;

  insert into salon_clients(name, phone, email, marketing_consent, consent_at)
  values (nm, v_phone, left(coalesce(p->>'email', ''), 160), coalesce((p->>'marketing_consent')::boolean, false), case when coalesce((p->>'marketing_consent')::boolean, false) then now() end)
  on conflict (phone) do update set email = case when excluded.email <> '' then excluded.email else salon_clients.email end,
     marketing_consent = salon_clients.marketing_consent or excluded.marketing_consent,
     consent_at = coalesce(salon_clients.consent_at, excluded.consent_at)
  returning * into cl;

  insert into salon_appointments(client_id, client_name, client_phone, date, start_min, end_min, duration_min, status, approval_required, items, occupancy,
      estimated_total, discount, deposit_required, payment_status, hold_expires_at, source, notes, reference_photos, coupon_code, policy_accepted_at)
  values (cl.id, cl.name, cl.phone, v_date, v_start, v_start + dur, dur, status_, need_appr, items, salon_abs_occupancy(plan, v_start),
      total, disc, dep, case when dep > 0 then 'pending' else 'none' end, hold, src, left(coalesce(p->>'notes', ''), 1000), photos, v_coupon, now())
  returning * into a;

  update salon_waitlist set status = 'booked', booked_appointment_id = a.id where status in ('waiting','notified') and phone = cl.phone;
  perform salon_notify_admin(case when need_appr then 'approval_needed' else 'new_booking' end, a.id);
  perform salon_client_msg(case when status_ = 'confirmed' then 'booking_confirmed' else 'booking_pending' end, a.id);
  return jsonb_build_object('appointment', salon_public_view(a), 'token', a.manage_token);
exception when exclusion_violation then raise exception 'slot_unavailable';
end $$;

create or replace function salon_get_booking(p_token text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a salon_appointments; st salon_settings;
begin
  perform salon_expire_holds();
  select * into a from salon_appointments where manage_token = p_token;
  if not found then raise exception 'not_found'; end if;
  select * into st from salon_settings where id = 1;
  return jsonb_build_object('appointment', salon_public_view(a), 'server_now', (select jsonb_build_object('date', t.d, 'min', t.m) from salon_today() as t(d date, m int)));
end $$;

create or replace function salon_client_action(p_token text, p_action text, p jsonb default '{}') returns jsonb
language plpgsql security definer set search_path = public as $$
declare a salon_appointments; st salon_settings; td record; hrs numeric; items jsonb; plan jsonb; dur int; nd date; ns int;
begin
  select * into st from salon_settings where id = 1;
  select * into td from salon_today() as t(d date, m int);
  select * into a from salon_appointments where manage_token = p_token for update;
  if not found then raise exception 'not_found'; end if;
  hrs := ((a.date - td.d) * 1440 + a.start_min - td.m) / 60.0;

  if p_action = 'confirm_presence' then
    if a.status not in ('pending','confirmed') or hrs < 0 then raise exception 'not_allowed'; end if;
    update salon_appointments set presence_confirmed_at = now() where id = a.id returning * into a;
    perform salon_notify_admin('presence_confirmed', a.id);

  elsif p_action = 'cancel' then
    if a.status not in ('pending','confirmed') or hrs < 0 then raise exception 'not_allowed'; end if;
    if hrs < st.cancel_limit_hours then raise exception 'too_late'; end if;
    update salon_appointments set status = 'canceled', canceled_at = now(), canceled_by = 'client', cancel_reason = left(coalesce(p->>'reason', ''), 300) where id = a.id returning * into a;
    perform salon_notify_admin('client_canceled', a.id);
    perform salon_notify_admin('slot_freed', a.id);
    perform salon_client_msg('booking_canceled', a.id);

  elsif p_action = 'reschedule' then
    if a.status not in ('pending','confirmed') or hrs < 0 then raise exception 'not_allowed'; end if;
    if hrs < st.reschedule_limit_hours or a.reschedule_count >= st.reschedule_max then raise exception 'too_late'; end if;
    nd := (p->>'date')::date; ns := (p->>'start_min')::int;
    perform pg_advisory_xact_lock(hashtext('salon-book-' || nd::text));
    items := a.items;   -- mesmo serviço e mesma duração do snapshot original
    select jsonb_build_object('duration', a.duration_min, 'exclusive', (select coalesce(jsonb_agg(jsonb_build_array((x->>0)::int - a.start_min, (x->>1)::int - a.start_min)), '[]') from jsonb_array_elements(a.occupancy) x)) into plan;
    if jsonb_array_length(plan->'exclusive') = 0 then plan := jsonb_build_object('duration', a.duration_min, 'exclusive', jsonb_build_array(jsonb_build_array(0, a.duration_min))); end if;
    perform salon_check_slot(nd, ns, plan, items, a.id);
    update salon_appointments set date = nd, start_min = ns, end_min = ns + a.duration_min, occupancy = salon_abs_occupancy(plan, ns),
       reschedule_count = reschedule_count + 1, presence_confirmed_at = null where id = a.id returning * into a;
    perform salon_notify_admin('client_rescheduled', a.id);
    perform salon_notify_admin('slot_freed', a.id);
    perform salon_client_msg('booking_rescheduled', a.id);

  elsif p_action = 'rate' then
    if a.status <> 'completed' then raise exception 'not_allowed'; end if;
    insert into salon_feedback(appointment_id, rating, comment) values (a.id, (p->>'rating')::int, left(coalesce(p->>'comment', ''), 500)) on conflict (appointment_id) do nothing;
  else raise exception 'invalid_action'; end if;
  return jsonb_build_object('appointment', salon_public_view(a));
exception when exclusion_violation then raise exception 'slot_unavailable';
end $$;

create or replace function salon_join_waitlist(p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare w salon_waitlist; ph text := salon_norm_phone(p->>'phone'); ids uuid[]; n int;
begin
  if ph !~ '^55[0-9]{10,11}$' then raise exception 'invalid_phone'; end if;
  if length(btrim(coalesce(p->>'name', ''))) < 3 then raise exception 'invalid_name'; end if;
  select array_agg(x::uuid) into ids from jsonb_array_elements_text(p->'service_ids') x;
  select count(*) into n from salon_services where id = any (ids) and active;
  if ids is null or n <> cardinality(ids) then raise exception 'service_unavailable'; end if;
  if (p->>'date_to')::date < (p->>'date_from')::date or (p->>'date_to')::date - (p->>'date_from')::date > 120 then raise exception 'invalid_dates'; end if;
  if (select count(*) from salon_waitlist where phone = ph and status = 'waiting') >= 5 then raise exception 'too_many_requests'; end if;
  insert into salon_waitlist(client_name, phone, service_ids, date_from, date_to, periods, weekdays, flexible, notes)
  values (btrim(p->>'name'), ph, ids, (p->>'date_from')::date, (p->>'date_to')::date,
    coalesce((select array_agg(x) from jsonb_array_elements_text(coalesce(p->'periods', '[]')) x where x in ('morning','afternoon','evening')), '{}'),
    (select array_agg(x::int) from jsonb_array_elements_text(coalesce(p->'weekdays', '[]')) x), coalesce((p->>'flexible')::boolean, false), left(coalesce(p->>'notes', ''), 300))
  returning * into w;
  insert into salon_notifications(audience, kind, channel, waitlist_id, status) values ('admin', 'waitlist_joined', 'inapp', w.id, 'unread');
  return w.id;
end $$;

-- Pagamento: confirmação só pelo provedor (service_role) ou manualmente pela administradora (origem gravada).
create or replace function salon_confirm_payment(p_appt uuid, p_amount numeric, p_method text, p_by text, p_provider text default null, p_ref text default null) returns void
language plpgsql security definer set search_path = public as $$
declare a salon_appointments; paid numeric;
begin
  if not (salon_is_admin() or auth.role() = 'service_role') then raise exception 'forbidden'; end if;
  if p_by = 'provider' and auth.role() <> 'service_role' then raise exception 'forbidden'; end if;
  if p_by not in ('provider','manual') then raise exception 'invalid_origin'; end if;
  select * into a from salon_appointments where id = p_appt for update;
  if not found then raise exception 'not_found'; end if;
  insert into salon_payments(appointment_id, amount, kind, method, status, confirmed_by, provider, provider_ref, confirmed_at)
  values (a.id, p_amount, case when p_amount >= a.deposit_required and a.deposit_required > 0 then 'deposit' else 'balance' end, p_method, 'confirmed', p_by, p_provider, p_ref, now());
  select coalesce(sum(case when kind = 'refund' then -amount else amount end), 0) into paid from salon_payments where appointment_id = a.id and status = 'confirmed';
  update salon_appointments set payment_status = case when paid >= coalesce(final_total, estimated_total) and paid > 0 then 'paid' when paid > 0 then 'partial' else payment_status end,
     hold_expires_at = null,
     status = case when status = 'pending' and not approval_required and paid >= deposit_required then 'confirmed' else status end
   where id = a.id;
  perform salon_notify_admin('payment_confirmed', a.id);
end $$;

-- Lembretes: chame periodicamente (pg_cron a cada 15 min). Idempotente (índice único salon_notif_once).
create or replace function salon_enqueue_reminders() returns int
language plpgsql security definer set search_path = public as $$
declare st salon_settings; td record; n int := 0; h int; a record; k text;
begin
  select * into st from salon_settings where id = 1; if not st.reminders_enabled then return 0; end if;
  select * into td from salon_today() as t(d date, m int);
  for h in select (jsonb_array_elements_text(st.reminder_hours))::int loop
    k := 'reminder_' || h || 'h';
    for a in select id from salon_appointments where status in ('pending','confirmed')
        and ((date - td.d) * 1440 + start_min - td.m) between 0 and h * 60 loop
      insert into salon_notifications(audience, kind, channel, appointment_id, status) values ('client', k, 'whatsapp', a.id, 'pending') on conflict do nothing;
      if found then n := n + 1; end if;
    end loop;
  end loop;
  return n;
end $$;

-- ------------------------------------------------------------------- RLS
do $$ declare t text; begin
  foreach t in array array['salon_admins','salon_settings','salon_weekly_hours','salon_exceptions','salon_blocks','salon_services','salon_clients','salon_appointments','salon_occupancy','salon_payments','salon_waitlist','salon_notifications','salon_coupons','salon_giftcards','salon_feedback'] loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists %I on %I', t || '_admin', t);
    if t = 'salon_admins' then
      execute format('create policy %I on %I for select to authenticated using (user_id = auth.uid())', t || '_admin', t);
    else
      execute format('create policy %I on %I for all to authenticated using (salon_is_admin()) with check (salon_is_admin())', t || '_admin', t);
    end if;
  end loop;
end $$;

revoke all on all functions in schema public from public;
do $$ begin
  -- públicas (validam tudo internamente)
  grant execute on function salon_public_config(), salon_public_busy(date, date), salon_book(jsonb), salon_get_booking(text),
    salon_client_action(text, text, jsonb), salon_join_waitlist(jsonb) to anon, authenticated;
  grant execute on function salon_is_admin(), salon_claim_admin(), salon_confirm_payment(uuid, numeric, text, text, text, text), salon_enqueue_reminders(), salon_expire_holds() to authenticated;
exception when undefined_object then null; end $$;

-- Realtime para o painel (autenticado, protegido por RLS).
do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    begin alter publication supabase_realtime add table salon_appointments, salon_blocks, salon_notifications, salon_waitlist; exception when duplicate_object then null; end;
  end if;
end $$;

-- Storage: fotos do salão (leitura pública) e fotos de referência enviadas pelas clientes (privadas).
do $$ begin
  if to_regclass('storage.buckets') is not null then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
      ('salon-media', 'salon-media', true, 5242880, array['image/jpeg','image/png','image/webp']),
      ('salon-refs', 'salon-refs', false, 3145728, array['image/jpeg','image/png','image/webp']) on conflict (id) do nothing;
    drop policy if exists salon_media_admin on storage.objects;
    create policy salon_media_admin on storage.objects for all to authenticated using (bucket_id in ('salon-media','salon-refs') and salon_is_admin()) with check (bucket_id in ('salon-media','salon-refs') and salon_is_admin());
    drop policy if exists salon_refs_upload on storage.objects;
    create policy salon_refs_upload on storage.objects for insert to anon, authenticated with check (bucket_id = 'salon-refs' and (storage.foldername(name))[1] = 'incoming');
  end if;
end $$;
