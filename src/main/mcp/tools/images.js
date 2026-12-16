// Working on image files: looking, upscaling, resizing, sorting, video frames.
const path = require('path');
const sharp = require('sharp');
const { str, num, int, bool, list, oneOf, object } = require('../schema');
const { headersFor } = require('../../services/imageMatch');

const DATASET = 'The dataset: its name ("pngx"), folder name ("artists_pngx") or full path';
const UPSCALABLE = new Set(['.png', '.jpg', '.jpeg', '.webp']);
const VIDEOS = new Set(['.mp4', '.webm', '.mov', '.mkv', '.gif', '.apng']);
const MAX_PREVIEW_BYTES = 40 * 1024 * 1024;

const WHICH = {
  dataset: str(DATASET),
  images: list(str('Image name in the dataset, or full path'), 'The images'),
  all: bool('Every image in the dataset', { default: false })
};

/** Runs `work` on each file of a job in turn; one failing doesn't stop the rest. */
async function eachFile(files, { signal, progress }, work) {
  const failed = [];
  const results = [];
  for (let i = 0; i < files.length && !signal.aborted; i++) {
    const detail = path.basename(files[i]);
    progress({ done: i, total: files.length, detail });
    try {
      results.push(await work(files[i], part => progress({ done: i + part, total: files.length, detail })));
    } catch (error) {
      failed.push({ file: files[i], reason: error.message });
    }
  }
  return { results, failed };
}

const sizeOf = async (file) => {
  const { autoOrient, pages } = await sharp(file, { limitInputPixels: false }).metadata();
  return { ...autoOrient, pages: pages || 1 };
};

