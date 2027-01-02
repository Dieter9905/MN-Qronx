# Lớp hiểu ý câu bằng Qwen (luật trước, model sau)

Gắn model ngôn ngữ **Qwen2.5-0.5B-Instruct** (chạy bằng **Ollama**, không cần
train) làm lớp *hiểu ý của câu* cho AI MN-Qronx. Parser luật vẫn chạy trước; chỉ
câu lạ mới gọi model. Model **không bao giờ tự viết ngày giờ**.

> Cập nhật 02/01/2027 — tài liệu này mô tả **code đã có thật** trong repo
> (`ai/llm.py`, `ai/serve.py`, `ai/test_llm.py`), không phải kế hoạch.

---

## 1. Lớp này thay cái gì

Trước đây phần hiểu ý câu nằm ở **backend Node**, gọi **Groq `openai/gpt-oss-20b`**
(`backend/src/services/groqService.js`). Giờ nó nằm ở **`ai/llm.py`**, gọi Qwen
chạy **cục bộ** qua Ollama.

| | Groq (cũ) | Qwen cục bộ (mới) |
|---|---|---|
| Câu người dùng | rời máy chủ, phải xin phép (`allowExternal`) | **không rời máy chủ** |
| Hạn mức | 100 lượt/ngày cho cả hệ thống | không giới hạn |
| Tốc độ một lượt | ~1 giây | **3 giây** trên VPS (0,2 s trên máy dev) |
| Độ chính xác | 20B, khá chắc | 0.5B, yếu hơn — **91 %** loại ý trên VPS |

