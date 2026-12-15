#!/usr/bin/env python3
"""Narration with real word timings (Microsoft Edge neural voice via edge-tts).
usage: edge_words.py text.txt voice rate pitch out.mp3 out.json
Writes the mp3 and a json list [{"w": word, "s": start_seconds, "d": seconds}]. Exit code 1 when the voice service is unreachable."""
import sys, json, asyncio

text = open(sys.argv[1], encoding='utf8').read().strip()
voice, rate, pitch, out_mp3, out_json = sys.argv[2:7]

async def main():
    import edge_tts
    try:
        comm = edge_tts.Communicate(text, voice, rate=rate, pitch=pitch, boundary='WordBoundary')
    except TypeError:  # older edge-tts: word boundaries are the default
        comm = edge_tts.Communicate(text, voice, rate=rate, pitch=pitch)
    words = []
    n = 0
    with open(out_mp3, 'wb') as f:
        async for ch in comm.stream():
            if ch['type'] == 'audio':
                f.write(ch['data']); n += len(ch['data'])
            elif ch['type'] == 'WordBoundary':
                words.append({'w': ch['text'], 's': ch['offset'] / 1e7, 'd': ch['duration'] / 1e7})
    if n < 2000:
        raise RuntimeError('no audio received')
    json.dump(words, open(out_json, 'w'))

try:
    asyncio.run(main())
except Exception as e:
    print('edge_words failed:', e, file=sys.stderr)
    sys.exit(1)
