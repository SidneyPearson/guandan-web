"""Generate original game phrases with stock neural voices; construction tool only."""
import asyncio
import json
from pathlib import Path
import sys

import edge_tts


async def main():
    jobs = json.loads(Path(sys.argv[1]).read_text())
    limit = asyncio.Semaphore(5)
    finished = 0

    async def synth(job):
        nonlocal finished
        async with limit:
            target = Path(job["target"])
            target.parent.mkdir(parents=True, exist_ok=True)
            if not target.exists() or target.stat().st_size < 1000:
                partial = target.with_suffix(".partial.mp3")
                for attempt in range(3):
                    try:
                        voice = edge_tts.Communicate(
                            job["text"], job["voice"], rate=job["rate"],
                            pitch=job["pitch"], volume=job.get("volume", "+0%"),
                        )
                        await asyncio.wait_for(voice.save(str(partial)), timeout=45)
                        partial.replace(target)
                        break
                    except Exception:
                        if attempt == 2:
                            raise
                        await asyncio.sleep(1 + attempt)
            finished += 1
            if finished % 20 == 0 or finished == len(jobs):
                print(f"Voice synthesis: {finished}/{len(jobs)}", flush=True)

    await asyncio.gather(*(synth(job) for job in jobs))


asyncio.run(main())
