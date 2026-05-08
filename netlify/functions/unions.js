// netlify/functions/unions.js
// POST   /api/unions   → créer une union + lier les conjoints
// PUT    /api/unions   → ajouter un enfant à une union existante
// PATCH  /api/unions   → réordonner enfants ou conjoints
// DELETE /api/unions   → soft delete d'une union

const { createClient } = require('@supabase/supabase-js');
const { logEvent } = require('./_history');

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_KEY
);

function checkAuth(event) {
  return event.headers['x-app-password'] === process.env.APP_PASSWORD;
}

function json(statusCode, body) {
  return {
    statusCode,
    headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' },
    body: JSON.stringify(body),
  };
}

exports.handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 204, headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*' } };
  }

  if (!checkAuth(event)) return json(401, { error: 'Non autorisé' });

  const body = JSON.parse(event.body || '{}');

  // ── POST : créer une union ────────────────────────────────────
  if (event.httpMethod === 'POST') {
    const { spouseIds, childId } = body;
    // spouseIds : [memberId, memberId]  (conjoints)
    // childId   : memberId optionnel (enfant à rattacher)

    // 1. Créer l'union
    const { data: union, error: uErr } = await supabase
      .from('unions').insert({}).select().single();
    if (uErr) return json(500, { error: uErr.message });

    // 2. Lier les conjoints (avec position)
    if (spouseIds?.length) {
      // Déterminer union_position = nb d'unions existantes pour chaque conjoint
      const unionPositions = await Promise.all(spouseIds.map(async (mid) => {
        const { count } = await supabase
          .from('union_spouses').select('*', { count: 'exact', head: true })
          .eq('member_id', mid);
        return count ?? 0;
      }));
      const rows = spouseIds.map((mid, i) => ({
        union_id: union.id, member_id: mid, position: i, union_position: unionPositions[i],
      }));
      const { error } = await supabase.from('union_spouses').insert(rows);
      if (error) return json(500, { error: error.message });
    }

    // 3. Lier l'enfant si fourni
    if (childId) {
      const { error } = await supabase
        .from('union_children')
        .insert({ union_id: union.id, member_id: childId });
      if (error) return json(500, { error: error.message });
    }

    let label = 'Nouvelle union';
    if (spouseIds?.length) {
      const { data: spouseMembers } = await supabase
        .from('members').select('name').in('id', spouseIds);
      if (spouseMembers?.length)
        label = `Union de ${spouseMembers.map(m => m.name).join(' et ')}`;
    }
    await logEvent({ type: 'ADD_UNION', label, after: { id: union.id, spouseIds, childId } });
    return json(201, { union: { id: union.id, spouses: spouseIds || [], children: childId ? [childId] : [] } });
  }

  // ── PUT : ajouter un enfant à une union existante ─────────────
  if (event.httpMethod === 'PUT') {
    const { unionId, childId } = body;
    if (!unionId || !childId) return json(400, { error: 'unionId et childId requis' });
    const { data: existing } = await supabase
      .from('union_children').select('position').eq('union_id', unionId)
      .order('position', { ascending: false }).limit(1);
    const nextPos = existing?.length ? existing[0].position + 1 : 0;
    const { error } = await supabase
      .from('union_children')
      .insert({ union_id: unionId, member_id: childId, position: nextPos });
    if (error) return json(500, { error: error.message });
    const { data: childMember } = await supabase
      .from('members').select('name').eq('id', childId).single();
    await logEvent({
      type: 'ADD_CHILD',
      label: `${childMember?.name || 'Enfant'} rattaché(e) à une union`,
      after: { unionId, childId },
    });
    return json(200, { ok: true });
  }

  // ── PATCH : réordonner enfants, conjoints ou unions d'un membre ──
  if (event.httpMethod === 'PATCH') {
    const { unionId, table, memberId, direction } = body;
    if (!table || !memberId || !direction)
      return json(400, { error: 'table, memberId et direction requis' });

    // Réordonner les unions d'un membre (union_position dans union_spouses)
    if (table === 'unions') {
      // Récupérer toutes les unions du membre, triées par union_position
      const { data: rows, error: rErr } = await supabase
        .from('union_spouses').select('union_id, union_position')
        .eq('member_id', memberId).order('union_position', { ascending: true });
      if (rErr) return json(500, { error: rErr.message });

      // Normaliser les positions si elles sont toutes NULL (données existantes)
      const allNull = rows.every(r => r.union_position == null);
      if (allNull) {
        await Promise.all(rows.map((r, i) =>
          supabase.from('union_spouses').update({ union_position: i })
            .eq('union_id', r.union_id).eq('member_id', memberId)
        ));
        rows.forEach((r, i) => { r.union_position = i; });
      }

      const idx = rows.findIndex(r => r.union_id === unionId);
      if (idx === -1) return json(400, { error: 'Union non trouvée pour ce membre' });
      const swapIdx = direction === 'left' ? idx - 1 : idx + 1;
      if (swapIdx < 0 || swapIdx >= rows.length) return json(400, { error: 'Déplacement impossible' });
      const posA = rows[idx].union_position;
      const posB = rows[swapIdx].union_position;
      const uidA = rows[idx].union_id;
      const uidB = rows[swapIdx].union_id;
      const [e1, e2] = await Promise.all([
        supabase.from('union_spouses').update({ union_position: posB }).eq('union_id', uidA).eq('member_id', memberId),
        supabase.from('union_spouses').update({ union_position: posA }).eq('union_id', uidB).eq('member_id', memberId),
      ]);
      if (e1.error) return json(500, { error: e1.error.message });
      if (e2.error) return json(500, { error: e2.error.message });
      return json(200, { ok: true });
    }

    // Réordonner enfants ou conjoints au sein d'une union
    if (!unionId) return json(400, { error: 'unionId requis' });
    const tableName = table === 'children' ? 'union_children' : 'union_spouses';
    const { data: rows, error: rErr } = await supabase
      .from(tableName).select('member_id, position')
      .eq('union_id', unionId).order('position', { ascending: true });
    if (rErr) return json(500, { error: rErr.message });
    const idx = rows.findIndex(r => r.member_id === memberId);
    if (idx === -1) return json(400, { error: 'Membre non trouvé dans cette union' });
    const swapIdx = direction === 'left' ? idx - 1 : idx + 1;
    if (swapIdx < 0 || swapIdx >= rows.length) return json(400, { error: 'Déplacement impossible' });
    const posA = rows[idx].position;
    const posB = rows[swapIdx].position;
    const memberA = rows[idx].member_id;
    const memberB = rows[swapIdx].member_id;
    const [e1, e2] = await Promise.all([
      supabase.from(tableName).update({ position: posB }).eq('union_id', unionId).eq('member_id', memberA),
      supabase.from(tableName).update({ position: posA }).eq('union_id', unionId).eq('member_id', memberB),
    ]);
    if (e1.error) return json(500, { error: e1.error.message });
    if (e2.error) return json(500, { error: e2.error.message });
    return json(200, { ok: true });
  }

  // ── DELETE : soft delete union ────────────────────────────────
  if (event.httpMethod === 'DELETE') {
    const { id } = body;
    if (!id) return json(400, { error: 'id requis' });
    const { data: spouseRows } = await supabase
      .from('union_spouses').select('member_id').eq('union_id', id);
    const { error } = await supabase
      .from('unions').update({ deleted: true }).eq('id', id);
    if (error) return json(500, { error: error.message });
    let label = 'Suppression d\'une union';
    if (spouseRows?.length) {
      const memberIds = spouseRows.map(r => r.member_id);
      const { data: spouseMembers } = await supabase
        .from('members').select('name').in('id', memberIds);
      if (spouseMembers?.length)
        label = `Suppression de l'union de ${spouseMembers.map(m => m.name).join(' et ')}`;
    }
    await logEvent({ type: 'DELETE_UNION', label, before: { id } });
    return json(200, { ok: true });
  }

  return json(405, { error: 'Méthode non supportée' });
};
