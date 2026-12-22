# One image, two roles: the crawler workers and the small control API.
FROM python:3.13-slim
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY crawl ./crawl
USER 10001
EXPOSE 8000
CMD ["python", "-m", "crawl.worker"]
