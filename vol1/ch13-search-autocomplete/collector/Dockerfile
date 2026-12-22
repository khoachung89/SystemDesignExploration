FROM python:3.13-slim
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY app ./app
EXPOSE 8000
# the same image runs the aggregator: command ["python", "-m", "app.worker"]
CMD ["uvicorn", "app.api:app", "--host", "0.0.0.0", "--port", "8000"]
