// Image Cleanup: painting out speech bubbles and signatures, and cropping.
const path = require('path');
const sharp = require('sharp');
const { str, int, bool, list, oneOf, object } = require('../schema');

const DATASET = 'The dataset: its name ("pngx"), folder name ("artists_pngx") or full path';
const ONE_IMAGE = { image: str('Full path, or the image\'s name when dataset is given'), dataset: str(DATASET) };
const BOX = object({ x: int('Left'), y: int('Top'), w: int('Width', { minimum: 1 }), h: int('Height', { minimum: 1 }) }, ['x', 'y', 'w', 'h']);

const oneImage = async (context, { image, dataset }) => (await context.files.images({ dataset, images: [image] }))[0];

/** What the user set in the Image Cleanup tool: the ComfyUI address, models and prompt. */
async function cleanupSettings(context) {
  const settings = await context.inWindow('JSON.parse(JSON.stringify(window.app?.tools?.get("image-cleanup")?.settings || null))');
  if (!settings?.url) throw new Error('No ComfyUI server is set. The user can set it in Antler\'s Image Cleanup tool.');
  return settings;
}

/** A box as an area to paint: the whole box, kept inside the image. */
async function boxArea(file, { x, y, w, h }) {
  const { autoOrient: size } = await sharp(file, { limitInputPixels: false }).metadata();
  const left = Math.max(0, x);
  const top = Math.max(0, y);
  const width = Math.min(size.width, x + w) - left;
  const height = Math.min(size.height, y + h) - top;
  if (width < 1 || height < 1) throw new Error(`The box ${x},${y} ${w}x${h} is outside the image (${size.width}x${size.height})`);
  return { x: left, y: top, w: width, h: height, mask: new Uint8Array(width * height).fill(255) };
}

/** The areas a call means: numbered finds of the latest signature_find, or boxes. */
async function areas(context, file, { finds = [], boxes = [] }) {
  if (!finds.length && !boxes.length) throw new Error('Give finds (numbers from signature_find) or boxes');
  const known = context.signatures?.file === file ? context.signatures.finds : [];
  const chosen = finds.map((n) => {
    if (!known[n]) throw new Error(`No find ${n} for this image. Run signature_find on it first.`);
    return known[n].region;
  });
  for (const box of boxes) chosen.push(await boxArea(file, box));
  return chosen;
}

