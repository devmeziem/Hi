'use strict';
// Weekly topic refresh (run by lane-research.yml after research.cjs). Never fails the job.
const T = require('./topics.cjs');
T.refresh((s) => console.log('[topics] ' + s))
  .then(() => {
    if (process.env.GITHUB_STEP_SUMMARY) require('fs').appendFileSync(process.env.GITHUB_STEP_SUMMARY, '- topic list refreshed (' + T.load().ideas.length + ' ideas)\n');
  })
  .catch((e) => console.log('[topics] refresh failed: ' + e.message));
