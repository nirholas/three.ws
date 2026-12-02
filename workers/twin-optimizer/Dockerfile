FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1

COPY requirements.txt /app/requirements.txt
RUN pip install -r /app/requirements.txt pytest==9.2.0

WORKDIR /app
COPY worker_security.py solver.py main.py test_solver.py test_api.py /app/

# Build gate: the optimizer must match brute force and the simulator must match
# the hand calculation, and the HTTP layer must enforce auth and validation,
# before the image ships.
RUN python -m pytest -q test_solver.py test_api.py

RUN useradd --system --uid 10001 --no-create-home worker
USER worker

EXPOSE 8080
CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8080", "--workers", "1", "--no-server-header"]