module.exports = [
  {
    name: 'cleanup_state',
    title: 'Where a cleanup stands',
    description: 'For each image: whether something is marked on it, which repair tries wait for a choice, whether it was cleaned before, and unsaved heals. Also says whether the ComfyUI server that cleanup_repair needs is ready.',
    effect: 'read',
    input: object({ dataset: str(DATASET), images: list(str('Image name or full path'), 'The images', { maxItems: 500 }) }),
    async run({ dataset, images = [] }, context) {
      const { bubbleModel } = await context.call('cleanup:status');
      let server;
      try {
        const { url, models } = await cleanupSettings(context);
        const { ok, problems } = await context.call('cleanup:check-server', url, models);
        server = ok ? 'ready' : `not ready: ${problems.join(', ')}`;
      } catch (error) {
        server = `not ready: ${error.message}`;
      }
      const answer = { bubble_model: bubbleModel, comfyui: server };
      if (!images.length) return answer;
      const files = await context.files.images({ dataset, images });
      const { states } = await context.call('cleanup:state', files);
      const { edits } = await context.call('cleanup:heal-state', files);
      return {
        ...answer,
        images: files.map(file => ({ file, marked: states[file].hasMask, tries: states[file].tries, cleaned_before: states[file].cleaned, unsaved_heals: edits[file] || 0 }))
      };
    }
  },
  {
    name: 'cleanup_find_bubbles',
    title: 'Find and mark speech bubbles',
    description: 'Finds speech bubbles and marks them on the image for cleanup_repair. With loose_text it also marks lettering outside bubbles, such as sound effects. Adds to what is already marked. The image itself is not changed.',
    effect: 'write',
    input: object({
      ...ONE_IMAGE,
      loose_text: bool('Also text outside bubbles', { default: false }),
      margin: int('Pixels to add around each', { minimum: 0, maximum: 64, default: 8 })
    }, ['image']),
    async run({ loose_text: freeText, margin, ...which }, context) {
      const file = await oneImage(context, which);
      const { found, regions } = await context.call('cleanup:find-bubbles', file, { freeText, margin });
      return { file, found, regions };
    }
  },
  {
    name: 'cleanup_mark',
    title: 'Mark areas to repair',
    description: 'Marks areas for cleanup_repair: boxes in pixels, or numbered finds of signature_find. Adds to what is marked; clear: true removes every mark first. The image itself is not changed.',
    effect: 'write',
    input: object({
      ...ONE_IMAGE,
      boxes: list(BOX, 'Areas in the image\'s own pixels', { maxItems: 50 }),
      finds: list(int('Number of a find', { minimum: 0 }), 'Finds from signature_find on this image'),
      clear: bool('Remove every mark first', { default: false })
    }, ['image']),
    async run({ boxes = [], finds = [], clear, ...which }, context) {
      const file = await oneImage(context, which);
      if (clear) {
        const { autoOrient: { width, height } } = await sharp(file, { limitInputPixels: false }).metadata();
        const blank = await sharp({ create: { width, height, channels: 3, background: '#000000' } }).png().toBuffer();
        await context.call('cleanup:save-mask', file, blank);
        if (!boxes.length && !finds.length) return { file, marked: false };
      }
      const chosen = await areas(context, file, { boxes, finds });
      await context.call('cleanup:mark-regions', file, chosen);
      return { file, marked: true, areas: chosen.length };
    }
  },
  {
    name: 'cleanup_repair',
    title: 'Paint out the marked areas',
    description: 'Has Flux Fill on the user\'s ComfyUI server repaint what is marked, several tries per image. The image is not changed until cleanup_choose keeps a try. Best for large areas over artwork; for a small signature signature_heal is faster. Runs as a job, about a minute per try.',
    effect: 'write',
    input: object({
      dataset: str(DATASET),
      images: list(str('Image name or full path'), 'Marked images', { minItems: 1, maxItems: 200 }),
      tries: int('Tries per image to choose from', { minimum: 1, maximum: 6, default: 3 }),
      prompt: str('What should be there instead. Leave out for the user\'s own setting', { maxLength: 2000 })
    }, ['images']),
    async run({ dataset, images, tries: attempts, prompt }, context, { tool }) {
      const files = await context.files.images({ dataset, images });
      const { states } = await context.call('cleanup:state', files);
      const unmarked = files.filter(file => !states[file].hasMask);
      if (unmarked.length) throw new Error(`Nothing is marked on ${unmarked.map(file => path.basename(file)).join(', ')}. Use cleanup_find_bubbles or cleanup_mark first.`);
      const { url, models, edge, prompt: usual } = await cleanupSettings(context);
      const job = context.jobs.start({ tool, title: `Cleaning ${files.length} image(s)`, lock: 'cleanup', cancel: () => context.call('cleanup:stop') }, async ({ signal, progress }) => {
        const done = [];
        const failed = [];
        for (let i = 0; i < files.length && !signal.aborted; i++) {
          const detail = path.basename(files[i]);
          progress({ done: i, total: files.length, detail });
          try {
            const result = await context.run('cleanup:repair', [files[i], { url, models, edge, attempts, prompt: prompt || usual }], {
              onSend: (channel, { attempt = 1, step = 0, steps = 0 }) => progress({ done: i + (attempt - 1 + (steps ? step / steps : 0)) / attempts, detail: `${detail}, try ${attempt} of ${attempts}` })
            });
            done.push({ file: files[i], tries: result.tries.length });
          } catch (error) {
            failed.push({ file: files[i], reason: error.message });
          }
        }
        return { to_choose_from: done, failed, next: 'Keep a try or discard them with cleanup_choose' };
      });
      return { job_id: job.id };
    }
  },
  {
    name: 'cleanup_choose',
    title: 'Keep a repair, or none',
    description: 'Replaces the image with one of its repair tries, or discards them all. The first original is kept in bak/cleanup. Without looking at the tries you can\'t tell which is good: look with image_view (their paths are in cleanup_state) or let the user choose in Antler.',
    effect: 'replace',
    input: object({
      ...ONE_IMAGE,
      keep: int('Which try to keep, from 1. Leave out to discard them all', { minimum: 1, maximum: 9 }),
      remove_text_tags: bool('Also take tags such as "speech bubble" and "dialogue" off the caption', { default: true })
    }, ['image']),
    async run({ keep, remove_text_tags: removeTags, ...which }, context) {
      const file = await oneImage(context, which);
      if (!keep) {
        await context.call('cleanup:discard', file);
        return { file, discarded: true };
      }
      const { states } = await context.call('cleanup:state', [file]);
      const chosen = states[file].tries.find(name => name.endsWith(`.try${keep}.png`));
      if (!chosen) throw new Error(`No try ${keep}. There are: ${states[file].tries.map(name => name.match(/\.try(\d)\.png$/)[1]).join(', ') || 'none'}`);
      const { removedTags } = await context.call('cleanup:keep', file, chosen, { removeTags });
      return { file, kept: keep, removed_tags: removedTags };
    }
  },
  {
    name: 'signature_find',
    title: 'Find signatures and watermarks',
    description: 'Looks for signatures and watermarks on an image. Gives numbered finds with a box and a score from 0 to 1, for signature_heal or cleanup_mark. It can be wrong, so doubt low scores. Changes nothing.',
    effect: 'read',
    input: object(ONE_IMAGE, ['image']),
    async run(which, context) {
      const file = await oneImage(context, which);
      const { width, height, finds } = await context.call('cleanup:find-signatures', file);
      context.signatures = { file, finds };
      return { file, image_size: `${width}x${height}`, finds: finds.map(({ kind, score, x, y, w, h }, n) => ({ n, kind, score: Math.round(score * 100) / 100, x, y, w, h })) };
    }
  },
  {
    name: 'signature_heal',
    title: 'Heal small areas',
    description: 'Covers small areas with texture from around them (a spot healing brush): numbered finds of signature_find, or boxes. No server needed. With save: true the result replaces the image at once, the original kept in bak/cleanup; otherwise it waits for signature_heal_finish.',
    effect: 'replace',
    input: object({
      ...ONE_IMAGE,
      finds: list(int('Number of a find', { minimum: 0 }), 'Finds from signature_find on this image'),
      boxes: list(BOX, 'Areas in the image\'s own pixels', { maxItems: 50 }),
      seed: int('Another number gives another result', { minimum: 1, default: 1 }),
      save: bool('Save straight away', { default: false })
    }, ['image']),
    async run({ finds, boxes, seed, save, ...which }, context) {
      const file = await oneImage(context, which);
      const chosen = await areas(context, file, { finds, boxes });
      for (const area of chosen) await context.call('cleanup:heal', file, area, { seed });
      if (save) await context.call('cleanup:heal-save', file);
      return { file, healed: chosen.length, saved: save };
    }
  },
  {
    name: 'signature_heal_finish',
    title: 'Save or drop heals',
    description: 'Saves an image\'s unsaved heals (the original is kept in bak/cleanup), undoes the last one, or drops them all.',
    effect: 'replace',
    input: object({ ...ONE_IMAGE, action: oneOf(['save', 'undo', 'discard'], 'What to do') }, ['image', 'action']),
    async run({ action, ...which }, context) {
      const file = await oneImage(context, which);
      await context.call(`cleanup:heal-${action}`, file);
      const { edits } = await context.call('cleanup:heal-state', [file]);
      return { file, done: action, unsaved_heals: edits[file] || 0 };
    }
  },
  {
    name: 'image_crop',
    title: 'Crop an image',
    description: 'Cuts an image down to a box, in its own pixels. The first original is kept in bak/cleanup. png, jpg and webp.',
    effect: 'replace',
    input: object({ ...ONE_IMAGE, box: BOX }, ['image', 'box']),
    async run({ box, ...which }, context) {
      const file = await oneImage(context, which);
      const { width, height, unchanged } = await context.call('cleanup:crop', file, box);
      return { file, size: `${width}x${height}`, unchanged };
    }
  }
];
