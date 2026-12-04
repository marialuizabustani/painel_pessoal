\set ON_ERROR_STOP on
create or replace function assert(cond boolean, msg text) returns void language plpgsql as $$ begin if not coalesce(cond, false) then raise exception 'FALHOU: %', msg; end if; end $$;
create or replace function expect_error(sql text, code text) returns void language plpgsql as $$
begin execute sql; raise exception 'FALHOU: esperava % em %', code, sql;
exception when others then if sqlerrm <> code then raise exception 'FALHOU: erro % (esperado %)', sqlerrm, code; end if; end $$;
insert into auth.users values ('aaaaaaaa-0000-0000-0000-000000000001', 'Maria@x.com', now(), '{}'), ('aaaaaaaa-0000-0000-0000-000000000002', 'outra@x.com', now(), '{"name":"Outra Pessoa","phone":"11955554444"}'),
  ('aaaaaaaa-0000-0000-0000-000000000003', 'naoconf@x.com', null, '{}'), ('aaaaaaaa-0000-0000-0000-000000000009', 'dona@x.com', now(), '{}');
insert into salon_services(id, name, duration_min, price) values ('00000000-0000-0000-0000-0000000000d1', 'Corte', 60, 100);
update salon_settings set min_advance_hours = 0, max_advance_days = 400;
insert into salon_exceptions(date, closed, open_min, close_min) values ('2026-12-16', false, 540, 1080);
select salon_book('{"items":[{"service_id":"00000000-0000-0000-0000-0000000000d1"}],"date":"2026-12-16","start_min":540,"name":"Maria Silva","phone":"11988887777","email":"maria@x.com","accepted_policy":true}');
update salon_appointments set private_notes = 'segredo da cabeleireira';

-- papéis
select assert(salon_my_role() = 'anon', 'visitante = anon');
set role authenticated; set request.jwt.claim.sub = 'aaaaaaaa-0000-0000-0000-000000000009';
select assert(salon_claim_admin(), 'primeira conta vira admin'); select assert(salon_my_role() = 'admin', 'papel admin');
-- cliente: e-mail não confirmado não vincula
set request.jwt.claim.sub = 'aaaaaaaa-0000-0000-0000-000000000003';
select assert(salon_my_role() = 'client', 'papel client');
select expect_error($$select salon_link_account('Fulana Tal', '11911112222')$$, 'email_not_confirmed');
-- cliente confirmada vincula pelo e-mail e vê só o próprio agendamento, sem dados privados
set request.jwt.claim.sub = 'aaaaaaaa-0000-0000-0000-000000000001';
select assert(salon_link_account()->>'name' = 'Maria Silva', 'vinculou ficha existente pelo e-mail confirmado');
select assert(jsonb_array_length(salon_my_bookings()) = 1, 'vê 1 agendamento');
select assert(salon_my_bookings()::text !~ 'segredo', 'sem anotações privadas');
select assert((select count(*) from salon_appointments) = 0 and (select count(*) from salon_clients) = 0, 'cliente não lê tabelas');
do $$ declare n int; begin update salon_settings set salon_name = 'hack'; get diagnostics n = row_count; perform assert(n = 0, 'cliente não altera configurações'); end $$;
-- outra conta (sem ficha) cria a própria a partir do cadastro; não vê agendamentos alheios
set request.jwt.claim.sub = 'aaaaaaaa-0000-0000-0000-000000000002';
select assert(salon_link_account()->>'phone' = '5511955554444', 'cria ficha com dados do cadastro');
select assert(jsonb_array_length(salon_my_bookings()) = 0, 'não vê agendamentos de outra');
reset role; set role anon; reset request.jwt.claim.sub;
select assert(jsonb_array_length(salon_my_bookings()) = 0, 'anon não vê nada');
select expect_error($$select salon_link_account()$$, 'not_authenticated');
reset role;
select 'OK: testes de contas passaram' as resultado;
