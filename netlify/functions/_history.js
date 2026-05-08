// Helpers partagés : logEvent + getSnapshot + restoreSnapshot

const { createClient } = require('@supabase/supabase-js');

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_KEY
);

async function getSnapshot() {
  const { data: members } = await supabase
    .from('members').select('*').eq('deleted', false);
  const { data: unions } = await supabase
    .from('unions').select('*').eq('deleted', false);
  const unionIds = (unions || []).map(u => u.id);
  let spouses = [], children = [];
  if (unionIds.length) {
    const { data: sp } = await supabase
      .from('union_spouses').select('*').in('union_id', unionIds);
    const { data: ch } = await supabase
      .from('union_children').select('*').in('union_id', unionIds);
    spouses = sp || [];
    children = ch || [];
  }
  return { members: members || [], unions: unions || [], spouses, children };
}

async function logEvent({ type, label, before = null, after = null }) {
  try {
    const snapshot = await getSnapshot();
    await supabase.from('history').insert({ type, label, before, after, snapshot });
  } catch (e) {
    // Ne pas faire échouer la requête principale si le log échoue
    console.error('logEvent error:', e.message);
  }
}

async function restoreSnapshot(snapshot) {
  const { members, unions, spouses, children } = snapshot;

  // 1. Soft-delete tout ce qui existe
  await supabase.from('members').update({ deleted: true, deleted_at: new Date().toISOString() })
    .eq('deleted', false);
  await supabase.from('unions').update({ deleted: true })
    .eq('deleted', false);

  // 2. Vider les tables de liaison
  await supabase.from('union_spouses').delete().neq('union_id', '00000000-0000-0000-0000-000000000000');
  await supabase.from('union_children').delete().neq('union_id', '00000000-0000-0000-0000-000000000000');

  // 3. Réinsérer les membres (upsert pour réactiver les supprimés)
  if (members.length) {
    const rows = members.map(m => ({ ...m, deleted: false, deleted_at: null }));
    const { error } = await supabase.from('members').upsert(rows, { onConflict: 'id' });
    if (error) throw new Error('Restore members: ' + error.message);
  }

  // 4. Réinsérer les unions
  if (unions.length) {
    const rows = unions.map(u => ({ ...u, deleted: false }));
    const { error } = await supabase.from('unions').upsert(rows, { onConflict: 'id' });
    if (error) throw new Error('Restore unions: ' + error.message);
  }

  // 5. Réinsérer les liaisons
  if (spouses.length) {
    const { error } = await supabase.from('union_spouses').insert(spouses);
    if (error) throw new Error('Restore spouses: ' + error.message);
  }
  if (children.length) {
    const { error } = await supabase.from('union_children').insert(children);
    if (error) throw new Error('Restore children: ' + error.message);
  }
}

module.exports = { logEvent, getSnapshot, restoreSnapshot };
