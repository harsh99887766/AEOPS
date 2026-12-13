FROM python:3.12-slim

WORKDIR /app
COPY . /app
RUN pip install --no-cache-dir -e .

EXPOSE 8000
CMD ["uvicorn", "aeops.api.main:create_app", "--factory", "--host", "0.0.0.0", "--port", "8000"]
