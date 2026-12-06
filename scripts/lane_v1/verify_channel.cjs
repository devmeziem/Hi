'use strict';
/** Reports which YouTube channel the CH1 secrets belong to (and whether it matches @only_lanecash). Uploads nothing. */
const fs = require('fs');
const P = require('./publish.cjs');

async function main() {
  const lines = [];
  const say = (s) => { console.log(s); lines.push(s); };
  say('## Channel check for the finance (CH1) YouTube secrets');
  say(`Expected handle: ${P.WANT()}`);
  let ok = false;
  try {
    const token = await P.getToken();
    say('OAuth token: obtained OK');
    const me = await P.whoAmI(token);
    if (!me.ok) {
      say(`Could not read the channel behind this token (HTTP ${me.status}). ${me.detail || ''}`);
      say('Most likely the token was issued with upload-only scope. To verify, re-authorise with the youtube.readonly scope (or full youtube scope) and replace YOUTUBE_REFRESH_TOKEN_CH1.');
    } else {
      say(`Channel title: ${me.title}`);
      say(`Channel handle: ${me.handle || '(none set)'}`);
      say(`Channel id: ${me.id}`);
      say(`Subscribers: ${me.subs}  |  Videos: ${me.videos}`);
      ok = me.handle === P.WANT();
      say(ok ? 'RESULT: MATCH - these secrets belong to the expected channel.' : `RESULT: MISMATCH - these secrets belong to ${me.handle}, not ${P.WANT()}. Do not publish with them.`);
    }
  } catch (e) {
    say('Error: ' + e.message);
  }
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.join('\n') + '\n');
  return ok;
}

module.exports = { main };
if (require.main === module) main().then((ok) => process.exit(ok ? 0 : 1));
