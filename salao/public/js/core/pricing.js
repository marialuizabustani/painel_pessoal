// Serviços selecionados -> itens "congelados" (snapshot), totais, sinal, aprovação manual e cupons.
// O snapshot garante que mudar preço/duração de um serviço NÃO altera agendamentos já feitos.
export const money = (v) => (v == null ? '—' : new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(v));

export function priceLabel(svc, variant) {
  const price = variant?.price ?? svc.price;
  if (price == null) return 'Sob consulta';
  const t = svc.price_type;
  return t === 'from' ? `a partir de ${money(price)}` : t === 'estimate' ? `~ ${money(price)}` : money(price);
}

/** selection: [{service_id, variant_id?}] */
export function resolveItems(selection, services) {
  return selection.map((sel) => {
    const svc = services.find((s) => String(s.id) === String(sel.service_id));
    if (!svc) throw new Error('Serviço inexistente: ' + sel.service_id);
    const v = svc.variants?.find((x) => x.id === sel.variant_id) || null;
    return {
      service_id: svc.id, name: svc.name, variant_id: v?.id ?? null, variant_label: v?.label ?? null,
      duration_min: v?.duration_min ?? svc.duration_min, price: v?.price ?? svc.price, price_type: svc.price_type,
      buffer_after_min: svc.buffer_after_min || 0, stages: svc.stages || [], needs_evaluation: !!svc.needs_evaluation,
      manual_approval: !!svc.requires_manual_approval || !!v?.manual_approval,
      deposit_type: svc.deposit_type || 'none', deposit_value: svc.deposit_value || 0,
      available_weekdays: svc.available_weekdays ?? null, available_from_min: svc.available_from_min ?? null, available_to_min: svc.available_to_min ?? null,
      prep_notes: svc.prep_notes || '', post_notes: svc.post_notes || '',
    };
  });
}

/** Serviços só podem ser combinados se ambos forem combináveis e não houver incompatibilidade declarada. */
export function canCombine(selectedIds, candidate) {
  if (!selectedIds.length) return { ok: true };
  if (candidate.combinable === false) return { ok: false, reason: `${candidate.name} deve ser agendado sozinho.` };
  for (const id of selectedIds) if ((candidate.incompatible_with || []).map(String).includes(String(id))) return { ok: false, reason: `${candidate.name} não combina com um dos serviços escolhidos.` };
  return { ok: true };
}
export function selectionConflicts(selectedIds, services) {
  const sel = services.filter((s) => selectedIds.map(String).includes(String(s.id)));
  if (sel.length <= 1) return [];
  const out = [];
  for (const s of sel) {
    if (s.combinable === false) out.push(`${s.name} deve ser agendado sozinho.`);
    for (const o of sel) if (o !== s && (s.incompatible_with || []).map(String).includes(String(o.id))) out.push(`${s.name} não combina com ${o.name}.`);
  }
  return [...new Set(out)];
}

export function totals(items) {
  const known = items.filter((i) => i.price != null);
  return {
    duration: items.reduce((s, i) => s + i.duration_min, 0),
    total: known.reduce((s, i) => s + i.price, 0),
    hasUnknownPrice: known.length !== items.length,
    isEstimate: items.some((i) => i.price_type !== 'fixed'),
  };
}

export function depositFor(items, total) {
  let d = 0;
  for (const i of items) {
    if (i.deposit_type === 'fixed') d += i.deposit_value;
    else if (i.deposit_type === 'percent' && i.price != null) d += Math.round(i.price * i.deposit_value) / 100;
  }
  return Math.min(Math.round(d * 100) / 100, total || d);
}

/** Pedido precisa de aprovação manual? (config global, serviço, avaliação prévia ou variante "não sei estimar") */
export function needsApproval(items, settings) {
  const reasons = [];
  if (settings.require_manual_approval) reasons.push('Todos os pedidos exigem aprovação.');
  if (items.some((i) => i.needs_evaluation)) reasons.push('Inclui serviço com avaliação prévia.');
  if (items.some((i) => i.manual_approval)) reasons.push('A duração não pôde ser estimada com precisão.');
  return { required: reasons.length > 0, reasons };
}

export function applyCoupon(coupon, subtotal, today) {
  if (!coupon || !coupon.active) return { ok: false, reason: 'Cupom inválido.', discount: 0 };
  if (coupon.valid_until && today > coupon.valid_until) return { ok: false, reason: 'Cupom expirado.', discount: 0 };
  if (coupon.max_uses != null && (coupon.uses || 0) >= coupon.max_uses) return { ok: false, reason: 'Cupom esgotado.', discount: 0 };
  const raw = coupon.type === 'percent' ? subtotal * coupon.value / 100 : coupon.value;
  return { ok: true, discount: Math.min(Math.round(raw * 100) / 100, subtotal) };
}

/** Fidelidade: a cada N atendimentos concluídos, o próximo ganha o benefício. */
export function loyaltyStatus(completedCount, cfg) {
  const n = cfg?.visits_for_reward || 10;
  const into = completedCount % n;
  return { visits: completedCount, nextRewardIn: n - into, rewardAvailable: completedCount > 0 && into === 0, percent: cfg?.reward_percent || 0 };
}
