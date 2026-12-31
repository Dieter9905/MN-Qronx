#!/usr/bin/env bash
# Chạy TRÊN VPS để tự nhập key Groq (key không đi qua chat, git hay lịch sử lệnh):
#   ssh -t root@103.77.209.154 bash /root/set-groq-key.sh
set -euo pipefail
ENV=/opt/mn-qronx/backend/.env

read -rsp 'Dán API key Groq (bắt đầu bằng gsk_) rồi Enter (chữ không hiện ra): ' KEY
echo
[ -n "$KEY" ] || { echo 'Chưa nhập gì, không đổi.'; exit 1; }

cp "$ENV" "$ENV.bak"
chmod 600 "$ENV.bak"
sed -i '/^GROQ_API_KEY=/d; /^GEMINI_/d' "$ENV"
[ -z "$(tail -c1 "$ENV")" ] || echo >> "$ENV"
printf 'GROQ_API_KEY=%s\n' "$KEY" >> "$ENV"
unset KEY
systemctl restart mn-qronx
sleep 4
systemctl is-active mn-qronx

echo 'Gọi thử (câu mẫu, không phải dữ liệu người dùng)...'
cd /opt/mn-qronx/backend
node --input-type=module -e "
await import('dotenv/config')
const g = await import('./src/services/groqService.js')
for (const t of ['đi ăn lúc 7h tối đi chơi với bạn', 'thủ đô nước Pháp là gì', 'bạn khoẻ không']) {
  console.log(t, '->', JSON.stringify(await g.understand(t)))
}
process.exit(0)
"
echo 'Đúng là: câu 1 kind=task với 2 titles, câu 2 off_topic, câu 3 chat. Ra null = key hoặc model lỗi (xem dòng [groq] phía trên).'
