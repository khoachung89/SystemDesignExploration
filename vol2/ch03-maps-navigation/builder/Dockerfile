FROM python:3.13-slim
WORKDIR /srv
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY app ./app
RUN useradd --system --uid 10001 app && mkdir -p /data/routing && chown -R app /data
USER app
# MODE=all builds routing tiles into TILES_DIR and loads search data into PostgreSQL.
CMD ["python", "-m", "app.main"]
