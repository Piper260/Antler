// Datasets: their files, tags and captions, and the dataset check.
const path = require('path');
const { fileURLToPath } = require('url');
const sharp = require('sharp');
const { str, num, int, bool, list, oneOf, object } = require('../schema');
const { captionPath, readTags } = require('../files');
const health = require('../../services/datasetHealth');
const { smooth } = require('../../../renderer/js/utils/heatmapCells');

const HIDDEN_TAGS_KEY = 'tagEditor.hydraHiddenTags'; // the Tag Editor's never-suggest list
const tagKey = health.normalizeTag;
const DATASET = 'The dataset: its name ("pngx"), folder name ("artists_pngx") or full path';
const FIXABLE = Object.keys(health.KINDS).filter(kind => health.KINDS[kind].fix);
const MOVED = FIXABLE.filter(kind => health.KINDS[kind].fix === 'move');

const hiddenTags = async (context) => {
  const saved = await context.windowSetting(HIDDEN_TAGS_KEY);
  return Array.isArray(saved) ? saved.filter(tag => typeof tag === 'string') : [];
};

/** A dataset's images with their tags, each named by its place in the dataset. */
async function readDataset(context, ref) {
  const dataset = context.files.dataset(ref);
  const { data } = await context.call('tag-editor:get-artist-tag-data', { path: dataset.path });
  const files = data.files.map(file => ({
    file: path.relative(dataset.path, fileURLToPath(file.imagePath)),
    id: file.postId,
    tagPath: file.tagPath,
    tags: file.tags,
    width: file.width,
    height: file.height,
    bytes: file.fileSize
  }));
  return { dataset, files: files.sort((a, b) => a.file.localeCompare(b.file, undefined, { numeric: true })) };
}

/** The files that pass every given filter. */
function pick(files, { has_tags: has = [], lacks_tags: lacks = [], uncaptioned = false, images = [] }) {
  const wanted = images.length ? new Set(images.map(name => path.normalize(name).toLowerCase())) : null;
  return files.filter((file) => {
    if (wanted && !wanted.has(file.file.toLowerCase())) return false;
    if (uncaptioned && file.tags.length) return false;
    const keys = new Set(file.tags.map(tagKey));
    return has.every(tag => keys.has(tagKey(tag))) && !lacks.some(tag => keys.has(tagKey(tag)));
  });
}

const FILTERS = {
  has_tags: list(str('Tag'), 'Only images with all of these tags'),
  lacks_tags: list(str('Tag'), 'Only images with none of these tags')
};

/** Pairs that may be one tag spelled two ways; not one tag inside a longer one ("fur", "brown fur"). */
const lookAlikes = (pairs = []) => pairs
  .filter(({ tag1, tag2 }) => {
    const [a, b] = [tagKey(tag1), tagKey(tag2)].sort((x, y) => x.length - y.length);
    return !b.includes(a) || b.length - a.length <= 2;
  })
  .slice(0, 50)
  .map(({ tag1, tag2 }) => [tag1, tag2]);

