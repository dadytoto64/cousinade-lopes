// netlify/functions/history.js
// GET  /api/history            → liste les N derniers événements
// GET  /api/history?limit=N    → N événements (défaut 100)
// POST /api/history            → { action: 'restore', eventId } pour restaurer

const { createClient } = require('@supabase/supabase-js');
const { logEvent, getSnapshot, restoreSnapshot } = require('./_history');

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

  // ── GET : liste des événements (ou export complet) ───────────
  if (event.httpMethod === 'GET') {
    if (event.queryStringParameters?.export === '1') {
      const snapshot = await getSnapshot();
      const { data: events } = await supabase
        .from('history')
        .select('id, type, at, label, before, after')
        .order('at', { ascending: true });
      return json(200, {
        version: 1,
        exportedAt: new Date().toISOString(),
        tree: snapshot,
        history: events || [],
      });
    }
    const limit = parseInt(event.queryStringParameters?.limit || '100', 10);
    const { data, error } = await supabase
      .from('history')
      .select('id, type, at, label, before, after')
      .order('at', { ascending: false })
      .limit(limit);
    if (error) return json(500, { error: error.message });
    return json(200, { events: data });
  }

  // ── POST : restaurer ou importer ─────────────────────────────
  if (event.httpMethod === 'POST') {
    const { action, eventId, tree } = JSON.parse(event.body || '{}');

    if (action === 'import') {
      if (!tree || !Array.isArray(tree.members))
        return json(400, { error: 'tree.members requis' });
      try {
        await restoreSnapshot(tree);
      } catch (e) {
        return json(500, { error: e.message });
      }
      await logEvent({
        type: 'IMPORT',
        label: `Import JSON (${tree.members.length} membre(s))`,
        after: { memberCount: tree.members.length, unionCount: tree.unions?.length || 0 },
      });
      return json(200, { ok: true });
    }

    if (action !== 'restore' || !eventId)
      return json(400, { error: 'action "restore" ou "import" requis' });

    const { data: evt, error: evtErr } = await supabase
      .from('history').select('id, label, snapshot').eq('id', eventId).single();
    if (evtErr || !evt) return json(404, { error: 'Événement introuvable' });
    if (!evt.snapshot) return json(400, { error: 'Cet événement ne contient pas de snapshot' });

    try {
      await restoreSnapshot(evt.snapshot);
    } catch (e) {
      return json(500, { error: e.message });
    }

    await logEvent({
      type: 'RESTORE',
      label: `Restauration vers : ${evt.label}`,
      after: { restoredEventId: eventId },
    });

    return json(200, { ok: true });
  }

  return json(405, { error: 'Méthode non supportée' });
};
