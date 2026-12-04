-- Perfis de acesso: administradora (salon_admins), cliente com conta (opcional) e visitante (anon).
-- Cliente com conta NÃO tem acesso a tabelas: só às RPCs abaixo, que devolvem a visão pública dos PRÓPRIOS agendamentos
-- (sem anotações privadas). A conta é vinculada a uma ficha de cliente pelo e-mail JÁ CONFIRMADO no Supabase Auth.
alter table salon_clients add column if not exists user_id uuid unique;

create or replace function salon_my_role() returns text language sql stable security definer set search_path = public as $$
  select case when auth.uid() is null then 'anon'
              when exists (select 1 from salon_admins where user_id = auth.uid()) then 'admin' else 'client' end
$$;

create or replace function salon_link_account(p_name text default null, p_phone text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); em text; confirmed boolean; meta jsonb; cl salon_clients; nm text; ph text;
begin
  if uid is null then raise exception 'not_authenticated'; end if;
  select lower(email), email_confirmed_at is not null, coalesce(raw_user_meta_data, '{}') into em, confirmed, meta from auth.users where id = uid;
  if not confirmed then raise exception 'email_not_confirmed'; end if;
  select * into cl from salon_clients where user_id = uid;
  if not found then
    select * into cl from salon_clients where lower(email) = em and user_id is null order by created_at limit 1;
    if found then
      update salon_clients set user_id = uid where id = cl.id returning * into cl;
    else
      nm := btrim(coalesce(p_name, meta->>'name', '')); ph := salon_norm_phone(coalesce(p_phone, meta->>'phone'));
      if length(nm) < 3 then raise exception 'invalid_name'; end if;
      if ph !~ '^55[0-9]{10,11}$' then raise exception 'invalid_phone'; end if;
      if exists (select 1 from salon_clients where phone = ph) then raise exception 'phone_in_use'; end if;
      insert into salon_clients(name, phone, email, user_id) values (nm, ph, em, uid) returning * into cl;
    end if;
  end if;
  return jsonb_build_object('name', cl.name, 'phone', cl.phone, 'email', cl.email);
end $$;

create or replace function salon_my_bookings() returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(salon_public_view(a) order by a.date desc, a.start_min desc), '[]')
    from salon_appointments a join salon_clients c on c.id = a.client_id where c.user_id = auth.uid() and auth.uid() is not null
$$;

revoke all on function salon_my_role(), salon_link_account(text, text), salon_my_bookings() from public;
grant execute on function salon_my_role(), salon_link_account(text, text), salon_my_bookings() to anon, authenticated;
