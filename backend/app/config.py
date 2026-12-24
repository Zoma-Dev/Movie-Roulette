from pathlib import Path

HOST = "127.0.0.1"
PORT = 8765

# Корень репозитория: backend/app/config.py -> backend/app -> backend -> root
ROOT_DIR = Path(__file__).resolve().parent.parent.parent
FRONTEND_DIST_DIR = ROOT_DIR / "frontend" / "dist"