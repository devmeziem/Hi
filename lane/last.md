# lane: PASSED
- when: 2026-12-26T14:59:07.070Z  (141s)
- mode: publish
- run: https://github.com/devmeziem/Hi/actions/runs/51964408693
- readiness streak: 7 green run(s) in a row (non-verify)
- stats: `{"seconds":44.9,"format":"money_quote","qa_ok":true,"lip_corr":0.935,"voiced_open_ratio":1,"quiet_closed_ratio":0.871,"motion_deg_per_s":96.3,"longest_still_s":1.07,"title":"Benjamin Franklin on protecting ideas: keep them private"}`
- files here: spec.json, plan.json, video.mp4, contact.jpg, qa.json, lane_last.json
## Log tail
```
14:56:46 [stoic-v2] mode=publish format=money_quote
14:56:50 [stoic-v2] llm ok via groq
14:56:53 [stoic-v2] llm ok via groq
14:56:53 [stoic-v2] RESEARCH EFFECT -> hook pattern: (none: normal hook rotation) | topic: (none: normal topic list) | playbook of 2026-12-21T15:34:17.845Z
14:56:53 [stoic-v2] HOOK: Benjamin Franklin secret tip: protect your ideas, here's how
14:56:53 [stoic-v2] plan ok: Benjamin Franklin quote | Benjamin Franklin, Three may keep a secret,
14:56:53 [stoic-v2] channel: Xenvest @xenvest_lanecash (auto-detected)
14:58:50 anim stats: {"lip_corr": 0.935, "voiced_open_ratio": 1.0, "quiet_closed_ratio": 0.871, "motion_deg_per_s": 96.3, "longest_still_s": 1.07}
  rendered 300/1346 frames
  rendered 600/1346 frames
  rendered 900/1346 frames
  rendered 1200/1346 frames
wrote /home/runner/work/Hi/Hi/rendered_videos/lane_202612261457.mp4 (44.9s, 1346 frames, 4 workers)
14:58:50 [stoic-v2] rendered /home/runner/work/Hi/Hi/rendered_videos/lane_202612261457.mp4 (44.9s)
14:58:56 [stoic-v2] music bed added (gen:fs_acoustic)
14:58:58 [stoic-v2] qa PASS: size 1080x1920 (1080x1920)
14:58:58 [stoic-v2] qa PASS: length 15-100s (44.9s)
14:58:58 [stoic-v2] qa PASS: has audio track (yes)
14:58:58 [stoic-v2] qa PASS: file size 0.3-60 MB (9.5 MB)
14:58:58 [stoic-v2] qa PASS: voice audible (mean above -30 dB) (-14.4 dB)
14:58:58 [stoic-v2] qa PASS: no clipping (peak at or below 0 dB) (-0.1 dB)
14:58:58 [stoic-v2] qa PASS: no dead air over 3.5s (0 gaps)
14:58:58 [stoic-v2] qa PASS: no blank frames (0 of 5 samples blank)
14:58:58 [stoic-v2] qa PASS: lip-sync follows the voice (corr >= 0.4) (0.935)
14:58:58 [stoic-v2] qa PASS: mouth opens on speech (>= 70%) (1)
14:58:58 [stoic-v2] llm gemini skipped: Gemini HTTP 429: {
  "error": {
    "code": 429,
    "message": "You exceeded your current quota, please check your plan and billing details
14:59:01 [stoic-v2] llm ok via groq
14:59:01 [stoic-v2] meta attempt 1 rejected: Banned hype word (guarantee, get rich, secret, hack, risk-free...). (title: "Benjamin Franklin on protecting ideas: a simple tip")
14:59:01 [stoic-v2] llm gemini skipped: Gemini HTTP 429: {
  "error": {
    "code": 429,
    "message": "You exceeded your current quota, please check your plan and billing details
14:59:02 [stoic-v2] llm ok via groq
14:59:03 [stoic-v2] title: Benjamin Franklin on protecting ideas: keep them private
14:59:03 [stoic-v2] channel check ok: Xenvest (@xenvest_lanecash)
14:59:04 [yt] uploaded UfQ4l5jjnMs
14:59:04 [stoic-v2] uploaded https://youtu.be/UfQ4l5jjnMs
14:59:05 [stoic-v2] extra ok: language
14:59:05 [stoic-v2] extra ok: playlist
14:59:05 [stoic-v2] upload check: OK (UfQ4l5jjnMs, uploaded)
14:59:05 [stoic-v2] published https://youtu.be/UfQ4l5jjnMs
```