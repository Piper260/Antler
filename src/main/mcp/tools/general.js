// Status, the guide, jobs and models.
const { str, int, list, oneOf, object } = require('../schema');
const { recentProblems } = require('../../utils/logFile');
const guide = require('../guide');
const { MAX_WAIT } = require('../jobs');

/** A service's answer, or why it gave none: status must not fail because one part does. */
const orReason = (promise) => promise.catch(error => ({ unavailable: error.message }));

module.exports = [
  {
    name: 'antler_guide',
    title: 'Read the guide',
    description: 'How to use Antler: start here. Without a topic it gives the overview and the list of topics; with one, that topic in full (folder layout, each site, downloading, captions, cleanup, workflows, troubleshooting). Topic "tools" lists every tool with its arguments.',
    effect: 'read',
    input: object({ topic: oneOf(guide.topicNames(), 'Which part to read', { default: 'overview' }) }),
    run: ({ topic }, context) => guide.read(topic, context.tools)
  },
  {
    name: 'antler_status',
    title: 'Status',
    description: 'What is set up and ready: version, dataset folders, which sites have a login, installed models, GPU load, and running jobs. Worth calling first, so you know which tools will work.',
    effect: 'read',
    input: object({}),
    async run(args, { call, files, jobs, version, mayViewImages }) {
      const [e621, x, models, upscaler, comics, hydra, gpu, update] = await Promise.all([
        orReason(call('e621:credentials-status')),
        orReason(call('x:status')),
        orReason(call('models:status')),
        orReason(call('image-upscaler:status')),
        orReason(call('comic-panels:status')),
        orReason(call('tag-editor:hydra-available')),
        orReason(call('system:gpu-status')),
        orReason(call('update:get-status'))
      ]);
      const { libraries, defaultId } = files.libraries();
      return {
        version,
        update,
        libraries: libraries.map(lib => ({ name: lib.name, path: lib.path, default: lib.id === defaultId })),
        allowed_folders: files.roots(),
        datasets: files.datasets().length,
        sites: {
          e621: e621.unavailable || (e621.hasCredentials ? 'account set up' : 'no account: some posts are hidden by e621'),
          inkbunny: 'works; without an account only General-rated work',
          pawchive: 'works, no account needed',
          bluesky: 'works, no account needed',
          x: x.signedIn ? 'signed in' : 'not signed in: the user has to sign in under Settings'
        },
        models: models.unavailable ? models : {
          busy: models.busy,
          packs: models.packs.map(({ id, name, description, installed, size }) => ({ id, name, description, installed, size_mb: Math.round(size / 1e6) }))
        },
        hydra_tagger: Boolean(hydra.available),
        comic_panel_model: Boolean(comics.modelAvailable),
        upscaler: upscaler.unavailable ? upscaler : { default_model: upscaler.defaultModel, models: (upscaler.models || []).map(m => m.id), note: upscaler.message },
        gpu,
        pictures: mayViewImages() ? 'image_view is allowed' : 'image_view is switched off in Settings > AI access',
        running_jobs: jobs.list().filter(job => job.state === 'running')
      };
    }
  },
  {
    name: 'antler_problems',
    title: 'Recent problems',
    description: 'The latest warnings and errors from Antler\'s log, oldest first, without logins or keys. Use it when something fails without a clear reason.',
    effect: 'read',
    input: object({}),
    run: () => ({ problems: recentProblems() })
  },
  {
    name: 'show_in_folder',
    title: 'Show a file to the user',
    description: 'Opens the folder holding a file on the screen of the computer Antler runs on, with the file selected. For when the user asks to see it.',
    effect: 'write',
    input: object({ path: str('Full path of a file or folder') }, ['path']),
    async run({ path }, { call, files }) {
      const target = files.path(path);
      await call('utils:show-in-folder', target);
      return { shown: target };
    }
  },
  {
    name: 'job_status',
    title: 'Check a job',
    description: `Progress of a job, and its result once finished. Pass wait_seconds (up to ${MAX_WAIT}) to wait for it instead of asking over and over. States: running, done, failed, cancelled.`,
    effect: 'read',
    input: object({
      job_id: str('The id a tool gave, such as job-3'),
      wait_seconds: int('Wait up to this long for it to finish', { minimum: 0, maximum: MAX_WAIT, default: 0 })
    }, ['job_id']),
    run: ({ job_id: id, wait_seconds: wait }, { jobs }) => jobs.status(id, wait)
  },
  {
    name: 'job_list',
    title: 'List jobs',
    description: 'The jobs started since Antler opened, newest first, without results.',
    effect: 'read',
    input: object({}),
    run: (args, { jobs }) => ({ jobs: jobs.list() })
  },
  {
    name: 'job_cancel',
    title: 'Stop a job',
    description: 'Stops a running job. What it finished stays done.',
    effect: 'write',
    input: object({ job_id: str('The id a tool gave, such as job-3') }, ['job_id']),
    run: ({ job_id: id }, { jobs }) => jobs.cancel(id)
  },
  {
    name: 'models_download',
    title: 'Download models',
    description: 'Downloads model packs (taggers, detectors, upscalers) to the computer Antler runs on. They can be several GB, so ask the user first. Pack ids and sizes are in antler_status. Runs as a job.',
    effect: 'write',
    input: object({ packs: list(str('Pack id'), 'Packs to download', { minItems: 1 }) }, ['packs']),
    run({ packs }, { jobs, run, call }, { tool }) {
      const job = jobs.start({ tool, title: `Downloading models: ${packs.join(', ')}`, lock: 'models', cancel: () => call('models:cancel') }, ({ progress }) =>
        run('models:download', [packs], { onSend: (channel, data) => progress({ done: data?.received ?? data?.done, total: data?.total, detail: String(data?.file || data?.name || '') }) }));
      return { job_id: job.id };
    }
  }
];
