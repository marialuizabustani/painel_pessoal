-- Testes de regra de negócio da migração (rodam em Postgres 14+; ver tests/sql/run.sh)
\set ON_ERROR_STOP on
create or replace function assert(cond boolean, msg text) returns void language plpgsql as $$ begin if not coalesce(cond, false) then raise exception 'FALHOU: %', msg; end if; end $$;
create or replace function expect_error(sql text, code text) returns void language plpgsql as $$
begin execute sql; raise exception 'FALHOU: esperava erro % em %', code, sql;
exception when others then if sqlerrm <> code then raise exception 'FALHOU: erro % (esperado %) em %', sqlerrm, code, sql; end if; end $$;

-- Cenário do exemplo 1: dia 2026-12-15 (terça), expediente 09–14, almoço bloqueado 13–14, cliente ocupa 10–11
insert into salon_exceptions(date, closed, open_min, close_min, breaks, note) values ('2026-12-15', false, 540, 840, '[]', 'teste');
insert into salon_blocks(date_start, date_end, start_min, end_min, reason) values ('2026-12-15', '2026-12-15', 780, 840, 'Almoço (privado)');
insert into salon_services(id, name, duration_min, price, price_type) values
  ('00000000-0000-0000-0000-0000000000c1', 'Corte', 60, 100, 'fixed'), ('00000000-0000-0000-0000-0000000000c2', 'Escova', 30, 50, 'fixed'),
  ('00000000-0000-0000-0000-0000000000c3', 'Coloração', 120, 300, 'estimate'), ('00000000-0000-0000-0000-0000000000c4', 'Mechas', 180, 500, 'from');
update salon_settings set min_advance_hours = 0, max_advance_days = 400;
insert into salon_clients(id, name, phone) values ('00000000-0000-0000-0000-0000000000a1', 'Cliente Existente', '5511999990000');
insert into salon_appointments(client_id, client_name, client_phone, date, start_min, end_min, duration_min, status, items, estimated_total)
values ('00000000-0000-0000-0000-0000000000a1', 'Cliente Existente', '5511999990000', '2026-12-15', 600, 660, 60, 'confirmed', '[]', 100);

select assert((select count(*) from salon_occupancy where date = '2026-12-15') = 1, 'trigger de ocupação criou 1 linha');

-- público enxerga ocupados e bloqueios de forma idêntica (apenas intervalos)
select assert((salon_public_busy('2026-12-15', '2026-12-15')->'busy'->'2026-12-15') = '[[600,660],[780,840]]'::jsonb, 'busy público = [[600,660],[780,840]]');
select assert(salon_public_busy('2026-12-15','2026-12-15')::text !~ 'Almo|privado|Existente', 'sem vazamento de motivos/clientes');

-- mechas (180 min) nunca cabe; coloração só às 11h; 10:30 conflita
select expect_error($$select salon_book('{"items":[{"service_id":"00000000-0000-0000-0000-0000000000c4"}],"date":"2026-12-15","start_min":660,"name":"Maria Silva","phone":"11988887777","accepted_policy":true}')$$, 'slot_unavailable');
select expect_error($$select salon_book('{"items":[{"service_id":"00000000-0000-0000-0000-0000000000c3"}],"date":"2026-12-15","start_min":630,"name":"Maria Silva","phone":"11988887777","accepted_policy":true}')$$, 'slot_unavailable');
select expect_error($$select salon_book('{"items":[{"service_id":"00000000-0000-0000-0000-0000000000c3"}],"date":"2026-12-15","start_min":540,"name":"Maria Silva","phone":"11988887777","accepted_policy":true}')$$, 'slot_unavailable');
select expect_error($$select salon_book('{"items":[{"service_id":"00000000-0000-0000-0000-0000000000c1"}],"date":"2026-12-15","start_min":660,"name":"Maria Silva","phone":"11988887777","accepted_policy":false}')$$, 'policy_required');
select expect_error($$select salon_book('{"items":[{"service_id":"00000000-0000-0000-0000-0000000000c1"}],"date":"2026-12-15","start_min":660,"name":"Maria Silva","phone":"123","accepted_policy":true}')$$, 'invalid_phone');
select expect_error($$select salon_book('{"items":[{"service_id":"00000000-0000-0000-0000-0000000000c1"}],"date":"2026-12-15","start_min":545,"name":"Maria Silva","phone":"11988887777","accepted_policy":true}')$$, 'slot_unavailable'); -- fora da grade

