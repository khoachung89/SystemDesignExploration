FROM python:3.13-slim
WORKDIR /srv
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY app ./app
RUN useradd --system --uid 10001 app
USER app
EXPOSE 8000
# One worker: the failure watchdog runs inside this process. A second controller
# would wait on a PostgreSQL advisory lock and take over if this one dies.
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
