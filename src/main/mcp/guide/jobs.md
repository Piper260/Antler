# Jobs

Anything that can take long answers at once with a `job_id` and goes on in the background: downloads, checks, fixes, upscaling, resizing, captions, repairs, exports, frames, comparisons, model downloads.

```
image_upscale  ->  {"job_id": "job-4", "images": 12}
job_status {"job_id": "job-4", "wait_seconds": 45}
  ->  {"state": "running", "done": 5, "total": 12, "detail": "4512345.png", ...}
job_status {"job_id": "job-4", "wait_seconds": 45}
  ->  {"state": "done", "result": {"upscaled": 12, "failed": []}}
```

- Always pass `wait_seconds`: it returns as soon as the job ends, so one call replaces many. 45 is the most.
- For a job of many minutes, tell the user how far it is and go on with something else, or check less often.
- `state` is `running`, `done`, `failed` (see `error`) or `cancelled`. A job can be `done` with single items in `failed`.
- Jobs of one kind run one at a time: starting a second upscale while one runs is refused with the id of the first. Different kinds can run together, but two that use the GPU slow each other down.
- `job_list` shows the jobs there are, when you have lost an id.
- `job_cancel` stops a job. What it finished stays.
- Results are kept for the last 50 jobs, until Antler closes. Closing Antler ends running jobs.
- The user sees jobs in Antler under Processes, and can stop them in Settings > AI access.
