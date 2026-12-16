# Workflows

## A new style dataset for an artist

1. `antler_status`
2. `find_names {"query": "pngx"}` for the exact name.
3. `search_posts {"name": "pngx", "sort": "score", "limit": 100, "tags": ["-comic", "-animated", "-sketch", "solo"]}`
4. Pick 30 to 100 ids: one artist, 1024 pixels or more, varied characters. Tell the user what you picked and why.
5. `posts_download {"ids": [...], "name": "pngx"}`, then `job_status`.
6. `dataset_check {"min_side": 768}`; fix what it finds in this dataset.
7. `dataset_tag_stats`; then one `dataset_edit_tags` with the trigger word at the start and the clutter removed. Preview, show, apply.

## A character dataset

As above with `"by": "character"` in the search and `"type": "character"` in the download. Choose pictures by many artists, so the style doesn't stick to the character.

## Bring an old dataset up to date

1. `search_posts {"name": "pngx"}`: posts without `downloaded` are new. Go through the pages until a page has none.
2. Download the good ones.

## Larger files for an existing dataset

1. `pawchive_creator`, then `pawchive_find_larger` and wait.
2. Settle `unsure` pairs.
3. `posts_download` with the ids under `larger` **that the dataset already has** (compare with `dataset_files`), so it doesn't grow by accident.

## Review the tags of a dataset

1. `dataset_tag_stats`: fix spellings under `look_alike`.
2. `dataset_files` in pages; note images with very few tags.
3. `image_check_tags` on those and on a sample of the rest.
4. Collect the corrections and write them once with `dataset_set_tags`.

## Make small images usable

1. `dataset_check {"min_side": 1024}`, then `dataset_check_files` with `low-res`.
2. Look for larger copies (`pawchive_find_larger`).
3. `image_upscale` what is left, with `"below_side": 1024`.

## Take signatures out of a dataset

1. `dataset_files {"dataset": "pngx", "has_tags": ["signature"]}`, then the same with `watermark`.
2. For each: `signature_find`; heal finds scoring 0.6 or more with `"save": true`.
3. `dataset_edit_tags` with `remove: ["signature"]` and `images` set to the ones you cleaned.
4. Give the user the list of the ones you left.

## Comic pages into training images

`dataset_files` with `has_tags: ["comic"]`, then for each page `comic_detect`, `comic_export`, and take the page out with `dataset_remove_files`.

## Health check of everything

`dataset_check {}`, report by dataset, then offer to fix `duplicate-tags`, `temp`, `orphan-caption` and `duplicate` everywhere.
