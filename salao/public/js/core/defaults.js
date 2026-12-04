// Valores iniciais de CONFIGURAÇÃO (não são dados fictícios de uso): catálogo-modelo de serviços,
// horários padrão e textos de mensagens. A profissional edita tudo pelo painel.
export const DEFAULT_MESSAGES = {
  booking_confirmed: 'Olá, {{cliente}}! Seu agendamento no {{salao}} está confirmado ✨\n\n{{servicos}}\n📅 {{data}} às {{hora}} (duração estimada: {{duracao}})\n💰 Valor estimado: {{valor}}\n\nGerencie seu horário: {{link}}\n\n{{orientacoes}}',
  booking_pending: 'Olá, {{cliente}}! Recebemos seu pedido de agendamento no {{salao}} ({{servicos}}, {{data}} às {{hora}}). Ele será analisado e você receberá uma resposta em breve. Acompanhe: {{link}}',
  booking_approved: 'Boa notícia, {{cliente}}! Seu agendamento foi aprovado: {{servicos}}, {{data}} às {{hora}}. Detalhes: {{link}}',
  booking_rejected: 'Olá, {{cliente}}. Infelizmente não conseguimos atender o pedido de {{data}} às {{hora}}. Vamos encontrar outro horário? {{agendar}}',
  reminder_24h: 'Oi, {{cliente}}! Lembrete: amanhã você tem horário no {{salao}} — {{servicos}}, {{data}} às {{hora}}. Confirme sua presença ou reagende: {{link}}',
  reminder_2h: 'Oi, {{cliente}}! Daqui a pouco é o seu horário no {{salao}} ({{hora}}). Endereço: {{endereco}}. Até já! 💇‍♀️',
  presence_request: 'Oi, {{cliente}}! Pode confirmar sua presença em {{data}} às {{hora}}? {{link}}',
  booking_canceled: 'Olá, {{cliente}}. Seu agendamento de {{data}} às {{hora}} foi cancelado. Para marcar outro horário: {{agendar}}',
  booking_rescheduled: 'Olá, {{cliente}}! Seu agendamento foi remarcado para {{data}} às {{hora}}. Detalhes: {{link}}',
  waitlist_slot: 'Oi, {{cliente}}! Abriu um horário no {{salao}}: {{data}} às {{hora}}. A vaga vai para quem concluir primeiro o agendamento: {{agendar}}',
  pre_care: 'Orientações antes do seu atendimento ({{servicos}}): {{orientacoes}}',
  post_care: 'Obrigada pela visita, {{cliente}}! Cuidados após o atendimento: {{orientacoes}}',
  birthday: 'Parabéns, {{cliente}}! 🎂 O {{salao}} deseja um dia lindo para você!',
  maintenance: 'Oi, {{cliente}}! Já está na hora de renovar o seu {{servicos}}. Quer reservar um horário? {{agendar}}',
  satisfaction: 'Como foi seu atendimento, {{cliente}}? Conte para a gente em 1 minuto: {{link}}',
};

export const DEFAULT_SETTINGS = {
  salon_name: 'Meu Salão',
  tagline: 'Cabelos cuidados com carinho',
  about: '',
  professional_name: '',
  professional_bio: '',
  address: '',
  phone: '',
  whatsapp: '',
  instagram: '',
  accent_color: '#9b4d68',
  logo_url: '',
  hero_url: '',
  gallery: [],
  slot_step_min: 30,
  buffer_min: 0,
  min_advance_hours: 2,
  max_advance_days: 60,
  daily_limit: null,
  optimize_agenda: false,
  processing_stages_enabled: false,
  require_manual_approval: false,
  cancellation_policy: 'Cancelamentos e remarcações podem ser feitos até 24 horas antes do horário agendado. Após esse prazo, ou em caso de ausência sem aviso, o sinal pago poderá não ser reembolsado.',
  cancel_limit_hours: 24,
  reschedule_limit_hours: 24,
  reschedule_max: 2,
  reminders_enabled: true,
  reminder_hours: [24, 2],
  messages: DEFAULT_MESSAGES,
  features: { recurring: false, loyalty: false, coupons: false, giftcards: false, birthdays: false, maintenance: false, satisfaction: false, reviews: false },
  loyalty: { visits_for_reward: 10, reward_percent: 10 },
  review_url: '',
  pix_key: '',
  pix_instructions: '',
  whatsapp_mode: 'manual', // 'manual' (links wa.me) | 'api' (WhatsApp Business Cloud API via Edge Function)
  notification_prefs: {
    new_booking: { inapp: true, whatsapp: false }, client_canceled: { inapp: true, whatsapp: false },
    client_rescheduled: { inapp: true, whatsapp: false }, approval_needed: { inapp: true, whatsapp: false },
    presence_confirmed: { inapp: true, whatsapp: false }, payment_confirmed: { inapp: true, whatsapp: false },
    slot_freed: { inapp: true, whatsapp: false }, waitlist_joined: { inapp: true, whatsapp: false },
  },
  waitlist_priority: 'fifo', // 'fifo' | 'returning_first'
  timezone: 'America/Sao_Paulo',
};

