"""Сервер стенда паритета (frontend/e2e): настоящий бэкенд из выбранной рабочей копии, время остановлено.

    python scripts/qa_serve.py --data <папка данных> [--root <рабочая копия>] [--port 8790] [--prefix /stars]

--root — откуда брать backend/ и static/: по умолчанию этот репозиторий (новый интерфейс); для эталона —
рабочая копия старой версии (git worktree). «Сейчас» для сервера — из frontend/e2e/qa.json: часы стоят,
поэтому «сегодня», «идёт урок» и сроки задач одинаковы при каждом запуске. Рабочий код сервера не меняется:
часы подменяет time-machine (только в requirements-dev.txt). Бот не запускается (BOT_TOKEN пуст).
"""
import argparse
import sys
from datetime import datetime
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from qa_seed import NOW, QA, qa_env  # noqa: E402


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--data", required=True, help="папка данных (копия, сделанная scripts/qa_seed.py)")
    parser.add_argument("--root", default=str(HERE.parent), help="рабочая копия с backend/ и static/")
    parser.add_argument("--port", type=int, default=QA["port"])
    parser.add_argument("--prefix", default="", help="подпуть, как URL_PREFIX: /stars")
    parser.add_argument("--now", default=None, help="другое «сейчас» (ISO), по умолчанию из qa.json")
    args = parser.parse_args()

    root = Path(args.root).resolve()
    if not (root / "backend" / "main.py").is_file():
        sys.exit(f"В {root} нет backend/main.py")
    sys.path.insert(0, str(root))
    qa_env(args.data, args.port, args.prefix)

    import time_machine
    import uvicorn

    moment = datetime.fromisoformat(args.now) if args.now else NOW
    time_machine.travel(moment, tick=False).start()
    print(f"Стенд: {root} · данные {args.data} · http://127.0.0.1:{args.port}{args.prefix} · сейчас {moment}",
          flush=True)
    uvicorn.run("backend.main:app", host="127.0.0.1", port=args.port, log_level="warning")


if __name__ == "__main__":
    main()
