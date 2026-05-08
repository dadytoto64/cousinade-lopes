// netlify/plugins/inject-config.js
// Execute au build par netlify.toml : "node netlify/plugins/inject-config.js"
// Genere public/_config.js avec les cles publiques Supabase.

const fs   = require('fs');
const path = require('path');

const url            = process.env.SUPABASE_URL;
const publishableKey = process.env.SUPABASE_PUBLISHABLE_KEY;

if(!url || !publishableKey){
  console.error('SUPABASE_URL et SUPABASE_PUBLISHABLE_KEY doivent etre definis dans les variables Netlify.');
  process.exit(1);
}

const content = `// Genere automatiquement au build Netlify -- ne pas editer ni committer
window.SUPABASE_URL             = '${url}';
window.SUPABASE_PUBLISHABLE_KEY = '${publishableKey}';
`;

const dest = path.join(__dirname, '../../public/_config.js');
fs.writeFileSync(dest, content, 'utf8');
console.log('✓ public/_config.js genere');
