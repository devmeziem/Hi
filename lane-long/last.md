# lane-long: PASSED
- when: 2026-12-19T18:47:46.805Z  (1576s)
- mode: publish
- run: https://github.com/devmeziem/Hi/actions/runs/50522893762
- readiness streak: 6 green run(s) in a row (non-verify)
- stats: `{"minutes":8.8,"chapters":6,"qa_ok":true}`
- files here: plan.json, qa.json
## Log tail
```
18:21:31 [stoic-v2] mode=publish minutes=10
18:21:33 [stoic-v2] long plan: 10 min, 6 chapters, ~250 words each, format=start_small_guide, topic=start small: a faceless YouTube or TikTok channel with free tools
18:21:36 [stoic-v2] llm gemini skipped: Gemini HTTP 429: {
  "error": {
    "code": 429,
    "message": "You exceeded your current quota, please check your plan and billing details
18:21:44 [stoic-v2] llm ok via cloudflare
18:21:47 [stoic-v2] llm gemini skipped: Gemini HTTP 429: {
  "error": {
    "code": 429,
    "message": "You exceeded your current quota, please check your plan and billing details
18:22:10 [stoic-v2] llm ok via cloudflare
18:22:13 [stoic-v2] llm gemini skipped: Gemini HTTP 429: {
  "error": {
    "code": 429,
    "message": "You exceeded your current quota, please check your plan and billing details
18:22:20 [stoic-v2] llm ok via cloudflare
18:22:25 [stoic-v2] llm ok via groq
18:22:25 [stoic-v2] HOOK: Want to start small: a faceless YouTube or TikTok channel with free tools and earn unseen? We'll reveal three essentials.
18:22:30 [stoic-v2] llm ok via groq
18:22:31 [stoic-v2] llm groq skipped: https://api.groq.com/openai/v1/chat/completions HTTP 429: {"error":{"message":"Rate limit reached for model `openai/gpt-oss-120b` in organiz
18:22:31 [stoic-v2] llm gemini skipped: Gemini HTTP 429: {
  "error": {
    "code": 429,
    "message": "You exceeded your current quota, please check your plan and billing details
18:22:36 [stoic-v2] llm ok via cloudflare
18:23:05 [stoic-v2] llm ok via groq
18:23:06 [stoic-v2] llm groq skipped: https://api.groq.com/openai/v1/chat/completions HTTP 429: {"error":{"message":"Rate limit reached for model `openai/gpt-oss-120b` in organiz
18:23:06 [stoic-v2] llm gemini skipped: Gemini HTTP 429: {
  "error": {
    "code": 429,
    "message": "You exceeded your current quota, please check your plan and billing details
18:23:12 [stoic-v2] llm ok via cloudflare
18:23:42 [stoic-v2] llm ok via groq
18:23:42 [stoic-v2] llm groq skipped: https://api.groq.com/openai/v1/chat/completions HTTP 429: {"error":{"message":"Rate limit reached for model `openai/gpt-oss-120b` in organiz
18:23:42 [stoic-v2] llm gemini skipped: Gemini HTTP 429: {
  "error": {
    "code": 429,
    "message": "You exceeded your current quota, please check your plan and billing details
18:23:48 [stoic-v2] llm ok via cloudflare
18:24:17 [stoic-v2] llm ok via groq
18:24:17 [stoic-v2] llm groq skipped: https://api.groq.com/openai/v1/chat/completions HTTP 429: {"error":{"message":"Rate limit reached for model `openai/gpt-oss-120b` in organiz
18:24:18 [stoic-v2] llm gemini skipped: Gemini HTTP 429: {
  "error": {
    "code": 429,
    "message": "You exceeded your current quota, please check your plan and billing details
18:24:31 [stoic-v2] llm ok via cloudflare
18:25:01 [stoic-v2] llm ok via groq
18:25:01 [stoic-v2] plan ok: "Start Faceless Channel" 6 chapters, 1328 words
18:27:30 [stoic-v2] voice done: 8.8 min, 48 scenes
18:47:37 [stoic-v2] rendered in 20.1 min
18:47:39 [stoic-v2] qa PASS: size 1920x1080 (1920x1080)
18:47:39 [stoic-v2] qa PASS: length matches the script (526s vs 526s)
18:47:39 [stoic-v2] qa PASS: has audio (yes)
18:47:39 [stoic-v2] qa PASS: file size under 1.9 GB (46 MB)
18:47:39 [stoic-v2] qa PASS: voice audible (-15.8 dB)
18:47:39 [stoic-v2] qa PASS: no blank frames (0 of 6)
18:47:39 [stoic-v2] title: Start Faceless Channel
18:47:39 [stoic-v2] channel check ok: Xenvest (@xenvest_lanecash)
18:47:41 [yt] uploaded gNdVZm_qd2A
18:47:41 [stoic-v2] uploaded https://youtu.be/gNdVZm_qd2A
18:47:42 [stoic-v2] extra ok: language
18:47:42 [stoic-v2] extra ok: playlist
18:47:43 [stoic-v2] upload check: OK (gNdVZm_qd2A, uploaded)
18:47:45 [stoic-v2] thumbnail set
18:47:45 [stoic-v2] published https://youtu.be/gNdVZm_qd2A
```