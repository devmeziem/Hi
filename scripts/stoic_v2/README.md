# Stoic v2 (@mindwakers)

Per day: 2 five-second quote cards + 1 narrated ~25s short (hook, sourced quote, "your move").
Per week: 1 long-form (6-8 min) with an AI-generated thumbnail.
Only the Stoic channel is touched. Nothing here reads or writes any other pipeline.

## Activate (manual, 3 steps)

The bot token used to prepare this branch cannot write to `.github/workflows/`, so the workflow files
sit in `scripts/stoic_v2/workflows/`. 

1. Move `scripts/stoic_v2/workflows/stoic-v2-shorts.yml` and `stoic-v2-weekly.yml` into `.github/workflows/`
   (GitHub web UI: open the file, rename it to `.github/workflows/<name>.yml`, commit).
2. Run **Stoic v2 Shorts** manually with `dry_run = true`, format `both`. Download the artifact and check the videos.
   Then run **Stoic v2 Weekly** with `dry_run = true`.
3. To avoid double posting, delete the schedule lines from the OLD workflows:
   - `.github/workflows/test-stoic-pipeline.yml`: remove `schedule: - cron: '0 6,14,22 * * *'` (keep `workflow_dispatch`).
   - `.github/workflows/stoic-long-pipeline.yml`: remove the daily `0 15 * * *` schedule.

## Secrets

- `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN` (Workers AI: text, FLUX images, thumbnails). Verify they exist.
- YouTube OAuth for the Stoic channel: `YOUTUBE_CLIENT_ID_CH2`, `YOUTUBE_CLIENT_SECRET_CH2`, `YOUTUBE_REFRESH_TOKEN_CH2`
  (falls back to the `_STOIC` / `_2` names). Uploads abort if the token's channel is not `@mindwakers`.
- Optional: `GROQ_API_KEY`, `GEMINI_API_KEY`, `OPENROUTER_API_KEY`, `PEXELS_API_KEY`, `UNSPLASH_ACCESS_KEY`, `PIXABAY_API_KEY`.

## Never-repeat registry

`data/stoic_used.json` is permanent. On first run it imports every quote from the old hand-written vaults and
history files; after that every posted quote is added. Near-duplicates (Jaccard >= 0.6) also count as used.
Quotes come only from the sourced sections of Wikiquote (disputed/misattributed sections are skipped).
Dry runs never write to the registry.

## Offline check

`node scripts/stoic_v2/selftest.cjs` renders a card, a narrated short and a thumbnail without network or keys.

## Rollback

Delete the two new workflow files and restore the old schedules. The old scripts are untouched.
The old vault files are kept only to seed the registry; delete them after the first real run.

## Caveats

Wikiquote fetching, Cloudflare AI, Edge TTS and YouTube upload could not be run from the build sandbox.
The dry run on GitHub is the first real test. `thumbnails.set` needs the channel to be phone-verified.