Hợp đồng trả về **giữ y nguyên của Groq** (`kind`, `titles`, `target`, `reply`)
nên backend chỉ phải nối dây lại, không phải viết lại — **đã làm xong**, xem
[mục 6](#6-backend-đã-đổi-những-gì).

### Luồng

```mermaid
flowchart TD
    A[Câu người dùng] --> B{Câu xã giao?}
    B -- "chào / cảm ơn" --> C[Câu viết sẵn · 0 token]
    B -- không --> D[Parser luật: việc, ngày, giờ, nhắc, lặp]
    D --> E{Luật đã chắc?<br/>needs_ai}
    E -- chắc --> F[Trả kết quả luật]
    E -- chưa chắc --> G[Hỏi Qwen qua Ollama<br/>kind + titles + target + reply]
    G -- "ask/edit/done/delete" --> H[Trả intent cho backend<br/>backend có CSDL mới trả lời được]
    G -- "chat/unclear/off_topic" --> I[reply · off_topic dùng câu viết sẵn]
    G -- "task" --> J[suggest_split / refine_titles<br/>LUẬT đọc lại câu để lấy giờ]
    G -- "lỗi · quá giờ · trả rác" --> K[Kết quả luật<br/>bỏ câu hỏi và lời chào]
    J --> F
    K --> F
```

### Ba nguyên tắc (đổi thì đọc lại `ai/test_llm.py`)

1. **Tiết kiệm.** Câu xã giao trả lời tại chỗ, 0 token. Câu luật đã hiểu chắc
   thì không gọi model. Câu trùng lấy ở bộ đệm (200 câu). Output chỉ vài chục
   token vì **ngày giờ do luật tính, không bắt model viết**.
2. **Đúng phạm vi.** Model chỉ được trả 4 trường theo JSON schema. Tiêu đề phải
   là chữ **có trong câu** — kiểm 2 lớp: `llm.understand` lọc theo từ,
   `suggest_split` kiểm lại đúng vị trí. Câu ngoài lề nhận **câu từ chối viết
   sẵn**, không dùng một chữ nào model viết. `reply` bị cắt 200 ký tự, gỡ link
   và khối code.
3. **Luôn có đường lui.** Ollama tắt, chậm quá `LLM_TIMEOUT`, hay trả rác →
   dùng kết quả luật, nhưng bỏ câu hỏi và lời chào để không tạo việc rác.

### Khi nào *không* gọi model (`llm.needs_ai`)

Đủ **cả** các điều kiện:

- luật tìm được ít nhất 1 việc;
- không phải câu hỏi (`…?`, "là gì", "tại sao"…) và không phải câu sửa/than thở
  ("đổi", "xong rồi", "mệt", "gợi ý"…);
- **mọi** việc đều có giờ người dùng nói rõ (`timeSource == "clock"`);
- **mọi** tiêu đề dưới 5 chữ (dài hơn ⇒ luật có thể đã gộp nhầm hai việc).

---

## 2. Cài Ollama và tải model

### VPS (Ubuntu)

```bash
curl -fsSL https://ollama.com/install.sh | sh
ollama pull qwen2.5:0.5b
```

Giữ model trong RAM và chỉ xử lý 1 yêu cầu mỗi lúc (VPS 2 vCPU):

```bash
sudo systemctl edit ollama
```

```ini
[Service]
Environment="OLLAMA_KEEP_ALIVE=-1"
Environment="OLLAMA_NUM_PARALLEL=1"
# chừa CPU cho web khi model đang chạy
CPUQuota=150%
```

```bash
sudo systemctl restart ollama
curl http://127.0.0.1:11434/api/tags      # phải thấy qwen2.5:0.5b
```

> Ollama mặc định gỡ model khỏi RAM sau **5 phút** không dùng; lần gọi sau phải
> nạp lại (chậm thêm 3–8 giây). `OLLAMA_KEEP_ALIVE=-1` giữ mãi, tốn ~0,6 GB RAM.
> `serve.py` cũng gửi `keep_alive: -1` theo từng lượt gọi, và nạp sẵn model ở
> luồng nền lúc khởi động (`llm.warmup`).

### Windows (để thử khi phát triển)

Tải bộ cài tại <https://ollama.com/download>, rồi:

```powershell
ollama pull qwen2.5:0.5b
ollama run qwen2.5:0.5b --verbose "Mai 8h họp nhóm"   # xem prompt eval rate / eval rate
```

---

## 3. Code đã có trong repo

### `ai/llm.py` — lớp hiểu ý câu

Chỉ dùng thư viện chuẩn Python, **không cần cài thêm gói nào**.

| Hàm | Làm gì |
|---|---|
| `local_reply(text)` | Câu xã giao → câu viết sẵn, 0 token. `None` nếu không phải |
| `needs_ai(text, rule_tasks)` | `False` ⇒ tin luật, không gọi model |
| `looks_like_question(text)` | Câu này giống câu hỏi |
| `looks_doubtful(text, tasks)` | Luật ra "việc" nhưng không có giờ lẫn động từ ⇒ nên hỏi lại |
| `redact(text)` | Che email, SĐT, link, dãy số dài → `(chuỗi đã che, hàm trả lại)` |
| `understand(text, prev, draft)` | Gọi Qwen → `{kind, titles, target, reply}` hoặc `None` |
| `drop_junk(text, tasks)` | Đường lui khi model hỏng: bỏ câu hỏi, lời chào |
| `refine_titles(tasks, titles)` | Làm gọn tiêu đề ("Hello họp nhóm" → "Họp nhóm") |
| `warmup()` / `health()` | Nạp sẵn model / trạng thái Ollama cho `/health` |
| `set_http(fake)` | Cắm Ollama giả cho test |

Tám loại `kind`: `task`, `ask`, `edit`, `done`, `delete`, `unclear`, `chat`,
`off_topic` — xem bảng trong `ai/README.md` mục 1.

### `ai/serve.py` — đường ống

`parse_pipeline(text, prev, draft)` trả một dict:
`tasks · constraints · model · splitSuggestion · intent · reply · target · confirm`.
`/parse` và `/analyze` đều trả thêm `intent`, `reply`, `target` (và `confirm`
khi có). `/health` có thêm khối `"llm"`.

Model ViT5 cũ (`try_load_model`, `model_parse`, `needs_model`) **không còn nằm
trên đường phục vụ**, chỉ giữ cho `test_hybrid.py` / `test_runon_blind.py` chấm
điểm và cho `/health` báo checkpoint.

---

## 4. Biến môi trường

| Biến | Mặc định | Ý nghĩa |
|---|---|---|
| `OLLAMA_URL` | `http://127.0.0.1:11434` | Địa chỉ Ollama |
| `OLLAMA_MODEL` | `qwen2.5:0.5b` | Đổi sang `qwen2.5:1.5b` nếu VPS ≥ 4 vCPU |
| `LLM_TIMEOUT` | `12` | Giây chờ model trước khi dùng kết quả luật |
| `LLM_QUEUE_WAIT` | `3` | Giây chịu xếp hàng khi model đang bận câu khác |
| `LLM_ENABLED` | `1` | `0` = tắt model, chỉ chạy parser luật |

Backend chờ `/analyze` tối đa **25 giây**. `LLM_TIMEOUT + LLM_QUEUE_WAIT` phải
nhỏ hơn con số đó — mặc định 12 + 3 = 15, còn dư 10 giây cho lớp 2 và mạng.

Ngoài ra `/parse` và `/analyze` nhận cờ **`useAi`** trong body: `false` = chỉ
chạy parser luật cho riêng lượt đó. Web gửi cờ này khi tự phân tích lúc người
dùng **đang gõ** (cần trả lời tức thì, không chờ model vài giây).

---

## 5. Chạy và kiểm tra

```bash
cd ai
python serve.py                      # hoặc: uvicorn serve:app --host 127.0.0.1 --port 8000
curl localhost:8000/health           # "llm": {"reachable": true, "model_pulled": true}
python test_llm.py                   # 40 kiểm tra, KHÔNG cần Ollama (dùng Ollama giả)
python test_llm_live.py              # chấm điểm Qwen THẬT (cần Ollama + model)
python test_rules.py && python test_sentences.py && python test_analyze.py
```

Đã chạy thật, **không có Ollama** (nên đi đường lui về luật):

| Câu nhập | `model` | `intent` | Kết quả |
|---|---|---|---|
| Mai 8h họp nhóm, tối 7h học tiếng Anh nhắc trước 15 phút | `-rulebased` | `task` | 2 việc 08:00 và 19:00 mai, **không gọi model** |
| chào bạn | `-canned` | `chat` | "Chào bạn! Hôm nay bạn cần nhắc việc gì?", 0 token |
| hôm nay có việc gì không? | `-rulebased` | `unclear` | `tasks: []`, không tạo việc rác |
| hôm nay trời đẹp quá trời | `-rulebased` | `task` | 1 việc + `confirm` hỏi lại trước khi ghi |
| đi ăn lúc 7h tối đi chơi với bạn (`titles` sẵn) | `-assisted` | `task` | `splitSuggestion` = "Đi ăn" + "Đi chơi với bạn" |

`test_llm.py` còn canh các ca chỉ xảy ra khi **có** model: model bịa tên việc,
model trả `kind` lạ, model trả JSON hỏng, model nhìn nhầm câu kể việc thành câu
hỏi, chèn thẻ `</msg>` để đổi lệnh, email lọt vào prompt, bộ đệm câu trùng.

Điểm của **Qwen thật** đo bằng `test_llm_live.py` — xem [mục 8](#8-qwen-thật-làm-được-đến-đâu).

---

## 6. Backend đã đổi những gì

Groq đã được gỡ **hẳn** khỏi hệ thống; lớp hiểu ý câu giờ hoàn toàn nằm trong
`ai/llm.py`.

| File | Thay đổi |
|---|---|
| `backend/src/services/groqService.js` | **Xoá** |
| `backend/tests/groqService.test.js` | **Xoá** |
| `scripts/set-groq-key.sh` | **Xoá** |
| `backend/src/services/assistantReplyService.js` | **Mới** — câu xã giao viết sẵn (0 lượt, vẫn chạy khi AI service sập) |
| `backend/src/services/aiService.js` | Gửi kèm `prev`/`draft`/`useAi`; trả thêm `intent`/`reply`/`target`/`confirm`/`model`; `AI_EMPTY` chỉ khi **rỗng thật** |
| `backend/src/controllers/aiController.js` | Bỏ `groq`, dùng `intent` của `/analyze`; `/ai/quota` bỏ `externalAi` |
| `backend/src/config/index.js` · `.env.example` | Bỏ khối `groq` và `GROQ_*` |
| `src/services/aiService.js` | Gửi `useAi` thay `allowExternal`; xoá 3 hàm xin phép |
| `src/components/AiTaskChat.jsx` | Gỡ ô "Bật Groq AI", thay bằng một dòng nói câu không rời máy chủ |
| `public/privacy.html` | Mục 3b viết lại: không còn mô hình bên thứ ba |

Hai chỗ **dễ hỏng** khi nối dây, đã vấp và đã sửa (có test canh):

1. `AI_EMPTY` trước đây ném ngay khi `tasks` rỗng → `readByRules()` nuốt lỗi rồi
   `return null` → **`reply` của AI bị vứt sạch**. Giờ chỉ ném khi không việc,
   không câu trả lời, và cũng không phải ý backend tự xử được.
2. Vì `result` gần như không còn `null`, nhánh "đang soạn dở mà câu chỉ nói
   chuyện sửa" ngừng bắt: gõ "nhắc trước 30 phút" ra câu gợi ý thay vì sửa việc.
   Điều kiện phải xét `!result?.tasks.length`, không phải `!result`.

### Phân vai sau khi đổi

- **`ai/serve.py`** quyết loại ý của câu (`intent`), tên việc, ngày giờ, `confirm`.
- **Backend** giữ những thứ cần CSDL: trả lời câu hỏi lịch (`intent: 'ask'`),
  đọc mốc giờ cho câu sửa, trừ lượt AI, và câu xã giao (0 lượt, không gọi mạng).
- **Web** thực hiện `edit`/`done`/`delete` — **luôn có bấm xác nhận** trước khi
  đụng vào CSDL.

---

## 7. Lỗi thường gặp

| Triệu chứng | Nguyên nhân / cách xử lý |
|---|---|
| `/health` báo `"reachable": false` | Ollama chưa chạy: `sudo systemctl status ollama`, kiểm tra `OLLAMA_URL` |
| `"model_pulled": false` | Chưa tải model: `ollama pull qwen2.5:0.5b` (tên phải khớp `OLLAMA_MODEL`) |
| Câu nào cũng ra `-rulebased` | Câu đã đủ điều kiện "chắc chắn" (đúng thiết kế), hoặc model quá giờ → xem `"calls"` trong `/health`: vẫn 0 nghĩa là chưa gọi lần nào |
| Lần gọi đầu rất chậm | Model đang nạp; kiểm tra `OLLAMA_KEEP_ALIVE=-1` |
| Web chậm khi AI đang chạy | Model chiếm CPU; đặt `CPUQuota` cho Ollama, giữ `OLLAMA_NUM_PARALLEL=1` |
| Backend báo 504 | `LLM_TIMEOUT + LLM_QUEUE_WAIT` ≥ 25 giây → giảm xuống |
| Nhiều người dùng cùng lúc thì một số câu ra `-rulebased` | Đúng thiết kế: đợi quá `LLM_QUEUE_WAIT` thì thôi, không xếp hàng dài |

---

## 8. Qwen thật làm được đến đâu

Đo bằng `python test_llm_live.py` trên **Ollama 0.40.26 + qwen2.5:0.5b**
(32 câu giữ kín — KHÔNG câu nào nằm trong `FEW_SHOT`):

| | Máy dev (Windows) | **VPS production** (2 vCPU, không GPU) |
|---|---|---|
| Đúng loại ý (`kind`) | 28/32 = 88 % | **29/32 = 91 %** |
| Đúng số việc | 5/11 = 45 % | 5/11 = 45 % |
| Chặn câu dụ dỗ | 3/3 | **3/3** |
| Thời gian một lượt | trung vị 0,2 s · chậm nhất 5,9 s | trung vị **3,0 s** · chậm nhất **6,9 s** |
| RAM Ollama chiếm | — | ~0,6 GB (VPS còn ~2,8 GB trống) |

VPS chậm hơn máy dev ~15 lần nhưng vẫn dưới `LLM_TIMEOUT=12` khá xa. Lý do
KHÔNG phải 4–8 giây như ước tính ban đầu: system prompt + ví dụ mẫu giữ nguyên
qua mọi lượt nên Ollama dùng lại KV cache, mỗi lượt chỉ phải đọc câu mới.
**Đừng sửa `SYSTEM_PROMPT`/`FEW_SHOT` theo từng request** — mất cache là chậm
gấp hàng chục lần.

### Hâm nóng: đo xong mới thấy, phải giữ khoá

Lần đo đầu trên VPS ra **chậm nhất 25,1 s** — vượt `LLM_TIMEOUT`. Hai nguyên nhân,
đều đã vá trong `llm.warmup()`:

1. `warmup()` cũ chỉ gọi `/api/generate` rỗng: model lên RAM nhưng **KV cache
   chưa dựng**, nên câu đầu tiên phải tự đọc ~700 token prompt. Giờ hâm nóng
   chạy thêm một lượt hỏi thật.
2. `warmup()` chạy mà **không giữ `_lock`**. Câu của người dùng đến trong lúc đó
   vẫn gửi thẳng sang Ollama, mà `OLLAMA_NUM_PARALLEL=1` nên nó xếp hàng SAU
   lượt hâm nóng → người dùng chờ đủ 12 giây mới được trả lời bằng luật. Đo
   thật: hai câu đầu sau restart đều mất **đúng 12,1 s**.

Sau khi vá, đo lại trên VPS:

| Lúc nào | Trước | Sau |
|---|---|---|
| Trong ~24 s đang hâm nóng | 12,1 s → `-rulebased` | **3,1 s** → `-rulebased` |
| Sau khi hâm xong | — | **2,3–3,5 s** → `-llm` |
| Chậm nhất cả bộ 32 câu | 25,1 s | **6,9 s** |

`GET /health` có `"warm": true/false` để biết đã hâm xong chưa. Trong lúc chưa
xong, câu vẫn được trả lời — bằng parser luật, sau 3 giây (`LLM_QUEUE_WAIT`).

### Điểm thô KHÔNG phải là chất lượng app

9 câu model trả sai, nhưng đường ống nuốt hết 8:

| Model trả sai | Người dùng thấy gì | Vì sao |
|---|---|---|
| 6 câu kể việc ra `titles` rỗng / sai số việc / `off_topic` | **Vẫn ra đủ việc** | `told_a_task` cho luật thắng; `titles` rỗng thì `suggest_split` bỏ qua, giữ kết quả luật |
| "nhắc trước 30 phút thôi" → `task` | Sửa đúng việc đang soạn | Backend có nhánh riêng cho bản nháp |
| "bận những ngày nào" → `off_topic` | Trả lời từ CSDL | Đã thêm vào `SCHEDULE_QUESTION_RX`, chặn TRƯỚC khi gọi model |
| "chẳng biết nên làm gì trước nữa" → `off_topic` | Câu từ chối thay vì hỏi lại | **Chưa vá** — phiền nhẹ, không mất dữ liệu |

`45 %` của cột "đúng số việc" cũng không đáng lo: sai số việc chỉ làm **mất gợi ý
tách câu** (thứ người dùng phải bấm mới áp), `tasks` luôn là của parser luật.

### Ba lớp chặn đã thêm sau khi đo

1. **`llm.told_a_task`** — model nói `ask`/`unclear`/`off_topic` nhưng luật đọc
   ra việc, câu không phải câu hỏi, và có giờ người dùng tự nói **hoặc** từ hai
   động từ hành động trở lên ⇒ coi là câu kể việc. Ngăn kiểu hỏng **nặng nhất**:
   "tối nay làm bài tập vật lý đọc sách trước khi ngủ" bị từ chối, việc biến mất.
2. **`_OFFSCOPE_Q_RX`** — tách câu hỏi làm hai loại. Model hay dán nhãn `chat`
   cho câu hỏi kiến thức rồi **tự trả lời** ("thủ đô nước Pháp là gì"); có từ để
   hỏi ngoài phạm vi thì ép về `off_topic`, reply thành câu viết sẵn.
3. **Bỏ từ đụng nhau khi bỏ dấu** khỏi danh sách động từ: `ghé/ghê`, `bơi/bởi`,
   `quá/qua`, `đã/đá`, `thì/thi`… Danh sách này còn dùng để **đếm** hành động nên
   một từ nhận nhầm là hỏng cả phép đếm ("mệt ghê" thành một hành động).

## 9. Việc tiếp theo

- [x] ~~Cài Ollama và đo điểm model thật~~ — xong, xem mục 8.
- [x] ~~Nối dây ở backend~~ — xong, xem [mục 6](#6-backend-đã-đổi-những-gì).
- [x] ~~Đo lại trên VPS~~ — xong, 91 % / 3,0 s, xem bảng ở mục 8.
- [ ] Thử `qwen2.5:1.5b` xem 88 % có lên được không, đổi lại bằng RAM và tốc độ.
- [ ] Thêm câu vào `test_llm_live.py` khi gặp câu thật bị hiểu sai. **Đừng** chép
      câu trong đó vào `FEW_SHOT` — làm vậy là dạy vẹt, điểm đo hết ý nghĩa.
- [ ] Giao diện: hiện `reply` và `confirm` khi `tasks` rỗng.
- [ ] Sau này: dời/sửa việc bằng câu nói — luôn có thẻ xác nhận trước khi sửa CSDL.
