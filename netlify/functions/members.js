// netlify/functions/members.js
// GET    /api/members          → liste tous les membres non supprimés
// GET    /api/members?all=1    → liste tous (inclus supprimés)
// POST   /api/members          → créer un membre
// PUT    /api/members          → modifier un membre (id dans body)
// DELETE /api/members          → soft delete (id dans body)

const { createClient } = require('@supabase/supabase-js');
const { logEvent } = require('./_history');

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_KEY
);

function checkAuth(event) {
  const auth = event.headers['x-app-password'];
  return auth === process.env.APP_PASSWORD;
}

function json(statusCode, body) {
  return {
    statusCode,
    headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' },
    body: JSON.stringify(body),
  };
}

exports.handler = async (event) => {
  // CORS preflight
  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 204, headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*' } };
  }

  if (!checkAuth(event)) return json(401, { error: 'Non autorisé' });

  // ── GET ──────────────────────────────────────────────────────
  if (event.httpMethod === 'GET') {
    const showAll = event.queryStringParameters?.all === '1';

    // Membres
    let qMembers = supabase.from('members').select('*');
    if (!showAll) qMembers = qMembers.eq('deleted', false);
    const { data: membersData, error: mErr } = await qMembers;
    if (mErr) return json(500, { error: mErr.message });

    // Unions (non supprimées)
    const { data: unionsData, error: uErr } = await supabase
      .from('unions').select('*').eq('deleted', false);
    if (uErr) return json(500, { error: uErr.message });

    const unionIds = unionsData.map(u => u.id);

    let spousesData = [], childrenData = [];
    if (unionIds.length) {
      const { data: sp } = await supabase
        .from('union_spouses').select('*').in('union_id', unionIds).order('position', { ascending: true });
      const { data: ch } = await supabase
        .from('union_children').select('*').in('union_id', unionIds).order('position', { ascending: true });
      spousesData = sp || [];
      childrenData = ch || [];
    }

    // Construire le state côté client
    const members = {};
    membersData.forEach(m => {
      members[m.id] = {
        id:        m.id,
        name:      m.name,
        gen:       m.gen,
        offsetX:   m.offset_x,
        photoUrl:  m.photo_url,
        thumb:     m.thumb_url,
        photo:     null, // pas de base64 en BDD
        unions:    [],
        deleted:   m.deleted,
        birthDate: m.birth_date || null,
        updatedAt: m.updated_at || null,
      };
    });

    const unions = {};
    unionsData.forEach(u => {
      unions[u.id] = { id: u.id, spouses: [], children: [] };
    });
    // Construire l'ordre des unions par membre via union_position
    const memberUnionRows = {}; // memberId → [{union_id, union_position}]
    spousesData.forEach(r => {
      if (unions[r.union_id]) unions[r.union_id].spouses.push(r.member_id);
      if (members[r.member_id]) {
        if (!memberUnionRows[r.member_id]) memberUnionRows[r.member_id] = [];
        if (!memberUnionRows[r.member_id].find(e => e.union_id === r.union_id))
          memberUnionRows[r.member_id].push({ union_id: r.union_id, union_position: r.union_position ?? 0 });
      }
    });
    Object.entries(memberUnionRows).forEach(([mid, rows]) => {
      rows.sort((a, b) => a.union_position - b.union_position);
      members[mid].unions = rows.map(r => r.union_id);
    });
    childrenData.forEach(r => {
      if (unions[r.union_id]) unions[r.union_id].children.push(r.member_id);
    });

    return json(200, { members, unions });
  }

  const body = JSON.parse(event.body || '{}');

  // ── POST : créer un membre ────────────────────────────────────
  if (event.httpMethod === 'POST') {
    const { name, gen, offset_x } = body;
    const { data, error } = await supabase
      .from('members')
      .insert({ name: name || 'Nouveau', gen: gen ?? 0, offset_x: offset_x ?? 0 })
      .select()
      .single();
    if (error) return json(500, { error: error.message });
    await logEvent({ type: 'ADD_MEMBER', label: `Ajout de ${data.name}`, after: data });
    return json(201, { member: data });
  }

  // ── PUT : modifier un membre ──────────────────────────────────
  if (event.httpMethod === 'PUT') {
    const { id, name, gen, offset_x, photo_url, thumb_url, birth_date, updated_at } = body;
    if (!id) return json(400, { error: 'id requis' });
    const updates = {};
    if (name       !== undefined) updates.name       = name;
    if (gen        !== undefined) updates.gen         = gen;
    if (offset_x   !== undefined) updates.offset_x   = offset_x;
    if (photo_url  !== undefined) updates.photo_url   = photo_url;
    if (thumb_url  !== undefined) updates.thumb_url   = thumb_url;
    if (birth_date !== undefined) updates.birth_date  = birth_date || null;
    const loggable = name !== undefined || gen !== undefined || photo_url !== undefined || birth_date !== undefined;
    const before = loggable
      ? (await supabase.from('members').select('*').eq('id', id).single()).data
      : null;
    let q = supabase.from('members').update(updates).eq('id', id);
    if (updated_at) q = q.eq('updated_at', updated_at);
    const { data, error } = await q.select().maybeSingle();
    if (error) return json(500, { error: error.message });
    if (!data) return json(409, { error: 'Ce membre a été modifié par quelqu\'un d\'autre. Rechargez.' });
    if (loggable) {
      const label = photo_url !== undefined
        ? `Photo mise à jour : ${data.name}`
        : birth_date !== undefined
          ? `Date de naissance : ${data.name} (${birth_date || 'effacée'})`
          : `Renommage : ${before?.name} → ${data.name}`;
      await logEvent({ type: 'EDIT_MEMBER', label, before, after: data });
    }
    return json(200, { member: data });
  }

  // ── DELETE : soft delete (id unique ou ids[] pour cascade) ───
  if (event.httpMethod === 'DELETE') {
    const { id, ids } = body;
    const allIds = ids && Array.isArray(ids) ? ids : (id ? [id] : []);
    if (!allIds.length) return json(400, { error: 'id ou ids requis' });

    const { data: beforeMembers } = await supabase
      .from('members').select('*').in('id', allIds);

    const now = new Date().toISOString();
    const { error } = await supabase
      .from('members')
      .update({ deleted: true, deleted_at: now })
      .in('id', allIds);
    if (error) return json(500, { error: error.message });

    // Retirer des unions (spouses/children)
    for (const mid of allIds) {
      await supabase.from('union_spouses').delete().eq('member_id', mid);
      await supabase.from('union_children').delete().eq('member_id', mid);
    }

    // Supprimer les unions avec moins de 2 conjoints restants
    const { data: remainingSpouses } = await supabase
      .from('union_spouses').select('union_id');
    const spouseCount = {};
    (remainingSpouses || []).forEach(r => {
      spouseCount[r.union_id] = (spouseCount[r.union_id] || 0) + 1;
    });
    const { data: allUnions } = await supabase
      .from('unions').select('id').eq('deleted', false);
    if (allUnions) {
      const toDelete = allUnions.filter(u => (spouseCount[u.id] || 0) <= 1).map(u => u.id);
      if (toDelete.length)
        await supabase.from('unions').update({ deleted: true }).in('id', toDelete);
    }
    const names = (beforeMembers || []).map(m => m.name).join(', ');
    await logEvent({
      type: 'DELETE_MEMBER',
      label: `Suppression de ${names}`,
      before: beforeMembers,
    });
    return json(200, { ok: true });
  }

  return json(405, { error: 'Méthode non supportée' });
};
