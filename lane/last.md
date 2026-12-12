# lane: PASSED
- when: 2026-12-12T13:15:46.958Z  (200s)
- mode: publish
- run: https://github.com/devmeziem/Hi/actions/runs/48978301858
- readiness streak: 3 green run(s) in a row (non-verify)
- stats: `{"seconds":36.8,"format":"looks_legal","qa_ok":true,"lip_corr":0.933,"voiced_open_ratio":1,"quiet_closed_ratio":0.876,"motion_deg_per_s":107.1,"longest_still_s":1.07,"title":"Online job that looks legal but isn't"}`
- files here: spec.json, plan.json, video.mp4, contact.jpg, qa.json, lane_last.json
## Log tail
```
13:12:27 [stoic-v2] mode=publish format=looks_legal
13:12:27 [stoic-v2] llm gemini skipped: Gemini HTTP 429: {
  "error": {
    "code": 429,
    "message": "You exceeded your current quota, please check your plan and billing details
13:12:41 [stoic-v2] llm ok via cloudflare
13:12:41 [stoic-v2] plan rejected: Scene 2 narration is 7 words. | Scene 4 narration is 7 words.
13:12:41 [stoic-v2] llm gemini skipped: Gemini HTTP 429: {
  "error": {
    "code": 429,
    "message": "You exceeded your current quota, please check your plan and billing details
13:12:47 [stoic-v2] llm ok via groq
13:12:47 [stoic-v2] llm gemini skipped: Gemini HTTP 429: {
  "error": {
    "code": 429,
    "message": "You exceeded your current quota, please check your plan and billing details
13:13:02 [stoic-v2] llm ok via cloudflare
13:13:02 [stoic-v2] plan ok: Online Pyramid Schemes | Pyramid Scheme
13:13:02 [stoic-v2] channel: Xenvest @xenvest_lanecash (auto-detected)
13:15:29 anim stats: {"lip_corr": 0.933, "voiced_open_ratio": 1.0, "quiet_closed_ratio": 0.876, "motion_deg_per_s": 107.1, "longest_still_s": 1.07}
  rendered 300/1103 frames
  rendered 600/1103 frames
  rendered 900/1103 frames
wrote /home/runner/work/Hi/Hi/rendered_videos/lane_202612121313.mp4 (36.8s, 1103 frames, 4 workers)
13:15:29 [stoic-v2] rendered /home/runner/work/Hi/Hi/rendered_videos/lane_202612121313.mp4 (36.8s)
13:15:32 [stoic-v2] qa PASS: size 1080x1920 (1080x1920)
13:15:32 [stoic-v2] qa PASS: length 15-100s (36.8s)
13:15:32 [stoic-v2] qa PASS: has audio track (yes)
13:15:32 [stoic-v2] qa PASS: file size 0.3-60 MB (12.8 MB)
13:15:32 [stoic-v2] qa PASS: voice audible (mean above -30 dB) (-14.8 dB)
13:15:32 [stoic-v2] qa PASS: no clipping (peak at or below 0 dB) (-1.2 dB)
13:15:32 [stoic-v2] qa PASS: no dead air over 3.5s (0 gaps)
13:15:32 [stoic-v2] qa PASS: no blank frames (0 of 5 samples blank)
13:15:32 [stoic-v2] qa PASS: lip-sync follows the voice (corr >= 0.4) (0.933)
13:15:32 [stoic-v2] qa PASS: mouth opens on speech (>= 70%) (1)
13:15:32 [stoic-v2] llm gemini skipped: Gemini HTTP 429: {
  "error": {
    "code": 429,
    "message": "You exceeded your current quota, please check your plan and billing details
13:15:39 [stoic-v2] llm ok via cloudflare
13:15:40 [stoic-v2] llm gemini skipped: Gemini HTTP 429: {
  "error": {
    "code": 429,
    "message": "You exceeded your current quota, please check your plan and billing details
13:15:41 [stoic-v2] llm ok via groq
13:15:41 [stoic-v2] llm gemini skipped: Gemini HTTP 429: {
  "error": {
    "code": 429,
    "message": "You exceeded your current quota, please check your plan and billing details
13:15:41 [stoic-v2] llm ok via groq
13:15:41 [stoic-v2] title: Online job that looks legal but isn't
13:15:42 [stoic-v2] channel check ok: Xenvest (@xenvest_lanecash)
13:15:43 [yt] uploaded HdYzV790BXE
13:15:43 [stoic-v2] uploaded https://youtu.be/HdYzV790BXE
13:15:44 [stoic-v2] extra ok: language
13:15:46 [stoic-v2] extra ok: playlist
13:15:46 [stoic-v2] published https://youtu.be/HdYzV790BXE
```