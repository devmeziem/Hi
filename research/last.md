# research: PASSED
- when: 2026-12-28T16:48:45.116Z  (7s)
- mode: (n/a)
- run: https://github.com/devmeziem/Hi/actions/runs/52340531490
- readiness streak: 0 green run(s) in a row (non-verify)
## Log tail
```
16:48:40 [stoic-v2] Found 20 Shorts in the last 7 days (API units used ~402).
16:48:42 [stoic-v2] vision cloudflare skipped: HTTP 429 {"errors":[{"message":"AiError: AiError: you have used up your daily free allocation of 10,000 neurons, please upgrade to Cloudflare's Workers Paid pla
16:48:43 [stoic-v2] vision groq skipped: HTTP 404 {"error":{"message":"The model `meta-llama/llama-4-scout-17b-16e-instruct` does not exist or you do not have access to it.","type":"invalid_request_err
16:48:43 [stoic-v2] vision gemini skipped: HTTP 404 {
  "error": {
    "code": 404,
    "message": "This model models/gemini-2.0-flash is no longer available. Please update your code to use models/gemini
16:48:43 [stoic-v2] Visual review skipped: every vision provider failed (playbook uses numbers and text only).
16:48:44 [stoic-v2] llm ok via groq
16:48:44 [stoic-v2] Playbook saved: {"hook_patterns":["Ask a bold question: \"Want to earn $5k at 16?\"","Promise a quick win: \"Earn $5,000 in 30 days!\"","Show a shocking result: \"1M money per minute in GTA 6!\"","Highlight a free hack: \"DIY hydraulic jack – no money needed!\""],"topics":["Zero‑cost DIY construction hacks","High‑paying skill lists for teens & beginners","AI‑driven side‑income ideas for 2027","Government‑backed work‑from‑home portals (India/Telugu)","Remote‑job platform comparisons","Gaming money glitches (GTA, etc.)"],"comment_themes":["Requests for free PDFs or course links","Safety/feasibility concerns abo
```