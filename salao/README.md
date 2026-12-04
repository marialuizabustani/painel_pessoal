# Salão — plataforma de agendamento

Duas interfaces sobre o mesmo banco: **site público** (`public/index.html`, sem cadastro nem app) e **painel da cabeleireira** (`public/admin.html`, otimizado para celular).

## Rodar agora (modo demonstração)
```bash
cd salao && npm test        # 39 testes de regras (Node)
npm run serve               # http://localhost:8080 (site) e /admin.html (painel)
```
Sem configuração, os dados ficam no `localStorage` do navegador (as duas abas sincronizam em tempo real). **Não há segurança real nesse modo** — é só para testar. Os serviços vêm como *modelos inativos*, sem preços: ative-os em Serviços.

## Produção (Supabase)
1. Crie um projeto Supabase **dedicado** ao salão (não reutilize o do Radar de Tendências).
2. Aplique `supabase/migrations/20261204120000_salon_schema.sql` (SQL Editor ou `supabase db push`).
3. Auth → desative "Allow new users to sign up" **depois** de criar sua conta em `admin.html` ("Primeiro acesso"): a primeira conta vira administradora (`salon_claim_admin`).
4. Preencha `public/js/config.js` com a URL e a chave **publicável** (nunca a `service_role`).
5. Publique a pasta `public/` (GitHub Pages, Netlify…). Lembretes: agende `select salon_enqueue_reminders();` no pg_cron a cada 15 min (o painel também a chama ao abrir).

## Perfis de acesso
| Perfil | Como entra | O que acessa |
|---|---|---|
| **Visitante** | Sem login | Catálogo, agenda pública (só intervalos) e agendar sem cadastro; gerencia pelo link individual |
| **Cliente (conta opcional)** | `index.html` → "Entrar / criar conta" (Supabase Auth, e-mail confirmado) | Só os **próprios** agendamentos (RPC `salon_my_bookings`, sem anotações privadas); dados pré-preenchidos. Nenhum acesso a tabelas |
| **Profissional (administradora)** | `admin.html` (login seguro; tabela `salon_admins`) | Tudo: agenda, clientes, finanças, configurações |

A conta é vinculada à ficha de cliente pelo **e-mail já confirmado**, nunca só pelo telefone. Conta de cliente que abre `admin.html` recebe "sem acesso". Crie a conta da profissional **antes** de divulgar o site (a primeira a reivindicar vira administradora). No modo demonstração o painel pede um PIN local e a conta da cliente não verifica e-mail.

## Arquitetura e garantias
| Tema | Como é resolvido |
|---|---|
| Dupla reserva | `salon_occupancy` com `EXCLUDE USING gist` — impossível mesmo com escrita direta |
| Privacidade | Tabelas sem acesso público (RLS); o público só chama RPCs. `salon_public_busy` devolve **apenas intervalos**, idênticos para cliente e bloqueio; motivos são privados |
| Validação | Preço, duração, combinações, expediente, antecedência e limite diário são recalculados **no servidor** (`salon_book`) |
| Snapshot | O agendamento guarda cópia dos itens: mudar preço/duração não altera os já feitos |
| Bloqueio × agendamento | Alerta e confirmação explícita; nada é cancelado automaticamente |
| Link do cliente | Token aleatório de 64 hex; confirmar presença, cancelar e reagendar seguem a política configurada |
| Tempo real | Trigger faz `realtime.send` (sem dados pessoais) → o site recarrega horários; o painel usa `postgres_changes`. Há polling de 20 s como reserva |
| Pagamentos | Registro **manual** fica gravado `confirmed_by='manual'`; confirmação do provedor exige `service_role` (`salon_confirm_payment`). Sem dados de cartão. Sinal retém o horário e expira (`deposit_hold_minutes`) |
| WhatsApp | Fila `salon_notifications` guarda *intenção* (tipo + agendamento). Sem API, o painel mostra o texto e o link `wa.me`; só vira "enviada" por marcação explícita |

## O que está pronto × preparado
**Pronto e testado:** catálogo, variações por cabelo, combinação de serviços, calendário inteligente, lista de espera, link do cliente (confirmar/cancelar/reagendar/.ics), agenda dia/semana/mês, bloqueios (intervalo, período, dias seguidos, recorrência), disponibilidade e exceções, agendamento manual e recorrente, CRM, financeiro manual, BI com mapa de calor e CSV, otimização de lacunas, etapas de processamento (desativadas por padrão), cupons, vales, fidelidade, aniversários, renovação, satisfação.

**Preparado, mas exige configuração sua:**
- *WhatsApp API oficial*: criar uma Edge Function que leia `salon_notifications` (`status='pending'`, `channel='whatsapp'`), renderize o modelo aprovado e chame a Cloud API da Meta; só então gravar `sent`/`failed`. Não incluída para não simular envios.
- *Pix/cartão*: um webhook (service_role) deve chamar `salon_confirm_payment(..., 'provider', provider, ref)`; a chave Pix manual funciona hoje.
- *Aviso automático da lista de espera*: hoje a profissional vê "vagas disponíveis" e avisa com um toque; automatizar depende da API acima.
- *Fotos de referência* usam os buckets `salon-refs`/`salon-media` criados pela migração.

## Testes
`npm test` (regras JS) e `tests/sql/run.sh` (migração em Postgres descartável: exemplo 1 do enunciado, exclusão, RLS, retenção de sinal).

## Publicação (GitHub Pages + Supabase)

- Banco: projeto Supabase `salao-agenda` (migrations em `supabase/migrations/`, já aplicadas; RLS em todas as tabelas).
- `public/js/config.js` aponta para esse projeto (URL e chave **publicável**; a `service_role` nunca vai no site).
- O workflow `deploy-pages.yml` publica `web/` na raiz e este app em `/salao/` (admin em `/salao/admin.html`).
- Primeiro acesso: crie a conta da cabeleireira em `/salao/admin.html`; a primeira conta que reivindicar o painel vira administradora.
- No Supabase (Authentication → URL Configuration), defina Site URL e Redirect URL como o endereço publicado em `/salao/`.
