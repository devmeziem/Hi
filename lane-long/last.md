# lane-long: PASSED
- when: 2027-01-02T19:48:01.647Z  (1444s)
- mode: publish
- run: https://github.com/devmeziem/Hi/actions/runs/53345957686
- readiness streak: 4 green run(s) in a row (non-verify)
- stats: `{"minutes":8.5,"chapters":6,"qa_ok":true}`
- files here: plan.json, qa.json
## Log tail
```
19:23:57 [stoic-v2] mode=publish minutes=10
19:23:57 [stoic-v2] RESEARCH EFFECT -> topic taken from this week's research: Zero-cost DIY construction hacks
19:23:58 [stoic-v2] long plan: 10 min, 6 chapters, ~250 words each, format=deep_dive, topic=Zero-cost DIY construction hacks
19:24:00 [stoic-v2] llm ok via groq
19:24:03 [stoic-v2] llm ok via groq
19:24:06 [stoic-v2] llm ok via groq
19:24:06 [stoic-v2] llm groq skipped: https://api.groq.com/openai/v1/chat/completions HTTP 429: {"error":{"message":"Rate limit reached for model `openai/gpt-oss-120b` in organiz
19:24:06 [stoic-v2] llm gemini skipped: Gemini HTTP 429: {
  "error": {
    "code": 429,
    "message": "You exceeded your current quota, please check your plan and billing details
19:24:13 [stoic-v2] llm ok via cloudflare
19:24:13 [stoic-v2] llm groq skipped: https://api.groq.com/openai/v1/chat/completions HTTP 429: {"error":{"message":"Rate limit reached for model `openai/gpt-oss-120b` in organiz
19:24:13 [stoic-v2] llm gemini skipped: Gemini HTTP 429: {
  "error": {
    "code": 429,
    "message": "You exceeded your current quota, please check your plan and billing details
19:24:24 [stoic-v2] llm ok via cloudflare
19:24:53 [stoic-v2] llm ok via groq
19:24:53 [stoic-v2] HOOK: Zero-cost DIY construction hacks can turn a discarded pallet into a sturdy bookshelf—ready to learn three money‑saving, creative tricks?
19:24:58 [stoic-v2] llm ok via groq
19:24:58 [stoic-v2] llm groq skipped: https://api.groq.com/openai/v1/chat/completions HTTP 429: {"error":{"message":"Rate limit reached for model `openai/gpt-oss-120b` in organiz
19:24:59 [stoic-v2] llm gemini skipped: Gemini HTTP 429: {
  "error": {
    "code": 429,
    "message": "You exceeded your current quota, please check your plan and billing details
19:25:04 [stoic-v2] llm ok via cloudflare
19:25:04 [stoic-v2] llm groq skipped: https://api.groq.com/openai/v1/chat/completions HTTP 429: {"error":{"message":"Rate limit reached for model `openai/gpt-oss-120b` in organiz
19:25:05 [stoic-v2] llm gemini skipped: Gemini HTTP 429: {
  "error": {
    "code": 429,
    "message": "You exceeded your current quota, please check your plan and billing details
19:25:11 [stoic-v2] llm ok via cloudflare
19:25:40 [stoic-v2] llm ok via groq
19:25:41 [stoic-v2] llm groq skipped: https://api.groq.com/openai/v1/chat/completions HTTP 429: {"error":{"message":"Rate limit reached for model `openai/gpt-oss-120b` in organiz
19:25:41 [stoic-v2] llm gemini skipped: Gemini HTTP 429: {
  "error": {
    "code": 429,
    "message": "You exceeded your current quota, please check your plan and billing details
19:25:47 [stoic-v2] llm ok via cloudflare
19:25:47 [stoic-v2] llm groq skipped: https://api.groq.com/openai/v1/chat/completions HTTP 429: {"error":{"message":"Rate limit reached for model `openai/gpt-oss-120b` in organiz
19:25:47 [stoic-v2] llm gemini skipped: Gemini HTTP 429: {
  "error": {
    "code": 429,
    "message": "You exceeded your current quota, please check your plan and billing details
19:25:55 [stoic-v2] llm ok via cloudflare
19:26:23 [stoic-v2] llm ok via groq
19:26:23 [stoic-v2] llm groq skipped: https://api.groq.com/openai/v1/chat/completions HTTP 429: {"error":{"message":"Rate limit reached for model `openai/gpt-oss-120b` in organiz
19:26:24 [stoic-v2] llm gemini skipped: Gemini HTTP 429: {
  "error": {
    "code": 429,
    "message": "You exceeded your current quota, please check your plan and billing details
19:26:29 [stoic-v2] llm ok via cloudflare
19:26:58 [stoic-v2] llm ok via groq
19:27:02 [stoic-v2] llm ok via groq
19:27:02 [stoic-v2] plan ok: "DIY Construction Hacks" 6 chapters, 1305 words
19:30:10 [stoic-v2] voice done: 8.5 min, 48 scenes
19:47:51 [stoic-v2] rendered in 17.7 min
19:47:54 [stoic-v2] qa PASS: size 1920x1080 (1920x1080)
19:47:54 [stoic-v2] qa PASS: length matches the script (508s vs 508s)
19:47:54 [stoic-v2] qa PASS: has audio (yes)
19:47:54 [stoic-v2] qa PASS: file size under 1.9 GB (46 MB)
19:47:54 [stoic-v2] qa PASS: voice audible (-15.5 dB)
19:47:54 [stoic-v2] qa PASS: no blank frames (0 of 6)
19:47:54 [stoic-v2] title: DIY Construction Hacks
19:47:55 [stoic-v2] channel check ok: Xenvest (@xenvest_lanecash)
19:47:57 [yt] uploaded 2xn_-vkKM6k
19:47:57 [stoic-v2] uploaded https://youtu.be/2xn_-vkKM6k
19:47:57 [stoic-v2] extra ok: language
19:47:57 [stoic-v2] extra skipped (playlist): none for this video
19:47:57 [stoic-v2] upload check: OK (2xn_-vkKM6k, uploaded)
19:48:00 [stoic-v2] thumbnail set
19:48:00 [stoic-v2] published https://youtu.be/2xn_-vkKM6k
```