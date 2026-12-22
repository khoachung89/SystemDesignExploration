# One image, two roles: the feed API and the fanout worker.
FROM python:3.13-slim
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY feed ./feed
USER 10001
EXPOSE 8000
CMD ["uvicorn", "feed.api:app", "--host", "0.0.0.0", "--port", "8000"]