// 0 = domingo … 6 = sábado. Minutos desde 00:00.
export const DEFAULT_WEEKLY_HOURS = [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
  weekday,
  open: weekday >= 2 && weekday <= 6,
  open_min: 540, close_min: weekday === 6 ? 840 : 1080,
  breaks: weekday >= 2 && weekday <= 5 ? [{ start: 750, end: 810, label: 'Almoço' }] : [],
}));

const S = (o) => ({ price_type: 'fixed', buffer_after_min: 0, needs_evaluation: false, deposit_type: 'none', deposit_value: 0, combinable: true, incompatible_with: [], active: true, photo_url: '', variants: [], stages: [], available_weekdays: null, available_from_min: null, available_to_min: null, requires_manual_approval: false, post_notes: '', prep_notes: '', maintenance_days: null, ...o });
export const SERVICE_TEMPLATES = [
  S({ name: 'Corte feminino', category: 'Cortes', description: 'Corte personalizado com lavagem e finalização simples.', price: null, price_type: 'from', duration_min: 60, maintenance_days: 60 }),
  S({ name: 'Escova', category: 'Finalização', description: 'Lavagem e escova modeladora.', price: null, price_type: 'from', duration_min: 45,
    variants: [{ id: 'curto', label: 'Cabelo curto', duration_min: 30, price: 0 }, { id: 'medio', label: 'Cabelo médio', duration_min: 45, price: 0 }, { id: 'longo', label: 'Cabelo longo', duration_min: 60, price: 0 }] }),
  S({ name: 'Coloração', category: 'Química', description: 'Coloração completa. Avaliação de histórico químico recomendada.', price: null, price_type: 'estimate', duration_min: 120, deposit_type: 'percent', deposit_value: 30, prep_notes: 'Venha com o cabelo seco e sem produtos. Informe procedimentos químicos anteriores.', maintenance_days: 45 }),
  S({ name: 'Retoque de raiz', category: 'Química', description: 'Aplicação de coloração na raiz.', price: null, price_type: 'from', duration_min: 90, maintenance_days: 30 }),
  S({ name: 'Mechas', category: 'Química', description: 'Mechas e técnicas de iluminação. Requer avaliação prévia.', price: null, price_type: 'estimate', duration_min: 180, needs_evaluation: true, deposit_type: 'percent', deposit_value: 30 }),
  S({ name: 'Luzes', category: 'Química', description: 'Luzes e reflexos. Requer avaliação prévia.', price: null, price_type: 'estimate', duration_min: 180, needs_evaluation: true, deposit_type: 'percent', deposit_value: 30 }),
  S({ name: 'Hidratação', category: 'Tratamentos', description: 'Hidratação profunda.', price: null, price_type: 'from', duration_min: 45 }),
  S({ name: 'Reconstrução capilar', category: 'Tratamentos', description: 'Reposição de massa e força dos fios.', price: null, price_type: 'from', duration_min: 60 }),
  S({ name: 'Nutrição capilar', category: 'Tratamentos', description: 'Reposição de lipídios e brilho.', price: null, price_type: 'from', duration_min: 60 }),
  S({ name: 'Selagem', category: 'Tratamentos', description: 'Selagem térmica para redução de volume. Requer avaliação prévia.', price: null, price_type: 'estimate', duration_min: 150, needs_evaluation: true, deposit_type: 'percent', deposit_value: 30 }),
];
