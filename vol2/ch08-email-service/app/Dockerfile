# One image for both the API and the worker; the command picks which.
FROM python:3.13-slim
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY othu ./othu
RUN useradd -u 10001 mail && mkdir /blobs && chown mail /blobs
USER mail
EXPOSE 8000
CMD ["uvicorn", "othu.api:app", "--host", "0.0.0.0", "--port", "8000"]
