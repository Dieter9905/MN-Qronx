# Huấn luyện AI riêng của MN-Qronx

Tài liệu này trả lời đúng ba câu: **AI gồm những phần nào**, **phần nào cần
train — phần nào không**, và **train thì gõ gì, xong đọc kết quả ở đâu**.

Đọc kèm: [ai/README.md](README.md) (kiến trúc + deploy), `ai/dataset_schema.json`
(định dạng dữ liệu).

---

## 1. AI này gồm hai lớp, và chỉ một lớp cần GPU

```
Người dùng gõ / nói / dán thời khoá biểu
        │
        ▼
┌───────────────────────────────────────────────┐
│ LỚP 1 — Hiểu câu  (serve.py)                  │
│ · Giải thuật: rule_parse — tách câu, bắt giờ, │
│   ngày, nhắc nhở, lặp lại, ưu tiên, danh mục  │
│ · Mô hình   : ViT5 fine-tune (checkpoints/best)│
│ · Ghép     : model CHỈ chỉ chỗ cắt câu, luật   │
│   đọc lại giờ/ngày/tiêu đề từ chữ gốc        │
└───────────────────────────────────────────────┘
        │  tasks[]
        ▼
┌───────────────────────────────────────────────┐
│ LỚP 2 — Chấm vào lịch thật  (analyze.py)      │
│ · Giải thuật: quy việc thành khoảng giờ, giao │
│   khoảng (interval overlap), tìm khe trống,   │
│   đếm tải mỗi ngày, áp RÀNG BUỘC trạng thái   │
│   → KHÔNG BAO GIỜ SAI                         │
│ · Mô hình   : đoán THỜI LƯỢNG một việc, và    │
│   xếp hạng các cách gỡ  → cắm qua set_ml_hooks│
└───────────────────────────────────────────────┘
        │  tasks + conflicts + suggestions + constraints
        ▼
┌───────────────────────────────────────────────┐
│ LỚP 3 — Hội thoại  (src/lib/taskDialogue.js)  │
│ · Giải thuật: thiếu khe nào hỏi khe đó, mỗi   │
│   câu kèm nút bấm sẵn; câu hỏi SUY RA từ dữ   │
│   kiện lớp 1+2, không do model sinh           │
│ · Mô hình   : không dùng — xem ghi chú dưới   │
└───────────────────────────────────────────────┘
        │
        ▼
   backend /ai/analyze  →  web / app hiện cảnh báo + nút dời giờ
```

Lớp 3 cố ý **không** dùng LLM sinh ngôn ngữ. Lý do thực tế, không phải sở thích:
VPS production là 2 vCPU không GPU (một model 1,5B lượng tử trên CPU cho ~5–8
token/s, tức 10–16 giây một câu trả lời); và trong app nhắc việc thì một lần
model nói "đã dời sang 3h" trong khi chưa dời gì là mất khách. Câu hỏi suy ra
từ dữ kiện thì chạy < 1 ms và không bao giờ bịa. Nếu sau này có GPU phục vụ,
LLM chỉ nên lo phần CÂU CHỮ, mọi hành động vẫn phải đi qua tool.

**Nguyên tắc phân vai** (quyết định thiết kế, đừng đảo):

| Việc | Ai làm | Vì sao |
| --- | --- | --- |
| Tách câu thành nhiều việc, bắt "6 tháng nữa", "t4 với t6 hàng tuần" | Giải thuật | Phải đúng 100 %, phải giải thích được, chạy < 1 ms, không cần GPU |
| Viết lại tiêu đề cho gọn/tự nhiên, hiểu câu lạ ngoài luật | Mô hình | Luật không phủ hết cách nói của người thật |
| Tính hai việc có đụng giờ không | Giải thuật | Đây là số học thuần; model mà "đoán" chỗ này thì sai một lần là mất niềm tin |
| Đoán một việc kéo dài bao lâu | Mô hình (chưa có → bảng từ khoá) | Phụ thuộc thói quen từng người, học từ lịch sử mới sát |
| Trong các cách dời, người dùng hay chọn cách nào | Mô hình (chưa có → thứ tự mặc định) | Sở thích cá nhân, học được từ lượt bấm |
| Nhận ra "trưa mệt quá" KHÔNG phải một công việc | Luật bắt ca thường gặp, mô hình bắt ca lạ | Luật đủ cho ~17 cụm hay gặp; câu lạ thì chỉ model mới hiểu |
| "Mệt" thì nên dời việc đi đâu | Giải thuật (điểm phạt khung giờ) | Quy tắc rõ ràng, giải thích được cho người dùng |

