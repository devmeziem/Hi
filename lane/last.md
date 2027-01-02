# lane: PASSED
- when: 2027-01-02T15:29:07.607Z  (223s)
- mode: publish
- run: https://github.com/devmeziem/Hi/actions/runs/53317158309
- readiness streak: 21 green run(s) in a row (non-verify)
- stats: `{"seconds":57.9,"format":"verdict_list","qa_ok":true,"lip_corr":0.915,"voiced_open_ratio":1,"quiet_closed_ratio":0.864,"motion_deg_per_s":95.5,"longest_still_s":0.77,"title":"Side hustle guide: digital gigs that are legal, illegal, or risky"}`
- files here: spec.json, plan.json, video.mp4, contact.jpg, qa.json, lane_last.json
## Log tail
```
15:25:24 [stoic-v2] mode=publish format=verdict_list
15:25:25 [stoic-v2] llm gemini skipped: Gemini HTTP 429: {
  "error": {
    "code": 429,
    "message": "You exceeded your current quota, please check your plan and billing details
15:25:40 [stoic-v2] llm ok via cloudflare
15:25:41 [stoic-v2] llm gemini skipped: Gemini HTTP 429: {
  "error": {
    "code": 429,
    "message": "You exceeded your current quota, please check your plan and billing details
15:25:42 [stoic-v2] llm ok via cloudflare
15:25:42 [stoic-v2] hook did not name the subject; replaced with a topic hook: Digital Side Hustles: the part nobody tells you.
15:25:42 [stoic-v2] RESEARCH EFFECT -> hook pattern: Highlight a free hack: "DIY hydraulic jack – no money needed!" | topic: High-paying skill lists for teens & beginners | playbook of 2026-12-28T16:48:44.441Z
15:25:42 [stoic-v2] HOOK: Digital Side Hustles: the part nobody tells you.
15:25:42 [stoic-v2] plan ok: Digital Side Hustles | Print-on-demand, Virtual Bookkeeping, High-paying skill lists
15:25:42 [stoic-v2] channel: Xenvest @xenvest_lanecash (auto-detected)
15:28:52 anim stats: {"lip_corr": 0.915, "voiced_open_ratio": 1.0, "quiet_closed_ratio": 0.864, "motion_deg_per_s": 95.5, "longest_still_s": 0.77}
  rendered 300/1737 frames
  rendered 600/1737 frames
  rendered 900/1737 frames
  rendered 1200/1737 frames
  rendered 1500/1737 frames
wrote /home/runner/work/Hi/Hi/rendered_videos/lane_202701021525.mp4 (57.9s, 1737 frames, 4 workers)
15:28:52 [stoic-v2] rendered /home/runner/work/Hi/Hi/rendered_videos/lane_202701021525.mp4 (57.9s)
15:28:58 [stoic-v2] music bed added (gen:fs_grind_trap)
15:29:01 [stoic-v2] qa PASS: size 1080x1920 (1080x1920)
15:29:01 [stoic-v2] qa PASS: length 15-100s (57.9s)
15:29:01 [stoic-v2] qa PASS: has audio track (yes)
15:29:01 [stoic-v2] qa PASS: file size 0.3-60 MB (12.7 MB)
15:29:01 [stoic-v2] qa PASS: voice audible (mean above -30 dB) (-14.2 dB)
15:29:01 [stoic-v2] qa PASS: no clipping (peak at or below 0 dB) (-0.7 dB)
15:29:01 [stoic-v2] qa PASS: no dead air over 3.5s (0 gaps)
15:29:01 [stoic-v2] qa PASS: no blank frames (0 of 5 samples blank)
15:29:01 [stoic-v2] qa PASS: lip-sync follows the voice (corr >= 0.4) (0.915)
15:29:01 [stoic-v2] qa PASS: mouth opens on speech (>= 70%) (1)
15:29:01 [stoic-v2] llm gemini skipped: Gemini HTTP 429: {
  "error": {
    "code": 429,
    "message": "You exceeded your current quota, please check your plan and billing details
15:29:03 [stoic-v2] llm ok via groq
15:29:03 [stoic-v2] llm gemini skipped: Gemini HTTP 429: {
  "error": {
    "code": 429,
    "message": "You exceeded your current quota, please check your plan and billing details
15:29:03 [stoic-v2] llm ok via groq
15:29:03 [stoic-v2] title: Side hustle guide: digital gigs that are legal, illegal, or risky
15:29:03 [stoic-v2] channel check ok: Xenvest (@xenvest_lanecash)
15:29:05 [yt] uploaded 9p4XZPKj9aE
15:29:05 [stoic-v2] uploaded https://youtu.be/9p4XZPKj9aE
15:29:06 [stoic-v2] extra ok: language
15:29:06 [stoic-v2] extra ok: playlist
15:29:06 [stoic-v2] upload check: OK (9p4XZPKj9aE, uploaded)
15:29:06 [stoic-v2] published https://youtu.be/9p4XZPKj9aE
```