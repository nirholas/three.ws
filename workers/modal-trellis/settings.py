"""Limits and names for the TRELLIS lane on Modal. Standard library only.

Every number that can cost money lives here, so a change to one shows up in
review. Edit and redeploy; nothing here is read from the environment.
"""

APP_NAME = "three-ws-trellis"
SECRET_NAME = "three-ws-trellis"  # holds API_KEY
WEIGHTS_VOLUME = "three-ws-trellis-weights"
RESULTS_VOLUME = "three-ws-trellis-results"
STATE_DICT = "three-ws-trellis-state"

# -- Spend limits -------------------------------------------------------------
# Jobs accepted per UTC day. A slot is claimed before the GPU call, and a job is
# refused when no slot is left or the counter cannot be reached.
MAX_JOBS_PER_DAY = 100
# GPUs that can run at once.
MAX_GPU_CONTAINERS = 2
# Jobs allowed to wait for a GPU. Past this, /infer answers 503 so the site
# moves the person to another engine instead of a long line.
MAX_WAITING_JOBS = 4
# A job that runs longer than this is stopped.
JOB_TIMEOUT_S = 600
# Model load budget for a new container.
STARTUP_TIMEOUT_S = 900
# How long an idle GPU container stays up. Idle time is billed.
IDLE_BEFORE_SHUTDOWN_S = 120
# After a failed model load, refuse new jobs for this long instead of paying for
# the same failure on every request.
LOAD_FAILURE_PAUSE_S = 600

# -- Machine shape: matches the Cloud Run service this lane ran on -------------
GPU = "L4"
CPU_CORES = 4.0  # physical cores, 8 vCPU
MEMORY_MIB = 32768

# -- Results ------------------------------------------------------------------
# The site copies a finished model to its own storage, so ours is temporary.
RESULT_LINK_TTL_S = 24 * 3600
RESULT_KEEP_S = 48 * 3600
MAX_REQUEST_BYTES = 48 * 1024 * 1024

# -- Prices, USD per second, read from https://modal.com/pricing on 2026-12-28 --
PRICE_GPU_L4_S = 0.000206
PRICE_CPU_CORE_S = 0.0000131
PRICE_MEMORY_GIB_S = 0.00000222


def price_per_second() -> float:
    return PRICE_GPU_L4_S + CPU_CORES * PRICE_CPU_CORE_S + MEMORY_MIB / 1024 * PRICE_MEMORY_GIB_S
