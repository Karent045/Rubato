#!/usr/bin/env bash
# Demo content for local development (requires DEV_AUTH=true). Generates royalty-free synthetic music with FFmpeg
# and uploads it through the real API, so everything goes through validation, processing and storage.
# Usage: API=http://localhost:3000 ./scripts/seed-demo.sh
set -euo pipefail
API=${API:-http://localhost:3000}
W=$(mktemp -d)
trap 'rm -rf "$W"' EXIT
login() { curl -sf "$API/api/auth/dev" -H 'content-type: application/json' -d "{\"tg_id\":$1,\"first_name\":\"$2\",\"username\":\"$3\"}" | python3 -c 'import sys,json;print(json.load(sys.stdin)["token"])'; }
A=$(login 1000001 "Гость" guest); B=$(login 1000002 "Лера" lera_waves)

# title|artist|mood|f1|f2|f3|bpm|c0|c1|visibility|owner
TRACKS=(
"Midnight Echoes|Luna Ray|night|220|277|330|84|0x2a0610|0xff4d6d|public|B"
"Velvet Hours|Luna Ray|romance|196|247|294|72|0x3a0d1a|0xff8fa3|public|B"
"Неон и дождь|Кира Север|night|174|220|261|96|0x110308|0xe63956|public|B"
"Тёплый ветер|Кира Север|calm|261|329|392|66|0x2e0a14|0xffb3c1|public|B"
"Pulse Drive|Static Hearts|energy|110|165|220|128|0x1f070d|0xff4d6d|public|B"
"Ultraviolet|Static Hearts|party|146|185|220|124|0x5c1226|0xff6b85|public|B"
"Deep Focus|Arden|focus|130|196|261|90|0x181013|0xc22a46|public|B"
"Последний трамвай|Город спит|sad|164|196|246|70|0x211619|0x7d1933|private|A"
"Сердце на бис|Гость|romance|233|293|349|100|0x430e1d|0xff8fa3|unlisted|A"
"Run Till Dawn|Static Hearts|workout|123|185|246|140|0x260409|0xe63956|public|B"
)
for row in "${TRACKS[@]}"; do
  IFS='|' read -r title artist mood f1 f2 f3 bpm c0 c1 vis owner <<<"$row"
  beat=$(python3 -c "print(60/$bpm)")
  ffmpeg -loglevel error -y -f lavfi -i "aevalsrc='0.22*sin(2*PI*$f1*t)*(0.6+0.4*sin(2*PI*t/($beat*4)))+0.16*sin(2*PI*$f2*t)*exp(-3*mod(t,$beat))+0.12*sin(2*PI*$f3*t)*(mod(floor(t/$beat),2))+0.1*sin(2*PI*($f1/2)*t)*exp(-6*mod(t,$beat*2))|0.22*sin(2*PI*$f1*1.003*t)*(0.6+0.4*cos(2*PI*t/($beat*4)))+0.16*sin(2*PI*$f2*t)*exp(-3*mod(t+$beat/2,$beat))+0.12*sin(2*PI*$f3*t)*(mod(floor(t/$beat)+1,2))+0.1*sin(2*PI*($f1/2)*t)*exp(-6*mod(t,$beat*2))':s=44100:d=48" \
    -af "afade=t=in:d=2,afade=t=out:st=44:d=4,aecho=0.8:0.7:60:0.3" -c:a libmp3lame -b:a 192k "$W/a.mp3"
  python3 - "$W/c.svg" "$c0" "$c1" "$f1" "$title" <<'PY'
import sys, random, math
out, c0, c1, seed, title = sys.argv[1], '#'+sys.argv[2][2:], '#'+sys.argv[3][2:], int(sys.argv[4]), sys.argv[5]
r = random.Random(seed)
shapes = []
kind = seed % 3
for i in range(14):
    if kind == 0:
        rr = 380 - i*26; shapes.append(f'<circle cx="{400+r.randint(-60,60)}" cy="{420+r.randint(-60,60)}" r="{rr}" fill="none" stroke="{c1}" stroke-opacity="{0.08+i*0.05:.2f}" stroke-width="{2+i%3}"/>')
    elif kind == 1:
        y = 120 + i*42; amp = 30 + r.randint(0,60); d = ' '.join(f'L{x} {y+amp*math.sin(x/70+i)}' for x in range(0,820,20))
        shapes.append(f'<path d="M0 {y} {d}" fill="none" stroke="{c1}" stroke-opacity="{0.15+i*0.05:.2f}" stroke-width="3"/>')
    else:
        a = i*25.7; shapes.append(f'<rect x="250" y="250" width="300" height="300" rx="40" fill="none" stroke="{c1}" stroke-opacity="{0.1+i*0.05:.2f}" stroke-width="2" transform="rotate({a} 400 400)"/>')
svg = f'''<svg xmlns="http://www.w3.org/2000/svg" width="800" height="800"><defs><radialGradient id="g" cx="30%" cy="25%" r="90%"><stop offset="0" stop-color="{c1}" stop-opacity=".85"/><stop offset=".55" stop-color="{c0}"/><stop offset="1" stop-color="#07030a"/></radialGradient><filter id="b"><feGaussianBlur stdDeviation="40"/></filter></defs><rect width="800" height="800" fill="url(#g)"/><circle cx="{r.randint(450,700)}" cy="{r.randint(450,700)}" r="200" fill="{c1}" opacity=".35" filter="url(#b)"/>{''.join(shapes)}</svg>'''
open(out, 'w').write(svg)
PY
  TOK=$([ "$owner" = A ] && echo "$A" || echo "$B")
  curl -sf "$API/api/upload" -H "authorization: Bearer $TOK" -F "file=@$W/a.mp3;type=audio/mpeg" -F "cover=@$W/c.svg;type=image/svg+xml" \
    -F "title=$title" -F "artist=$artist" -F "mood=$mood" -F "visibility=$vis" -F "rights_confirmed=true" -o /dev/null -w "upload $title: %{http_code}\n"
done
sleep 6
J() { python3 -c "import sys,json;d=json.load(sys.stdin);print($1)"; }
ids_b=$(curl -sf "$API/api/library?filter=uploaded" -H "authorization: Bearer $B" | J "' '.join(t['id'] for t in d['items'])")
ids_a=$(curl -sf "$API/api/library?filter=uploaded" -H "authorization: Bearer $A" | J "' '.join(t['id'] for t in d['items'])")
first_b=$(echo $ids_b | awk '{print $NF}')
# Lera's synced lyrics on "Midnight Echoes" (original demo text)
curl -sf -X PUT "$API/api/tracks/$first_b/lyrics" -H "authorization: Bearer $B" -H 'content-type: application/json' \
  -d '{"text":"[00:02.00] Город гаснет медленно\n[00:06.00] Окна тают в темноте\n[00:10.00] Я иду по проводам\n[00:14.00] К твоей полночной высоте\n[00:19.00] ♪\n[00:22.00] Эхо помнит наши имена\n[00:26.00] Тише, тише, не буди\n[00:30.00] Это только мы и тишина\n[00:34.00] И рассвет ещё впереди\n[00:40.00] ♪"}' -o /dev/null
# Guest saves public tracks and builds playlists
for id in $ids_b; do curl -sf -X POST "$API/api/tracks/$id/library" -H "authorization: Bearer $A" -o /dev/null; done
mk() { curl -sf "$API/api/playlists" -H "authorization: Bearer $1" -H 'content-type: application/json' -d "$2" | J "d['id']"; }
all_a=$(python3 -c "import sys;print(','.join('\"%s\"'%x for x in sys.argv[1:]))" $ids_a $ids_b)
P1=$(mk "$A" "{\"title\":\"Ночная дорога\",\"description\":\"Для поездок после полуночи\",\"visibility\":\"public\",\"track_ids\":[$all_a]}")
P2=$(mk "$A" "{\"title\":\"Утренний кофе\",\"visibility\":\"private\",\"kind\":\"collection\",\"track_ids\":[$(echo $all_a | cut -d, -f2,4,6)]}")
P3=$(mk "$B" "{\"title\":\"Static Hearts — лучшее\",\"visibility\":\"public\",\"track_ids\":[$(python3 -c "import sys;print(','.join('\"%s\"'%x for x in sys.argv[1:4]))" $ids_b)]}")
# Listening history for stats
for id in $ids_b $ids_a; do
  for n in 1 2; do
    pid=$(curl -sf "$API/api/plays" -H "authorization: Bearer $A" -H 'content-type: application/json' -d "{\"track_id\":\"$id\",\"context_type\":\"playlist\",\"context_id\":\"$P1\"}" | J "d['play_id']")
    curl -sf -X PATCH "$API/api/plays/$pid" -H "authorization: Bearer $A" -H 'content-type: application/json' -d "{\"listened_ms\":$((20000 + RANDOM % 28000)),\"position_ms\":30000,\"completed\":true}" -o /dev/null
  done
done
for id in $(echo $ids_b | cut -d' ' -f1-4); do curl -sf -X POST "$API/api/tracks/$id/favorite" -H "authorization: Bearer $A" -o /dev/null; done
psql_hint="(history dates spread out for nicer charts)"
echo "seeded. playlists: $P1 $P2 $P3 $psql_hint"
