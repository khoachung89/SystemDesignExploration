import os

DATABASE_URL = os.getenv("DATABASE_URL", "postgresql://postgres@127.0.0.1:5432/congtra")
PSP_URL = os.getenv("PSP_URL", "http://127.0.0.1:9000")              # how the API reaches the provider
PSP_API_KEY = os.getenv("PSP_API_KEY", "psp-demo-key")
PSP_WEBHOOK_SECRET = os.getenv("PSP_WEBHOOK_SECRET", "whsec-chi-de-hoc")
PUBLIC_URL = os.getenv("PUBLIC_URL", "http://localhost:3011")         # where the buyer's browser comes back
WEBHOOK_URL = os.getenv("WEBHOOK_URL", "http://127.0.0.1:8080/api/psp/webhook")  # where the provider calls us
COMMISSION_PER_MILLE = int(os.getenv("COMMISSION_PER_MILLE", "50"))  # platform keeps 5% of each seller's sale
PSP_FEE_PER_MILLE = 15                                                # what the provider charges us; must match its contract
PENDING_CHECK_AFTER_S = int(os.getenv("PENDING_CHECK_AFTER_S", "30"))
MAX_CREATE_TRIES = 6
