#!/usr/bin/env bash
# Chạy TRÊN VPS để tự nhập key Gemini (key không đi qua chat, git hay lịch sử lệnh):
#   ssh -t root@103.77.209.154 bash /root/set-gemini-key.sh
set -euo pipefail
ENV=/opt/mn-qronx/backend/.env

read -rsp 'Dán API key Gemini rồi Enter (chữ không hiện ra): ' KEY
echo
[ -n "$KEY" ] || { echo 'Chưa nhập gì, không đổi.'; exit 1; }

echo
echo 'Project của key này ĐÃ BẬT THANH TOÁN (billing) chưa?'
echo 'Gói miễn phí: Google dùng câu người dùng để huấn luyện và có người đọc lại.'
read -rp 'Gõ y nếu đã bật thanh toán: ' PAID
[ "$PAID" = y ] && PAID=true || PAID=false

cp "$ENV" "$ENV.bak"
chmod 600 "$ENV.bak"
sed -i '/^GEMINI_API_KEY=/d; /^GEMINI_PAID=/d' "$ENV"
[ -z "$(tail -c1 "$ENV")" ] || echo >> "$ENV"
printf 'GEMINI_API_KEY=%s\nGEMINI_PAID=%s\n' "$KEY" "$PAID" >> "$ENV"
unset KEY
systemctl restart mn-qronx
sleep 4
systemctl is-active mn-qronx

if [ "$PAID" != true ]; then
  echo 'Đã lưu key nhưng Gemini vẫn TẮT vì chưa xác nhận thanh toán. Bật xong thì chạy lại script này.'
  exit 0
fi

echo 'Gọi thử (câu mẫu, không phải dữ liệu người dùng)...'
cd /opt/mn-qronx/backend
node --input-type=module -e "
await import('dotenv/config')
const g = await import('./src/services/geminiService.js')
for (const t of ['đi ăn lúc 7h tối đi chơi với bạn', 'thủ đô nước Pháp là gì']) {
  console.log(t, '->', JSON.stringify(await g.understand(t)))
}
process.exit(0)
"
echo 'Đúng là: câu đầu kind=task với 2 titles, câu sau kind=off_topic. Ra null = key hoặc model có lỗi (xem dòng [gemini] phía trên).'