/** One caption's tags after a bulk edit. */
function editTags(tags, { remove = [], replace = [], add = [], add_at: at = 'end' }) {
  const gone = new Set(remove.map(tagKey));
  const swaps = new Map(replace.map(({ from, to }) => [tagKey(from), to.trim()]));
  const kept = tags.filter(tag => !gone.has(tagKey(tag))).map(tag => swaps.get(tagKey(tag)) ?? tag);
  const present = new Set(kept.map(tagKey));
  const extra = add.map(tag => tag.trim()).filter(tag => !present.has(tagKey(tag)));
  const seen = new Set();
  return (at === 'start' ? [...extra, ...kept] : [...kept, ...extra]).filter((tag) => {
    const key = tagKey(tag);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

async function saveTags(context, dataset, changes) {
  const result = await context.run('tag-editor:batch-save-tag-data', [{ path: dataset.path }, changes], { allowFailure: true });
  if (!result.results) throw new Error(result.error || result.message);
  const failed = result.results.filter(r => !r.success).map(r => ({ id: r.postId, reason: r.error }));
  return { saved: result.successCount, failed: failed.length ? failed : undefined };
}

/**
 * The box, in image pixels, around the strongest spot of a heatmap: the
 * peak and the cells joined to it that are at least half as strong. The map
 * is smoothed first, as the Tag Editor does, since single cells are noise.
 */
function strongestBox(values, { rows, cols }, { width, height }) {
  const smoothed = smooth(values, rows, cols);
  let peak = 0;
  for (let i = 1; i < smoothed.length; i++) if (smoothed[i] > smoothed[peak]) peak = i;
  const least = smoothed[peak] / 2;
  if (!(least > 0)) return null;
  const seen = new Set([peak]);
  const queue = [peak];
  let [x0, y0, x1, y1] = [cols, rows, 0, 0];
  while (queue.length) {
    const cell = queue.pop();
    const [x, y] = [cell % cols, Math.floor(cell / cols)];
    x0 = Math.min(x0, x);
    x1 = Math.max(x1, x + 1);
    y0 = Math.min(y0, y);
    y1 = Math.max(y1, y + 1);
    for (const [nx, ny] of [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]]) {
      const next = ny * cols + nx;
      if (nx < 0 || ny < 0 || nx >= cols || ny >= rows || seen.has(next) || smoothed[next] < least) continue;
      seen.add(next);
      queue.push(next);
    }
  }
  const [left, top] = [Math.round((x0 / cols) * width), Math.round((y0 / rows) * height)];
  return { x: left, y: top, w: Math.round((x1 / cols) * width) - left, h: Math.round((y1 / rows) * height) - top };
}

const tools = [
  {
    name: 'dataset_list',
    title: 'List datasets',
    description: 'Every dataset in the user\'s libraries: name, whether it is an artist or a character, and its folder.',
    effect: 'read',
    input: object({
      type: oneOf(['artist', 'character'], 'Only this type'),
      query: str('Only names containing this')
    }),
    run({ type, query = '' }, { files }) {
      const wanted = tagKey(query);
      const datasets = files.datasets().filter(d => (!type || d.type === type) && tagKey(d.name).includes(wanted));
      return { count: datasets.length, datasets: datasets.map(({ name, type: kind, folder, library }) => ({ name, type: kind, folder, library })) };
    }
  },
  {
    name: 'dataset_files',
    title: 'List a dataset\'s images',
    description: 'A dataset\'s images with size and tags, a page at a time. Image names are relative to the dataset\'s folder; the other tools take them like that together with "dataset". Filter by tags, or to images without a caption.',
    effect: 'read',
    input: object({
      dataset: str(DATASET),
      ...FILTERS,
      uncaptioned: bool('Only images without tags', { default: false }),
      include_tags: bool('Give each image\'s tags. Switch off for a shorter list', { default: true }),
      offset: int('Skip this many', { minimum: 0, default: 0 }),
      limit: int('Most to return', { minimum: 1, maximum: 1000, default: 50 })
    }, ['dataset']),
    async run(args, context) {
      const { dataset, files } = await readDataset(context, args.dataset);
      const matching = pick(files, args);
      const page = matching.slice(args.offset, args.offset + args.limit);
      return {
        folder: dataset.path,
        images: files.length,
        matching: matching.length,
        offset: args.offset,
        has_more: args.offset + page.length < matching.length,
        files: page.map(({ file, width, height, bytes, tags }) => ({
          file, size: `${width}x${height}`, kb: Math.round(bytes / 1024), ...(args.include_tags ? { tags: tags.join(', ') } : { tag_count: tags.length })
        }))
      };
    }
  },
  {
    name: 'dataset_tag_stats',
    title: 'Analyse a dataset\'s tags',
    description: 'How often each tag is used in a dataset, tags that look like the same one spelled differently, and how many are used once.',
    effect: 'read',
    input: object({
      dataset: str(DATASET),
      limit: int('Most tags to list', { minimum: 1, maximum: 1000, default: 100 })
    }, ['dataset']),
    async run({ dataset: ref, limit }, context) {
      const { dataset, files } = await readDataset(context, ref);
      if (!files.length) return { images: 0 };
      const { analysis } = await context.call('tag-editor:analyze-tags', { path: dataset.path });
      return {
        images: files.length,
        captioned: files.filter(file => file.tags.length).length,
        different_tags: analysis.totalTags,
        tags_per_image: analysis.avgTagsPerFile,
        used_once: analysis.rareTags.length,
        starts_most_captions: health.commonFirstTag(files.map(file => file.tags)),
        tags: Object.fromEntries(analysis.tagFrequency.slice(0, limit).map(({ tag, count }) => [tag, count])),
        look_alike: lookAlikes(analysis.duplicateTags)
      };
    }
  },
  {
    name: 'dataset_set_tags',
    title: 'Write captions',
    description: 'Replaces the whole tag list of images. For the same change to many images use dataset_edit_tags instead. The previous caption is kept in bak/ (one step back only).',
    effect: 'replace',
    input: object({
      dataset: str(DATASET),
      changes: list(object({
        image: str('Image name, as dataset_files gives it'),
        tags: list(str('Tag'), 'All of its tags, in order')
      }, ['image', 'tags']), 'One entry per image', { minItems: 1, maxItems: 500 })
    }, ['dataset', 'changes']),
    async run({ dataset: ref, changes }, context) {
      const dataset = context.files.dataset(ref);
      return saveTags(context, dataset, changes.map(({ image, tags }) => {
        const tagPath = captionPath(context.files.inDataset(dataset, image));
        return { postId: path.parse(tagPath).name, tags, tagPath };
      }));
    }
  },
  {
    name: 'dataset_edit_tags',
    title: 'Edit tags across a dataset',
    description: 'Adds, removes or replaces tags on every matching image at once. Tags compare without regard to case or underscores. Images without a caption are left alone. It only shows what would change until you pass apply: true, so look at the preview first. Previous captions are kept in bak/ (one step back only).',
    effect: 'replace',
    input: object({
      dataset: str(DATASET),
      remove: list(str('Tag'), 'Tags to take off'),
      replace: list(object({ from: str('Tag to replace'), to: str('What to put in its place') }, ['from', 'to']), 'Tags to swap'),
      add: list(str('Tag'), 'Tags to add where missing'),
      add_at: oneOf(['start', 'end'], 'Where added tags go. A trigger word belongs at the start', { default: 'end' }),
      images: list(str('Image name'), 'Only these images'),
      ...FILTERS,
      apply: bool('Really change the files', { default: false })
    }, ['dataset']),
    async run(args, context) {
      if (![args.remove, args.replace, args.add].some(given => given?.length)) throw new Error('Give at least one of remove, replace and add');
      const { dataset, files } = await readDataset(context, args.dataset);
      const matching = pick(files, args);
      // A trigger word alone is no caption, and would hide that one is missing.
      const bare = matching.filter(file => !file.tags.length).length;
      const skipped = bare && args.add?.length ? { left_alone_without_caption: bare } : {};
      const changed = matching
        .filter(file => file.tags.length)
        .map(file => ({ file, tags: editTags(file.tags, args) }))
        .filter(({ file, tags }) => tags.join(',') !== file.tags.join(','));
      if (!args.apply) {
        return {
          preview: true,
          would_change: changed.length,
          of: files.length,
          ...skipped,
          examples: changed.slice(0, 5).map(({ file, tags }) => ({
            file: file.file,
            taken_off: file.tags.filter(tag => !tags.includes(tag)),
            added: tags.filter(tag => !file.tags.includes(tag)),
            starts_with: tags.slice(0, 5)
          }))
        };
      }
      if (!changed.length) return { saved: 0, ...skipped };
      return { ...await saveTags(context, dataset, changed.map(({ file, tags }) => ({ postId: file.id, tags, tagPath: file.tagPath }))), ...skipped };
    }
  },
  {
    name: 'dataset_export_tags',
    title: 'Export a dataset\'s tags',
    description: 'Writes all tags of a dataset to one csv, json or txt file in its folder.',
    effect: 'write',
    input: object({ dataset: str(DATASET), format: oneOf(['csv', 'json', 'txt'], 'File format', { default: 'csv' }) }, ['dataset']),
    async run({ dataset, format }, { call, files }) {
      const { filePath, fileCount } = await call('tag-editor:export-tag-data', { path: files.dataset(dataset).path }, format);
      return { file: filePath, images: fileCount };
    }
  },
  {
    name: 'dataset_check',
    title: 'Check all datasets',
    description: 'Looks through every dataset for images without captions, empty captions, captions without an image, repeated tags, the same image twice, small images, videos, and unfinished downloads. Gives counts; read the files with dataset_check_files and fix them with dataset_fix. Changes nothing. Runs as a job.',
    effect: 'read',
    input: object({ min_side: int('Also find images whose shorter side is below this many pixels. 0 skips that', { minimum: 0, maximum: 4096, default: 0 }) }),
    run({ min_side: minSide }, context, { tool }) {
      const job = context.jobs.start({ tool, title: 'Checking datasets', lock: 'dataset-health', cancel: () => context.call('dataset-health:stop') }, async ({ progress }) => {
        const result = await context.run('dataset-health:scan', [{ minSide }], { onSend: (channel, data) => progress(data) });
        context.lastCheck = result;
        const counts = (findings) => Object.fromEntries(Object.entries(findings).filter(([, files]) => files.length).map(([kind, files]) => [kind, files.length]));
        return {
          checked: result.datasets.length,
          stopped_early: result.stopped || undefined,
          kinds: Object.fromEntries(Object.entries(result.kinds).map(([kind, { title }]) => [kind, title])),
          with_problems: result.datasets
            .map(d => ({ dataset: d.folder, images: d.images, problems: counts(d.findings) }))
            .filter(d => Object.keys(d.problems).length),
          in_more_than_one_dataset: result.cross.length
        };
      });
      return { job_id: job.id };
    }
  },
  {
    name: 'dataset_check_files',
    title: 'Files a check found',
    description: 'The files behind a count from the latest dataset_check. Kind "cross-duplicate" needs no dataset and lists images that are in more than one.',
    effect: 'read',
    input: object({
      kind: oneOf(Object.keys(health.KINDS), 'Which finding'),
      dataset: str(DATASET),
      offset: int('Skip this many', { minimum: 0, default: 0 }),
      limit: int('Most to return', { minimum: 1, maximum: 1000, default: 200 })
    }, ['kind']),
    run({ kind, dataset: ref, offset, limit }, { files, lastCheck }) {
      if (!lastCheck) throw new Error('Run dataset_check first');
      if (kind === 'cross-duplicate') return { total: lastCheck.cross.length, groups: lastCheck.cross.slice(offset, offset + limit).map(group => group.files) };
      if (!ref) throw new Error('Say which dataset');
      const dataset = files.dataset(ref);
      const found = lastCheck.datasets.find(d => d.path === dataset.path)?.findings[kind] || [];
      return { total: found.length, files: found.slice(offset, offset + limit).map(file => path.relative(dataset.path, file)) };
    }
  },
  {
    name: 'dataset_fix',
    title: 'Fix what a check found',
    description: `Fixes one kind of finding in a dataset, for the files given or all of them from the latest dataset_check. missing-caption and empty-caption: Hydra writes tags. duplicate-tags: repeats are removed. ${MOVED.join(', ')}: the files move to bak/ inside the dataset. Nothing is deleted. Runs as a job.`,
    effect: 'replace',
    input: object({
      dataset: str(DATASET),
      kind: oneOf(FIXABLE, 'Which finding'),
      files: list(str('File name, as dataset_check_files gives it'), 'Only these files'),
      all: bool('Every file the latest check found', { default: false }),
      threshold: num('For tagging: how sure Hydra must be of a tag', { minimum: 0.2, maximum: 0.99, default: 0.5 })
    }, ['dataset', 'kind']),
    run({ dataset: ref, kind, files: named = [], all, threshold }, context, { tool }) {
      const dataset = context.files.dataset(ref);
      let files = named.map(file => context.files.path(path.resolve(dataset.path, file)));
      if (!files.length) {
        if (!all) throw new Error('List the files, or pass all: true');
        if (!context.lastCheck) throw new Error('Run dataset_check first');
        files = context.lastCheck.datasets.find(d => d.path === dataset.path)?.findings[kind] || [];
        if (!files.length) return { fixed: 0, note: 'The latest check found none of these here' };
      }
      const { fix, title } = health.KINDS[kind];
      const job = context.jobs.start({
        tool, title: `${title}: ${dataset.name}`, lock: 'dataset-health', cancel: () => context.call('dataset-health:stop')
      }, async ({ progress }) => {
        if (fix === 'move') return context.call('dataset-health:move', dataset.path, kind, files);
        if (fix === 'dedupe') return context.call('dataset-health:dedupe', dataset.path, files);
        const options = { hidden: await hiddenTags(context), threshold };
        const { tagged, failed, triggerTag } = await context.run('dataset-health:tag', [dataset.path, files, options], { onSend: (channel, data) => progress(data) });
        return { tagged, failed, put_first: triggerTag };
      });
      return { job_id: job.id, files: files.length };
    }
  },
  {
    name: 'dataset_remove_files',
    title: 'Take images out of a dataset',
    description: 'Moves images and their captions to bak/removed inside the dataset, where no tool looks. Nothing is deleted: moving a file back by hand undoes it.',
    effect: 'replace',
    input: object({ dataset: str(DATASET), images: list(str('Image name'), 'Images to take out', { minItems: 1, maxItems: 5000 }) }, ['dataset', 'images']),
    run({ dataset: ref, images }, { files }) {
      const dataset = files.dataset(ref);
      const kinds = new Set([...health.IMAGE_EXTENSIONS, ...health.VIDEO_EXTENSIONS]);
      return health.moveToBak(dataset.path, images.map(image => files.inDataset(dataset, image, kinds, 'image or video')), 'removed');
    }
  },
  {
    name: 'image_check_tags',
    title: 'Check an image\'s tags with Hydra',
    description: 'What the Hydra tagger sees in an image: a score from 0 to 1 for each tag in its caption (low ones may be wrong; null means Hydra doesn\'t know the tag) and tags it would add. Your way of knowing what is in a picture without seeing it. Changes nothing.',
    effect: 'read',
    input: object({
      image: str('Full path, or the image\'s name when dataset is given'),
      dataset: str(DATASET),
      all: bool('Every tag it is at least half sure of, not just the best 40', { default: false })
    }, ['image']),
    async run({ image, dataset, all }, context) {
      const [file] = await context.files.images({ dataset, images: [image] });
      const { scores, suggestions, doubtfulBelow } = await context.call('tag-editor:hydra-tags', file, readTags(file), await hiddenTags(context), { all });
      const doubtful = Object.keys(scores).filter(tag => scores[tag] !== null && scores[tag] < doubtfulBelow);
      return { file, scores, doubtful, suggestions };
    }
  },
  {
    name: 'image_locate_tag',
    title: 'Where a tag is in an image',
    description: 'The part of an image that made Hydra see a tag, as a box in pixels. Good for things that stand apart (a bubble, horns, text); body parts often land on the character as a whole. box is null when nothing in the image speaks for the tag.',
    effect: 'read',
    input: object({ image: str('Full path, or the image\'s name when dataset is given'), dataset: str(DATASET), tag: str('The tag to find') }, ['image', 'tag']),
    async run({ image, dataset, tag }, context) {
      const [file] = await context.files.images({ dataset, images: [image] });
      const { values, grid } = await context.call('tag-editor:hydra-heatmap', file, tag);
      const { autoOrient: size } = await sharp(file, { limitInputPixels: false }).metadata();
      return { file, tag, image_size: size, box: strongestBox(values, grid, size) };
    }
  },
  {
    name: 'caption_models',
    title: 'Vision models for captions',
    description: 'The Ollama models that can describe pictures. caption_images needs the name of one.',
    effect: 'read',
    input: object({}),
    async run(args, { call }) {
      const { host, models } = await call('captions:models');
      return { host, models };
    }
  },
  {
    name: 'caption_images',
    title: 'Describe images in sentences',
    description: 'Has a local vision model (Ollama) write a sentence or more about each image, guided by its tags. Modes: "sidecar" writes a separate .caption file and leaves the tags alone; "hybrid" puts the sentence before the tags in the .txt; "replace" leaves only the sentence there. The first original is kept in bak/captions. With preview nothing is written. Runs as a job.',
    effect: 'replace',
    input: object({
      dataset: str(DATASET),
      images: list(str('Image name or full path'), 'Images to describe'),
      all: bool('Every image in the dataset', { default: false }),
      model: str('Model name from caption_models'),
      length: oneOf(['short', 'medium', 'detailed'], 'One sentence, two or three, or four to six', { default: 'medium' }),
      mode: oneOf(['sidecar', 'hybrid', 'replace'], 'Where the sentence goes', { default: 'sidecar' }),
      trigger: str('Trigger word to put first', { default: '', maxLength: 100 }),
      preview: bool('Only show the captions', { default: false })
    }, ['model']),
    async run({ model, length, mode, trigger, preview, ...which }, context, { tool }) {
      const images = await context.files.images(which);
      const job = context.jobs.start({ tool, title: `Captioning ${images.length} image(s)`, lock: 'captions', cancel: () => context.call('captions:cancel') }, async ({ progress }) => {
        const items = images.map(imagePath => ({ imagePath, tags: readTags(imagePath) }));
        const { results } = await context.run('captions:run', [items, { model, length, mode, trigger, preview }], {
          onSend: (channel, data) => progress({ done: data.done, total: data.total, detail: path.basename(String(data.current || '')) })
        });
        const failed = results.filter(r => r.error).map(r => ({ file: r.imagePath, reason: r.error }));
        return {
          captioned: results.length - failed.length,
          written: !preview,
          failed,
          captions: results.filter(r => r.caption).slice(0, preview ? 100 : 10).map(r => ({ file: r.imagePath, caption: r.caption }))
        };
      });
      return { job_id: job.id, images: images.length };
    }
  }
];

module.exports = tools;
// For the tests.
module.exports.internals = { editTags, pick, strongestBox };
