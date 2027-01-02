#!/usr/bin/env bash
# Deploy MN-Qronx lên VPS. Chạy TỪ MÁY DEV, trong thư mục gốc repo:
#
#     bash scripts/deploy-vps.sh            # đẩy hết: ai + backend + web
#     bash scripts/deploy-vps.sh ai         # chỉ dịch vụ AI
#     bash scripts/deploy-vps.sh backend    # chỉ API
#     bash scripts/deploy-vps.sh web        # chỉ giao diện (build lại rồi đẩy)
#     DRY=1 bash scripts/deploy-vps.sh      # chỉ in ra sẽ đổi gì, không đổi gì
#
# Vì sao làm kiểu này:
#   · `/opt/mn-qronx` KHÔNG phải git repo — nó là bản sao thường, nên đồng bộ
#     bằng rsync chứ không `git pull`.
#   · Máy dev Windows KHÔNG có rsync, VPS thì có ⇒ gói bằng tar đẩy qua ssh vào
#     thư mục tạm, rồi rsync phía VPS. Nhờ vậy vẫn xoá được file đã bỏ
#     (groqService.js) mà không phải cài thêm gì trên máy dev.
#   · VPS KHÔNG có vite/node_modules gốc ⇒ web build ở máy dev rồi đẩy dist/.
#
# CẢNH BÁO 1: backend và web phải đi CÙNG NHAU. Bundle cũ gửi `allowExternal`,
# backend mới đọc `useAi` — thiếu trường đó nó hiểu là true nên MỌI lượt tự
# phân tích lúc người dùng đang gõ đều gọi model. Đừng deploy lẻ 'backend'.
#
# CẢNH BÁO 2: VPS có code KHÔNG nằm trong git (xem $DRIFT bên dưới). Ngày
# 09/12/2026 có người viết thẳng periodReminderService.js lên server và sửa
# reminderScheduler.js để gọi nó, không commit. Vì vậy backend đồng bộ KHÔNG
# dùng --delete và CHE hai file đó — nếu không, deploy sẽ âm thầm gỡ mất một
# tính năng đang chạy. Cuối script có bản kê chênh lệch để thấy còn sót gì.
set -euo pipefail

VPS="${VPS:-root@103.77.209.154}"
APP=/opt/mn-qronx           # mã nguồn + dịch vụ AI
WEB=/var/www/qronx          # nginx phục vụ thư mục này (KHÔNG phải $APP/dist)
TMP=/tmp/mnq-deploy

# File CHỈ có trên VPS, không có trong repo. Deploy phải tránh xa cho tới khi
# được đưa vào git. Đưa vào rồi thì xoá khỏi danh sách này.
DRIFT=(
  'src/services/periodReminderService.js'   # tính năng nhắc định kỳ, viết thẳng trên VPS 09/12/2026
  'src/schedulers/reminderScheduler.js'     # bản trên VPS gọi file trên; bản repo thì không
)

# File PHẢI biến mất khỏi VPS (đã gỡ khỏi repo). Vì backend không dùng --delete
# nên phải kể tên từng cái.
REMOVE=(
  'src/services/groqService.js'
  'tests/groqService.test.js'
)

say() { printf '\n\033[1m== %s\033[0m\n' "$*"; }
WHAT="${1:-all}"
DRYFLAG=''
[ -n "${DRY:-}" ] && DRYFLAG='--dry-run --itemize-changes'

[ -f package.json ] && [ -d ai ] || { echo 'Chạy từ thư mục gốc repo.'; exit 1; }
case "$WHAT" in all|ai|backend|web) ;; *) echo "Không hiểu '$WHAT'."; exit 1 ;; esac
if [ "$WHAT" = backend ]; then
  echo 'CẢNH BÁO: deploy lẻ backend làm lượt gõ-trực-tiếp gọi model. Đọc đầu file.'
  echo 'Muốn vẫn làm thì đặt FORCE=1.'; [ -n "${FORCE:-}" ] || exit 1
fi

# ── Gói những gì cần gửi ────────────────────────────────────────────
PACK=()
{ [ "$WHAT" = all ] || [ "$WHAT" = ai ]; } && PACK+=(ai)
{ [ "$WHAT" = all ] || [ "$WHAT" = backend ]; } && PACK+=(backend)
if [ "$WHAT" = all ] || [ "$WHAT" = web ]; then
  say 'Build giao diện'
  npx vite build
  PACK+=(dist)
fi

say "Gửi ${PACK[*]} sang $VPS:$TMP"
ssh "$VPS" "rm -rf $TMP && mkdir -p $TMP"
# Loại ngay lúc đóng gói: .env chứa bí mật, venv/checkpoints/node_modules nằm
# trên VPS và KHÔNG có trong repo.
tar czf - \
  --exclude='.env' --exclude='.env.*' \
  --exclude='venv' --exclude='.venv' --exclude='checkpoints' --exclude='data' \
  --exclude='node_modules' --exclude='__pycache__' --exclude='*.pyc' \
  --exclude='coverage' --exclude='*.log' --exclude='*.bak'   --exclude='backups' \
  "${PACK[@]}" | ssh "$VPS" "tar xzf - -C $TMP"

