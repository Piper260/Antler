// Comic Panels: cutting pages into panels with their own tags.
const fs = require('fs');
const { str, num, int, bool, list, oneOf, object } = require('../schema');

const PAGES = new Set(['.jpg', '.jpeg', '.png', '.webp', '.tiff', '.tif', '.bmp']);
const DATASET = 'The dataset: its name ("pngx"), folder name ("artists_pngx") or full path';
const PAGE = { page: str('The page: full path, or its name when dataset is given'), dataset: str(DATASET) };
const PANELS = list(
  object({ x: num('Left'), y: num('Top'), w: num('Width', { minimum: 1 }), h: num('Height', { minimum: 1 }) }, ['x', 'y', 'w', 'h']),
  'Panel boxes in the page\'s own pixels, in reading order', { maxItems: 200 }
);

const onePage = async (context, { page, dataset }) => (await context.files.images({ dataset, images: [page] }, PAGES))[0];

/** The panels to use: given ones, else the saved layout, else none. */
async function savedPanels(context, file, panels) {
  if (panels?.length) return { panels, layout: null };
  const { layout } = await context.call('comic-panels:load-layout', file);
  if (!layout?.panels?.length) throw new Error('This page has no saved panels. Run comic_detect first, or give the boxes.');
  return { panels: layout.panels, layout };
}

module.exports = [
  {
    name: 'comic_detect',
    title: 'Find the panels of a page',
    description: 'Finds the panels of a comic page and saves them as the page\'s layout, which comic_export uses. A layout saved before is returned as it is, since the user may have corrected it, unless you pass redo. needs_review means the result is doubtful.',
    effect: 'write',
    input: object({
      ...PAGE,
      redo: bool('Detect again and replace a saved layout', { default: false }),
      right_to_left: bool('Manga reading order', { default: false }),
      method: oneOf(['model', 'gutters'], 'The trained detector, or the gaps between panels', { default: 'model' }),
      gutter: oneOf(['auto', 'white', 'black'], 'Colour between the panels', { default: 'auto' }),
      min_area_percent: num('Ignore panels smaller than this share of the page', { minimum: 0.1, maximum: 50 })
    }, ['page']),
    async run({ redo, right_to_left: rtl, method, gutter, min_area_percent: minAreaPercent, ...which }, context) {
      const file = await onePage(context, which);
      if (!redo) {
        const { layout } = await context.call('comic-panels:load-layout', file);
        if (layout?.panels.length) return { page: file, saved_before: true, page_size: `${layout.width}x${layout.height}`, panels: layout.panels.map(({ x, y, w, h }) => ({ x, y, w, h })) };
      }
      const found = await context.call('comic-panels:detect', file, { rtl, method, gutter, minAreaPercent });
      const { width, height, gutterColor, panels } = found;
      await context.call('comic-panels:save-layout', file, { width, height, gutterColor, panels });
      return { page: file, page_size: `${width}x${height}`, method: found.method, why_not_the_model: found.fallbackReason || undefined, needs_review: Boolean(found.needsReview), panels };
    }
  },
  {
    name: 'comic_set_panels',
    title: 'Correct the panels of a page',
    description: 'Saves panel boxes as the page\'s layout, replacing what was there.',
    effect: 'replace',
    input: object({ ...PAGE, panels: PANELS }, ['page', 'panels']),
    async run({ panels, ...which }, context) {
      const file = await onePage(context, which);
      const { layout } = await context.call('comic-panels:load-layout', file);
      const { autoOrient: { width, height } } = await require('sharp')(file, { limitInputPixels: false }).metadata();
      await context.call('comic-panels:save-layout', file, { width, height, gutterColor: layout?.gutterColor, exportDir: layout?.exportDir, panels });
      return { page: file, panels: panels.length };
    }
  },
  {
    name: 'comic_panel_tags',
    title: 'Tags for each panel',
    description: 'Works out which of the page\'s tags belong to each panel and what the tagger adds. comic_export does this by itself; use this to look first. Needs a tagger model. The first run takes a while as the model loads.',
    effect: 'read',
    input: object({ ...PAGE, panels: PANELS }, ['page']),
    async run({ panels: given, ...which }, context) {
      const file = await onePage(context, which);
      const { panels } = await savedPanels(context, file, given);
      const result = await context.call('comic-panels:tags', file, panels);
      if (!result.available) throw new Error('No tagger is installed (Settings > Models)');
      return { page: file, page_has_caption: Boolean(result.pageTagFile), panels: result.panels };
    }
  },
  {
    name: 'comic_export',
    title: 'Cut a page into panel images',
    description: 'Saves each panel of a page as an image with its own caption, in a "panels" folder beside the page unless you say otherwise. Uses the saved layout, or boxes you give. Panel images already there are kept, not replaced. Runs as a job.',
    effect: 'write',
    input: object({
      ...PAGE,
      panels: PANELS,
      output: str('Full path of the folder to save into'),
      format: oneOf(['png', 'jpg', 'webp'], 'Image format', { default: 'png' }),
      padding: int('Pixels to add around each panel', { minimum: 0, maximum: 200, default: 0 }),
      outside: oneOf(['keep', 'gutter', 'transparent'], 'What to do with neighbours showing at the edge of a slanted panel: leave them, paint them in the gutter colour, or make them transparent', { default: 'keep' }),
      write_tags: bool('Write a caption for each panel', { default: true })
    }, ['page']),
    async run({ panels: given, output, format, padding, outside, write_tags: writeTags, ...which }, context, { tool }) {
      const file = await onePage(context, which);
      const { panels, layout } = await savedPanels(context, file, given);
      const outputDir = output || layout?.exportDir ? context.files.path(output || layout.exportDir, 'output folder') : undefined;
      const job = context.jobs.start({ tool, title: `Exporting ${panels.length} panel(s)`, lock: 'comics' }, async () => {
        const options = { outputDir, format, padding, outside, writeTags, gutterColor: layout?.gutterColor || undefined };
        const result = await context.call('comic-panels:export', file, panels, options);
        // The names go into the layout, so each box keeps its file from now on.
        const named = panels.map((panel, i) => (result.names[i] ? { ...panel, exportName: result.names[i] } : panel));
        const { width, height } = layout || (await require('sharp')(file, { limitInputPixels: false }).metadata()).autoOrient;
        await context.call('comic-panels:save-layout', file, { width, height, gutterColor: layout?.gutterColor, exportDir: result.outputDir, panels: named });
        return { folder: result.outputDir, saved: result.files.length, already_there: result.kept.length, captions: result.tags.written, unsure_tags: result.tags.unverified };
      });
      return { job_id: job.id, panels: panels.length };
    }
  },
  {
    name: 'comic_apply_panels',
    title: 'Put cleaned panels back into the page',
    description: 'After the exported panel images were cleaned, pastes them back into the page they came from. The page as it was is kept in a bak folder.',
    effect: 'replace',
    input: object(PAGE, ['page']),
    async run(which, context) {
      const file = await onePage(context, which);
      const { panels, layout } = await savedPanels(context, file);
      const folder = layout.exportDir ? context.files.path(layout.exportDir, 'panel folder') : undefined;
      if (folder && !fs.existsSync(folder)) throw new Error(`The panel folder is gone: ${folder}`);
      const { success, ...counts } = await context.call('comic-panels:apply-cleaned', file, panels, folder);
      return { page: file, ...counts };
    }
  }
];
