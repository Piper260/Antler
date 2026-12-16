// src/main/mcp/jobs.js - long work an AI client starts and checks on.
// A call that could outlast a client's patience (a batch of downloads, an
// upscale) returns a job id at once; job_status gives its progress and result.

const KEEP_FINISHED = 50;
const MAX_WAIT = 45;

class Jobs {
  /** @param {(job: object) => void} [onChange] told about every change, for the app's own window */
  constructor(onChange = () => {}) {
    this.onChange = onChange;
    this.jobs = new Map();
    this.next = 1;
  }

  /**
   * Starts `run` and returns its job.
   * @param {object} options
   * @param {string} options.tool   the tool that started it
   * @param {string} options.title  what it is doing, for people
   * @param {string} [options.lock] jobs sharing a lock can't run together
   * @param {() => any} [options.cancel] stops the service doing the work
   * @param {(job) => Promise<any>} run  gets { signal, progress({done, total, detail}) }; returns the result
   */
  start({ tool, title, lock = null, cancel = null }, run) {
    if (lock) {
      const busy = [...this.jobs.values()].find(job => job.lock === lock && job.state === 'running');
      if (busy) throw new Error(`${busy.id} (${busy.title}) is still running and has to finish first. Check it with job_status or stop it with job_cancel.`);
    }
    const controller = new AbortController();
    const job = {
      id: `job-${this.next++}`, tool, title, lock, cancel, controller,
      state: 'running', done: 0, total: 0, detail: '', startedAt: Date.now(), finishedAt: null, result: null, error: null
    };
    this.jobs.set(job.id, job);
    const progress = ({ done, total, detail } = {}) => {
      if (job.state !== 'running') return;
      if (Number.isFinite(done)) job.done = done;
      if (Number.isFinite(total)) job.total = total;
      if (typeof detail === 'string') job.detail = detail;
      this.onChange(this.describe(job));
    };
    this.onChange(this.describe(job));
    job.finished = Promise.resolve()
      .then(() => (controller.signal.aborted ? null : run({ id: job.id, signal: controller.signal, progress }))) // stopped before it began
      .then(
        (result) => { job.state = controller.signal.aborted ? 'cancelled' : 'done'; if (job.state === 'done') job.done = job.total; job.result = result ?? null; },
        (error) => { job.state = controller.signal.aborted ? 'cancelled' : 'failed'; job.error = error.message || String(error); }
      )
      .then(() => {
        job.finishedAt = Date.now();
        this.prune();
        this.onChange(this.describe(job));
      });
    return job;
  }

  prune() {
    const finished = [...this.jobs.values()].filter(job => job.state !== 'running');
    for (const job of finished.slice(0, Math.max(0, finished.length - KEEP_FINISHED))) this.jobs.delete(job.id);
  }

  require(id) {
    const job = this.jobs.get(id);
    if (!job) throw new Error(`No job ${id}. job_list shows the ones there are; they are forgotten when Antler closes.`);
    return job;
  }

  describe(job, { result = false } = {}) {
    return {
      id: job.id,
      tool: job.tool,
      title: job.title,
      state: job.state,
      ...(job.total ? { done: job.done, total: job.total } : {}),
      ...(job.detail && job.state === 'running' ? { detail: job.detail } : {}),
      seconds: Math.round(((job.finishedAt || Date.now()) - job.startedAt) / 1000),
      ...(job.error ? { error: job.error } : {}),
      ...(result && job.result != null ? { result: job.result } : {})
    };
  }

  /** A job's state, after waiting up to `seconds` for it to finish. */
  async status(id, seconds = 0) {
    const job = this.require(id);
    if (job.state === 'running' && seconds > 0) {
      let timer;
      await Promise.race([job.finished, new Promise((resolve) => { timer = setTimeout(resolve, Math.min(MAX_WAIT, seconds) * 1000); })]);
      clearTimeout(timer);
    }
    return this.describe(job, { result: true });
  }

  list() {
    return [...this.jobs.values()].reverse().map(job => this.describe(job));
  }

  cancel(id) {
    const job = this.require(id);
    if (job.state === 'running') {
      job.controller.abort();
      Promise.resolve().then(() => job.cancel?.()).catch(error => console.warn(`⚠️ Could not stop ${job.id}:`, error.message));
    }
    return this.describe(job);
  }

  cancelAll() {
    const running = [...this.jobs.values()].filter(job => job.state === 'running');
    for (const job of running) this.cancel(job.id);
    return running.length;
  }
}

module.exports = { Jobs, MAX_WAIT };
