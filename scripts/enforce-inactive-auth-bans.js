#!/usr/bin/env node
// Dry-run by default. With --confirm, bans Auth accounts whose office profile is inactive.
// This compensates users deactivated before the audited offboarding flow existed.
const fs = require('fs');
if (fs.existsSync('.env.local')) process.loadEnvFile('.env.local');

const { createClient } = require('@supabase/supabase-js');

const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY;
const confirm = process.argv.includes('--confirm');

if (!url || !serviceKey) {
  console.error('SUPABASE_URL/NEXT_PUBLIC_SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY são obrigatórios.');
  process.exit(1);
}

const supabase = createClient(url, serviceKey, {
  auth: { persistSession: false, autoRefreshToken: false }
});

(async () => {
  const { data: inactiveUsers, error } = await supabase
    .from('users')
    .select('id, email, role, office_id, auth_user_id, is_active')
    .eq('is_active', false)
    .not('auth_user_id', 'is', null);
  if (error) throw error;

  console.log(`Inactive Auth-linked profiles: ${inactiveUsers?.length || 0}`);
  if (!confirm) {
    console.log('Dry-run only. Re-run with --confirm during the authorized production window.');
    return;
  }

  let banned = 0;
  let auditFailed = 0;
  const failures = [];
  for (const user of inactiveUsers || []) {
    const { error: banError } = await supabase.auth.admin.updateUserById(
      user.auth_user_id,
      { ban_duration: '876000h' }
    );
    if (banError) {
      failures.push({ user_id: user.id, error: banError.message });
      continue;
    }
    banned += 1;
    const { error: auditError } = await supabase.from('audit_logs').insert({
      user_id: null,
      entity_type: 'user',
      entity_id: user.id,
      action: 'enforce_inactive_auth_ban',
      details: {
        office_id: user.office_id,
        reason: 'Compensação operacional: perfil já estava inativo antes do desligamento auditado.'
      }
    });
    if (auditError) auditFailed += 1;
  }

  console.log(JSON.stringify({ confirmed: true, inactive: inactiveUsers?.length || 0, banned, auditFailed, failures: failures.length }));
  if (failures.length || auditFailed) process.exitCode = 2;
})().catch((error) => {
  console.error(`Failed: ${error.message}`);
  process.exit(1);
});