module.exports = [
  {
    name: 'image_view',
    title: 'Look at an image',
    description: 'Sends you a picture: a file, or a post a search returned. Off unless the user allowed it in Settings > AI access, because pictures may be explicit and cost tokens. Use it when tags are not enough, such as before settling an unsure pair or to check a crop. region zooms in.',
    effect: 'read',
    input: object({
      image: str('Full path, or the image\'s name when dataset is given'),
      dataset: str(DATASET),
      post_id: str('A post instead of a file'),
      max_side: int('Longest side to send, in pixels', { minimum: 64, maximum: 1568, default: 768 }),
      region: object({ x: int('Left'), y: int('Top'), w: int('Width', { minimum: 1 }), h: int('Height', { minimum: 1 }) }, ['x', 'y', 'w', 'h'], 'Only this part, in the image\'s own pixels')
    }),
    async run({ image, dataset, post_id: postId, max_side: maxSide, region }, context) {
      if (!context.mayViewImages()) throw new Error('Looking at pictures is switched off. The user can allow it in Antler under Settings > AI access. image_check_tags describes a picture without showing it.');
      let source;
      if (postId) {
        const known = context.posts.get(postId);
        if (!known) throw new Error(`Post ${postId} is not known yet; search for it or read post_details first`);
        source = await fetchPreview(known.post.fileUrls || {});
      } else if (image) {
        [source] = await context.files.images({ dataset, images: [image] });
      } else {
        throw new Error('Give an image or a post_id');
      }
      const { width, height } = await sizeOf(source);
      let picture = sharp(source, { limitInputPixels: false }).rotate();
      if (region) {
        const left = Math.max(0, Math.min(width - 1, region.x));
        const top = Math.max(0, Math.min(height - 1, region.y));
        picture = picture.extract({ left, top, width: Math.min(region.w, width - left), height: Math.min(region.h, height - top) });
      }
      const data = await picture.resize(maxSide, maxSide, { fit: 'inside', withoutEnlargement: true }).flatten({ background: '#808080' }).jpeg({ quality: 85 }).toBuffer();
      return {
        content: [
          { type: 'text', text: JSON.stringify({ shown: postId ? `post ${postId}` : source, full_size: `${width}x${height}`, region }) },
          { type: 'image', data: data.toString('base64'), mimeType: 'image/jpeg' }
        ]
      };
    }
  },
  {
    name: 'image_upscale',
    title: 'Upscale images',
    description: 'Makes images larger with a local upscaling model. The result takes the image\'s place and the original moves to a bak folder beside it. png, jpg and webp. Upscaling an image twice upscales the result, so don\'t repeat it. Models are in antler_status. Runs as a job, often several seconds to a minute per image.',
    effect: 'replace',
    input: object({
      ...WHICH,
      model: str('Model id from antler_status. Leave out for the default'),
      scale: int('2, 3 or 4 times', { minimum: 2, maximum: 4, default: 4 }),
      below_side: int('Only images whose longest side is below this many pixels')
    }),
    async run({ model, scale, below_side: below, ...which }, context, { tool }) {
      let images = await context.files.images(which, UPSCALABLE);
      if (model) {
        const { models } = await context.call('image-upscaler:status');
        if (!models.some(m => m.id === model)) throw new Error(`No upscaling model "${model}". There are: ${models.map(m => m.id).join(', ') || 'none'}`);
      }
      if (below) {
        const sizes = await Promise.all(images.map(file => sizeOf(file).catch(() => null)));
        images = images.filter((file, i) => sizes[i] && Math.max(sizes[i].width, sizes[i].height) < below);
        if (!images.length) return { upscaled: 0, note: `No image is smaller than ${below} pixels` };
      }
      const job = context.jobs.start({ tool, title: `Upscaling ${images.length} image(s)`, lock: 'upscale' }, async (handle) => {
        const { results, failed } = await eachFile(images, handle, async (file, part) => {
          const result = await context.run('image-upscaler:upscale', [file, { model, scale }], { onSend: (channel, data) => part((data.percent || 0) / 100) });
          return { file: result.outputPath, size: `${result.width}x${result.height}`, original: result.bakPath, model: result.model };
        });
        return { upscaled: results.length, images: results.slice(0, 100), failed };
      });
      return { job_id: job.id, images: images.length };
    }
  },
  {
    name: 'image_compare_upscalers',
    title: 'Try every upscaler on one image',
    description: 'Upscales one image with every installed model so they can be compared. Each result is a new file beside the image, named after the model; the image itself is not changed. In a dataset, take the files out afterwards with dataset_remove_files or they count as images. Runs as a job.',
    effect: 'write',
    input: object({ image: str('Full path, or the image\'s name when dataset is given'), dataset: str(DATASET) }, ['image']),
    async run({ image, dataset }, context, { tool }) {
      const [file] = await context.files.images({ dataset, images: [image] }, UPSCALABLE);
      const job = context.jobs.start({ tool, title: `Comparing upscalers: ${path.basename(file)}`, lock: 'upscale' }, async ({ progress }) => {
        const { results, errors } = await context.run('image-upscaler:upscale-all-models', [file, {}], {
          onSend: (channel, data) => progress({ done: data.index + (data.percent || 0) / 100, total: data.total, detail: data.modelName })
        });
        return { results: results.map(r => ({ model: r.modelId, scale: r.scale, file: r.outputPath })), failed: errors };
      });
      return { job_id: job.id };
    }
  },
  {
    name: 'image_resize',
    title: 'Shrink large images',
    description: 'Scales images down so their longest side fits a limit, keeping their shape and format. Smaller images are left alone. The original moves to a bak folder beside the image. png, jpg and webp; animations are skipped. Runs as a job.',
    effect: 'replace',
    input: object({ ...WHICH, max_side: int('Longest side allowed, in pixels', { minimum: 64, maximum: 16384, default: 2048 }) }),
    async run({ max_side: maxSide, ...which }, context, { tool }) {
      const images = await context.files.images(which, UPSCALABLE);
      const job = context.jobs.start({ tool, title: `Resizing to ${maxSide} pixels`, lock: 'resize' }, async (handle) => {
        let fits = 0;
        const { results, failed } = await eachFile(images, handle, async (file) => {
          const { width, height, pages } = await sizeOf(file);
          if (pages > 1 || Math.max(width, height) <= maxSide) {
            fits++;
            return null;
          }
          const resized = sharp(file, { limitInputPixels: false }).rotate().resize(maxSide, maxSide, { fit: 'inside' });
          const ext = path.extname(file).toLowerCase();
          const encoded = ext === '.png' ? resized.png() : ext === '.webp' ? resized.webp({ quality: 95 }) : resized.jpeg({ quality: 95, chromaSubsampling: '4:4:4' });
          const { data, info } = await encoded.toBuffer({ resolveWithObject: true });
          const { bakPath } = await context.call('utils:resize-save-image', { filePath: file, buffer: data });
          return { file, from: `${width}x${height}`, to: `${info.width}x${info.height}`, original: bakPath };
        });
        const resized = results.filter(Boolean);
        return { resized: resized.length, left_alone: fits, images: resized.slice(0, 100), failed };
      });
      return { job_id: job.id, images: images.length };
    }
  },
  {
    name: 'organizer_scan',
    title: 'Read how images were generated',
    description: 'Reads the generation data inside AI-made images (ComfyUI, A1111 and similar) in a folder and its subfolders: artists, LoRAs, checkpoint. For sorting them with organizer_sort. Changes nothing.',
    effect: 'read',
    input: object({
      folder: str('Full path of the folder'),
      offset: int('Skip this many', { minimum: 0, default: 0 }),
      limit: int('Most to return', { minimum: 1, maximum: 1000, default: 100 }),
      include_prompt: bool('Also give the start of each prompt', { default: false })
    }, ['folder']),
    async run({ folder, offset, limit, include_prompt: withPrompt }, { call, files }) {
      const root = files.folder(folder);
      const { images } = await call('image-organizer:scan-folder', root);
      const counts = {};
      for (const { artists: [artist = '(none found)'] } of images) counts[artist] = (counts[artist] || 0) + 1;
      return {
        folder: root,
        images: images.length,
        by_first_artist: counts,
        files: images.slice(offset, offset + limit).map(image => ({
          file: path.relative(root, image.filePath),
          artists: image.artists,
          loras: image.loras.length ? image.loras : undefined,
          checkpoint: image.model || undefined,
          prompt: withPrompt && image.rawParams ? image.rawParams.slice(0, 600) : undefined
        }))
      };
    }
  },
  {
    name: 'organizer_sort',
    title: 'Sort images into folders',
    description: 'Copies or moves images into <output>/<group>/<name>/, where name is the folder you choose for each (usually the artist from organizer_scan) and group is that name without version numbers. A file of the same name already there is replaced, so use an output folder of its own.',
    effect: 'replace',
    input: object({
      folder: str('The folder the images are in, as given to organizer_scan'),
      images: list(object({ file: str('File, as organizer_scan gives it'), name: str('Folder to put it in') }, ['file', 'name']), 'What goes where', { minItems: 1, maxItems: 5000 }),
      output: str('Full path of the folder to sort into'),
      mode: oneOf(['copy', 'move'], 'Copy, or move the originals', { default: 'copy' })
    }, ['folder', 'images', 'output']),
    async run({ folder, images, output, mode }, { run, files }) {
      const root = files.folder(folder);
      const operations = images.map(({ file, name }) => {
        const filePath = files.file(path.resolve(root, file));
        return { filePath, artistFolder: name, subFolder: path.relative(root, path.dirname(filePath)) };
      });
      const result = await run('image-organizer:organize', [operations, files.path(output, 'output folder'), mode], { allowFailure: true });
      if (!result.results) throw new Error(result.message);
      const failed = result.results.filter(r => r.success === false);
      return { sorted: result.results.length - failed.length, failed, output };
    }
  },
  {
    name: 'video_list',
    title: 'List videos and animations',
    description: 'Videos, GIFs and APNGs in a dataset or folder, for video_extract_frames.',
    effect: 'read',
    input: object({ dataset: str(DATASET), folder: str('Full path of a folder instead') }),
    async run({ dataset, folder }, { call, files }) {
      if (!dataset && !folder) throw new Error('Give a dataset or a folder');
      const root = dataset ? files.dataset(dataset).path : files.folder(folder);
      const { videos } = await call('utils:scan-video-folder', root);
      return { folder: root, videos: videos.map(v => path.relative(root, v.filePath)) };
    }
  },
  {
    name: 'video_extract_frames',
    title: 'Save the distinct frames of a video',
    description: 'Reads a video or animation (mp4, webm, GIF, APNG), drops blank and near-identical frames, and saves the sharpest of each stretch as images. They go to <video name>_frames beside the video unless you say otherwise. With preview it only tells which moments it would keep. Needs Antler\'s window open. Runs as a job.',
    effect: 'write',
    input: object({
      video: str('Full path, or its name in the dataset'),
      dataset: str(DATASET),
      every_seconds: num('How often to look at the video (animations are read frame by frame)', { minimum: 0.05, maximum: 10, default: 0.25 }),
      min_difference: int('How much of the picture must change to count as a new frame, in percent. Higher keeps fewer', { minimum: 1, maximum: 50, default: 5 }),
      format: oneOf(['png', 'jpg', 'webp'], 'Image format', { default: 'png' }),
      output: str('Full path of the folder to save into'),
      preview: bool('Only list the moments', { default: false })
    }, ['video']),
    async run({ video, dataset, every_seconds: step, min_difference: difference, format, output, preview }, context, { tool }) {
      const file = dataset ? context.files.inDataset(context.files.dataset(dataset), video, VIDEOS, 'video') : context.files.file(video, VIDEOS, 'video');
      const { dir, name } = path.parse(file);
      const folder = context.files.path(output || path.join(dir, `${name}_frames`), 'output folder');
      const id = JSON.stringify(`mcp-${Date.now()}-${Math.random()}`);
      const job = context.jobs.start({
        tool, title: `Frames of ${path.basename(file)}`, lock: 'frames', cancel: () => context.inWindow(`window.AntlerFrames.stop(${id})`)
      }, async ({ progress }) => {
        // Only a browser page can decode video, so the window does the work.
        const work = context.inWindow(`window.AntlerFrames.extract(${id}, ${JSON.stringify({ file, folder, step, difference, format, preview })})`);
        const timer = setInterval(() => {
          context.inWindow(`window.AntlerFrames.progress(${id})`).then(state => state && progress(state)).catch(() => {});
        }, 1500);
        try {
          return await work;
        } finally {
          clearInterval(timer);
        }
      });
      return { job_id: job.id };
    }
  }
];

/** A post's preview picture from its site. */
async function fetchPreview({ sample, preview, original }) {
  const url = sample || preview || original;
  if (!url) throw new Error('The site gives no picture for this post');
  const response = await fetch(url, { headers: headersFor(url), signal: AbortSignal.timeout(30000) });
  if (!response.ok) throw new Error(`The site answered HTTP ${response.status}`);
  if (Number(response.headers.get('content-length')) > MAX_PREVIEW_BYTES) throw new Error('That picture is too large to fetch');
  return Buffer.from(await response.arrayBuffer());
}

module.exports.eachFile = eachFile;
