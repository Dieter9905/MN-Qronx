#!/usr/bin/env bash
# Cài Ollama + Qwen2.5-0.5B lên VPS cho lớp hiểu ý câu của trợ lý.
# Chạy TRÊN VPS bằng root:
#     ssh -t root@103.77.209.154 'bash -s' < scripts/setup-ollama-vps.sh
# hoặc chép lên rồi `bash /root/setup-ollama-vps.sh`.
#
# KHÔNG đụng gì tới mn-qronx / mn-qronx-ai đang chạy: script chỉ thêm một dịch
# vụ nghe ở 127.0.0.1:11434. Chạy lại nhiều lần được (idempotent).
#
# Cố ý KHÔNG dùng `curl … | sh` của trang chủ: cài thủ công thì mỗi bước đọc
# được, và ghim đúng phiên bản thay vì "bản mới nhất lúc chạy".
set -euo pipefail

VERSION="${OLLAMA_VERSION:-v0.40.26}"       # khớp bản đã đo ở ai/HUONG_DAN_AI_QWEN.md
MODEL="${OLLAMA_MODEL:-qwen2.5:0.5b}"
TARBALL=/tmp/ollama.tar.zst
URL="https://github.com/ollama/ollama/releases/download/${VERSION}/ollama-linux-amd64.tar.zst"

say() { printf '\n\033[1m== %s\033[0m\n' "$*"; }

[ "$(id -u)" -eq 0 ] || { echo 'Cần chạy bằng root.'; exit 1; }
[ "$(uname -m)" = x86_64 ] || { echo "Gói này chỉ cho x86_64, máy là $(uname -m)."; exit 1; }
command -v zstd >/dev/null || { say 'Cài zstd'; apt-get update -qq && apt-get install -y -qq zstd; }

say "Chỗ trống trên đĩa (cần ~6 GB: gói 1,7 GB + giải nén ~4 GB)"
df -h / | tail -1

say "Tải Ollama ${VERSION}"
if [ -s "$TARBALL" ]; then
  echo "Đã có $TARBALL ($(( $(stat -c%s "$TARBALL") / 1048576 )) MB), dùng lại."
else
  curl -fL --retry 3 -o "$TARBALL" "$URL"
fi

say 'Kiểm tra gói trước khi giải nén'
# Gói chuẩn chỉ chứa bin/ và lib/ — có đường dẫn lạ thì DỪNG, đừng rải file ra /usr
# Dấu ngoặc quanh (\./) là BẮT BUỘC: '\./?' nghĩa là "một dấu chấm, rồi dấu
# gạch tuỳ chọn" — gói thật dùng 'bin/ollama' không có './' nên sẽ bị báo nhầm.
BAD=$(tar --zstd -tf "$TARBALL" | grep -vE '^(\./)?(bin|lib)(/|$)' | head -5 || true)
if [ -n "$BAD" ]; then
  echo 'Gói chứa đường dẫn ngoài bin/ và lib/ — dừng lại:'; echo "$BAD"; exit 1
fi
echo "OK: $(tar --zstd -tf "$TARBALL" | wc -l) mục, chỉ nằm trong bin/ và lib/."

say 'Giải nén vào /usr'
tar --zstd -C /usr -xf "$TARBALL"
/usr/bin/ollama --version || true

say 'Tạo user ollama'
id ollama >/dev/null 2>&1 || useradd -r -s /bin/false -U -m -d /usr/share/ollama ollama

say 'Viết /etc/systemd/system/ollama.service'
cat > /etc/systemd/system/ollama.service <<'UNIT'
[Unit]
Description=Ollama (lớp hiểu ý câu cho MN-Qronx)
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
ExecStart=/usr/bin/ollama serve
User=ollama
Group=ollama
Restart=always
RestartSec=3

# CHỈ nghe localhost. Mở ra 0.0.0.0 là ai cũng chạy model trên máy này được.
Environment="OLLAMA_HOST=127.0.0.1:11434"
# Giữ model trong RAM, khỏi nạp lại sau 5 phút (mất 3–8 giây mỗi lần nạp)
Environment="OLLAMA_KEEP_ALIVE=-1"
# VPS 2 vCPU: làm một yêu cầu mỗi lúc. llm.py cũng tự xếp hàng phía nó.
Environment="OLLAMA_NUM_PARALLEL=1"
Environment="OLLAMA_MAX_LOADED_MODELS=1"
# Chừa CPU cho web khi model đang chạy (1,5 / 2 lõi)
CPUQuota=150%

[Install]
WantedBy=multi-user.target
UNIT

say 'Bật dịch vụ'
systemctl daemon-reload
systemctl enable --now ollama

say 'Chờ Ollama sẵn sàng'
for i in $(seq 1 30); do
  curl -sf -m 2 http://127.0.0.1:11434/api/version >/dev/null 2>&1 && break
  sleep 2
done
curl -s -m 5 http://127.0.0.1:11434/api/version; echo

say "Tải model ${MODEL} (~400 MB)"
OLLAMA_HOST=127.0.0.1:11434 /usr/bin/ollama pull "$MODEL"

say 'Dọn gói cài'
rm -f "$TARBALL"

say 'Kết quả'
systemctl is-active ollama
curl -s -m 5 http://127.0.0.1:11434/api/tags
echo
free -m | head -2
df -h / | tail -1

cat <<'NEXT'

Xong phần Ollama. HAI việc sau PHẢI làm cùng lúc với nhau, đừng làm lẻ:

  1. Deploy code mới (nhánh ai-qwen-thay-groq) lên /opt/mn-qronx rồi
     restart mn-qronx-ai và mn-qronx.
  2. Xoá GROQ_API_KEY khỏi /opt/mn-qronx/backend/.env.

Làm (2) TRƯỚC (1) là trợ lý mất lớp hiểu ý câu: code đang chạy vẫn là bản
Groq, không có key thì nó lùi về chỉ còn parser luật.

Kiểm tra sau khi deploy:
  curl -s localhost:8000/health | grep -o '"llm":{[^}]*}'
  cd /opt/mn-qronx/ai && venv/bin/python test_llm_live.py
NEXT
