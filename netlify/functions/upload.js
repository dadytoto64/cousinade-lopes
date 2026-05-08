// netlify/functions/upload.js
// POST /api/upload
// Body JSON : { memberId, originalBase64, thumbBase64, mimeType }
// → upload dans Supabase Storage bucket "photos"
// → retourne { photoUrl, thumbUrl }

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

function base64ToBuffer(base64) {
  // Retirer le préfixe data:image/...;base64,
  const data = base64.includes(',') ? base64.split(',')[1] : base64;
  return Buffer.from(data, 'base64');
}

exports.handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 204, headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*' } };
  }

  if (!checkAuth(event)) return json(401, { error: 'Non autorisé' });
  if (event.httpMethod !== 'POST') return json(405, { error: 'POST uniquement' });

  const { memberId, originalBase64, thumbBase64, mimeType } = JSON.parse(event.body || '{}');
  if (!memberId || !originalBase64 || !thumbBase64) {
    return json(400, { error: 'memberId, originalBase64 et thumbBase64 requis' });
  }

  const ext = mimeType === 'image/png' ? 'png' : 'jpg';
  const contentType = mimeType || 'image/jpeg';
  const ts = Date.now();

  // ── Upload photo originale ────────────────────────────────────
  const originalPath = `${memberId}/${ts}.${ext}`;
  const { error: origErr } = await supabase.storage
    .from('photos')
    .upload(originalPath, base64ToBuffer(originalBase64), { contentType });
  if (origErr) return json(500, { error: 'Upload original : ' + origErr.message });

  // ── Upload miniature ──────────────────────────────────────────
  const thumbPath = `${memberId}/thumb_${ts}.jpg`;
  const { error: thumbErr } = await supabase.storage
    .from('photos')
    .upload(thumbPath, base64ToBuffer(thumbBase64), { contentType: 'image/jpeg' });
  if (thumbErr) return json(500, { error: 'Upload thumb : ' + thumbErr.message });

  // ── URLs publiques ────────────────────────────────────────────
  const { data: { publicUrl: photoUrl } } = supabase.storage
    .from('photos').getPublicUrl(originalPath);
  const { data: { publicUrl: thumbUrl } } = supabase.storage
    .from('photos').getPublicUrl(thumbPath);

  // ── Insérer dans member_photos ────────────────────────────────
  await supabase.from('member_photos').insert({
    member_id: memberId,
    photo_url: photoUrl,
    thumb_url: thumbUrl,
  });

  // ── Mettre à jour le membre (photo courante = dernière ajoutée) ──
  const { data: member } = await supabase.from('members').select('name').eq('id', memberId).single();
  await supabase.from('members').update({ photo_url: photoUrl, thumb_url: thumbUrl })
    .eq('id', memberId);
  await logEvent({
    type: 'UPLOAD_PHOTO',
    label: `Photo ajoutée : ${member?.name || memberId}`,
    after: { memberId, photoUrl, thumbUrl },
  });

  return json(200, { photoUrl, thumbUrl });
};