# ── Đồng bộ vào đúng chỗ (rsync chạy TRÊN VPS) ──────────────────────
# --delete để file đã bỏ biến mất thật. Mỗi --exclude vừa không gửi đi, vừa
# CHE file đó ở đích khỏi bị --delete xoá.
run_rsync() {
  local src="$1" dst="$2"; shift 2
  local ex=() e
  for e in "$@"; do ex+=(--exclude "$e"); done
  # shellcheck disable=SC2029
  ssh "$VPS" "rsync -a --delete --itemize-changes $DRYFLAG $(printf '%q ' "${ex[@]}") $src $dst"
}

if [ "$WHAT" = all ] || [ "$WHAT" = ai ]; then
  say "ai/ → $APP/ai"
  # '*.bak' phải có: trên VPS đang để 6 bản sao tay (serve.py.bak, analyze.py.bak…)
  # mà repo không có — thiếu dòng này là --delete xoá sạch đồ dự phòng của người khác.
  run_rsync "$TMP/ai/" "$APP/ai/" 'venv/' '.venv/' 'checkpoints/' 'data/' '__pycache__/' '*.pyc' '*.bak'
fi
if [ "$WHAT" = all ] || [ "$WHAT" = backend ]; then
  say "backend/ → $APP/backend  (KHÔNG --delete, xem CẢNH BÁO 2)"
  EX=('.env' '.env.*' 'node_modules/' 'coverage/' '*.log')
  for f in "${DRIFT[@]}"; do EX+=("$f"); done
  ex_args=(); for e in "${EX[@]}"; do ex_args+=(--exclude "$e"); done
  # shellcheck disable=SC2029
  ssh "$VPS" "rsync -a --itemize-changes $DRYFLAG $(printf '%q ' "${ex_args[@]}") $TMP/backend/ $APP/backend/"

  say 'Xoá đích danh file đã gỡ khỏi repo'
  for f in "${REMOVE[@]}"; do
    if [ -n "${DRY:-}" ]; then
      # shellcheck disable=SC2029
      ssh "$VPS" "[ -e $APP/backend/$f ] && echo 'sẽ xoá: $f' || echo 'không có (ok): $f'"
    else
      # shellcheck disable=SC2029
      ssh "$VPS" "rm -f $APP/backend/$f && echo 'đã xoá: $f'"
    fi
  done
fi
if [ "$WHAT" = all ] || [ "$WHAT" = web ]; then
  say "dist/ → $WEB"
  # downloads/ và extension/ KHÔNG do build sinh ra, chỉ có trên VPS.
  run_rsync "$TMP/dist/" "$WEB/" 'downloads/' 'extension/'
fi

if [ -n "${DRY:-}" ]; then
  echo; echo 'DRY=1: chưa đổi gì cả. Bỏ DRY= để làm thật.'
  ssh "$VPS" "rm -rf $TMP"; exit 0
fi

# ── Khởi động lại + kiểm tra ────────────────────────────────────────
SVC=''
{ [ "$WHAT" = all ] || [ "$WHAT" = ai ]; } && SVC="$SVC mn-qronx-ai"
{ [ "$WHAT" = all ] || [ "$WHAT" = backend ]; } && SVC="$SVC mn-qronx"
if [ -n "$SVC" ]; then
  say "Khởi động lại:$SVC"
  # shellcheck disable=SC2029
  ssh "$VPS" "systemctl restart$SVC && sleep 6 && systemctl is-active$SVC"
fi

if [ "$WHAT" = all ] || [ "$WHAT" = web ]; then
  ssh "$VPS" "chown -R www-data:www-data $WEB/assets $WEB/icons 2>/dev/null || true"
fi

say 'Kiểm tra'
ssh "$VPS" '
  printf "%-14s " "AI /health";  curl -s -m 8 localhost:8000/health | grep -o "\"llm\":{[^}]*}" || echo "KHÔNG thấy trường llm — còn code cũ?"
  printf "%-14s " "API /health"; curl -s -m 8 localhost:8081/api/v1/health | head -c 70; echo
  printf "%-14s " "Ollama";      curl -s -m 5 localhost:11434/api/tags | grep -o "\"name\":\"[^\"]*\"" | head -2 | tr "\n" " "; echo
  printf "%-14s " "Còn GROQ_";   grep -c "^GROQ_" /opt/mn-qronx/backend/.env || true
'
# Chỉ kê được khi vừa đẩy backend (cần bản mới trong $TMP để so)
if [ "$WHAT" = all ] || [ "$WHAT" = backend ]; then
say 'Chênh lệch: file trên VPS mà repo không có'
# In ra mỗi lần deploy để không ai quên. Rỗng là tốt.
# shellcheck disable=SC2029
ssh "$VPS" "
  cd $APP/backend && find src tests -type f -name '*.js' | sort > /tmp/mnq-vps-files
  cd $TMP/backend && find src tests -type f -name '*.js' | sort > /tmp/mnq-new-files
  comm -23 /tmp/mnq-vps-files /tmp/mnq-new-files | sed 's/^/  chỉ-có-trên-VPS: /'
  rm -f /tmp/mnq-vps-files /tmp/mnq-new-files
"
fi

ssh "$VPS" "rm -rf $TMP"