Hệ quả thực tế: **chưa train thì hệ thống vẫn chạy đủ tính năng** — chỉ kém
"mềm" hơn. `GET /health` cho biết đang chạy chế độ nào:

```json
{"engine": "rule-only", "finetuned": false, "checkpoint_present": false}
```

---

## 2. Khi nào nên train

Train khi gặp một trong các dấu hiệu sau:

- Người dùng gõ kiểu câu mà luật không hiểu, và **viết thêm luật thì bắt đầu
  phá luật cũ** (sửa chỗ này hỏng chỗ kia — đã xảy ra với "thứ 4 họp phụ huynh
  lúc 14h" và "hàng ngày 8h").
- Tiêu đề do luật cắt ra còn lại chữ thừa với > 10 % mẫu trong `data/eval.jsonl`.
- Muốn mở sang tiếng Anh / cách nói vùng miền mà bảng từ khoá không theo kịp.

**Không** train chỉ để sửa một câu — thêm vào `test_rules.py` + vá luật rẻ hơn
nhiều và không có rủi ro hồi quy toàn cục.

---

## 3. Chuẩn bị máy

Yêu cầu: NVIDIA GPU ≥ 4 GB VRAM (bản QLoRA 4-bit chạy vừa RTX 3050 Laptop),
driver CUDA, Python 3.12 (torch chưa có wheel cho 3.13+).

```bash
cd ai
uv venv ~/.venv/mnq-ai --python 3.12
uv pip install --python ~/.venv/mnq-ai/bin/python torch --index-url https://download.pytorch.org/whl/cu124
uv pip install --python ~/.venv/mnq-ai/bin/python -r requirements.txt
```

Không có GPU: thuê Colab T4, các bước giống hệt (nhớ tải checkpoint về).

**Hai thứ dễ vấp khi dựng môi trường trên Windows:**

1. Nếu dùng venv kiểu `--system-site-packages` mà máy có TensorFlow cũ trong
   site-packages toàn cục, `import transformers` sẽ chết với
   `np.complex_ was removed in the NumPy 2.0 release` (TF cũ không chạy được
   với numpy 2). Không cần gỡ TF — chỉ cần tắt backend đó:

   ```bash
   USE_TF=0 USE_JAX=0 python train.py ...
   ```

2. PEFT ≥ 0.22 in cảnh báo khi nạp checkpoint:
   `Found unexpected adapter keys: [...shared.modules_to_save.weight, ...lm_head...]`.
   **Chỉ là tiếng ồn.** Đã đo bằng thí nghiệm save→load riêng: ghi giá trị mốc
   vào hàng embedding của `{` rồi nạp lại ở tiến trình mới — giá trị giữ
   nguyên ở cả ba cấu hình `modules_to_save`. Bằng chứng đầu-cuối: checkpoint
   v7 sinh được `{` `}` và cho 95 % JSON hợp lệ; nếu hai hàng đó không nạp thì
   con số phải là 0 %. (ViT5 có `tie_word_embeddings=True` nên `lm_head` dùng
   chung tensor với `shared` — kiểm tra `shared` là đủ cho cả hai.)

Kiểm tra nhanh pipeline mà không cần train thật:

```bash
python train.py --demo      # 200 mẫu, 1 epoch, CPU cũng chạy
```

---

## 4. Dữ liệu

### 4a. Hai phần trong một nhãn: `tasks` và `constraints`

Từ bản này, `output` có **hai** mảng:

```jsonc
{
  "input": "Hôm nay là thứ Hai, ngày 22/09/2026. Mai tiếp khách lúc 11h. trưa mệt quá, bị thiếu ngủ. Chiều 5h đi ăn với gia đình",
  "output": {
    "tasks": [ /* …như cũ… */ ],
    "constraints": [
      { "kind": "low_energy", "when": "trua", "date": "2026-09-23",
        "endDate": null, "source": "trưa mệt quá, bị thiếu ngủ" }
    ]
  }
}
```

`kind`: `low_energy` (mệt/thiếu ngủ) · `sick` (ốm/sốt/đau) · `unavailable`
(bận đột xuất) · `travel` (đi công tác).
`when`: `sang` · `trua` · `chieu` · `toi` · `ca_ngay`.

Vì sao phải dạy riêng: câu kể trạng thái **không có mốc giờ** nên parser luật
không có chỗ để cắt câu — nó dính vào tên việc bên cạnh. Trước khi có trường
này, "ngày mai có lịch tiếp khách mà trưa mệt quá, bị thiếu ngủ, chiều còn đi
ăn với gia đình, sau đó về làm việc" ra **đúng một việc** tên dài nguyên câu.

Model phải học hai thứ cùng lúc: (1) **không** sinh task từ mệnh đề đó,
(2) trả nó ra `constraints` để lớp 2 dùng. `generate_data.py` sinh khoảng 25 %
mẫu có câu kể trạng thái, chèn **xen giữa** các việc (chỗ khó nhất).

### 4b. Câu chạy liền, không dấu câu

Người gõ nhanh hay quên dấu phẩy:

> "đi ăn với ku Đạt lúc 11h **chiều làm báo cáo** để nộp thầy Bảo"

Trước đây **mọi mẫu train đều nối bằng `". "`** nên model chưa bao giờ thấy câu
chạy liền — gặp ngoài đời là gãy. `RUNON_RATE = 0.22` khiến ~380/2651 chỗ nối
(≈ 14 %) bị bỏ dấu, nhãn giữ nguyên.

Phân vai ở đây rất rõ, và là lý do mạnh nhất để train model:

| Kiểu chỗ ngắt | Luật làm được? |
| --- | --- |
| "…lúc **11h chiều** làm báo cáo" | ✅ `insert_missing_breaks` — "11h chiều" là tổ hợp vô lý (chiều = 13–18h) nên chắc chắn có chỗ ngắt |
| "…lúc **7h tối** đi chơi với bạn" | ❌ "7h tối" hoàn toàn hợp lý, không có dấu hiệu hình thức nào — chỉ **ngữ nghĩa** mới biết "đi chơi" là việc thứ hai |

Dòng thứ hai chính là phần model phải gánh. Muốn đo riêng nó: lọc các mẫu
trong `data/eval.jsonl` có chỗ nối không dấu rồi chấm `task_count` trên tập đó.

| File | Vai trò |
| --- | --- |
| `data/train.jsonl` | Dữ liệu huấn luyện, mỗi dòng `{"input": "...", "output": {...}}` |
| `data/eval.jsonl` | Dữ liệu chấm điểm — **không bao giờ** train trên file này |
| `dataset_schema.json` | Định nghĩa trường của `output` |
| `generate_data.py` | Sinh thêm mẫu tổng hợp |
| `seed_dataset.jsonl` | Mẫu gốc viết tay |

Hai quy ước bắt buộc, sai là hỏng cả buổi train:

1. `input` **mở đầu bằng câu mốc ngày**: `"Hôm nay là thứ Hai, ngày 22/09/2026."`
   Nhãn `dueAt` là ngày tuyệt đối tính từ mốc đó. Không có mốc thì model học
   "ngày mai" theo ngày sinh dữ liệu, dùng thật là sai hết.
2. `output` là JSON **đúng schema**, `json.dumps` được. Thiếu trường thì model
   học cách bỏ trường đó.

Sinh thêm dữ liệu:

```bash
python generate_data.py --n 2000 --out data/train.jsonl
```

---

## 5. Chạy train

Cách đang dùng (từ v10): **full fine-tune**, hai bước.

```bash
cd ai
python generate_data.py --train data/train_big.jsonl --eval data/_tmp.jsonl --n-train 4000 --n-eval 1 --seed 7
python generate_split_data.py          # data/train_split.jsonl + eval_split.jsonl

# B1 — học định dạng JSON + ràng buộc (≈ 25 phút trên RTX 3050)
python train.py --full --train data/train_big.jsonl --eval data/eval.jsonl \
    --out checkpoints/v10 --epochs 6 --batch 8 --lr 5e-4
# B2 — học tách câu chạy liền, train tiếp từ B1 (≈ 45 phút)
python train.py --full --base checkpoints/v10 --train data/train_split.jsonl \
    --eval data/eval_split.jsonl --out checkpoints/v11 --epochs 3 --batch 8 --lr 3e-4
```

`--full` = sửa toàn bộ trọng số, không LoRA, không 4-bit (fp32, tính bf16,
Adafactor). ViT5-base 226M tham số nên vừa 4 GB VRAM. `--target compact`
(mặc định) bỏ ngày giờ khỏi nhãn vì phần đó luật làm.

Kết quả đo được, cùng bộ `data/eval.jsonl`:

| Bản | Cách train | JSON hợp lệ | Đúng số việc | Đúng tiêu đề |
| --- | --- | --- | --- | --- |
| v7–v9 | LoRA rank 8 + 4-bit fp16, batch 1 | 73–95 % | 37–55 % | 69–81 % |
| v10 | full fine-tune, 4000 mẫu | 100 % | 98,3 % | 98,9 % |

Đường LoRA 4-bit vẫn còn trong `train.py` (bỏ cờ `--full`) nhưng **đừng dùng**.

Bài học đắt nhất: số đẹp trên dữ liệu máy sinh không nói gì về câu người thật.
v10 đạt 98 % nhưng gặp "8h đi chợ 9h nấu cơm" lại trả "Đi siêu thị, Mua sữa
cho con" — bộ sinh chỉ có 23 tên việc nên model chọn tên gần nhất thay vì chép
chữ người dùng. `generate_split_data.py` sửa đúng chỗ đó.

Đo cái đang phục vụ thật (luật so với luật + model):

```bash
AI_CKPT=checkpoints/v11 python test_hybrid.py
```

Đặt tên `checkpoints/v<N>` tăng dần, **không ghi đè bản cũ**.

---

### Kết quả v11 — production đã TẮT (thay bằng Qwen2.5 qua Ollama)

Model không tự tách câu; nó chỉ trả `splitSuggestion` để người dùng bấm. Đo
bằng `test_hybrid.py` và `test_runon_blind.py` (câu viết trước khi xem model):

| Nơi chạy | Chạy liền (10) | Bộ mù cần tách (15) | Câu một việc bị hỏi thừa (15) |
| --- | --- | --- | --- |
| Máy dev, fp32/GPU | 7 | 5 (luật: 2) | 6 |
| VPS, int8 CPU | 4 | 4 (luật: 2) | 5 |

Phần "chỉ chỗ tách câu" đã chuyển sang lớp hiểu ý câu (`ai/llm.py`), nên model
ViT5 cục bộ đã tắt để lấy lại RAM. Lịch sử: bản đầu dùng Groq `gpt-oss-20b` gọi
từ backend (đo 9 câu khó trên VPS: đúng 8, ~0,6 s); từ 02/01/2027 đổi sang
**Qwen2.5 chạy cục bộ qua Ollama** để câu không rời máy chủ — xem
[HUONG_DAN_AI_QWEN.md](HUONG_DAN_AI_QWEN.md). Số đo cũ của v11:

Trên VPS mỗi lượt gọi model mất ~3–4 s (lần đầu tới 19 s), RAM 1,8 GB; fp32
mất ~8 s, vượt `AI_MODEL_TIMEOUT`. Gợi ý trên câu lạ còn sai nhiều, nhưng nó
không tự sửa kết quả nên chủ dự án chọn **bật** để dùng thử. Tắt:

```bash
rm /opt/mn-qronx/ai/checkpoints/best
systemctl restart mn-qronx-ai      # /health phải báo "engine": "rule-only"
```

Bật lại: `ln -sfn v11 best` trong thư mục `checkpoints` rồi restart. Cấu hình
chạy nằm ở `/etc/systemd/system/mn-qronx-ai.service.d/model.conf`.

Muốn đạt thì cần **câu thật của người dùng**: dữ liệu máy sinh cho 100 % trên
chính nó mà chỉ 5/15 trên câu lạ. Ghi lại câu gõ vào và việc người dùng thực sự
tạo (có đồng ý của họ), đủ vài nghìn câu rồi train tiếp từ v11.

---

## 6. Log cuối buổi train (tự sinh)

Train xong, `train.py` ghi **hai file ngay trong thư mục checkpoint**:

```
checkpoints/v7/
├── train-log.json     ← máy đọc: so sánh giữa các lần, vẽ biểu đồ
└── TRAIN-REPORT.md    ← người đọc: dán thẳng vào báo cáo
```

`train-log.json` chứa:

| Nhóm | Nội dung |
| --- | --- |
| `data` | file train/eval + số mẫu mỗi bên |
| `hyperparams` | epochs, lr, seed, batch × tích luỹ, 4-bit, cấu hình LoRA, độ dài vào/ra, thông số warmup |
| `tokenizer` | kích thước sau khi thêm `{` `}` và số token đã thêm |
| `trainableParams` | số tham số thật sự được cập nhật |
| `metrics.epochs` | loss train + loss eval **từng epoch** |
| `metrics.bestEvalLoss` | loss eval tốt nhất = chính bản đã lưu |
| `postSteps` | warmup ngoặc đạt/không, số bước train chung sau đó |
| `env` | GPU, phiên bản torch/transformers/python, commit git |
| `durationMinutes` | tổng thời gian chạy |

Đọc báo cáo thế nào:

- **`bestEvalLoss` phải giảm** so với bản trước. Không giảm → dữ liệu hoặc lr có vấn đề, đừng deploy.
- **Loss eval tăng trong khi loss train giảm** = học thuộc (overfit): giảm `--epochs` hoặc thêm dữ liệu.
- **`postSteps` ghi "warmup 2 hàng ngoặc: KHÔNG đạt"** = checkpoint này chắc chắn
  không sinh được JSON. Bỏ, train lại, đừng mất công chấm điểm.
- `env.gitCommit` cho biết bản code nào sinh ra checkpoint — khi kết quả lạ thì
  đây là manh mối đầu tiên.

---

## 7. Hai cái bẫy đã trả giá, đừng dẫm lại

1. **ViT5 không có token `{` và `}`.** Target là JSON nên mọi dấu ngoặc nhọn bị
   mã hoá thành `<unk>` ⇒ model không thể sinh JSON hợp lệ (đúng lỗi của
   `checkpoints/v1` và `v2`: 0 % JSON hợp lệ). `train.py` đã tự thêm 2 token,
   mở rộng embedding, và chạy `warmup.py` trên checkpoint **đã lưu** — gọi
   warmup khi model còn trong bộ nhớ thì gradient chảy vào tensor khác nên
   không cập nhật gì (loss 11,60 → 10,99, tức là không học).
2. **`continue_train` từng làm đổ cả buổi train ở bước cuối.** `train.py` gọi
   `continue_train(out=args.out)` tức ghi đè tại chỗ, nên `shutil.copy` chép
   file tokenizer lên chính nó → `SameFileError`, quăng exception **sau khi**
   model đã lưu xong và **trước khi** log được ghi. Kết quả: checkpoint dùng
   được nhưng không có `train-log.json`/`TRAIN-REPORT.md`, và lệnh báo exit 1
   như thể train hỏng. Đã vá (bỏ qua khi trùng đường dẫn) — gặp lại log cũ
   thiếu thì dựng lại được từ `checkpoint-<step>/trainer_state.json`.
3. **Warmup ngoặc có ngưỡng cứng.** `warmup.py` chỉ coi là đạt khi
   `loss_sau < max(0.5, loss_trước × 0.2)` và norm hai hàng < 300. Lần chạy v7:
   19.272 → 4.605, cần < 3.854 ⇒ **không đạt**, checkpoint không bị ghi đè.
   Cách xử lý: tăng `--brace-steps` (40 → 100–150) rồi train lại; đừng tự hạ
   ngưỡng, vì ngưỡng này sinh ra chính từ hai bản v1/v2 sinh 0 % JSON hợp lệ.
4. **`no_repeat_ngram` giết JSON.** Mặc định cũ là 8 (chọn từ một lần đo chỉ
   4 mẫu). Đo lại trên v7 với 20 mẫu: bật 8 → JSON hợp lệ **10 %**, tắt → **95 %**.
   Lý do: `remindAt` gần như trùng `dueAt` tới từng chữ số, cấm lặp 8-gram là
   cấm model viết đúng mốc thời gian nên nó đứt ngang: `…"remindAt": "20],
   "categoryName"…`. Mặc định giờ là **0** ở cả `serve.py` lẫn `evaluate.py`;
   hai chỗ này phải LUÔN trùng nhau, nếu không điểm đo được không nói lên
   điều gì về cái đang phục vụ thật.
5. **Chấm điểm phải bằng `--ckpt`, không phải `--url`.** `serve.py` ưu tiên
   parser luật nên chấm qua service sẽ che mất lỗi của model:

```bash
python evaluate.py --ckpt checkpoints/v7 --test data/eval.jsonl
```

Ngưỡng tối thiểu để coi là dùng được: **JSON hợp lệ 100 %**, số việc đúng ≥ 95 %,
ngày giờ đúng ≥ 90 %, tiêu đề đúng ≥ 90 %.

---

## 8. Đưa checkpoint lên production

```bash
mv checkpoints/v7 checkpoints/best          # hoặc đặt AI_CKPT=checkpoints/v7
scp -r checkpoints/best root@<vps>:/opt/mn-qronx/ai/checkpoints/
ssh root@<vps> "systemctl restart mn-qronx-ai && curl -s localhost:8000/health"
```

`/health` phải trả `"engine": "model+rule"`. Vẫn thấy `rule-only` nghĩa là
checkpoint không nạp được — xem `journalctl -u mn-qronx-ai -n 50`.

Lưu ý về VPS hiện tại (2 vCPU, không GPU): sinh ~450 token mất hàng chục giây,
vượt `AI_MODEL_TIMEOUT` (mặc định 8 s) nên `serve.py` sẽ tự lùi về luật. Muốn
model thật sự phục vụ thì cần GPU, hoặc lượng tử hoá int8/ONNX cho CPU, hoặc
nâng `AI_MODEL_TIMEOUT` và chấp nhận người dùng chờ.

---

## 9. Train cho LỚP 2 (thời lượng việc + xếp hạng cách gỡ)

### 9a. Lớp 2 làm gì với `constraints` (đã chạy, thuần giải thuật)

| Loại | Mức | Lớp 2 làm gì |
| --- | --- | --- |
| `unavailable`, `travel` | **Cứng** | Thành khối bận y như tiết học → bắt xung đột, chặn khe trống khi tìm chỗ dời |
| `low_energy`, `sick` | **Mềm** | Không chặn gì. Trừ điểm mọi đề xuất rơi vào khung đó (+ nửa điểm phạt cho mọi giờ sau 21h cùng ngày), mở thêm lựa chọn "để sáng mai", và đề xuất chèn khối nghỉ |

Hai chi tiết cố ý, đừng sửa nếu chưa đọc test:

- **"Mệt cả ngày" không phạt cả ngày.** Phạt hết thì đề xuất nào cũng đẩy sang
  hôm sau — app vô dụng đúng ngày người ta cần nhất. `when = ca_ngay` chỉ chặn
  khung khuya và mở thêm lối "sáng mai".
- **Mỗi ngày chỉ một lời mời nghỉ**, ưu tiên khung cụ thể hơn khung cả ngày
  ("thiếu ngủ" + "trưa mệt quá" trong một câu không được đẻ ra hai lời mời).

Ngưỡng nằm ở đầu `analyze.py`: `SOFT_PENALTY_MIN`, `LATE_HOUR`, `REST_MINUTES`,
`PERIOD_WINDOWS`. Đổi thì chạy lại `python test_analyze.py` (ca 11–17).

### 9b. Model đoán thời lượng — pipeline đã dựng sẵn

**Bước 1 — xuất dữ liệu thật** (chạy ở máy có quyền vào DB):

```bash
cd backend
node scripts/export-ai-duration.mjs            # → ai/data/duration.jsonl
```

Nhãn = `completed_at − due_at`, bỏ dòng < 3 phút (bấm xong ngay khi chuông kêu)
và > 8 tiếng (quên bấm, hôm sau mới bấm). File xuất ra **không có userId, không
có mô tả** — chỉ tiêu đề, số phút, giờ/thứ, ưu tiên, danh mục.

**Bước 2 — train** (vài giây, CPU, không cần GPU):

```bash
cd ai
python train_duration.py --data data/duration.jsonl --out checkpoints/duration
```

TF-IDF (từ 1-2 + chữ 3-5) → Ridge trên `log(phút)`. Học trên log vì sai 10 phút
với việc 15 phút nghiêm trọng hơn hẳn sai 10 phút với việc 4 tiếng.

**Bước 3 — đọc báo cáo.** Script tự so với **chính bảng từ khoá đang chạy** và
ghi `checkpoints/duration/TRAIN-REPORT.md`. Cải thiện **< 10 % thì đừng
deploy** — thêm một thứ phải bảo trì mà không hơn được bao nhiêu. Dưới 200
dòng dữ liệu thì script từ chối train luôn.

**Bước 4 — deploy.** Copy `checkpoints/duration/` lên
`/opt/mn-qronx/ai/checkpoints/duration/`, `systemctl restart mn-qronx-ai`,
rồi kiểm tra `GET /health` có `"durationModel": true`. Model hỏng lúc chạy thì
`estimate_duration` tự rơi về bảng từ khoá — request không bao giờ chết vì nó.

### 9c. Model xếp hạng cách gỡ — còn thiếu dữ liệu

| Nhãn cần học | Nguồn | Trạng thái |
| --- | --- | --- |
| Thời lượng thật của một việc | `tasks.completed_at − tasks.due_at` | ✅ có script xuất |
| Cách gỡ người dùng thích | Lượt bấm chip "Dời sang…" ở Tạo nhanh | ❌ **chưa ghi log** — cần một bảng sự kiện (gợi ý nào hiện ra, cái nào được bấm) trước khi train được |

**Cắm vào hệ thống** — không sửa phần giải thuật một dòng nào:

```python
# trong serve.py, sau khi nạp model
from analyze import set_ml_hooks
set_ml_hooks(
    duration_fn=lambda title: my_model.predict_minutes(title),
    rank_fn=lambda suggestions, ctx: my_model.rank(suggestions, ctx),
)
```

Hợp đồng của hai hàm:

- `duration_fn(title) -> int` (phút, 1…1440). Ném lỗi hoặc trả giá trị ngoài
  khoảng → tự động rơi về bảng từ khoá, request **không** hỏng.
- `rank_fn(suggestions, context) -> list` — trả lại chính danh sách đó, đã sắp
  xếp. Mỗi phần tử có `kind`, `dueAt`, `shiftMinutes`, `label`.

Kiểm tra trước khi tin: `ai/test_analyze.py` có sẵn ca "cắm hook ML" chứng minh
đổi `duration_fn` làm đổi kết quả xung đột mà giải thuật giữ nguyên.

```bash
cd ai && python test_analyze.py   # lớp 2
cd ai && python test_rules.py     # lớp 1 (parser luật)
```
