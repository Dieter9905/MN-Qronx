FROM python:3.11-slim
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir fastapi uvicorn
# analyze.py là lớp 2 (xung đột lịch) — serve.py import nó, thiếu là container
# chết ngay khi khởi động chứ không phải lỗi ngầm.
COPY serve.py analyze.py dataset_schema.json ./
ENV AI_MODEL_VERSION=mn-qronx-parser-v1
EXPOSE 8000
CMD ["uvicorn", "serve:app", "--host", "0.0.0.0", "--port", "8000"]
