# lane: PASSED
- when: 2026-12-19T14:21:38.931Z  (301s)
- mode: publish
- run: https://github.com/devmeziem/Hi/actions/runs/50497730880
- readiness streak: 4 green run(s) in a row (non-verify)
- stats: `{"seconds":60.3,"format":"start_small","qa_ok":true,"lip_corr":0.923,"voiced_open_ratio":1,"quiet_closed_ratio":0.84,"motion_deg_per_s":95.7,"longest_still_s":1.07,"title":"Online tutoring startup: start with a laptop and $100 budget"}`
- files here: spec.json, plan.json, video.mp4, contact.jpg, qa.json, lane_last.json
## Log tail
```
14:16:37 [stoic-v2] mode=publish format=start_small
14:16:41 [stoic-v2] llm ok via groq
14:16:45 [stoic-v2] llm ok via groq
14:16:48 [stoic-v2] llm ok via groq
14:16:48 [stoic-v2] RESEARCH EFFECT -> hook pattern: (none: normal hook rotation) | topic: (none: normal topic list) | playbook of 2026-12-15T01:57:03.738Z
14:16:48 [stoic-v2] HOOK: Online tutoring lets you earn cash from home fast.
14:16:48 [stoic-v2] plan ok: start small: online tutoring in a subject you know | online tutoring in a subject you know
14:16:49 [stoic-v2] channel: Xenvest @xenvest_lanecash (auto-detected)
14:21:18 anim stats: {"lip_corr": 0.923, "voiced_open_ratio": 1.0, "quiet_closed_ratio": 0.84, "motion_deg_per_s": 95.7, "longest_still_s": 1.07}
  rendered 300/1808 frames
  rendered 600/1808 frames
  rendered 900/1808 frames
  rendered 1200/1808 frames
  rendered 1500/1808 frames
  rendered 1800/1808 frames
wrote /home/runner/work/Hi/Hi/rendered_videos/lane_202612191417.mp4 (60.3s, 1808 frames, 4 workers)
14:21:18 [stoic-v2] rendered /home/runner/work/Hi/Hi/rendered_videos/lane_202612191417.mp4 (60.3s)
14:21:26 [stoic-v2] music bed added (gen:fs_grind_trap)
14:21:30 [stoic-v2] qa PASS: size 1080x1920 (1080x1920)
14:21:30 [stoic-v2] qa PASS: length 15-100s (60.3s)
14:21:30 [stoic-v2] qa PASS: has audio track (yes)
14:21:30 [stoic-v2] qa PASS: file size 0.3-60 MB (13.9 MB)
14:21:30 [stoic-v2] qa PASS: voice audible (mean above -30 dB) (-14.3 dB)
14:21:30 [stoic-v2] qa PASS: no clipping (peak at or below 0 dB) (-0.5 dB)
14:21:30 [stoic-v2] qa PASS: no dead air over 3.5s (0 gaps)
14:21:30 [stoic-v2] qa PASS: no blank frames (0 of 5 samples blank)
14:21:30 [stoic-v2] qa PASS: lip-sync follows the voice (corr >= 0.4) (0.923)
14:21:30 [stoic-v2] qa PASS: mouth opens on speech (>= 70%) (1)
14:21:30 [stoic-v2] llm gemini skipped: Gemini HTTP 429: {
  "error": {
    "code": 429,
    "message": "You exceeded your current quota, please check your plan and billing details
14:21:32 [stoic-v2] llm ok via groq
14:21:32 [stoic-v2] llm gemini skipped: Gemini HTTP 429: {
  "error": {
    "code": 429,
    "message": "You exceeded your current quota, please check your plan and billing details
14:21:33 [stoic-v2] llm ok via cloudflare
14:21:33 [stoic-v2] title: Online tutoring startup: start with a laptop and $100 budget
14:21:34 [stoic-v2] channel check ok: Xenvest (@xenvest_lanecash)
14:21:36 [yt] uploaded X-z4cRhe2Ig
14:21:36 [stoic-v2] uploaded https://youtu.be/X-z4cRhe2Ig
14:21:37 [stoic-v2] extra ok: language
14:21:37 [stoic-v2] extra ok: playlist
14:21:38 [stoic-v2] upload check: OK (X-z4cRhe2Ig, uploaded)
14:21:38 [stoic-v2] published https://youtu.be/X-z4cRhe2Ig
```