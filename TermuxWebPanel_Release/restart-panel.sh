#!/data/data/com.termux/files/usr/bin/bash
# Reinicia SOLO el panel web (tmux "panel"), sin tocar los demas servicios.
export PATH=/data/data/com.termux/files/usr/bin:$PATH
H=/data/data/com.termux/files/home
SRV="$H/TermuxWebPanel/server"
LOG="$H/TermuxWebPanel/panel-restart.log"
trap '' HUP
exec </dev/null >>"$LOG" 2>&1
echo "=== reinicio del panel: $(date) ==="

tmux kill-session -t panel 2>/dev/null
sleep 2

for i in 1 2 3; do
  tmux new-session -d -s panel -c "$SRV" "node server.js >> $H/TermuxWebPanel/panel.log 2>&1"
  sleep 5
  CODE=$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:3000/ 2>/dev/null)
  echo "intento $i -> http $CODE"
  if [ "$CODE" = "200" ]; then
    echo "PANEL OK"
    exit 0
  fi
  tmux kill-session -t panel 2>/dev/null
  sleep 2
done

echo "PANEL NO LEVANTO"
