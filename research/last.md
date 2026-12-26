# research: PASSED
- when: 2026-12-21T15:34:19.243Z  (20s)
- mode: (n/a)
- run: https://github.com/devmeziem/Hi/actions/runs/50835280890
- readiness streak: 0 green run(s) in a row (non-verify)
## Log tail
```
15:34:01 [stoic-v2] Found 20 Shorts in the last 7 days (API units used ~402).
15:34:05 [stoic-v2] vision cloudflare skipped: HTTP 503 {"errors":[{"message":"AiError: AiError: Unknown internal error (7ed2c363-e16d-4a93-b57d-ff04e7fc7344)","code":3048}],"success":false,"result":{},"mess
15:34:05 [stoic-v2] vision groq skipped: HTTP 404 {"error":{"message":"The model `meta-llama/llama-4-scout-17b-16e-instruct` does not exist or you do not have access to it.","type":"invalid_request_err
15:34:06 [stoic-v2] vision gemini skipped: HTTP 404 {
  "error": {
    "code": 404,
    "message": "This model models/gemini-2.0-flash is no longer available. Please update your code to use models/gemini
15:34:06 [stoic-v2] Visual review skipped: every vision provider failed (playbook uses numbers and text only).
15:34:08 [stoic-v2] llm ok via groq
15:34:09 [stoic-v2] llm gemini skipped: Gemini HTTP 429: {
  "error": {
    "code": 429,
    "message": "You exceeded your current quota, please check your plan and billing details
15:34:17 [stoic-v2] llm ok via cloudflare
15:34:17 [stoic-v2] Playbook saved: {"hook_patterns":["Emotional storytelling: 'He Stole From A Tip Jar…😳💵', Question-based: 'Need ₹10,000 Monthly Income?', Numerical promise: '$10000 por Lavarse las Manos 🤑🚨', Curiosity-driven: 'Chucky Put HIS OWN QR Code On Pennywise & Art… Instant Passive Income 💀📱😂'"],"topics":["passive income","money tips","side hustles","investment schemes","frugal living","online business ideas"],"comment_themes":["requests for more information","skeptical opinions on video authenticity","appreciation for motivational content","comparisons with personal experiences"],"avoid":["overusing sensational
```