do $$ declare r jsonb; begin
  r := salon_book('{"items":[{"service_id":"00000000-0000-0000-0000-0000000000c3"}],"date":"2026-12-15","start_min":660,"name":"Maria Silva","phone":"(11) 98888-7777","email":"m@x.com","accepted_policy":true,"notes":"oi"}');
  perform assert(r->'appointment'->>'status' = 'confirmed', 'coloração às 11h confirmada');
  perform assert((r->'appointment'->>'estimated_total')::numeric = 300, 'preço vem do servidor');
  perform assert((r->'appointment'->>'end_min')::int = 780, 'termina às 13h');
  perform assert(length(r->>'token') >= 60, 'token longo');
end $$;
-- agora o dia está lotado: corte às 9h ainda cabe?  9–10 livre: sim; 12h: não (ocupado até 13)
select assert(salon_book('{"items":[{"service_id":"00000000-0000-0000-0000-0000000000c1"}],"date":"2026-12-15","start_min":540,"name":"Joana Souza","phone":"11977776666","accepted_policy":true}')->'appointment'->>'status' = 'confirmed', 'corte 9h ok');
select expect_error($$select salon_book('{"items":[{"service_id":"00000000-0000-0000-0000-0000000000c2"}],"date":"2026-12-15","start_min":570,"name":"Joana Souza","phone":"11977776666","accepted_policy":true}')$$, 'slot_unavailable');
-- exclusão no banco impede sobreposição mesmo em escrita direta
select expect_error($$insert into salon_appointments(client_name, client_phone, date, start_min, end_min, duration_min, status, items) values ('x','1','2026-12-15',540,600,60,'confirmed','[]')$$, 'conflicting key value violates exclusion constraint "salon_no_double_booking"');

-- cancelar libera o horário e avisa a administradora; notificações geradas
do $$ declare tok text; begin
  select manage_token into tok from salon_appointments where client_name = 'Maria Silva';
  perform salon_client_action(tok, 'cancel', '{"reason":"imprevisto"}');
  perform assert((select status from salon_appointments where manage_token = tok) = 'canceled', 'cancelado');
  perform assert((select count(*) from salon_occupancy where date = '2026-12-15') = 2, 'ocupação liberada (restam 2)');
  perform assert((select count(*) from salon_notifications where audience = 'admin' and kind = 'slot_freed') = 1, 'aviso de horário liberado');
end $$;
-- aprovação manual, sinal e retenção temporária
update salon_services set needs_evaluation = true where id = '00000000-0000-0000-0000-0000000000c4';
update salon_services set deposit_type = 'percent', deposit_value = 30 where id = '00000000-0000-0000-0000-0000000000c2';
do $$ declare r jsonb; begin
  r := salon_book('{"items":[{"service_id":"00000000-0000-0000-0000-0000000000c2"}],"date":"2026-12-15","start_min":660,"name":"Ana Paula","phone":"11966665555","accepted_policy":true}');
  perform assert(r->'appointment'->>'status' = 'pending' and (r->'appointment'->>'deposit_required')::numeric = 15, 'sinal 30% de 50 = 15, pendente');
  perform salon_enqueue_reminders();
end $$;
-- horário pendente com sinal segura a vaga; expira se não pago
select expect_error($$select salon_book('{"items":[{"service_id":"00000000-0000-0000-0000-0000000000c2"}],"date":"2026-12-15","start_min":660,"name":"Outra Pessoa","phone":"11955554444","accepted_policy":true}')$$, 'slot_unavailable');
update salon_appointments set hold_expires_at = now() - interval '1 minute' where client_name = 'Ana Paula';
select salon_public_busy('2026-12-15', '2026-12-15');
select assert((select status from salon_appointments where client_name = 'Ana Paula') = 'canceled', 'reserva sem sinal expirou');

-- RLS: público não lê tabelas; autenticada sem ser admin também não
set role anon;
select assert((select count(*) from salon_appointments) = 0 and (select count(*) from salon_clients) = 0, 'anon não lê agenda nem clientes (RLS)');
select expect_error($$insert into salon_blocks(date_start) values ('2030-01-01')$$, 'new row violates row-level security policy for table "salon_blocks"');
select assert(salon_public_config()->'settings' ? 'salon_name' and not (salon_public_config()->'settings' ? 'notification_prefs'), 'config pública sem campos internos');
reset role;
set role authenticated; set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
select assert((select count(*) from salon_appointments) = 0, 'autenticada que não é admin vê 0 linhas');
select assert(salon_claim_admin() = true, 'primeira usuária vira admin');
select assert((select count(*) from salon_appointments) > 0, 'admin vê agenda');
set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
select assert(salon_claim_admin() = false, 'segunda usuária NÃO vira admin');
select assert((select count(*) from salon_appointments) = 0, 'segunda usuária continua sem acesso');
reset role;
select 'OK: todos os testes SQL passaram' as resultado;
