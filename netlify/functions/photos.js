// netlify/functions/photos.js
// GET    /api/photos?memberId=xxx  → liste les photos d'un membre (ordre: plus récente en premier)
// DELETE /api/photos               → { photoId } → supprime une photo

const { createClient } = require('@supabase/supabase-js');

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

function urlToStoragePath(url) {
  const marker = '/storage/v1/object/public/photos/';
  const idx = url.indexOf(marker);
  return idx >= 0 ? url.slice(idx + marker.length) : null;
}

exports.handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') {
    return {
      statusCode: 204,
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': '*',
        'Access-Control-Allow-Methods': '*',
      },
    };
  }

  if (!checkAuth(event)) return json(401, { error: 'Non autorisé' });

  // ── GET : lister les photos d'un membre ──────────────────────
  if (event.httpMethod === 'GET') {
    const memberId = event.queryStringParameters?.memberId;
    if (!memberId) return json(400, { error: 'memberId requis' });

    const { data, error } = await supabase
      .from('member_photos')
      .select('*')
      .eq('member_id', memberId)
      .order('created_at', { ascending: false });

    if (error) return json(500, { error: error.message });
    return json(200, { photos: data || [] });
  }

  // ── DELETE : supprimer une photo ─────────────────────────────
  if (event.httpMethod === 'DELETE') {
    const { photoId } = JSON.parse(event.body || '{}');
    if (!photoId) return json(400, { error: 'photoId requis' });

    const { data: photo, error: fetchErr } = await supabase
      .from('member_photos')
      .select('*')
      .eq('id', photoId)
      .single();

    if (fetchErr || !photo) return json(404, { error: 'Photo introuvable' });

    // Supprimer de la table
    await supabase.from('member_photos').delete().eq('id', photoId);

    // Supprimer les fichiers du storage
    const paths = [
      urlToStoragePath(photo.photo_url),
      urlToStoragePath(photo.thumb_url),
    ].filter(Boolean);
    if (paths.length) {
      await supabase.storage.from('photos').remove(paths);
    }

    // Récupérer la photo la plus récente restante
    const { data: remaining } = await supabase
      .from('member_photos')
      .select('*')
      .eq('member_id', photo.member_id)
      .order('created_at', { ascending: false })
      .limit(1);

    const latest = remaining?.[0] || null;

    // Mettre à jour members avec la nouvelle photo courante (ou null)
    await supabase.from('members').update({
      photo_url: latest?.photo_url || null,
      thumb_url: latest?.thumb_url || null,
    }).eq('id', photo.member_id);

    return json(200, {
      ok: true,
      newThumb: latest?.thumb_url || null,
      newPhotoUrl: latest?.photo_url || null,
    });
  }

  return json(405, { error: 'Méthode non supportée' });
};
