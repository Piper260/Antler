import { openFrameSource } from './frameSources.js';

// Reading, measuring and saving frames: shared by the Video Frames tool and
// AI clients, which reach it as window.AntlerFrames (main/mcp/tools/images.js).

export const MAX_SAMPLES = 5000;
const THUMB_EDGE = 240;
export const FORMATS = {
  png: { type: 'image/png', extension: '.png' },
  jpg: { type: 'image/jpeg', extension: '.jpg', quality: 0.95 },
  webp: { type: 'image/webp', extension: '.webp', quality: 0.95 }
};

/** Reduces frames to what choosing between them needs. */
export class FrameMeasurer {
  constructor() {
    this.thumb = document.createElement('canvas');
    this.small = document.createElement('canvas');
    this.small.width = window.FrameSelect.SIGNATURE_WIDTH;
    this.small.height = window.FrameSelect.SIGNATURE_HEIGHT;
  }

  /** Draws `image` on this.thumb and measures it. `size` is the source's. */
  measure(image, size) {
    const scale = Math.min(1, THUMB_EDGE / Math.max(size.width, size.height));
    const width = Math.max(1, Math.round(size.width * scale));
    const height = Math.max(1, Math.round(size.height * scale));
    if (this.thumb.width !== width || this.thumb.height !== height) {
      this.thumb.width = width;
      this.thumb.height = height;
    }
    const thumb = this.thumb.getContext('2d', { willReadFrequently: true });
    thumb.fillStyle = '#ffffff';
    thumb.fillRect(0, 0, width, height);
    thumb.drawImage(image, 0, 0, width, height);
    const small = this.small.getContext('2d', { willReadFrequently: true });
    small.drawImage(this.thumb, 0, 0, this.small.width, this.small.height);

    const { toGrey, contrast, sharpness } = window.FrameSelect;
    const signature = toGrey(small.getImageData(0, 0, this.small.width, this.small.height).data);
    const grey = toGrey(thumb.getImageData(0, 0, width, height).data);
    return { signature, sharpness: sharpness(grey, width), contrast: contrast(signature) };
  }
}

/** Saves frames of an open source at full size, named after their time. */
export class FrameSaver {
  constructor(source, stem, folder, format) {
    this.source = source;
    this.stem = stem;
    this.folder = folder;
    this.format = FORMATS[format];
    this.canvas = document.createElement('canvas');
    this.canvas.width = source.width;
    this.canvas.height = source.height;
  }

  /** Returns whether the frame was already there. */
  async save({ position, time }) {
    const { canvas, format } = this;
    const context = canvas.getContext('2d');
    const { image } = await this.source.frameAt(position);
    context.clearRect(0, 0, canvas.width, canvas.height);
    if (format.type === 'image/jpeg') {
      context.fillStyle = '#ffffff';
      context.fillRect(0, 0, canvas.width, canvas.height);
    }
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise(resolve => canvas.toBlob(resolve, format.type, format.quality));
    if (!blob) throw new Error('Could not encode the frame');
    const fileName = `${this.stem}_${String(Math.round(time * 1000)).padStart(8, '0')}${format.extension}`;
    const result = await window.electronAPI.videoFrames.saveFrame(this.folder, fileName, await blob.arrayBuffer());
    if (!result.success) throw new Error(result.message || 'Save failed');
    return Boolean(result.existed);
  }
}

/** A video on disk as a File, which the frame readers take. */
export async function fileFromPath(filePath) {
  const read = await window.electronAPI.utils.readVideoFile(filePath);
  if (!read.success) throw new Error(read.message || 'Could not open that file');
  return new File([new Uint8Array(read.data)], filePath.split(/[\\/]/).pop(), { type: read.mime });
}

// Runs started by an AI client: id -> { stopped, done, total, detail }
const runs = new Map();

window.AntlerFrames = {
  async extract(id, { file, folder, step, difference, format, preview }) {
    const run = { stopped: false, done: 0, total: 0, detail: 'Opening' };
    runs.set(id, run);
    let source;
    try {
      const video = await fileFromPath(file);
      source = await openFrameSource(video);
      const positions = source.positions(step, MAX_SAMPLES);
      const measurer = new FrameMeasurer();
      const samples = [];
      Object.assign(run, { total: positions.length, detail: 'Reading frames' });
      for (let i = 0; i < positions.length && !run.stopped; i++) {
        const { image, time } = await source.frameAt(positions[i]);
        samples.push({ position: positions[i], time, ...measurer.measure(image, source) });
        run.done = i + 1;
      }
      const kept = window.FrameSelect.pickFrames(samples, difference / 100);
      const answer = { size: `${source.width}x${source.height}`, looked_at: samples.length, kept: kept.length };
      const seconds = kept.slice(0, 200).map(sample => Math.round(sample.time * 100) / 100);
      if (preview || run.stopped) return { ...answer, saved: 0, seconds };

      Object.assign(run, { done: 0, total: kept.length, detail: 'Saving frames' });
      const saver = new FrameSaver(source, video.name.replace(/\.[^.]+$/, ''), folder, format);
      const failed = [];
      let saved = 0;
      let existed = 0;
      for (let i = 0; i < kept.length && !run.stopped; i++) {
        try {
          if (await saver.save(kept[i])) existed++;
          else saved++;
        } catch (error) {
          failed.push({ seconds: kept[i].time, reason: error.message });
        }
        run.done = i + 1;
      }
      return { ...answer, saved, already_there: existed, failed, folder };
    } finally {
      source?.close();
      runs.delete(id);
    }
  },
  progress(id) {
    const run = runs.get(id);
    return run ? { done: run.done, total: run.total, detail: run.detail } : null;
  },
  stop(id) {
    const run = runs.get(id);
    if (run) run.stopped = true;
  }
};
